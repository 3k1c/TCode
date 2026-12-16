import { mkdir, mkdtemp, writeFile, rm, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { handleWebFileUpload, hydrateWebPromptImages } from "./web-file-upload";

let root: string;
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });
describe("HTTP image upload references", () => {
  it("hydrates a large image without sending bytes over WebSocket", async () => {
    root = await mkdtemp(join(tmpdir(), "tcode-upload-"));
    await mkdir(join(root, "uploads"));
    const name = "11111111-2222-3333-4444-555555555555-vision.png";
    const bytes = Buffer.alloc(2 * 1024 * 1024, 17);
    await writeFile(join(root, "uploads", name), bytes);
    const args = {sessionId:"test",text:"read",webImageRefs:[{name,mimeType:"image/png"}]};
    expect(JSON.stringify(args).length).toBeLessThan(1024);
    expect(await hydrateWebPromptImages(args,root)).toEqual({sessionId:"test",text:"read",images:[{mimeType:"image/png",data:bytes.toString("base64")}]});
  });
  it("rejects arbitrary paths, wrong formats and mixed payloads", async () => {
    for (const name of ["../secret.png","C:/secret.png","secret.png"]) {
      await expect(hydrateWebPromptImages({webImageRefs:[{name,mimeType:"image/png"}]},tmpdir())).rejects.toThrow();
    }
    await expect(hydrateWebPromptImages({images:[],webImageRefs:[]},tmpdir())).rejects.toThrow();
    await expect(hydrateWebPromptImages({webImageRefs:[{name:"11111111-2222-3333-4444-555555555555-vision.png",mimeType:"image/jpeg"}]},tmpdir())).rejects.toThrow();
  });
  it("preserves existing text-only messages", async () => {
    const args = {sessionId:"test",text:"hello"};
    expect(await hydrateWebPromptImages(args,tmpdir())).toBe(args);
  });
});

describe("streamed HTTP file uploads", () => {
  it("accepts a 21 MiB ordinary file and cleans up empty uploads", async () => {
    root = await mkdtemp(join(tmpdir(), "tcode-upload-stream-"));
    const server = createServer((req, res) => { void handleWebFileUpload(req, res, root); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing server address");
      const url = `http://127.0.0.1:${address.port}/api/files`;
      const bytes = new Uint8Array(21 * 1024 * 1024).fill(31);
      const headers = { "x-tcode-file-name": "large.bin", "content-type": "application/octet-stream" };
      const response = await fetch(url, { method: "POST", headers, body: bytes });
      expect(response.status).toBe(201);
      const file = await response.json() as { path: string; bytes: number };
      expect(file.bytes).toBe(bytes.length);
      expect((await readFile(file.path)).equals(Buffer.from(bytes))).toBe(true);
      const empty = await fetch(url, { method: "POST", headers, body: new Uint8Array() });
      expect(empty.status).toBe(400);
      await empty.text();
      // Cleanup is awaited in the handler's finally block; allow the unlink to settle.
      await expect.poll(async () => (await readdir(join(root, "uploads"))).length).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});

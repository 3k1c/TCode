import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import { parseArtifactRange, resolveWebArtifact, sendWebArtifact } from "./web-file-download";

let root: string;
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });
describe("web artifact scope", () => {
  it("accepts project files and the current session's generated image; rejects escapes and other sessions", async () => {
    root = await mkdtemp(join(tmpdir(), "tcode-artifact-"));
    const cwd = join(root, "project");
    const agent = join(root, "agent");
    const generated = join(agent, "generated-images", "session-1");
    const other = join(agent, "generated-images", "session-2");
    const uploads = join(root, "uploads");
    await Promise.all([cwd, generated, other, uploads].map(p => mkdir(p, { recursive: true })));
    const doc = join(cwd, "report.pdf");
    const img = join(generated, "image.png");
    const secret = join(agent, "auth.json");
    const outside = join(other, "image.png");
    const upload = join(uploads, "11111111-2222-3333-4444-555555555555-report.pdf");
    await Promise.all([doc, img, secret, outside, upload].map(p => writeFile(p, "test")));
    expect(await resolveWebArtifact(cwd, "session-1", "report.pdf", agent)).toBe(doc);
    expect(await resolveWebArtifact(cwd, "session-1", img, agent)).toBe(img);
    expect(await resolveWebArtifact(cwd, "session-1", upload, agent, uploads)).toBe(upload);
    await expect(resolveWebArtifact(cwd, "session-1", secret, agent, uploads)).rejects.toThrow();
    await expect(resolveWebArtifact(cwd, "session-1", secret, agent)).rejects.toThrow();
    await expect(resolveWebArtifact(cwd, "session-1", outside, agent)).rejects.toThrow();
    await expect(resolveWebArtifact(cwd, "../agent", img, agent)).rejects.toThrow();
  });
});

describe("video artifact preview", () => {
  it("accepts only valid single byte ranges", () => {
    expect(parseArtifactRange("bytes=0-3", 10)).toEqual({ start: 0, end: 3 });
    expect(parseArtifactRange("bytes=2-", 10)).toEqual({ start: 2, end: 9 });
    expect(parseArtifactRange("bytes=-4", 10)).toEqual({ start: 6, end: 9 });
    expect(parseArtifactRange("bytes=6-99", 10)).toEqual({ start: 6, end: 9 });
    for (const value of ["bytes=10-", "bytes=4-3", "bytes=-0", "bytes=0-1,3-4", "bytes=-", "bytes=9007199254740992-"]) {
      expect(parseArtifactRange(value, 10)).toBeNull();
    }
  });

  it("serves a video inline with range support, retaining attachment downloads and scope protections", async () => {
    root = await mkdtemp(join(tmpdir(), "tcode-video-artifact-"));
    const cwd = join(root, "project");
    await mkdir(cwd);
    await writeFile(join(cwd, "video.mp4"), "0123456789");
    await writeFile(join(cwd, "report.html"), "<h1>test</h1>");
    await writeFile(join(root, "outside.mp4"), "private");
    const server = createServer((req, res) => {
      const url = new URL(req.url!, "http://localhost");
      void sendWebArtifact(res, cwd, "session-1", url.searchParams.get("file") || "video.mp4", url.searchParams.get("download") !== "1", false, false, undefined, req.headers.range);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
      const ranged = await fetch(base, { headers: { range: "bytes=2-5" } });
      expect(ranged.status).toBe(206);
      expect(ranged.headers.get("content-type")).toBe("video/mp4");
      expect(ranged.headers.get("content-range")).toBe("bytes 2-5/10");
      expect(await ranged.text()).toBe("2345");
      const complete = await fetch(base);
      expect(complete.status).toBe(200);
      expect(complete.headers.get("content-disposition")).toContain("inline");
      expect(await complete.text()).toBe("0123456789");
      const invalid = await fetch(base, { headers: { range: "bytes=12-" } });
      expect(invalid.status).toBe(416);
      const download = await fetch(base + "?download=1", { headers: { range: "bytes=0-2" } });
      expect(download.headers.get("content-disposition")).toContain("attachment");
      expect(await download.text()).toBe("0123456789");
      expect((await fetch(base + "?file=report.html")).status).toBe(415);
      expect((await fetch(base + "?file=../outside.mp4")).status).toBe(404);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

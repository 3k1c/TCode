import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { getAgentDir, resizeImage } from "@earendil-works/pi-coding-agent";
import { resolveWorkspacePath } from "./fs-read";
import { resolvePathTarget } from "./path-target";

const images: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp", ".avif": "image/avif",
};

export async function resolveWebArtifact(cwd: string, sessionId: string, target: string, agentDir = getAgentDir(), uploadsDir?: string): Promise<string> {
  if (!/^[a-zA-Z0-9_-]+$/.test(sessionId) || !target || target.includes("\0")) throw new Error("Invalid file");
  const absolute = resolvePathTarget(target, cwd);
  try {
    return await resolveWorkspacePath(cwd, absolute);
  } catch {
    try {
      return await resolveWorkspacePath(join(agentDir, "generated-images", sessionId), absolute);
    } catch (error) {
      if (!uploadsDir || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}-.+/i.test(basename(absolute))) throw error;
      const uploaded = await resolveWorkspacePath(uploadsDir, absolute);
      if (basename(uploaded) !== basename(absolute)) throw error;
      return uploaded;
    }
  }
}

const videos: Record<string, string> = {
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".ogv": "video/ogg",
};

/** Single HTTP byte range, including open-ended and suffix ranges. */
export function parseArtifactRange(value: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || size <= 0 || (!match[1] && !match[2])) return null;
  const a = match[1] ? Number(match[1]) : undefined;
  const b = match[2] ? Number(match[2]) : undefined;
  if ((a !== undefined && !Number.isSafeInteger(a)) || (b !== undefined && !Number.isSafeInteger(b))) return null;
  if (a === undefined) return b && b > 0 ? { start: Math.max(0, size - b), end: size - 1 } : null;
  if (a >= size || (b !== undefined && b < a)) return null;
  return { start: a, end: Math.min(b ?? size - 1, size - 1) };
}

const thumbnails = new Map<string, { bytes: Buffer; type: string }>();
const MAX_THUMBNAILS = 64;
const MAX_THUMB_INPUT = 32 * 1024 * 1024;

export async function sendWebArtifact(res: ServerResponse, cwd: string, sessionId: string, target: string, preview: boolean, thumbnail = false, metadata = false, uploadsDir?: string, rangeHeader?: string): Promise<void> {
  try {
    const file = await resolveWebArtifact(cwd, sessionId, target, getAgentDir(), uploadsDir);
    const info = await stat(file);
    if (!info.isFile()) throw new Error("Not a file");
    const ext = extname(file).toLowerCase();
    const imageType = images[ext];
    const videoType = videos[ext];
    const previewType = imageType || videoType;
    if (metadata) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" })
        .end(JSON.stringify({ name: basename(file), size: info.size }));
      return;
    }
    if (thumbnail) {
      if (!imageType || info.size > MAX_THUMB_INPUT) {
        res.writeHead(415, { "cache-control": "no-store" }).end();
        return;
      }
      const key = file + ":" + info.size + ":" + info.mtimeMs;
      let thumb = thumbnails.get(key);
      if (!thumb) {
        const resized = await resizeImage(await readFile(file), imageType, { maxWidth: 480, maxHeight: 320, maxBytes: 180 * 1024 });
        if (!resized) { res.writeHead(415, { "cache-control": "no-store" }).end(); return; }
        thumb = { bytes: Buffer.from(resized.data, "base64"), type: resized.mimeType };
        if (thumbnails.size >= MAX_THUMBNAILS) thumbnails.delete(thumbnails.keys().next().value!);
        thumbnails.set(key, thumb);
      }
      res.writeHead(200, {
        "content-type": thumb.type, "content-length": thumb.bytes.length,
        "cache-control": "private, no-store", "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
      }).end(thumb.bytes);
      return;
    }
    if (preview && !previewType) {
      res.writeHead(415, { "cache-control": "no-store" }).end();
      return;
    }
    const downloadName = uploadsDir && file.startsWith(uploadsDir) ? basename(file).replace(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}-/i, "") : basename(file);
    const name = encodeURIComponent(downloadName).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16));
    const range = preview && videoType && rangeHeader ? parseArtifactRange(rangeHeader, info.size) : null;
    if (preview && videoType && rangeHeader && !range) {
      res.writeHead(416, { "content-range": `bytes */${info.size}`, "accept-ranges": "bytes", "cache-control": "no-store" }).end();
      return;
    }
    res.writeHead(range ? 206 : 200, {
      "content-type": preview ? previewType : "application/octet-stream",
      "content-disposition": (preview ? "inline" : "attachment") + "; filename*=UTF-8\x27\x27" + name,
      "content-length": range ? range.end - range.start + 1 : info.size,
      ...(preview && videoType ? { "accept-ranges": "bytes" } : {}),
      ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${info.size}` } : {}),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "content-security-policy": "default-src 'none'; sandbox",
    });
    await pipeline(createReadStream(file, range ?? undefined), res);
  } catch {
    if (!res.headersSent) res.writeHead(404, { "cache-control": "no-store" }).end("File unavailable");
    else res.destroy();
  }
}

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { hostname, networkInterfaces } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { WebDeviceAuth, deviceTransport } from "./web-device-auth";
import { gzipSync } from "node:zlib";
import {
	EXTENSION_DIALOG_CHANNELS,
	IpcChannels,
	type ExtensionDialogRequest,
	type RemoteBrowserFrame,
	type WebAccessScope,
	type WebAccessStatus,
} from "@tcode/shared";
import { app } from "electron";
import { type RawData, type WebSocket, WebSocketServer } from "ws";
import { invokeRegistry } from "./ipc/invoke";
import { browseProjectFolders, createProjectFolder } from "./project-folders";
import { handleWebFileUpload, hydrateWebPromptImages } from "./web-file-upload";
import { sendWebArtifact } from "./web-file-download";
import type { SessionMeta } from "@tcode/shared";

type BridgeExtensionHandler = (req: IncomingMessage, res: ServerResponse, url: URL) => void;
let bridgeExtensionHandler: BridgeExtensionHandler | null = null;
/** Headless-only APIs can be registered without modifying the desktop core routes. */
export function setBridgeExtensionHandler(handler: BridgeExtensionHandler): void {
    bridgeExtensionHandler = handler;
}
const WS_PATH = "/api/ws";

const AUTH_CHECK_PATH = "/api/auth-check";

/** Limit the write endpoint to a small JSON body; never accept file contents. */
async function readFolderCreation(req: IncomingMessage): Promise<{ parent: string; name: string }> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const part of req) {
    const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
    bytes += chunk.length;
    if (bytes > 2048) throw new Error("REQUEST_TOO_LARGE");
    chunks.push(chunk);
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object") throw new Error("INVALID_INPUT");
  const data = value as Record<string, unknown>;
  if (typeof data.parent !== "string" || typeof data.name !== "string") throw new Error("INVALID_INPUT");
  return { parent: data.parent, name: data.name };
}
const HEARTBEAT_MS = 25_000;

const LOST_AFTER_MS = 70_000;

const FRAME_HEADER = "PF1 ";

const AUTH_COOKIE = "tcode_access_token";

const AUTH_MAX_AGE_S = 365 * 24 * 60 * 60;

const AUTH_DENIED_TEXT =
	"需要访问口令：请在桌面端 TCode「设置 → 网页访问」复制访问链接（含口令）后打开。\n" +
	"Access token required — copy the access link from TCode desktop: Settings → Web access.";

const CONTENT_TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".map": "application/json; charset=utf-8",
};

export interface WebBridgeServiceOptions {
	configPath: string;

	rendererDir: string;

	devUrl: string;

	defaultPort: number;
	/** Headless Windows login uses per-device sessions; legacy desktop bridge remains unchanged. */
	deviceAuthToken?: string;
}

const bridgeClients = new Set<WebSocket>();

const FRAME_BACKPRESSURE_BYTES = 512 * 1024;

export function broadcastBridgeEvent(channel: string, payload: unknown): void {
	if (bridgeClients.size === 0) return;
	if (channel === IpcChannels.RemoteBrowserFrame) {
		const frame = payload as RemoteBrowserFrame;
		const match = /^data:image\/jpeg;base64,(.+)$/.exec(frame.dataUrl);
		if (!match?.[1]) return;
		const message = Buffer.concat([
			Buffer.from(`${FRAME_HEADER}${frame.id}\n`, "utf8"),
			Buffer.from(match[1], "base64"),
		]);
		for (const client of bridgeClients) {
			if (client.bufferedAmount > FRAME_BACKPRESSURE_BYTES) continue;
			try {
				client.send(message);
			} catch {}
		}
		return;
	}

	let message: string;
	try {
		message = JSON.stringify({ kind: "event", channel, payload });
	} catch {
		return;
	}
	for (const client of bridgeClients) {
		try {
			client.send(message);
		} catch {}
	}
}

export function hasBridgeClients(): boolean {
	return bridgeClients.size > 0;
}

interface BridgeSession {
	guests: Set<string>;
	sockets: Set<WebSocket>;

	timer: ReturnType<typeof setTimeout> | null;
}

const bridgeSessions = new Map<string, BridgeSession>();

const socketSessions = new WeakMap<WebSocket, string>();

const SESSION_GRACE_MS = 30_000;

function bindBridgeSession(ws: WebSocket, sessionId: string): void {
	const previous = socketSessions.get(ws);
	if (previous === sessionId) return;
	if (previous !== undefined) releaseBridgeSession(ws);
	let session = bridgeSessions.get(sessionId);
	if (!session) {
		session = { guests: new Set(), sockets: new Set(), timer: null };
		bridgeSessions.set(sessionId, session);
	}
	if (session.timer) {
		clearTimeout(session.timer);
		session.timer = null;
	}
	session.sockets.add(ws);
	socketSessions.set(ws, sessionId);
}

function destroyBridgeGuest(guestId: string): void {
	const destroy = invokeRegistry.get(IpcChannels.remoteBrowserDestroy);
	if (!destroy) return;
	try {
		void Promise.resolve(destroy({ id: guestId })).catch((error) => {
			console.warn("[web-bridge] browser cleanup failed", String(error));
		});
	} catch (error) {
		console.warn("[web-bridge] browser cleanup failed", String(error));
	}
}

function releaseBridgeSession(ws: WebSocket): void {
	const sessionId = socketSessions.get(ws);
	if (!sessionId) return;
	socketSessions.delete(ws);
	const session = bridgeSessions.get(sessionId);
	if (!session) return;
	session.sockets.delete(ws);
	if (session.sockets.size > 0 || session.timer) return;
	session.timer = setTimeout(() => {
		if (session.sockets.size > 0 || bridgeSessions.get(sessionId) !== session) return;
		bridgeSessions.delete(sessionId);
		for (const guestId of session.guests) destroyBridgeGuest(guestId);
		session.guests.clear();
	}, SESSION_GRACE_MS);
	session.timer.unref();
}

function extraBridgeHosts(): string[] {
	// User data survives application updates. Support the documented environment
	// variable as well, rather than relying on Electron's resources directory.
	const hosts = new Set<string>();
	const addHost = (value: string) => {
		const host = value.trim().toLowerCase();
		if (/^[a-z0-9.-]+$/.test(host) && host.length <= 253) hosts.add(host);
	};
	for (const value of (process.env.TCODE_BRIDGE_HOSTS ?? "").split(",")) addHost(value);
	const candidates = [
		join(app.getPath("userData"), "bridge-hosts.json"),
		join(app.getAppPath(), "resources", "bridge-hosts.json"),
		...(process.resourcesPath ? [join(process.resourcesPath, "bridge-hosts.json")] : []),
	];
	for (const file of candidates) {
		try {
			const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
			if (Array.isArray(parsed)) {
				for (const value of parsed) if (typeof value === "string") addHost(value);
			}
		} catch {}
	}
	return [...hosts];
}

function localHosts(): Set<string> {
	const hosts = new Set<string>([
		"localhost",
		"127.0.0.1",
		"[::1]",
		"::1",
		hostname().toLowerCase(),
		...extraBridgeHosts(),
	]);
	for (const list of Object.values(networkInterfaces())) {
		for (const ni of list ?? []) {
			if (ni && !ni.internal && ni.family === "IPv4") hosts.add(ni.address);
		}
	}
	return hosts;
}

function generateToken(): string {
	return randomBytes(24).toString("base64url");
}

function tokenMatches(candidate: string | null | undefined, expected: string): boolean {
	if (!candidate) return false;
	const a = createHash("sha256").update(candidate).digest();
	const b = createHash("sha256").update(expected).digest();
	return timingSafeEqual(a, b);
}

function cookieToken(header: string | undefined): string | null {
	if (!header) return null;
	for (const part of header.split(";")) {
		const eq = part.indexOf("=");
		if (eq < 0) continue;
		if (part.slice(0, eq).trim() === AUTH_COOKIE) return part.slice(eq + 1).trim();
	}
	return null;
}

function authCookieHeader(token: string): string {
	return `${AUTH_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${AUTH_MAX_AGE_S}`;
}

async function handleWsMessage(ws: WebSocket, raw: RawData): Promise<void> {
	let message: { kind?: string; id?: number; channel?: string; args?: unknown; session?: string };
	try {
		message = JSON.parse(raw.toString()) as typeof message;
	} catch {
		return;
	}
	if (!message || typeof message !== "object" || Array.isArray(message)) return;
	if (message.kind === "hello" && typeof message.session === "string" && message.session.length > 0 && message.session.length <= 256) {
		bindBridgeSession(ws, message.session);
		// A reconnect can miss arbitrary in-flight Pi events. Send a complete,
		// authoritative runtime snapshot rather than relying on timed UI polling.
		const runtimeHandler = invokeRegistry.get(IpcChannels.getActiveSessionRuntime);
		let requests: ExtensionDialogRequest[] | undefined;
		if (runtimeHandler) {
			try {
				const result = runtimeHandler(undefined);
				const snapshot = result instanceof Promise ? await result : result;
				if (ws.readyState !== ws.OPEN) return;
				ws.send(JSON.stringify({ kind: "event", channel: IpcChannels.RuntimeSnapshot, payload: snapshot }));
				if (Array.isArray(snapshot) && snapshot.every((entry) => Array.isArray(entry.pendingDialogs))) {
					requests = snapshot.flatMap((entry) => entry.pendingDialogs);
				}
			} catch (error) {
				console.warn("[web-bridge] runtime snapshot failed", String(error));
			}
		}
		try {
			if (!requests) {
				const getPending = invokeRegistry.get(EXTENSION_DIALOG_CHANNELS.getPendingExtensionDialogs.channel);
				const pending = getPending ? await getPending(undefined) : [];
				requests = Array.isArray(pending) ? pending : [];
			}
			if (ws.readyState !== ws.OPEN) return;
			for (const request of requests) {
				ws.send(JSON.stringify({ kind: "event", channel: IpcChannels.ExtensionDialogRequest, payload: request }));
			}
		} catch (error) {
			console.warn("Could not replay pending extension dialogs", error);
		}
		return;
	}
	if (message.kind !== "invoke" || typeof message.id !== "number") return;
	const id = message.id;
	const channel = typeof message.channel === "string" ? message.channel : "";
	const handler = invokeRegistry.get(channel);
	// Capture ownership before the async handler: close/rebind may happen while it runs.
	const sessionId = socketSessions.get(ws);
	const session = sessionId ? bridgeSessions.get(sessionId) : undefined;
	try {
		if (!handler) throw new Error(`unknown channel: ${channel}`);
		const args = channel === IpcChannels.prompt && process.env.TCODE_HEADLESS === "1"
            ? await hydrateWebPromptImages(message.args, app.getPath("userData"))
            : message.args;
        const result = await handler(args ?? undefined);

		if (channel === IpcChannels.remoteBrowserCreate) {
			const guestId = (result as { id?: unknown } | null)?.id;
			if (typeof guestId === "string") {
				if (sessionId && session && bridgeSessions.get(sessionId) === session) {
					session.guests.add(guestId);
				} else if (session || ws.readyState !== ws.OPEN) {
					// The owning session expired before creation finished.
					destroyBridgeGuest(guestId);
				}
			}
		} else if (channel === IpcChannels.remoteBrowserDestroy && session) {
			const guestId = (message.args as { id?: string } | null)?.id;
			if (guestId) session.guests.delete(guestId);
		}
		if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ kind: "result", id, ok: true, result: result ?? null }));
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ kind: "result", id, ok: false, error: { message: text } }));
	}
}

const GZIP_MIN_BYTES = 1024;

const GZIP_CACHE_MAX_BYTES = 32 * 1024 * 1024;

const gzipCache = new Map<string, Buffer>();

let gzipCacheBytes = 0;

function acceptsGzip(req: IncomingMessage): boolean {
	return (req.headers["accept-encoding"] ?? "").includes("gzip");
}

function compressibleType(contentType: string): boolean {
	const ct = contentType.toLowerCase();
	return /text\/|json|javascript|ecmascript|svg|xml/.test(ct);
}

function gzipCached(file: string, body: Buffer): Buffer {
	const key = `${file}:${body.length}`;
	const hit = gzipCache.get(key);
	if (hit) return hit;
	const compressed = gzipSync(body);
	if (gzipCacheBytes + compressed.length > GZIP_CACHE_MAX_BYTES) {
		gzipCache.clear();
		gzipCacheBytes = 0;
	}
	gzipCache.set(key, compressed);
	gzipCacheBytes += compressed.length;
	return compressed;
}

function handleStatic(
	req: IncomingMessage,
	res: ServerResponse,
	rendererDir: string,
	pathname: string,
): void {
	const root = resolve(rendererDir);
	const rel =
		pathname === "/" ? "index.html" : normalize(decodeURIComponent(pathname)).replace(/^[\\/]+/, "");
	const file = resolve(join(root, rel));
	if (!file.startsWith(root)) {
		res.writeHead(403).end("forbidden");
		return;
	}
	const wantsGzip = acceptsGzip(req);
	const serve = (body: Buffer, contentType: string, cacheControl?: string): void => {
		const headers: Record<string, string> = { "content-type": contentType };
		if (cacheControl) headers["cache-control"] = cacheControl;
		if (wantsGzip && body.length >= GZIP_MIN_BYTES && compressibleType(contentType)) {
			headers["content-encoding"] = "gzip";
			headers.vary = "accept-encoding";
			headers["content-length"] = String(
				extname(file) === ".html" ? gzipSync(body).length : gzipCached(file, body).length,
			);
		}
		res.writeHead(200, headers);
		if (headers["content-encoding"] === "gzip") {
			res.end(extname(file) === ".html" ? gzipSync(body) : gzipCached(file, body));
			return;
		}
		res.end(body);
	};
	try {
		const body = readFileSync(file);

		serve(
			body,
			CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
			extname(file) === ".html" ? "no-store" : undefined,
		);
		return;
	} catch {}
	try {
		serve(readFileSync(join(root, "index.html")), "text/html; charset=utf-8", "no-store");
	} catch {
		res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
		res.end("renderer build not found (run `npm run build`)");
	}
}

function devFallbackPage(devUrl: string): string {
	return `<!doctype html><meta charset="utf-8"><title>TCode</title>
<body style="font:14px/1.6 system-ui;background:#17171a;color:#e7e7ea;padding:40px">
<h2 style="margin:0 0 8px">TCode 网页访问已就绪（dev 模式）</h2>
<p>未找到构建产物 <code>out/renderer</code>。开发时直接用 Vite 页面即可（它会自动连本桥）：</p>
<p><a style="color:#7c9cff" href="${devUrl}">${devUrl}</a></p>
<p style="color:#9a9aa2">打包版（npm run build）后本地址会直接提供完整界面。</p>
</body>`;
}

export class WebBridgeService {
	private config: { enabled: boolean; port: number; scope: WebAccessScope; token: string };
	private server: Server | null = null;
	private listening = false;
	private deviceAuth: WebDeviceAuth | null = null;
	private readonly deviceSockets = new Map<WebSocket, string>();

	private allowedHosts: Set<string> = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

	constructor(private readonly options: WebBridgeServiceOptions) {
		this.config = { enabled: false, port: options.defaultPort, scope: "local", token: generateToken() };
	}

	async init(): Promise<void> {
		try {
			const parsed = JSON.parse(readFileSync(this.options.configPath, "utf8")) as {
				enabled?: boolean;
				port?: number;
				scope?: WebAccessScope;
				token?: unknown;
			};
			const port = parsed.port;
			const token =
				this.options.deviceAuthToken ?? (typeof parsed.token === "string" && parsed.token.length >= 16 ? parsed.token : generateToken());
			this.config = {
				enabled: parsed.enabled === true,
				port:
					Number.isInteger(port) && (port as number) >= 1024 && (port as number) <= 65535
						? (port as number)
						: this.options.defaultPort,
				scope: parsed.scope === "lan" ? "lan" : parsed.scope === "internet" ? "internet" : "local",
				token,
			};

			if (token !== parsed.token && !this.options.deviceAuthToken) this.save();
		} catch {
			this.config = {
				enabled: false,
				port: this.options.defaultPort,
				scope: "local",
				token: generateToken(),
			};
		}
		if (this.options.deviceAuthToken) {
			this.config.token = this.options.deviceAuthToken;
			this.deviceAuth = new WebDeviceAuth(join(dirname(this.options.configPath), "web-devices.json"), this.config.token, (id) => {
				for (const [ws, device] of this.deviceSockets) if (device === id) {
					this.deviceSockets.delete(ws);
					bridgeClients.delete(ws);
					ws.close(4401, "device revoked");
				}
			});
		}
		if (this.config.enabled) await this.start();
	}

	status(): WebAccessStatus {
		const address = this.config.scope === "lan" ? (this.lanIp() ?? "127.0.0.1") : "127.0.0.1";
		return {
			enabled: this.config.enabled,
			listening: this.listening,
			port: this.listening ? this.port() : this.config.port,
			scope: this.config.scope,
			url: this.listening ? `http://${address}:${this.port()}` : null,
			token: this.deviceAuth ? "" : this.config.token,
		};
	}

	regenerateToken(): WebAccessStatus {
		this.config.token = generateToken();
		this.save();
		for (const client of bridgeClients) {
			try {
				client.close(4401, "token rotated");
			} catch {}
		}
		return this.status();
	}

	async setEnabled(enabled: boolean, port?: number): Promise<WebAccessStatus> {
		if (port !== undefined) {
			if (!Number.isInteger(port) || port < 1024 || port > 65535) {
				throw new Error(`非法端口：${port}（需 1024-65535）`);
			}
			if (port !== this.config.port) {
				const wasListening = this.listening;
				await this.stop();
				this.config.port = port;
				if (wasListening) await this.start();
			}
		}
		if (enabled && !this.listening) {
			await this.start();
		} else if (!enabled && this.listening) {
			await this.stop();
		}
		this.config.enabled = enabled;
		this.save();
		return this.status();
	}

	async setScope(scope: WebAccessScope): Promise<WebAccessStatus> {
		if (scope !== "local" && scope !== "lan" && scope !== "internet")
			throw new Error(`非法监听范围：${scope}`);
		if (scope !== this.config.scope) {
			const wasListening = this.listening;
			await this.stop();
			this.config.scope = scope;
			if (wasListening) await this.start();
			this.save();
		}
		return this.status();
	}

	async stop(): Promise<void> {
		if (!this.server) return;
		for (const client of bridgeClients) {
			try {
				client.terminate();
			} catch {}
		}
		bridgeClients.clear();
		const server = this.server;
		this.server = null;
		this.listening = false;

		server.closeAllConnections();
		await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
	}

	private port(): number {
		if (this.server) {
			const address = this.server.address();
			if (address && typeof address === "object") return address.port;
		}
		return this.config.port;
	}

	private lanIp(): string | null {
		for (const list of Object.values(networkInterfaces())) {
			for (const ni of list ?? []) {
				if (ni && !ni.internal && ni.family === "IPv4") return ni.address;
			}
		}
		return null;
	}

	private cookieAuthorized(req: IncomingMessage): boolean {
		return this.deviceAuth ? !!this.deviceAuth.authenticate(req) : tokenMatches(cookieToken(req.headers.cookie), this.config.token);
	}

	private queryAuthorized(url: URL): boolean {
		return !this.deviceAuth && tokenMatches(url.searchParams.get("token"), this.config.token);
	}

	private originAllowed(origin: string | undefined): boolean {
		if (!origin) return true;
		try {
			return this.allowedHosts.has(new URL(origin).hostname.toLowerCase());
		} catch {
			return false;
		}
	}

	private async start(): Promise<void> {
		if (this.server) return;
		const { rendererDir, devUrl } = this.options;
		const hasBuild = existsSync(join(rendererDir, "index.html"));

		this.allowedHosts = localHosts();

		const server: Server = createServer((req, res) => {
			const url = new URL(req.url ?? "/", "http://127.0.0.1");
			if (this.deviceAuth) {
				const transport = deviceTransport(req, this.allowedHosts);
				if (!transport) { res.writeHead(403, {"cache-control":"no-store"}).end("HTTPS required"); return; }
				if (req.method === "GET" && url.pathname === "/tcode-passkey.js") {
					try { res.writeHead(200,{"content-type":"text/javascript; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}).end(readFileSync(join(rendererDir,"tcode-passkey.js"))); }
					catch { if(!res.headersSent) res.writeHead(404).end(); else res.end(); }
					return;
				}
				if (this.deviceAuth.handle(req,res,url,transport)) return;
				if (req.method === "GET" && (url.pathname === "/" || url.pathname === AUTH_CHECK_PATH)) this.deviceAuth.renew(req,res,transport);
			}
            if (url.pathname.startsWith("/api/push/") && bridgeExtensionHandler) {
                let sameOrigin = false;
                try {
                    sameOrigin = !!req.headers.origin &&
                        new URL(req.headers.origin).host.toLowerCase() === req.headers.host?.toLowerCase();
                } catch {}
                if (!this.cookieAuthorized(req) ||
                    (req.method !== "GET" &&
                     (!sameOrigin || req.headers["x-tcode-push"] !== "1" ||
                      !/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")))) {
                    res.writeHead(403, { "cache-control": "no-store" }).end();
                    return;
                }
                bridgeExtensionHandler(req, res, url);
                return;
            }
			if (req.method === "POST" && url.pathname === "/api/files" && process.env.TCODE_HEADLESS === "1") {
                let sameOrigin = false;
                try {
                    sameOrigin = !!req.headers.origin &&
                        new URL(req.headers.origin).host.toLowerCase() === req.headers.host?.toLowerCase();
                } catch {}
                if (!this.cookieAuthorized(req) || !sameOrigin ||
                    req.headers["x-tcode-upload"] !== "1" ||
                    !/^application\/octet-stream(?:;|$)/i.test(req.headers["content-type"] ?? "")) {
                    res.writeHead(403, { "cache-control": "no-store" }).end();
                    return;
                }
                void handleWebFileUpload(req, res, app.getPath("userData"));
                return;
            }
            if (req.method === "POST" && url.pathname === "/api/project-folders") {
				const headers = {
					"content-type": "application/json; charset=utf-8",
					"cache-control": "no-store",
					"x-content-type-options": "nosniff",
				};
				let sameOrigin = false;
				try {
					sameOrigin = !!req.headers.origin &&
						new URL(req.headers.origin).host.toLowerCase() === req.headers.host?.toLowerCase();
				} catch {}
				if (!this.cookieAuthorized(req) || !sameOrigin ||
					req.headers["x-tcode-folder-action"] !== "create" ||
					!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")) {
					res.writeHead(403, headers).end(JSON.stringify({ error: "無權建立資料夾。" }));
					return;
				}
				void readFolderCreation(req).then(({ parent, name }) => {
					try {
						const path = createProjectFolder(parent, name);
						res.writeHead(201, headers).end(JSON.stringify({ path }));
					} catch (e) {
						const code = (e as NodeJS.ErrnoException).code;
						const conflict = code === "EEXIST";
						res.writeHead(conflict ? 409 : 400, headers).end(JSON.stringify({
							error: conflict ? "已有同名檔案或資料夾。" : "無法建立資料夾。請檢查名稱及寫入權限。",
						}));
					}
				}).catch(() => {
					if (!res.headersSent) res.writeHead(400, headers).end(JSON.stringify({ error: "建立資料夾請求無效。" }));
				});
				return;
			}
			if (req.method !== "GET") {
				res.writeHead(405).end();
				return;
			}

			if (url.pathname === AUTH_CHECK_PATH) {
				const headers: Record<string, string> = { "cache-control": "no-store" };
				const origin = req.headers.origin;
				if (origin && this.originAllowed(origin)) {
					headers["access-control-allow-origin"] = origin;
					headers["access-control-allow-credentials"] = "true";
					headers.vary = "Origin";
				}
				res.writeHead(this.cookieAuthorized(req) || this.queryAuthorized(url) ? 204 : 401, headers);
				res.end();
				return;
			}

			if (!this.cookieAuthorized(req)) {
				if (this.deviceAuth && !url.pathname.startsWith("/api/")) {
					res.writeHead(303, { location: "/login", "cache-control":"no-store", "referrer-policy":"no-referrer" }).end(); return;
				}
				if (this.queryAuthorized(url)) {
					url.searchParams.delete("token");
					const search = url.searchParams.toString();
					res.writeHead(302, {
						location: `${url.pathname}${search ? `?${search}` : ""}`,
						"set-cookie": authCookieHeader(this.config.token),
						"cache-control": "no-store",
					});
					res.end();
					return;
				}
				res.writeHead(403, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
				res.end(AUTH_DENIED_TEXT);
				return;
			}
            if (url.pathname === "/api/artifact") {
                const sessionId = url.searchParams.get("session") ?? "";
                const target = url.searchParams.get("path") ?? "";
                void (async () => {
                    try {
                        const sessions = await invokeRegistry.get(IpcChannels.listAllSessions)?.(undefined) as SessionMeta[] | undefined;
                        const session = sessions?.find(s => s.sessionId === sessionId);
                        if (!session || !target) throw new Error("Unknown session");
                        await sendWebArtifact(res, session.cwd, sessionId, target, url.searchParams.get("preview") === "1", url.searchParams.get("thumb") === "1", url.searchParams.get("meta") === "1", join(app.getPath("userData"), "uploads"), req.headers.range);
                    } catch {
                        if (!res.headersSent) res.writeHead(404, { "cache-control": "no-store" }).end("File unavailable");
                    }
                })();
                return;
            }
			if (url.pathname === "/api/project-folders") {
				const headers = {
					"content-type": "application/json; charset=utf-8",
					"cache-control": "no-store",
					"x-content-type-options": "nosniff",
				};
				try {
					const data = browseProjectFolders(url.searchParams.get("path") ?? undefined);
					res.writeHead(200, headers).end(JSON.stringify(data));
				} catch {
					res.writeHead(400, headers).end(JSON.stringify({ error: "無法開啟資料夾。請確認路徑存在及具備存取權限。" }));
				}
				return;
			}
			if (!hasBuild) {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
				res.end(devFallbackPage(devUrl));
				return;
			}
			handleStatic(req, res, rendererDir, url.pathname);
		});
		const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
		server.on("upgrade", (req, socket, head) => {
			const url = new URL(req.url ?? "/", "http://127.0.0.1");
			if (url.pathname !== WS_PATH || !this.originAllowed(req.headers.origin)) {
				socket.write("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
				socket.destroy();
				return;
			}

			const device = this.deviceAuth?.authenticate(req);
			const transport = this.deviceAuth ? deviceTransport(req,this.allowedHosts) : null;
			if (this.deviceAuth ? (!device || !transport || (!!req.headers.origin && req.headers.origin!==transport.origin)) : (!this.cookieAuthorized(req) && !this.queryAuthorized(url))) {
				socket.write("HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
				socket.destroy();
				return;
			}
			wss.handleUpgrade(req, socket, head, (ws) => {
				if (device) this.deviceSockets.set(ws,device.id);
				wss.emit("connection", ws);
			});
		});
		wss.on("connection", (ws) => {
			bridgeClients.add(ws);
			let lastPongAt = Date.now();
			const heartbeat = setInterval(() => {
				try {
					ws.send('{"kind":"ping"}');
					ws.ping();
				} catch {}
			}, HEARTBEAT_MS);
			const janitor = setInterval(() => {
				if (Date.now() - lastPongAt > LOST_AFTER_MS) ws.terminate();
			}, HEARTBEAT_MS);
			ws.on("pong", () => {
				lastPongAt = Date.now();
				const id = this.deviceSockets.get(ws); if (id) this.deviceAuth?.touch(id);
			});
			ws.on("message", (data) => {
				if (this.deviceAuth && !this.deviceAuth.active(this.deviceSockets.get(ws) ?? "")) { ws.close(4401, "device revoked"); return; }
				void handleWsMessage(ws, data).catch((error) => {
					console.warn("[web-bridge] message handling failed", String(error));
				});
			});
			ws.on("close", () => {
				clearInterval(heartbeat);
				clearInterval(janitor);
				bridgeClients.delete(ws);
				this.deviceSockets.delete(ws);
				releaseBridgeSession(ws);
			});
			ws.on("error", () => {});
		});

		await new Promise<void>((resolvePromise, reject) => {
			let attempts = 0;
			const attempt = (): void => {
				server.once("listening", () => resolvePromise());
				server.once("error", (error: NodeJS.ErrnoException) => {
					server.removeAllListeners("listening");
					if (error.code === "EADDRINUSE") {
						if (attempts < 5) {
							attempts += 1;
							setTimeout(attempt, 3000);
							return;
						}
						console.warn(`[web-bridge] 端口 ${this.config.port} 已被占用，网页访问未监听`);

						resolvePromise();
						return;
					}
					reject(error);
				});
				server.listen(this.config.port, this.config.scope === "lan" ? "0.0.0.0" : "127.0.0.1");
			};
			attempt();
		});
		if (server.listening) {
			this.server = server;
			this.listening = true;
		} else {
			server.close();
		}
	}

	private save(): void {
		// Headless config is protected and owned by the server operator.
		if (this.options.deviceAuthToken) return;
		try {
			writeFileSync(this.options.configPath, JSON.stringify(this.config, null, 2), "utf8");
		} catch (error) {
			console.error("[web-bridge] 配置写入失败", error);
		}
	}
}

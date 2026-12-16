// Real, isolated Headless Worker restart and interruption against a fake provider.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const require = createRequire(import.meta.url);
const WebSocket = require("ws");
const root = mkdtempSync(join(tmpdir(), "tcode-pi-recovery-"));
const agent = join(root, "agent");
const home = join(root, "home");
const serverPath = process.env.TCODE_RECOVERY_SERVER || fileURLToPath(new URL("../dist/server.mjs", import.meta.url));
const cwd = join(root, "project");
mkdirSync(agent); mkdirSync(cwd); mkdirSync(home);
const token = randomBytes(24).toString("hex");
let mode = 429, calls = 0, child, client, output = "";
const mock = createServer((req, res) => {
	req.resume(); calls++;
	if (mode === 0) {
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.flushHeaders(); return;
	}
	res.writeHead(mode, { "content-type": "application/json" });
	res.end(JSON.stringify({ error: { message: mode === 429 ? "Rate limit reached" : "Invalid API key", type: mode === 429 ? "rate_limit_error" : "invalid_request_error" } }));
});
mock.listen(0, "127.0.0.1"); await once(mock, "listening");
writeFileSync(join(agent, "models.json"), JSON.stringify({ providers: { recovery: {
	name: "Recovery fixture", baseUrl: `http://127.0.0.1:${mock.address().port}/v1`,
	api: "openai-completions", models: [{ id: "fixture" }],
} } }));
writeFileSync(join(agent, "auth.json"), JSON.stringify({ recovery: { type: "api_key", key: "fixture-not-real" } }));
writeFileSync(join(agent, "settings.json"), JSON.stringify({ retry: { enabled: true, maxRetries: 3, baseDelayMs: 8000 } }));
const reserve = createServer(); reserve.listen(0, "127.0.0.1"); await once(reserve, "listening");
const port = reserve.address().port; await new Promise((r) => reserve.close(r));
const base = `http://127.0.0.1:${port}`;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 15000) {
	const until = Date.now() + timeout;
	while (Date.now() < until) {
		if (await fn()) return;
		await delay(50);
	}
	throw new Error(`Timed out: ${label}`);
}
async function start() {
	output = "";
	child = spawn(process.execPath, [serverPath], {
		env: { ...process.env, HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: agent,
			TCODE_DATA_DIR: join(root, "data"), TCODE_SCOPE: "local", TCODE_PORT: String(port), TCODE_TOKEN: token },
		stdio: ["ignore", "pipe", "pipe"],
	});
	child.stdout.on("data", (v) => output += v);
	child.stderr.on("data", (v) => output += v);
	await waitFor(async () => {
		if (child.exitCode !== null) throw new Error("Worker exited: " + output);
		try { return (await fetch(base+"/api/auth-check")).status === 401; }
		catch { return false; }
	}, "worker ready");
	const events = [];
	const pending = new Map();
	let id = 0;
	const probe=await fetch(base+"/",{redirect:"manual"});
	if(probe.status===303){
		const login=await fetch(base+"/login",{method:"POST",redirect:"manual",headers:{origin:base,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token})});
		if(login.status!==303)throw Error("Recovery smoke login failed");
		client=new WebSocket(base.replace("http","ws")+"/api/ws",{headers:{cookie:login.headers.get("set-cookie")?.split(";")[0]}});
	}else client = new WebSocket(base.replace("http", "ws") + "/api/ws?token=" + token);
	client.on("message", (data) => {
		const m = JSON.parse(String(data));
		if (m.kind === "event") events.push(m);
		if (m.kind === "result") pending.get(m.id)?.(m);
	});
	await once(client, "open");
	client.send(JSON.stringify({ kind: "hello", session: "recovery-smoke" }));
	function call(channel, args) {
		return new Promise((resolve, reject) => {
			const n = ++id;
			const timer = setTimeout(() => { pending.delete(n); reject(new Error(channel + " timeout")); }, 20000);
			pending.set(n, (m) => {
				clearTimeout(timer); pending.delete(n);
				if (m.ok) resolve(m.result); else reject(new Error(channel + ": " + m.error?.message));
			});
			client.send(JSON.stringify({ kind: "invoke", id: n, channel, args }));
		});
	}
	return { events, call };
}
async function stop(signal) {
	if (client) { client.terminate(); client = null; }
	if (child && child.exitCode === null && child.signalCode === null) {
		const ended = once(child, "exit"); child.kill(signal); await ended;
	}
	child = null;
}
try {
	let { call, events } = await start();
	const skillName = "recovery-smoke-skill";
	await call("settings:createUserSkill", { name: skillName, description: "Local fixture", content: "# Fixture" });
	assert.ok((await call("session:getLoadedResourcesForCwd", { cwd })).skills.some((s) => s.name === skillName));
	await call("settings:setSkillModelInvocationDisabled", { name: skillName, disabled: true });
	assert.ok((await call("settings:getSkillPrefs")).modelInvocationDisabled.includes(skillName));
	console.log("PASS  global skills without an active Session");
	const meta = await call("session:create", { options: { cwd, provider: "recovery", modelId: "fixture" } });
	const sessionId = meta.sessionId;
	await call("session:setName", { sessionId, name: "Recovery smoke fixture" });
	await call("permission:setMode", { sessionId, mode: "viewOnly" });
	await call("uiState:save", { state: { sessionPermissionModes: { [sessionId]: "fullAccess" } } });
	assert.equal(await call("permission:getMode", { sessionId }), "viewOnly");
	await call("session:prompt", { sessionId, text: "recovery sentinel" });
	await waitFor(async () => (await call("session:activeRuntime")).some((r) => r.sessionId === sessionId && r.retrying), "native retry backoff");
	const beforeCrash = calls;
	await stop("SIGKILL");
	({ call, events } = await start());
	assert.equal((await call("session:activeRuntime")).length, 0);
	await waitFor(() => events.some((e) => e.channel === "session:runtimeSnapshot" && e.payload.length === 0), "reconnect snapshot");
	assert.ok((await call("session:listAll")).some((s) => s.sessionId === sessionId));
	const history = await call("session:getMessages", { sessionId });
	assert.ok(history.some((m) => m.role === "user" && m.text.includes("recovery sentinel")));
	assert.equal(await call("permission:getMode", { sessionId }), "viewOnly");
	const runtime = (await call("session:activeRuntime")).find((r) => r.sessionId === sessionId);
	assert.ok(runtime && !runtime.busy && !runtime.retrying);
	assert.deepEqual(runtime.pendingPermissions, []);
	assert.deepEqual(runtime.pendingDialogs, []);
	await delay(300);
	assert.equal(calls, beforeCrash, "crashed prompt must not replay");
	console.log("PASS  SIGKILL -> same Session, history, viewOnly; no replay");
	await call("session:prompt", { sessionId, text: "abort sentinel" });
	await waitFor(async () => (await call("session:activeRuntime")).some((r) => r.sessionId === sessionId && r.retrying), "second retry backoff");
	const beforeAbort = calls;
	await call("session:abort", { sessionId });
	await waitFor(async () => (await call("session:activeRuntime")).some((r) => r.sessionId === sessionId && !r.busy && !r.retrying), "abort settled");
	await delay(400);
	assert.equal(calls, beforeAbort);
	assert.equal(await call("permission:getMode", { sessionId }), "viewOnly");
	console.log("PASS  abort during backoff");
	mode = 401;
	await call("session:prompt", { sessionId, text: "after abort sentinel" });
	await waitFor(async () => (await call("session:activeRuntime")).some((r) => r.sessionId === sessionId && !r.busy), "post-abort prompt settled");
	assert.ok((await call("session:getMessages", { sessionId })).some((m) => m.role === "user" && m.text.includes("after abort sentinel")));
	console.log("PASS  same Session reusable after abort");
	mode = 0;
	const beforeHang = calls;
	await call("session:prompt", { sessionId, text: "stalled stream sentinel" });
	await waitFor(() => calls > beforeHang, "stalled provider request");
	assert.ok((await call("session:activeRuntime")).some((r) => r.sessionId === sessionId && r.busy));
	await call("session:abort", { sessionId });
	await waitFor(async () => (await call("session:activeRuntime")).some((r) => r.sessionId === sessionId && !r.busy), "stalled stream aborted");
	assert.equal(await call("permission:getMode", { sessionId }), "viewOnly");
	console.log("PASS  stalled SSE stream cancelled");
} catch (error) {
	console.error(output.slice(-12000));
	throw error;
} finally {
	await stop("SIGTERM");
	mock.closeAllConnections(); await new Promise((r) => mock.close(r));
	rmSync(root, { recursive: true, force: true });
}

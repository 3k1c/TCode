import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { PiBackend } from "../src/pi-backend";
import type { SessionRegistry } from "../src/session/registry";
import { BUILTIN_SLASH_COMMANDS } from "../src/slash-commands";

function fixture(isStreaming = false) {
	const backend = new PiBackend({ projectTrust: false, permissionGates: false });
	const registry = (backend as unknown as { registry: SessionRegistry }).registry;
	const reload = vi.fn(async () => {});
	const prompt = vi.fn(async () => {});
	const session = { sessionId: "s1", isIdle: !isStreaming, isStreaming, reload, prompt };
	registry.add({ session: session as unknown as AgentSession, unsubscribe: () => {}, cwd: "/tmp" });
	return { backend, session, reload, prompt, registry };
}
describe("native slash reload", () => {
	it("advertises reload and dispatches it without a model prompt or new session", async () => {
		expect(BUILTIN_SLASH_COMMANDS).toContainEqual(expect.objectContaining({ name: "reload", supported: true }));
		const { backend, reload, prompt, registry, session } = fixture();
		await backend.reloadSession("s1");
		await backend.prompt("s1", "/reload");
		expect(reload).toHaveBeenCalledTimes(2);
		expect(prompt).not.toHaveBeenCalled();
		expect(registry.get("s1")?.session).toBe(session);
	});
	it("rejects busy sessions and concurrent reloads", async () => {
		const busy = fixture(true);
		await expect(busy.backend.reloadSession("s1")).rejects.toThrow("current task");
		expect(busy.reload).not.toHaveBeenCalled();
		const { backend, reload } = fixture();
		let release!: () => void;
		reload.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
		const first = backend.reloadSession("s1");
		await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
		await expect(backend.reloadSession("s1")).rejects.toThrow("current task");
		await expect(backend.prompt("s1", "hello")).rejects.toThrow("reloading");
		release();
		await first;
		await backend.reloadSession("s1");
		expect(reload).toHaveBeenCalledTimes(2);
	});
});

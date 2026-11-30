import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { PiBackend } from "../src/pi-backend";
import { PermissionGate } from "../src/permissions/gate";
import { ExtensionDialogHost } from "../src/session/extension-dialog-host";
import type { SessionRegistry } from "../src/session/registry";

const root = mkdtempSync(join(tmpdir(), "pi-abort-recovery-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.useRealTimers());

function setup(abort: () => Promise<void>, streaming = true) {
  const backend = new PiBackend({ projectTrust: false, permissionGates: false });
  const registry = (backend as unknown as { registry: SessionRegistry }).registry;
  const sessionId = "stuck";
  const file = join(root, "stuck.jsonl");
  writeFileSync(file, '{"type":"session"}\n');
  const session = {
    sessionId,
    isStreaming: streaming,
    abort: vi.fn(abort),
    sessionManager: { getSessionFile: () => file },
  };
  const gate = new PermissionGate(() => {});
  gate.bindSession(sessionId);
  const dialogs = new ExtensionDialogHost({ onRequest: () => {}, onResolved: () => {} });
  dialogs.bind(sessionId);
  const entry = {
    session: session as unknown as AgentSession,
    unsubscribe: vi.fn(),
    cwd: root,
    gate,
    dialogs,
    modeRef: { current: "default" },
  };
  registry.add(entry as never);
  const dispose = vi.spyOn(backend as never, "disposeSession" as never).mockImplementation(async () => {
    registry.delete(sessionId);
  });
  const open = vi.spyOn(backend, "openSession").mockResolvedValue({ sessionId } as never);
  const emit = vi.spyOn(backend as never, "emitEvent" as never).mockImplementation(() => {});
  return { backend, registry, session, dispose, open, emit, gate, dialogs };
}

describe("PiBackend abort recovery", () => {
  it("preserves the Pi session if abort hangs instead of invalidating its extensions", async () => {
    vi.useFakeTimers();
    const { backend, registry, session, dispose, open, emit } = setup(() => new Promise<void>(() => {}));
    const promise = backend.abort("stuck");
    const result = expect(promise).rejects.toThrow("session retained for recovery");
    await vi.advanceTimersByTimeAsync(15_100);
    await result;
    expect(session.abort).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
    expect(registry.has("stuck")).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it("aborts an approval and dialog without reopening the Session", async () => {
    let finish!: () => void;
    const { backend, gate, dialogs, registry } = setup(() => new Promise<void>((resolve) => { finish = resolve; }));
    const permission = gate.confirm("write", "allow?");
    const dialog = dialogs.ask("confirm", { title: "continue?" });
    expect(backend.listActiveSessionRuntime()[0].pendingPermissions).toHaveLength(1);
    expect(backend.listActiveSessionRuntime()[0].pendingDialogs).toHaveLength(1);
    const abort = backend.abort("stuck");
    await expect(permission).resolves.toBe(false);
    await expect(dialog).resolves.toBe(false);
    expect(backend.listActiveSessionRuntime()[0].stopping).toBe(true);
    finish();
    await abort;
    expect(registry.has("stuck")).toBe(true);
    expect(gate.listPending()).toEqual([]);
    expect(dialogs.listPending()).toEqual([]);
  });

  it("leaves a normally-aborted session intact", async () => {
    const { backend, session, dispose, open } = setup(async () => { session.isStreaming = false; });
    await backend.abort("stuck");
    expect(session.abort).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});

/** The backend (Pi) is the authority on whether a session is still running. */
import { isRuntimeBusy, type SessionRuntimeSnapshot } from "@tcode/shared";
export type RuntimeSession = SessionRuntimeSnapshot;

export interface LocalRunState {
	agentActive: boolean;
	phase: string;
}

export type RuntimeReconcileAction = "restore-active" | "reload-idle" | "none";

export function runtimeReconcileAction(
	sessionId: string,
	local: LocalRunState | null | undefined,
	runtime: readonly RuntimeSession[],
): RuntimeReconcileAction {
	if (!local) return "none";
	const backendRunning = runtime.some(
		(entry) => entry.sessionId === sessionId && isRuntimeBusy(entry),
	);
	const localRunning = local.agentActive || local.phase === "streaming" || local.phase === "awaiting_permission";
	if (backendRunning === localRunning) return "none";
	return backendRunning ? "restore-active" : "reload-idle";
}

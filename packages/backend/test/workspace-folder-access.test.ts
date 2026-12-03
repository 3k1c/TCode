import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPermissionEvaluator } from "../src/permissions/evaluator";
import { addWorkspaceRoot, removeWorkspaceRoot, validateWorkspaceDirectory } from "../src/project/workspace-store";

describe("extra workspace permissions", () => {
	it("takes effect immediately and remains scoped to the selected project", async () => {
		const root = mkdtempSync(join(process.cwd(), ".workspace-access-"));
		try {
			const agent = join(root, "agent");
			const a = join(root, "a");
			const b = join(root, "b");
			const extra = join(root, "extra");
			for (const dir of [agent, a, b, extra]) mkdirSync(dir);
			const file = join(extra, "test.txt");
			writeFileSync(file, "test");
			const evA = createPermissionEvaluator(agent, { projectRoot: a });
			const evB = createPermissionEvaluator(agent, { projectRoot: b });
			const request = { toolName: "read", input: { path: file } };
			await expect(evA.evaluate(request)).resolves.toMatchObject({ verdict: "block" });
			addWorkspaceRoot(agent, a, validateWorkspaceDirectory(extra));
			await expect(evA.evaluate(request)).resolves.toEqual({ verdict: "allow" });
			await expect(evA.evaluate({ toolName: "write", input: { path: file } })).resolves.toEqual({ verdict: "allow" });
			await expect(evB.evaluate(request)).resolves.toMatchObject({ verdict: "block" });
			removeWorkspaceRoot(agent, a, extra);
			await expect(evA.evaluate(request)).resolves.toMatchObject({ verdict: "block" });
		} finally { rmSync(root, { recursive: true, force: true }); }
	});
});

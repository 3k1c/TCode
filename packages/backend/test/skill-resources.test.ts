import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { createPermissionEvaluator } from "../src/permissions/evaluator";
import { ProjectResourceLoader } from "../src/project/trust-loader";

describe("global prompt and read-only skill resources", () => {
	it("composes the discovered append prompt with TCode rules and exposes loaded skills", async () => {
		const root = mkdtempSync(join(process.cwd(), ".skill-resources-"));
		const before = process.env.PI_CODING_AGENT_DIR;
		try {
			const agentDir = join(root, "agent");
			const cwd = join(root, "project");
			const dir = join(agentDir, "skills", "media");
			const manifest = join(dir, "SKILL.md");
			const reference = join(dir, "references", "workflow.json");
			const standalone = join(agentDir, "skills", "standalone.md");
			const privateFile = join(agentDir, "private.txt");
			const unrelated = join(agentDir, "skills", "unloaded.txt");
			mkdirSync(join(dir, "references"), { recursive: true });
			mkdirSync(cwd);
			writeFileSync(manifest, "---\nname: media\ndescription: Generate media\n---\n");
			writeFileSync(standalone, "---\nname: standalone\ndescription: Standalone skill\n---\n");
			writeFileSync(reference, "{}");
			writeFileSync(privateFile, "private");
			writeFileSync(unrelated, "not a skill");
			symlinkSync(agentDir, join(dir, "escape"), "junction");
			writeFileSync(join(agentDir, "APPEND_SYSTEM.md"), "User result-oriented instructions");
			process.env.PI_CODING_AGENT_DIR = agentDir;
			let evaluator: ReturnType<typeof createPermissionEvaluator> | undefined;
			const loader = new ProjectResourceLoader({
				trustStore: new ProjectTrustStore(agentDir),
				ask: async () => undefined,
				canAsk: () => false,
				projectTrust: false,
				desktopIntegration: {
					appendSystemPrompt: () => ["TCode instructions"],
					additionalSkillPaths: [],
				},
				buildExtensions: (projectRoot, _confirm, _mode, getSkillFiles) => {
					evaluator = createPermissionEvaluator(agentDir, { projectRoot, getSkillFiles });
					return [];
				},
			});
			const { resourceLoader } = await loader.load(cwd);
			expect(resourceLoader.getAppendSystemPrompt()).toEqual([
				"TCode instructions",
				"User result-oriented instructions",
			]);
			expect(resourceLoader.getSkills().skills.map((s) => s.name)).toEqual(
				expect.arrayContaining(["media", "standalone"]),
			);
			const call = (toolName: string, path: string) => evaluator!.evaluate({ toolName, input: { path }, cwd });
			for (const path of [manifest, reference, standalone]) {
				await expect(call("read", path)).resolves.toEqual({ verdict: "allow" });
			}
			for (const path of [privateFile, unrelated, join(dir, "escape", "private.txt")]) {
				await expect(call("read", path)).resolves.toMatchObject({ verdict: "block" });
			}
			for (const tool of ["write", "edit", "ls", "show_image"]) {
				await expect(call(tool, reference)).resolves.toMatchObject({ verdict: "block" });
			}
			writeFileSync(join(agentDir, "permissions.json"), JSON.stringify({ rules: { read: "deny" } }));
			await expect(call("read", reference)).resolves.toMatchObject({ verdict: "block" });
			writeFileSync(join(agentDir, "APPEND_SYSTEM.md"), "Updated user instructions");
			const added = join(agentDir, "skills", "new.md");
			writeFileSync(added, "---\nname: new\ndescription: New skill\n---\n");
			writeFileSync(join(agentDir, "permissions.json"), "{}");
			await expect(call("read", added)).resolves.toMatchObject({ verdict: "block" });
			await resourceLoader.reload();
			await expect(call("read", added)).resolves.toEqual({ verdict: "allow" });
			expect(resourceLoader.getAppendSystemPrompt()).toEqual(["TCode instructions", "Updated user instructions"]);
		} finally {
			if (before === undefined) delete process.env.PI_CODING_AGENT_DIR;
			else process.env.PI_CODING_AGENT_DIR = before;
			rmSync(root, { recursive: true, force: true });
		}
	});
});

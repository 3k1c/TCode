import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ensureBuiltinSkills, readSeededSkillBody, TCODE_RULES_SKILL } from "./builtin-skills";

describe("built-in assistant communication policy", () => {
	it("seeds a result-oriented policy without contradictory mandatory narration", () => {
		const dir = mkdtempSync(join(tmpdir(), "tcode-builtin-prompt-"));
		const previous = process.env.PI_CODING_AGENT_DIR;
		try {
			process.env.PI_CODING_AGENT_DIR = dir;
			ensureBuiltinSkills();
			const text = readSeededSkillBody(TCODE_RULES_SKILL);
			expect(text).toContain("该轮只发工具调用");
			expect(text).toContain("所有必要操作完成后才交付结果");
			expect(text).toContain("重大风险、无法继续的障碍");
			expect(text).not.toContain("多步任务需让用户跟上进度");
			expect(text).not.toContain("禁止只在结束时才总结");
		} finally {
			if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
			else process.env.PI_CODING_AGENT_DIR = previous;
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

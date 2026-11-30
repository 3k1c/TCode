import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({ app: { getPath: () => env.dir } }));

import { loadSessionPermissionMode, saveSessionPermissionMode, loadUiState, saveUiState } from "./ui-state";

let root = "";
const file = () => join(root, "ui-state.json");

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "tcode-ui-state-"));
	mkdirSync(root, { recursive: true });
	env.dir = root;
});

afterAll(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("lastCwd 白名单", () => {
	it("文件缺失时返回 null（不阻塞启动）", async () => {
		expect(await loadUiState()).toBeNull();
	});

	it("写入后读回：非空字符串收下", async () => {
		await saveUiState({ lastCwd: "/work/alpha" });
		expect((await loadUiState())?.lastCwd).toBe("/work/alpha");
	});

	it("脏值/旧文件一律落成 null（空串、非字符串、缺字段）", async () => {
		for (const raw of ['{"lastCwd":""}', '{"lastCwd":123}', '{"lastCwd":null}', "{}"]) {
			writeFileSync(file(), raw);
			expect((await loadUiState())?.lastCwd, raw).toBeNull();
		}
	});

	it("保存时保留其它字段（补丁浅合并）", async () => {
		await saveUiState({ pinnedSessions: ["s1"] });
		await saveUiState({ lastCwd: "/work/beta" });
		const state = await loadUiState();
		expect(state?.lastCwd).toBe("/work/beta");
		expect(state?.pinnedSessions).toEqual(["s1"]);
		expect(existsSync(file())).toBe(true);
	});
});

describe("expandedGroupsTouched 迁移与读写（空数组不再兼任「未操作」）", () => {
	it("缺字段 + 非空记录 → 推断为 true（旧版非空记录仍是「完全以用户选择为准」）", async () => {
		writeFileSync(file(), JSON.stringify({ expandedGroups: ["/work/alpha"] }));
		const state = await loadUiState();
		expect(state?.expandedGroupsTouched).toBe(true);
		expect(state?.expandedGroups).toEqual(["/work/alpha"]);
	});

	it("缺字段 + 空/非法记录 → false（旧版无法区分，只能继续按未操作处理）", async () => {
		for (const raw of [
			'{"expandedGroups":[]}',
			"{}",
			'{"expandedGroups":"x"}',
			'{"expandedGroups":[1,""]}',
		]) {
			writeFileSync(file(), raw);
			expect((await loadUiState())?.expandedGroupsTouched, raw).toBe(false);
		}
	});

	it("显式布尔值优先（含显式 false 配空数组、显式 true 配非空记录）", async () => {
		writeFileSync(file(), JSON.stringify({ expandedGroups: [], expandedGroupsTouched: true }));
		expect((await loadUiState())?.expandedGroupsTouched).toBe(true);

		writeFileSync(file(), JSON.stringify({ expandedGroups: ["/work/alpha"], expandedGroupsTouched: false }));
		expect((await loadUiState())?.expandedGroupsTouched).toBe(false);

		writeFileSync(file(), JSON.stringify({ expandedGroups: ["/work/alpha"], expandedGroupsTouched: "yes" }));
		expect((await loadUiState())?.expandedGroupsTouched).toBe(true);
	});

	it("保存补丁：显式空数组 + touched=true 能原样写盘读回（全部折叠可持久化）", async () => {
		const patch = { expandedGroups: [] as string[], expandedGroupsTouched: true };
		await saveUiState(patch);
		await saveUiState({ pinnedSessions: ["s1"] });
		const state = await loadUiState();
		expect(state?.expandedGroupsTouched).toBe(true);
		expect(state?.expandedGroups).toEqual([]);
		expect(state?.pinnedSessions).toEqual(["s1"]);
	});
});

describe("sessionWorkspace 白名单（临时会话工作区）", () => {
	it("默认：工作区空 + 两个显示入口都关（旧文件无这些字段）", async () => {
		writeFileSync(file(), "{}");
		const state = await loadUiState();
		expect(state?.sessionWorkspace).toEqual({ files: [], activeFile: null });
		expect(state?.sessionRailEnabled).toBe(false);
		expect(state?.barSessionsVisible).toBe(false);
	});

	it("清洗 files：trim、去空、去重保序；activeFile 必须 ∈ files（否则 null）", async () => {
		writeFileSync(
			file(),
			JSON.stringify({
				barSessionsVisible: true,
				sessionWorkspace: {
					files: [" /a.jsonl ", "", "/a.jsonl", 7, null, "/b.jsonl"],
					activeFile: "/b.jsonl",
				},
			}),
		);
		const state = await loadUiState();
		expect(state?.sessionWorkspace).toEqual({ files: ["/a.jsonl", "/b.jsonl"], activeFile: "/b.jsonl" });

		writeFileSync(
			file(),
			JSON.stringify({
				barSessionsVisible: true,
				sessionWorkspace: { files: ["/a.jsonl"], activeFile: "/gone.jsonl" },
			}),
		);
		expect((await loadUiState())?.sessionWorkspace).toEqual({ files: ["/a.jsonl"], activeFile: null });
	});

	it("脏快照（非对象/非数组/字符串元素）一律落成空，不炸启动", async () => {
		for (const raw of [
			'{"sessionWorkspace":"x"}',
			'{"sessionWorkspace":[]}',
			'{"sessionWorkspace":{"files":"x","activeFile":3}}',
			'{"sessionWorkspace":null}',
		]) {
			writeFileSync(file(), raw);
			expect((await loadUiState())?.sessionWorkspace, raw).toEqual({ files: [], activeFile: null });
		}
	});

	it("两个显示入口都关掉时强制清空（即使文件里留着上次的快照）", async () => {
		writeFileSync(
			file(),
			JSON.stringify({
				barSessionsVisible: false,
				sessionRailEnabled: false,
				sessionWorkspace: { files: ["/a.jsonl"], activeFile: "/a.jsonl" },
			}),
		);
		expect((await loadUiState())?.sessionWorkspace).toEqual({ files: [], activeFile: null });
	});

	it("旧用户 barSessionsVisible:false 且缺 rail 字段 → 保持关 + 工作区空", async () => {
		writeFileSync(
			file(),
			JSON.stringify({
				barSessionsVisible: false,
				sessionWorkspace: { files: ["/a.jsonl"], activeFile: "/a.jsonl" },
			}),
		);
		const state = await loadUiState();
		expect(state?.barSessionsVisible).toBe(false);
		expect(state?.sessionRailEnabled).toBe(false);
		expect(state?.sessionWorkspace).toEqual({ files: [], activeFile: null });
	});

	it("只关一处不清空（轨道单开时成员保留）", async () => {
		writeFileSync(
			file(),
			JSON.stringify({
				barSessionsVisible: false,
				sessionRailEnabled: true,
				sessionWorkspace: { files: ["/a.jsonl", "/b.jsonl"], activeFile: "/a.jsonl" },
			}),
		);
		expect((await loadUiState())?.sessionWorkspace).toEqual({
			files: ["/a.jsonl", "/b.jsonl"],
			activeFile: "/a.jsonl",
		});
	});

	it("升级不迁移：旧的 pinnedSessions 不会变成工作区成员（置顶仍是独立的长期标记）", async () => {
		writeFileSync(file(), JSON.stringify({ pinnedSessions: ["s1", "s2"], barSessionsVisible: true }));
		const state = await loadUiState();
		expect(state?.pinnedSessions).toEqual(["s1", "s2"]);
		expect(state?.sessionWorkspace).toEqual({ files: [], activeFile: null });
		expect(state?.sessionRailEnabled).toBe(false);
	});

	it("同一次保存补丁可同时改开关与快照（读回一致）", async () => {
		await saveUiState({
			sessionRailEnabled: true,
			sessionWorkspace: { files: ["/a.jsonl", "/b.jsonl"], activeFile: "/b.jsonl" },
		});
		const state = await loadUiState();
		expect(state?.sessionRailEnabled).toBe(true);
		expect(state?.sessionWorkspace).toEqual({ files: ["/a.jsonl", "/b.jsonl"], activeFile: "/b.jsonl" });
	});
});

describe("sessionPermissionModes 白名单（D7：按会话记住权限模式）", () => {
	it("保留合法权限，非法显式模式降为 viewOnly", async () => {
		writeFileSync(
			file(),
			JSON.stringify({
				sessionPermissionModes: { a: "fullAccess", b: "default", c: "root", d: 3, e: "viewOnly", "": "fullAccess" },
			}),
		);
		expect((await loadUiState())?.sessionPermissionModes).toEqual({ a: "fullAccess", c: "viewOnly", d: "viewOnly", e: "viewOnly" });
	});

	it("非对象（数组/字符串/数字/null）一律落成 {}，不炸启动", async () => {
		for (const raw of [
			'{"sessionPermissionModes":[]}',
			'{"sessionPermissionModes":"x"}',
			'{"sessionPermissionModes":7}',
			'{"sessionPermissionModes":null}',
			"{}",
		]) {
			writeFileSync(file(), raw);
			expect((await loadUiState())?.sessionPermissionModes).toEqual({});
		}
	});

	it("写入后读回：非默认档位保留", async () => {
		await saveUiState({ sessionPermissionModes: { s1: "fullAccess" } });
		expect((await loadUiState())?.sessionPermissionModes).toEqual({ s1: "fullAccess" });
	});
});

describe("authoritative per-session permissions", () => {
	it("persists independent policies and fails closed on corrupt state", async () => {
		expect(await loadSessionPermissionMode("a")).toBe("default");
		await Promise.all([saveSessionPermissionMode("a", "viewOnly"), saveSessionPermissionMode("b", "fullAccess")]);
		expect(await loadSessionPermissionMode("a")).toBe("viewOnly");
		expect(await loadSessionPermissionMode("b")).toBe("fullAccess");
		await saveSessionPermissionMode("b", "default");
		expect(await loadSessionPermissionMode("b")).toBe("default");
		writeFileSync(file(), JSON.stringify({ sessionPermissionModes: { a: "invalid" } }));
		await saveUiState({ theme: "dark" });
		expect(await loadSessionPermissionMode("a")).toBe("viewOnly");
		writeFileSync(file(), JSON.stringify({ sessionPermissionModes: [] }));
		await expect(saveUiState({ theme: "light" })).rejects.toThrow();
		expect(await loadSessionPermissionMode("a")).toBe("viewOnly");
		writeFileSync(file(), "{bad");
		expect(await loadSessionPermissionMode("a")).toBe("viewOnly");
		await expect(saveSessionPermissionMode("a", "fullAccess")).rejects.toThrow();
	});
});

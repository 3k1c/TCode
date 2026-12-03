import {
	buildChatRows,
	type ChatRow,
	emptyTranscript,
	isAgentWorking,
	type StreamingState,
	type TurnChanges,
	type UIMessage,
	type UIToolCall,
} from "@tcode/shared";
import { describe, expect, it } from "vitest";

function tool(name: string, state: UIToolCall["state"] = "done", blockIndex?: number): UIToolCall {
	return { key: `k-${name}-${blockIndex ?? 0}`, id: "", name, args: "", output: "", state, blockIndex };
}

function assistant(text: string, extra: Partial<Extract<UIMessage, { kind: "assistant" }>> = {}): UIMessage {
	return {
		kind: "assistant",
		id: `a-${text.slice(0, 6)}-${Math.random().toString(36).slice(2, 6)}`,
		text,
		thinking: "",
		tools: [],
		timestamp: 1,
		...extra,
	};
}

function streaming(overrides: Partial<StreamingState>): StreamingState {
	return {
		id: "stream-1",
		startedAt: 1,
		insertAt: Number.MAX_SAFE_INTEGER,
		text: "",
		thinking: "",
		tools: [],
		pendingImages: [],
		subagentRuns: [],
		subagentByToolCallId: {},
		activeToolIndex: -1,
		toolByContentIndex: {},
		activity: [],
		textBlockIndex: null,
		...overrides,
	};
}

function kinds(rows: ChatRow[]): string[] {
	return rows.map((r) => r.kind);
}

describe("buildChatRows", () => {
	it("thinking/tools merge into a meta group; text is a boundary row", () => {
		const t = {
			...emptyTranscript(),
			messages: [assistant("正文", { thinking: "想", tools: [tool("read"), tool("edit")] })],
		};
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["metaGroup", "message"]);
		expect(rows[0]).toMatchObject({ kind: "metaGroup", working: false, endImmediately: true });
		expect((rows[0] as { items: unknown[] }).items).toHaveLength(1);
		expect(rows[1]).toMatchObject({ kind: "message", metaInGroup: true, showActions: true });
	});

	it("text splits consecutive tool runs into two groups (order preserved)", () => {
		const t = {
			...emptyTranscript(),
			messages: [
				assistant("第一段", { tools: [tool("read")] }),
				assistant("第二段", { tools: [tool("bash")] }),
			],
		};
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["metaGroup", "message", "metaGroup", "message"]);

		expect(rows[1]).toMatchObject({ showActions: false });
		expect(rows[3]).toMatchObject({ showActions: true });
	});

	it("user message closes turn; new turn gets its own actions row", () => {
		const t = {
			...emptyTranscript(),
			messages: [
				assistant("回复一"),
				{ kind: "user", id: "u1", text: "问", images: [], timestamp: 2 } as UIMessage,
				assistant("回复二"),
			],
		};
		const rows = buildChatRows(t, "s1");
		expect(rows[0]).toMatchObject({ kind: "message", showActions: true });
		expect(rows[2]).toMatchObject({ kind: "message", showActions: true });
	});

	it("非最新组（已提交历史组）立即翻转 endImmediately，不吃 working 滞后（旧组不再残留 Thinking 头）", () => {
		const t = {
			...emptyTranscript(),
			agentActive: true,
			messages: [
				assistant("", { thinking: "旧思考", tools: [tool("read")] }),
				{ kind: "user", id: "u1", text: "加mac元素", images: [], timestamp: 2 } as UIMessage,
			],
			streaming: streaming({ thinking: "新思考" }),
		};
		const groups = buildChatRows(t, "s1").filter(
			(r): r is Extract<ChatRow, { kind: "metaGroup" }> => r.kind === "metaGroup",
		);
		expect(groups).toHaveLength(2);

		expect(groups[0]).toMatchObject({ working: false, endImmediately: true });

		expect(groups[1]).toMatchObject({ working: true, endImmediately: false });
	});

	it("流式主智能体气泡按 startedAt 落位：不落到更晚的群聊发言（agent）下面", () => {
		const t = {
			...emptyTranscript(),
			agentActive: true,
			messages: [
				{ kind: "user", id: "u1", text: "问", images: [], timestamp: 100 } as UIMessage,
				{ kind: "agent", id: "g1", text: "我来看", agent: "Explore", timestamp: 300 } as UIMessage,
			],
			streaming: streaming({ text: "我先派 Explore 去看看…", startedAt: 200, insertAt: 1 }),
		};
		const rows = buildChatRows(t, "s1");
		const idxMain = rows.findIndex(
			(r) => r.kind === "message" && r.message.kind === "assistant" && r.streaming,
		);
		const idxAgent = rows.findIndex((r) => r.kind === "message" && r.message.kind === "agent");
		expect(idxMain).toBeGreaterThanOrEqual(0);
		expect(idxAgent).toBeGreaterThanOrEqual(0);
		expect(idxMain).toBeLessThan(idxAgent);
	});

	it("subagent message: status row (subagentCount) flushed before the card row", () => {
		const t = {
			...emptyTranscript(),
			messages: [
				assistant("", { tools: [tool("subagent")] }),
				{ kind: "subagent", id: "sub1", runs: [{ key: "r1" }], timestamp: 2 } as unknown as UIMessage,
			],
		};
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["metaGroup", "message"]);
		expect(rows[0]).toMatchObject({ kind: "metaGroup", subagentCount: 1 });
	});

	it("streaming: tools split pre/post by textBlockIndex; streaming text row synthesized with stable id", () => {
		const t = {
			...emptyTranscript(),
			agentActive: true,
			streaming: streaming({
				text: "正文流",
				textBlockIndex: 2,
				tools: [tool("read", "done", 0), tool("bash", "running", 3)],
				activity: [{ id: "ac1", kind: "tool", name: "bash", args: "" }],
			}),
		};
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["metaGroup", "message", "metaGroup"]);

		expect(rows[0]).toMatchObject({ kind: "metaGroup", endImmediately: true, working: false });
		expect((rows[0] as { items: { activity?: unknown }[] }).items[0]?.activity).toBeUndefined();
		expect(rows[1]).toMatchObject({ kind: "message", streaming: true, key: "stream-1", metaInGroup: true });

		expect(rows[2]).toMatchObject({ kind: "metaGroup", working: true });
		expect((rows[2] as { items: { activity?: unknown[] }[] }).items[0]?.activity).toHaveLength(1);
	});

	it("working empty group placeholder when agent active without content", () => {
		const t = { ...emptyTranscript(), agentActive: true, streaming: streaming({}) };
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["metaGroup"]);
		expect(rows[0]).toMatchObject({ working: true, endImmediately: false, items: [] });
	});

	it("streaming subagent runs: status row then card row last", () => {
		const run = {
			key: "r1",
			task: " scout ",
			status: "running" as const,
			details: [],
		};
		const t = {
			...emptyTranscript(),
			agentActive: true,
			streaming: streaming({ subagentRuns: [run as never] }),
		};
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["metaGroup", "streamingSubagents"]);
		expect(rows[0]).toMatchObject({ subagentCount: 1, working: true });
		expect(rows[1]).toMatchObject({ key: "streaming-subagents" });
	});

	it("group keys are positional and session-scoped", () => {
		const t = {
			...emptyTranscript(),
			messages: [assistant("甲", { tools: [tool("read")] }), assistant("乙", { tools: [tool("read")] })],
		};
		const keys = buildChatRows(t, "s1")
			.filter((r) => r.kind === "metaGroup")
			.map((r) => r.key);
		expect(keys).toEqual(["meta-s1-g0", "meta-s1-g1"]);
	});
});

describe('空白正文不是正文边界（模型每步附带 "\\n\\n" 文本块）', () => {
	it("连续多个空白正文步骤合并成一个折叠组；仅真正文出消息行", () => {
		const t = {
			...emptyTranscript(),
			messages: [
				assistant("\n\n", { thinking: "想一", tools: [tool("bash")] }),
				assistant("\n\n", { thinking: "想二", tools: [tool("bash")] }),
				assistant("最终回复", { thinking: "想三" }),
			],
		};
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["metaGroup", "message"]);
		expect((rows[0] as { items: unknown[] }).items).toHaveLength(3);
		expect(rows[1]).toMatchObject({ kind: "message", showActions: true });
	});

	it("末段只有空白正文：不出消息行，也不抢走操作行（回落到更早的真正文）", () => {
		const t = {
			...emptyTranscript(),
			messages: [
				{ kind: "user", id: "u1", text: "问", images: [], timestamp: 1 } as UIMessage,
				assistant("回复一"),
				assistant("\n\n", { tools: [tool("bash")] }),
			],
		};
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["message", "message", "metaGroup"]);
		expect(rows[1]).toMatchObject({ kind: "message", showActions: true });
	});

	it("整轮只有空白正文：只有折叠组，没有消息行", () => {
		const t = {
			...emptyTranscript(),
			messages: [assistant("\n\n", { thinking: "想", tools: [tool("bash")] })],
		};
		expect(kinds(buildChatRows(t, "s1"))).toEqual(["metaGroup"]);
	});

	it("流式中空白正文不切组：pre/post 工具合并在同一组，无流式消息行", () => {
		const t = {
			...emptyTranscript(),
			agentActive: true,
			streaming: streaming({
				text: "\n\n",
				textBlockIndex: 1,
				tools: [tool("read", "done", 0), tool("bash", "running", 2)],
			}),
		};
		const rows = buildChatRows(t, "s1");
		expect(kinds(rows)).toEqual(["metaGroup"]);
		const items = (rows[0] as { items: { tools: unknown[] }[] }).items;
		expect(items.flatMap((i) => i.tools)).toHaveLength(2);
	});
});

describe("isAgentWorking", () => {
	it("idle when not agentActive", () => {
		expect(isAgentWorking(emptyTranscript())).toBe(false);
	});
	it("working when active without text", () => {
		expect(isAgentWorking({ ...emptyTranscript(), agentActive: true, streaming: streaming({}) })).toBe(true);
	});
	it("stays lit when text out but tool still running; dark when all done", () => {
		const base = { ...emptyTranscript(), agentActive: true };
		expect(
			isAgentWorking({ ...base, streaming: streaming({ text: "x", tools: [tool("bash", "running", 1)] }) }),
		).toBe(true);
		expect(
			isAgentWorking({ ...base, streaming: streaming({ text: "x", tools: [tool("bash", "done", 1)] }) }),
		).toBe(false);
	});
});

describe("committed MetaItem 稳定性（WeakMap 缓存）", () => {
	it("同一消息对象重复构建 → metaGroup items 元素引用稳定（MetaGroup memo 依赖）", () => {
		const t = {
			...emptyTranscript(),
			messages: [
				assistant("正文一", { tools: [tool("read"), tool("bash")] }),
				assistant("正文二", { tools: [tool("edit")] }),
			],
		};
		const first = buildChatRows(t, "s1");

		const second = buildChatRows({ ...t, streaming: streaming({ text: "x" }) }, "s1");
		const groupsA = first.filter((r) => r.kind === "metaGroup");
		const groupsB = second.filter((r) => r.kind === "metaGroup");
		expect(groupsA.length).toBeGreaterThan(0);
		for (const [i, ga] of groupsA.entries()) {
			const gb = groupsB[i];
			if (!gb) continue;
			expect(ga.items.length).toBe(gb.items.length);
			for (const [j, item] of ga.items.entries()) {
				expect(gb.items[j]).toBe(item);
			}
		}
	});

	it("消息对象被替换（loadHistory 重建）→ 缓存自然失效，取新值", () => {
		const msg1 = assistant("旧正文", { tools: [tool("read")] });
		const t1 = { ...emptyTranscript(), messages: [msg1] };
		const r1 = buildChatRows(t1, "s1").find((r) => r.kind === "metaGroup");
		const t2 = { ...emptyTranscript(), messages: [{ ...msg1, tools: [tool("edit")] }] };
		const r2 = buildChatRows(t2, "s1").find((r) => r.kind === "metaGroup");
		expect(r1?.items[0]?.tools[0]?.name).toBe("read");
		expect(r2?.items[0]?.tools[0]?.name).toBe("edit");
	});
});

describe("turnDiff chip 行（桌面路径）", () => {
	function user(text: string): UIMessage {
		return { kind: "user", id: `u-${text}`, text, images: [], timestamp: 1 } as UIMessage;
	}
	const changes = (turnIndex: number): TurnChanges => ({
		turnIndex,
		files: [],
		totalAdded: 0,
		totalRemoved: 0,
	});

	it("turn i 的 chip 插在第 i+1 条 user 行之前，最后一轮追加到末尾", () => {
		const t = {
			...emptyTranscript(),
			messages: [user("一"), assistant("答一"), user("二"), assistant("答二")],
		};
		const rows = buildChatRows(t, "s1", 1, {
			turnChanges: [changes(0), changes(1)],
			enteringTurn: null,
		});
		const kinds = rows.map((r) => r.kind);

		expect(kinds.indexOf("turnDiff")).toBeGreaterThan(-1);
		const firstChipIdx = kinds.indexOf("turnDiff");
		const secondChipIdx = kinds.lastIndexOf("turnDiff");

		expect(rows[0]?.kind).not.toBe("turnDiff");

		expect(kinds[secondChipIdx]).toBe("turnDiff");
		expect(secondChipIdx).toBe(rows.length - 1);
		expect(kinds[firstChipIdx + 1]).toBe("message");
		const afterChip = rows[firstChipIdx + 1];
		if (afterChip?.kind === "message") {
			expect(afterChip.message.kind).toBe("user");
			expect(afterChip.message.id).toBe("u-二");
		}
	});

	it("最后一轮 chip running = agentActive；afterMetaGroup = 前一行是折叠组", () => {
		const t = {
			...emptyTranscript(),
			messages: [user("一"), assistant("", { tools: [tool("read")] })],
			agentActive: true,
		};
		const rows = buildChatRows(t, "s1", 1, { turnChanges: [changes(0)], enteringTurn: null });
		const tail = rows[rows.length - 1];

		if (tail?.kind !== "turnDiff") throw new Error(`expect turnDiff, got ${tail?.kind}`);
		expect(tail.running).toBe(true);
		expect(tail.afterMetaGroup).toBe(true);
		expect(rows[rows.length - 2]?.kind).toBe("metaGroup");
	});

	it("不传 turnChanges 不生成 turnDiff 行（lan-web 路径零行为变化）", () => {
		const t = {
			...emptyTranscript(),
			messages: [user("一"), assistant("答一")],
		};
		const rows = buildChatRows(t, "s1");
		expect(rows.some((r) => r.kind === "turnDiff")).toBe(false);
	});
});

describe("result-only chat", () => {
	const opts = { collapseIntermediateText: true, preserveAssistantText: (text: string) => text.includes("[download]") };
	const user = { kind: "user", id: "u", text: "Generate a video", images: [], timestamp: 1 } as UIMessage;

	it("folds all non-final narration, retains the final answer and previous turns", () => {
		const first = assistant("I will generate a video", { tools: [tool("read")] });
		const second = assistant("Generation started", { tools: [tool("bash")] });
		const final = assistant("[download](out.mp4)");
		const result = buildChatRows({ ...emptyTranscript(), messages: [user, first, second, final] }, "s", 2, opts);
		expect(kinds(result)).toEqual(["message", "metaGroup", "message"]);
		expect(result[1]).toMatchObject({ kind: "metaGroup", items: [{ commentary: "I will generate a video" }, { commentary: "Generation started" }] });
		expect(result[2]).toMatchObject({ kind: "message", message: final, showActions: true });
		const next = { ...user, id: "u2" };
		const active = buildChatRows({ ...emptyTranscript(), agentActive: true, messages: [user, first, second, final, next], streaming: streaming({ text: "Preparing" }) }, "s", 3, opts);
		expect(active.filter(r => r.kind === "message").map(r => r.message.id)).toEqual([user.id, final.id, next.id]);
	});

	it("never flashes a streaming preamble, keeps progress expandable, then releases the answer", () => {
		const preamble = streaming({ text: "I will start now", tools: [] });
		const active = buildChatRows({ ...emptyTranscript(), messages: [user], agentActive: true, streaming: preamble }, "s", 3, opts);
		expect(kinds(active)).toEqual(["message", "metaGroup"]);
		expect(active[1]).toMatchObject({ working: true, endImmediately: false, items: [{ commentary: "I will start now" }] });
		const answer = assistant("Which image should I use?");
		const settled = buildChatRows({ ...emptyTranscript(), messages: [user, answer] }, "s", 3, opts);
		expect(settled[1]).toMatchObject({ kind: "message", message: answer, showActions: true });
	});

	it("preserves an early deliverable, error cards and final text", () => {
		const output = assistant("[download](first.png)");
		const error = { kind: "error", id: "e", text: "Tool failed", error: {}, timestamp: 3 } as unknown as UIMessage;
		const final = assistant("The other file was not generated.");
		const result = buildChatRows({ ...emptyTranscript(), messages: [user, output, error, final] }, "s", 4, opts);
		expect(result.filter(r => r.kind === "message").map(r => r.message.id)).toEqual([user.id, output.id, error.id, final.id]);
	});
});

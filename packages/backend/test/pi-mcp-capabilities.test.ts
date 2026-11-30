import { McpClient } from "@earendil-works/pi-mcp";
import { createInMemoryTransportPair } from "@earendil-works/pi-mcp/testing";
import { expect, it } from "vitest";

it("native MCP tools/resources work; generic RPC does not implement Tasks or Skills lifecycle", async () => {
	const pair = createInMemoryTransportPair();
	const seen: string[] = [];
	await pair.server.start();
	pair.server.onMessage((message) => {
		if (!("method" in message) || !("id" in message)) return;
		seen.push(message.method);
		const result = message.method === "initialize"
			? { protocolVersion: "2025-11-25", serverInfo: { name: "fixture", version: "1" },
				capabilities: { tools: {}, resources: {}, tasks: { list: {}, cancel: {} }, experimental: { skills: {} } } }
			: message.method === "tools/list"
				? { tools: [{ name: "echo", inputSchema: { type: "object" } }] }
				: message.method === "tools/call"
					? { content: [{ type: "text", text: "ok" }] }
					: message.method === "resources/list"
						? { resources: [{ uri: "fixture://skill", name: "fixture" }] }
						: message.method === "resources/read"
							? { contents: [{ uri: "fixture://skill", text: "fixture body" }] }
							: undefined;
		void pair.server.send(result === undefined
			? { jsonrpc: "2.0", id: message.id!, error: { code: -32601, message: "Method not found" } }
			: { jsonrpc: "2.0", id: message.id!, result });
	});
	const client = new McpClient({ name: "tcode-fixture", version: "1", requestTimeoutMs: 1000 });
	try {
		await client.connect(pair.client);
		expect(await client.listTools()).toMatchObject([{ name: "echo" }]);
		expect(await client.callTool("echo")).toMatchObject({ content: [{ text: "ok" }] });
		expect(await client.listResources()).toMatchObject([{ uri: "fixture://skill" }]);
		expect(await client.readResource("fixture://skill")).toMatchObject({ contents: [{ text: "fixture body" }] });
		expect("listTasks" in client).toBe(false);
		expect("getTask" in client).toBe(false);
		expect("cancelTask" in client).toBe(false);
		expect("listSkills" in client).toBe(false);
		expect(seen).toEqual(["initialize", "tools/list", "tools/call", "resources/list", "resources/read"]);
	} finally {
		await client.close();
	}
});

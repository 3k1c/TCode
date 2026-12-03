import { describe, expect, it } from "vitest";
import type { SlashCommandInfo } from "@tcode/shared";
import { parseSlashInput, slashRoute } from "./slash-route";
const cmd = (name: string, source: SlashCommandInfo["source"], supported = true): SlashCommandInfo => ({ name, source, supported, description: "" });
describe("slash command routing", () => {
	it("recognizes commands but not file paths or ordinary text", () => {
		expect(parseSlashInput("/reload")).toEqual({name: "reload", arg: ""});
		expect(parseSlashInput("/skill:media generate image")).toEqual({name: "skill:media", arg: "generate image"});
		expect(parseSlashInput("/home/user/file.txt")).toBeNull();
		expect(parseSlashInput("Please read /reload")).toBeNull();
	});
	it("preserves dynamic commands and rejects unregistered ones", () => {
		const commands = [cmd("skill:media", "skill"), cmd("template", "template"), cmd("ext", "extension"), cmd("disabled", "extension", false)];
		expect(slashRoute("skill:media", commands)).toBe("prompt");
		expect(slashRoute("template", commands)).toBe("prompt");
		expect(slashRoute("ext", commands)).toBe("extension");
		expect(slashRoute("disabled", commands)).toBe("unsupported");
		expect(slashRoute("unknown", commands)).toBe("unsupported");
	});
});

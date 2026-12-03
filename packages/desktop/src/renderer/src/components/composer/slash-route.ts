import type { SlashCommandInfo } from "@tcode/shared";

export function parseSlashInput(text: string): { name: string; arg: string } | null {
	const match = /^\/([^\s/\\]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
	return match ? { name: match[1]!, arg: (match[2] ?? "").trim() } : null;
}

export function slashRoute(name: string, commands: SlashCommandInfo[]): "extension" | "prompt" | "unsupported" {
	const command = commands.find((item) => item.name === name && item.supported);
	if (command?.source === "extension") return "extension";
	if (command?.source === "skill" || command?.source === "template") return "prompt";
	return "unsupported";
}

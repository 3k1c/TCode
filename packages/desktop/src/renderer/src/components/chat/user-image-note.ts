import { formatSkillCommand, parseExpandedSkillInvocation } from "@tcode/shared";
import type { UIMessage } from "../../stores/transcript";
import { splitUploadedAttachmentLine } from "./user-attachment-line";

// Pi appends these successful processing hints to the prompt, separated by a blank line.
// Keep the original transcript for the agent and recall, and project only the UI text.
const dimensionHint =
	/^\[Image: original \d+x\d+, displayed at \d+x\d+\. Multiply coordinates by \d+\.\d{2} to map to original image\.\]$/;
const conversionHint =
	/^\[Image converted from [a-z0-9.+_-]+\/[a-z0-9.+_-]+ to [a-z0-9.+_-]+\/[a-z0-9.+_-]+\.\]$/i;
const failureHints = new Set([
	"[Image omitted: could not be converted to a supported inline image format.]",
	"[Image omitted: could not be resized below the inline image size limit.]",
]);

function isDisplayNote(line: string): boolean {
	return dimensionHint.test(line) || conversionHint.test(line);
}

export function stripPiImageDisplayNotes(text: string, hasImages: boolean): string {
	if (!hasImages) return text;
	const start = text.lastIndexOf("\n\n");
	if (start < 0) return text;
	const notes = text.slice(start + 2).split("\n");
	if (!notes.some(isDisplayNote) || !notes.every((line) => isDisplayNote(line) || failureHints.has(line)))
		return text;
	const failures = notes.filter((line) => failureHints.has(line));
	const prompt = text.slice(0, start);
	return [prompt, failures.join("\n")].filter(Boolean).join("\n\n");
}

type UserMessageContent = Pick<
	Extract<UIMessage, { kind: "user" }>,
	"text" | "sourceText" | "skill" | "images"
>;

export function projectUserMessageDisplay(message: UserMessageContent, showUploadedFiles: boolean) {
	const hasImages = message.images.length > 0;
	let text = stripPiImageDisplayNotes(message.text, hasImages);
	if (message.skill && message.sourceText !== undefined) {
		// Skill arguments have already been trimmed. Use their original canonical source
		// to distinguish an appended note from text the user actually entered.
		const cleanSource = stripPiImageDisplayNotes(message.sourceText, hasImages);
		const invocation = parseExpandedSkillInvocation(cleanSource);
		if (invocation) text = invocation.args ?? "";
	}
	const uploads =
		showUploadedFiles && !message.skill ? splitUploadedAttachmentLine(text) : { paths: [], text };
	const copyValue = message.skill
		? formatSkillCommand({ name: message.skill.name, args: uploads.text || undefined })
		: uploads.text;
	return { ...uploads, copyValue };
}

import { describe, expect, it } from "vitest";
import { splitUploadedAttachmentLine } from "./user-attachment-line";
import { projectUserMessageDisplay, stripPiImageDisplayNotes } from "./user-image-note";

const dimension =
	"[Image: original 1080x2354, displayed at 918x2000. Multiply coordinates by 1.18 to map to original image.]";
const conversion = "[Image converted from image/heic to image/png.]";
const failure = "[Image omitted: could not be converted to a supported inline image format.]";

describe("Pi image note display", () => {
	it("hides the exact SDK suffix shown on uploaded images", () => {
		expect(stripPiImageDisplayNotes("Check the preview.\n\n" + dimension, true)).toBe("Check the preview.");
	});

	it("does not create a text bubble for an image-only message", () => {
		expect(stripPiImageDisplayNotes("\n\n" + dimension, true)).toBe("");
		expect(stripPiImageDisplayNotes(dimension, true)).toBe(dimension);
	});

	it("hides all conversion and resize notes for multiple images", () => {
		expect(
			stripPiImageDisplayNotes("Two images\n\n" + conversion + "\n" + dimension + "\n" + dimension, true),
		).toBe("Two images");
	});

	it("preserves normal text, including notes quoted in the body or without image attachments", () => {
		expect(stripPiImageDisplayNotes(dimension, false)).toBe(dimension);
		expect(stripPiImageDisplayNotes("Explain this: " + dimension, true)).toBe("Explain this: " + dimension);
		expect(stripPiImageDisplayNotes(dimension + "\n\nWhat is this?", true)).toBe(
			dimension + "\n\nWhat is this?",
		);
		expect(stripPiImageDisplayNotes("Keep this\n\n[Image: a manual note]", true)).toBe(
			"Keep this\n\n[Image: a manual note]",
		);
	});

	it("preserves actual failures even when some of the uploaded images succeed", () => {
		expect(stripPiImageDisplayNotes("Review\n\n" + failure + "\n" + dimension, true)).toBe(
			"Review\n\n" + failure,
		);
		expect(stripPiImageDisplayNotes("Review\n\n" + dimension + "\n" + failure, true)).toBe(
			"Review\n\n" + failure,
		);
		expect(stripPiImageDisplayNotes("Review\n\n" + failure, false)).toBe("Review\n\n" + failure);
	});

	it("cleans visible and copied text without modifying the raw message used for recall", () => {
		const source = "Review\n\n" + dimension;
		const message = { text: source, images: [{ data: "AAAA", mimeType: "image/png" }] };
		expect(projectUserMessageDisplay(message, true)).toEqual({
			paths: [],
			text: "Review",
			copyValue: "Review",
		});
		expect(message.text).toBe(source);
	});

	it("cleans expanded skill args using canonical source, including image-only requests", () => {
		const source =
			'<skill name="demo" location="/tmp/demo/SKILL.md">\nReferences are relative to /tmp/demo.\n\nBody\n</skill>';
		const images = [{ data: "AAAA", mimeType: "image/png" }];
		expect(
			projectUserMessageDisplay(
				{
					text: dimension,
					sourceText: source + "\n\n" + dimension,
					images,
					skill: { name: "demo", args: dimension },
				},
				true,
			),
		).toEqual({ paths: [], text: "", copyValue: "/skill:demo" });
		expect(
			projectUserMessageDisplay(
				{
					text: "Inspect\n\n" + dimension,
					sourceText: source + "\n\nInspect\n\n" + dimension,
					images,
					skill: { name: "demo", args: "Inspect\n\n" + dimension },
				},
				true,
			),
		).toEqual({ paths: [], text: "Inspect", copyValue: "/skill:demo Inspect" });
	});

	it("keeps file cards and user text when documents and images are uploaded together", () => {
		const path = "C:/data/uploads/11111111-2222-3333-4444-555555555555-report.pdf";
		const uploads = splitUploadedAttachmentLine(
			stripPiImageDisplayNotes("@" + path + "\nReview it\n\n" + dimension, true),
		);
		expect(uploads).toEqual({ paths: [path], text: "Review it" });
		expect(splitUploadedAttachmentLine(stripPiImageDisplayNotes("@" + path, false))).toEqual({
			paths: [path],
			text: "",
		});
	});
});

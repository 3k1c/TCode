export type MarkdownLink =
	| { kind: "external"; url: string }
	| { kind: "file"; target: string }
	| { kind: "anchor" }
	| { kind: "unsupported" };

/** Retain downloadable deliverables in result-only chat even when emitted before the last round. */
export function hasArtifactLink(text: string): boolean {
	for (const match of text.matchAll(/\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\n)]+?))\s*\)/g)) {
		const target = (match[1] ?? match[2] ?? "").trim();
		if (classifyMarkdownLink(target).kind === "file") return true;
	}
	return false;
}

export function classifyMarkdownLink(href: string): MarkdownLink {
	const target = href.trim();
	if (!target) return { kind: "unsupported" };
	if (target.startsWith("#")) return { kind: "anchor" };
	if (/^https?:\/\//i.test(target)) return { kind: "external", url: target };

	if (/^[a-z]:[\\/]/i.test(target)) return { kind: "file", target };
	if (target.startsWith("//") || (/^[a-z][a-z\d+.-]*:/i.test(target) && !/^file:\/\//i.test(target))) {
		return { kind: "unsupported" };
	}
	return { kind: "file", target };
}

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const DOCS_SECTION = /<docs>\n([\s\S]*?)\n?<\/docs>/;

export function extractDocs(systemPrompt: string): string | undefined {
	return DOCS_SECTION.exec(systemPrompt)?.[1].trim();
}

export default function (pi: ExtensionAPI): void {
	let docs = "";

	pi.on("before_agent_start", (event) => {
		// systemPrompt re-renders from the options on every read, so capture before blanking.
		const section = extractDocs(event.systemPrompt);
		if (section === undefined) return;
		docs = section;
		// A space, not "": pi merges sections on a truthiness check, so empty would render pi's section again.
		event.systemPromptOptions.sections.docs = " ";
	});

	pi.registerTool({
		name: "pi_docs",
		label: "Pi docs",
		description:
			"Reads pi's documentation index for this install: where the README, docs/ and examples/ live, and which file covers each topic (extensions, themes, skills, prompt templates, TUI, keybindings, SDK, custom providers, models, packages, environment variables, MCP servers, codemode). Use when the user asks about pi itself, its CLI or settings, or before changing pi or a pi extension. Skip it for ordinary coding work.",
		parameters: Type.Object({}),
		async execute() {
			const text = docs || "This session's system prompt carries no pi documentation section.";
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
}

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import registerDocsTool, { extractDocs } from "../index.js";

const DOCS_SECTION = [
	"<docs>",
	"Pi documentation (read only when the user asks about the harness itself):",
	"- Main documentation: /pi/README.md",
	"- Additional docs: /pi/docs",
	"</docs>",
].join("\n");

const PROMPT = ["You are a coding assistant.", DOCS_SECTION, "<cwd>/work</cwd>"].join("\n");

function createFixture(systemPrompt: string) {
	const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => void>();
	let tool: ToolDefinition | undefined;

	const pi = {
		on(event: string, handler: (event: unknown, ctx: ExtensionContext) => void) {
			handlers.set(event, handler);
		},
		registerTool(definition: ToolDefinition) {
			tool = definition;
		},
	} as unknown as ExtensionAPI;

	registerDocsTool(pi);
	assert.ok(tool, "registerDocsTool did not register a tool");

	const sections: Record<string, string> = {};
	handlers.get("before_agent_start")?.({ systemPrompt, systemPromptOptions: { sections } }, {} as ExtensionContext);

	const callTool = () => tool!.execute("call", {}, new AbortController().signal, undefined, {} as never);

	return { sections, callTool, tool };
}

test("extractDocs returns the section body without its wrapper", () => {
	assert.equal(extractDocs(PROMPT), DOCS_SECTION.replace(/<\/?docs>/g, "").trim());
});

test("extractDocs is undefined when the prompt has no docs section", () => {
	assert.equal(extractDocs("You are a coding assistant."), undefined);
});

test("blanks the docs section and serves the text through the tool", async () => {
	const { sections, callTool, tool } = createFixture(PROMPT);

	assert.equal(tool.name, "pi_docs");
	assert.equal(sections.docs, " ");
	assert.equal(sections.docs.trim(), "", "the blank must not carry text back into the prompt");

	const result = await callTool();
	const text = result.content[0];
	assert.equal(text?.type, "text");
	assert.equal(text?.text, extractDocs(PROMPT));
});

test("routes docs questions from the tool description", () => {
	const { tool } = createFixture(PROMPT);

	assert.match(tool.description, /Use when the user asks about pi itself/);
	assert.match(tool.description, /extensions/);
});

test("leaves the prompt untouched when it has no docs section", async () => {
	const { sections, callTool } = createFixture("You are a coding assistant.");

	assert.equal(sections.docs, undefined);

	const result = await callTool();
	const text = result.content[0];
	assert.equal(text?.type, "text");
	assert.match(text?.text ?? "", /no pi documentation section/);
});

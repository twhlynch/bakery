import assert from "node:assert/strict";
import { test } from "node:test";
import { countMessageTokens, estimateContextTokens, estimateTextTokens, type ContextMessage } from "../estimate.js";

function asMessage(message: Record<string, unknown>): ContextMessage {
	return message as unknown as ContextMessage;
}

function assertApprox(actual: number, expected: number): void {
	assert.ok(Math.abs(actual - expected) < 0.01, `expected ~${expected}, got ${actual}`);
}

test("estimates prose at roughly a token per word", () => {
	// "hello" and "world" are 5 chars each: max(1, 5 / 4) apiece.
	assertApprox(estimateTextTokens("hello world"), 2.5);
	assert.equal(estimateTextTokens(""), 0);
	assert.equal(estimateTextTokens(undefined), 0);
});

test("charges every path segment and separator in symbol-heavy text", () => {
	// Six 1-char segments plus five `/` separators at ~0.7 tokens each. A
	// flat chars / 4 would call this 3 tokens.
	assertApprox(estimateTextTokens("a/b/c/d/e/f"), 10.25);
});

test("weights CJK, emoji, and non-Latin letters by script", () => {
	// CJK ideographs at ~0.75 tokens per character.
	assert.equal(estimateTextTokens("你好世界"), 3);
	assert.equal(estimateTextTokens("こんにちは"), 3.75);
	// Emoji bases at ~1.5 tokens per codepoint.
	assert.equal(estimateTextTokens("👋"), 1.5);
	assert.equal(estimateTextTokens("👋👋"), 3);
	// Cyrillic at ~1 token per 3.5 chars, like other non-ASCII letters.
	assertApprox(estimateTextTokens("привет"), 6 / 3.5);
});

test("splits camelCase and groups digits when estimating text", () => {
	// XML (3 chars) + Parser (6): 1 + 6 / 4.
	assertApprox(estimateTextTokens("XMLParser"), 2.5);
	// get (3) + Entries (7): 1 + 7 / 4.
	assertApprox(estimateTextTokens("getEntries"), 2.75);
	// Digit groups at len / 2.25 (min 1), plus two `-` separators at 0.85.
	assertApprox(estimateTextTokens("2026-12-26"), 5.48);
});

test("estimates tokens rounded up over a message list", () => {
	assert.equal(estimateContextTokens([asMessage({ role: "user", content: "a".repeat(8) })]), 2);
	assert.equal(estimateContextTokens([asMessage({ role: "user", content: "a".repeat(18) })]), 5);
	assert.equal(estimateContextTokens([]), 0);
});

test("counts text across message kinds that enter the context", () => {
	const messages: ContextMessage[] = [
		asMessage({ role: "user", content: [{ type: "text", text: "one two" }] }),
		asMessage({
			role: "assistant",
			content: [
				{ type: "text", text: "three four" },
				{ type: "thinking", thinking: "five" },
				{ type: "toolCall", name: "read", arguments: { path: "a b" } },
			],
		}),
		asMessage({ role: "toolResult", content: "six seven" }),
		asMessage({ role: "compactionSummary", summary: "eight nine ten" }),
	];

	// Assistant: (three 1.25 + four 1) + five 1.25 + read 1 + args JSON ~8.7.
	assertApprox(countMessageTokens(messages[1]), 13.2);
	assert.equal(estimateContextTokens(messages), 21);
});

test("skips bash output excluded from the context", () => {
	const excluded = asMessage({
		role: "bashExecution",
		command: "ls",
		output: "one two three",
		excludeFromContext: true,
	});
	const included = asMessage({
		role: "bashExecution",
		command: "ls",
		output: "one two three",
	});

	assert.equal(countMessageTokens(excluded), 0);
	// "ls" (1) + one (1) + two (1) + three (1.25).
	assertApprox(countMessageTokens(included), 4.25);
});

test("charges a flat token-equivalent per image block", () => {
	const messages = [
		asMessage({
			role: "user",
			content: [
				{ type: "image", data: "...", mimeType: "image/png" },
				{ type: "text", text: "one two" },
			],
		}),
	];

	// 1200 image tokens + 2 text tokens.
	assert.equal(estimateContextTokens(messages), 1202);
});

test("skips errored and aborted assistant messages the model never sees", () => {
	for (const stopReason of ["error", "aborted"]) {
		const message = asMessage({
			role: "assistant",
			stopReason,
			content: [{ type: "text", text: "one two three four" }],
		});

		assert.equal(countMessageTokens(message), 0);
	}
});

test("still counts tool declarations when a system prompt is supplied", () => {
	const messages = [
		asMessage({
			role: "system",
			content: "one two three four",
			toolsAdded: [{ name: "read" }],
		}),
		asMessage({ role: "user", content: "five six seven eight" }),
	];

	// Prompt ~4.25 + tool JSON ~9.85 + user ~4.75 = ~18.85, so 19 tokens.
	// The system message text itself is replaced by the prompt, not added.
	assert.equal(estimateContextTokens(messages, "one two three four"), 19);
});

test("counts toolsRemoved in the fallback system path", () => {
	const message = asMessage({
		role: "system",
		content: "one two",
		toolsRemoved: [{ name: "read" }],
	});

	// 2 content tokens + ~9.65 tool-JSON tokens.
	assertApprox(countMessageTokens(message), 11.65);
});

test("does not throw on circular tool-call arguments", () => {
	const circular: Record<string, unknown> = {};
	circular["self"] = circular;

	const message = asMessage({
		role: "assistant",
		stopReason: "stop",
		content: [{ type: "toolCall", name: "read", arguments: circular }],
	});

	// Only the tool name counts; the arguments degrade to no tokens.
	assert.equal(countMessageTokens(message), 1);
});

test("counts a supplied system prompt instead of system messages, not both", () => {
	const messages = [
		asMessage({ role: "system", content: "one two three four" }),
		asMessage({ role: "user", content: "five six seven eight" }),
	];

	// ~4.25 system/prompt tokens + ~4.75 user tokens, counted once either way.
	assert.equal(estimateContextTokens(messages, "one two three four"), 9);
	assert.equal(estimateContextTokens(messages), 9);
});

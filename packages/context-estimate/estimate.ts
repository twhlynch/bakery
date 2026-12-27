import type { SessionContext } from "@earendil-works/pi-coding-agent";

export type ContextMessage = SessionContext["messages"][number];

// Flat per image, matching Pi's 4800-char charge.
const ESTIMATED_IMAGE_TOKENS = 1200;

const ASCII_LETTER_CHARS_PER_TOKEN = 4;
const OTHER_LETTER_CHARS_PER_TOKEN = 3.5;
const DIGIT_CHARS_PER_TOKEN = 2.25;
const SYMBOL_TOKENS_PER_CHAR = 0.85;
const SYMBOL_MIN_TOKENS = 0.5;
const CJK_TOKENS_PER_CHAR = 0.75;
const EMOJI_TOKENS_PER_CODEPOINT = 1.5;
const JOINER_TOKENS_PER_CODEPOINT = 0.5;
const WHITESPACE_CHARS_PER_TOKEN = 4;

type CharClass = "lower" | "upper" | "digit" | "other";

function charClass(char: string): CharClass {
	if (char >= "0" && char <= "9") {
		return "digit";
	}

	if (char >= "a" && char <= "z") {
		return "lower";
	}

	if (char >= "A" && char <= "Z") {
		return "upper";
	}

	return "other";
}

function startsNewSubrun(previousClass: CharClass, currentClass: CharClass, nextClass: CharClass): boolean {
	if (currentClass === "upper") {
		return previousClass !== "upper" || nextClass === "lower";
	}

	// Lowercase after an uppercase continues the word.
	if (previousClass === "upper") {
		return false;
	}

	return currentClass !== previousClass;
}

function splitAlphanumericRun(run: string): string[] {
	const subruns: string[] = [];
	let start = 0;

	for (let index = 1; index < run.length; index++) {
		const previousClass = charClass(run[index - 1]);
		const currentClass = charClass(run[index]);
		const nextChar = run[index + 1] ?? "";
		const nextClass = charClass(nextChar);

		if (startsNewSubrun(previousClass, currentClass, nextClass)) {
			subruns.push(run.slice(start, index));
			start = index;
		}
	}

	subruns.push(run.slice(start));

	return subruns;
}

function estimateAlphanumericTokens(run: string): number {
	let tokens = 0;

	for (const subrun of splitAlphanumericRun(run)) {
		const kind = charClass(subrun[0]);

		if (kind === "digit") {
			tokens += Math.max(1, subrun.length / DIGIT_CHARS_PER_TOKEN);
		} else if (kind === "other") {
			tokens += Math.max(1, subrun.length / OTHER_LETTER_CHARS_PER_TOKEN);
		} else {
			tokens += Math.max(1, subrun.length / ASCII_LETTER_CHARS_PER_TOKEN);
		}
	}

	return tokens;
}

const CJK_RUN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const WHITESPACE = /^\s/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/**
 * BPE-flavoured estimate by run: ASCII letters ~len/4, other letters ~len/3.5,
 * digits ~len/2.25, symbols ~0.85/char (min 0.5), CJK 0.75/char, emoji
 * 1.5/codepoint, whitespace past the first char.
 */
export function estimateTextTokens(text: unknown): number {
	if (typeof text !== "string") {
		return 0;
	}

	const runs = text.match(
		/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]+|\s+/gu,
	);

	if (!runs) {
		return 0;
	}

	let tokens = 0;

	for (const run of runs) {
		const firstCodeUnit = run[0];

		if (WHITESPACE.test(firstCodeUnit)) {
			tokens += Math.max(0, run.length - 1) / WHITESPACE_CHARS_PER_TOKEN;
		} else if (CJK_RUN.test(firstCodeUnit)) {
			tokens += [...run].length * CJK_TOKENS_PER_CHAR;
		} else if (LETTER_OR_DIGIT.test(firstCodeUnit)) {
			tokens += estimateAlphanumericTokens(run);
		} else {
			const codepoints = [...run];
			const pictographs = codepoints.filter((char) => PICTOGRAPHIC.test(char)).length;

			if (pictographs > 0) {
				// Joiners/modifiers ride along cheaply.
				tokens += pictographs * EMOJI_TOKENS_PER_CODEPOINT;
				tokens += (codepoints.length - pictographs) * JOINER_TOKENS_PER_CODEPOINT;
			} else {
				tokens += Math.max(SYMBOL_MIN_TOKENS, codepoints.length * SYMBOL_TOKENS_PER_CHAR);
			}
		}
	}

	return tokens;
}

function safeJsonStringify(value: unknown): string {
	try {
		return JSON.stringify(value) ?? "";
	} catch {
		// Parsed session files can be circular; degrade instead of throwing.
		return "";
	}
}

function countContentTokens(content: unknown): number {
	if (typeof content === "string") {
		return estimateTextTokens(content);
	}

	if (!Array.isArray(content)) {
		return 0;
	}

	let tokens = 0;

	for (const block of content) {
		if (!block || typeof block !== "object") {
			continue;
		}

		if (!("type" in block)) {
			continue;
		}

		if (block.type === "text") {
			if ("text" in block && typeof block.text === "string") {
				tokens += estimateTextTokens(block.text);
			}
		} else if (block.type === "image") {
			tokens += ESTIMATED_IMAGE_TOKENS;
		}
	}

	return tokens;
}

function countAssistantTokens(message: Extract<ContextMessage, { role: "assistant" }>): number {
	// Dropped by the provider transform; never reaches the model.
	if (message.stopReason === "error" || message.stopReason === "aborted") {
		return 0;
	}

	if (!Array.isArray(message.content)) {
		return 0;
	}

	let tokens = 0;

	for (const block of message.content) {
		if (block.type === "text") {
			tokens += estimateTextTokens(block.text);
		} else if (block.type === "thinking") {
			tokens += estimateTextTokens(block.thinking);
		} else if (block.type === "toolCall") {
			tokens += estimateTextTokens(block.name);
			tokens += estimateTextTokens(safeJsonStringify(block.arguments));
		}
	}

	return tokens;
}

/** Tool declarations only: sent with the prompt, but not part of its text. */
function countSystemToolTokens(message: Extract<ContextMessage, { role: "system" }>): number {
	let tokens = 0;

	if (message.toolsAdded) {
		tokens += estimateTextTokens(safeJsonStringify(message.toolsAdded));
	}

	if (message.toolsRemoved) {
		tokens += estimateTextTokens(safeJsonStringify(message.toolsRemoved));
	}

	return tokens;
}

function countSystemTokens(message: Extract<ContextMessage, { role: "system" }>): number {
	let tokens = countContentTokens(message.content);

	if (message.sections) {
		for (const section of Object.values(message.sections)) {
			if (section) {
				tokens += estimateTextTokens(section);
			}
		}
	}

	tokens += countSystemToolTokens(message);

	return tokens;
}

/** Estimate the tokens in one message that would be sent to the model. */
export function countMessageTokens(message: ContextMessage): number {
	switch (message.role) {
		case "system": {
			return countSystemTokens(message);
		}
		case "user":
		case "custom":
		case "toolResult": {
			return countContentTokens(message.content);
		}
		case "assistant": {
			return countAssistantTokens(message);
		}
		case "bashExecution": {
			if (message.excludeFromContext) {
				return 0;
			}

			return estimateTextTokens(message.command) + estimateTextTokens(message.output);
		}
		case "branchSummary":
		case "compactionSummary": {
			return estimateTextTokens(message.summary);
		}
		default: {
			return 0;
		}
	}
}

/** Sum over messages; a supplied prompt replaces system text (tool declarations still count) to avoid double-counting. */
export function estimateContextTokens(messages: readonly ContextMessage[], systemPrompt?: string): number {
	let tokens = 0;

	if (systemPrompt !== undefined) {
		tokens += estimateTextTokens(systemPrompt);
	}

	for (const message of messages) {
		if (message.role === "system" && systemPrompt !== undefined) {
			tokens += countSystemToolTokens(message);
			continue;
		}

		tokens += countMessageTokens(message);
	}

	return Math.ceil(tokens);
}

import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export const INPUT_HISTORY_ENTRY = "bakery.input-history";
export const HISTORY_LIMIT = 1000;

function readCapturedInput(data: unknown): string | undefined {
	if (typeof data !== "object" || data === null) {
		return undefined;
	}
	if (!("text" in data) || typeof data.text !== "string" || !data.text.trim()) {
		return undefined;
	}

	return data.text;
}

function readLegacyInput(entry: SessionEntry): string | undefined {
	if (entry.type !== "message") {
		return undefined;
	}

	const message = entry.message;
	if (message.role === "bashExecution") {
		const prefix = message.excludeFromContext ? "!!" : "!";
		return prefix + message.command;
	}
	if (message.role !== "user") {
		return undefined;
	}
	if (typeof message.content === "string") {
		return message.content;
	}

	const textParts: string[] = [];
	for (const part of message.content) {
		if (part.type === "text") {
			textParts.push(part.text);
		}
	}

	return textParts.join("\n");
}

/** Recover legacy messages until exact editor submissions become available. */
export function readHistory(entries: readonly SessionEntry[], ignored: ReadonlySet<string> = new Set()): string[] {
	const history: string[] = [];
	let capturedInputs = false;

	for (const entry of entries) {
		let text: string | undefined;

		if (entry.type === "custom" && entry.customType === INPUT_HISTORY_ENTRY) {
			text = readCapturedInput(entry.data);
			if (text === undefined) {
				continue;
			}

			capturedInputs = true;
		} else if (!capturedInputs) {
			text = readLegacyInput(entry);
		}

		const trimmed = text?.trim();
		if (!trimmed || ignored.has(trimmed)) {
			continue;
		}

		const existing = history.indexOf(trimmed);
		if (existing !== -1) {
			history.splice(existing, 1);
		}

		history.push(trimmed);
		if (history.length > HISTORY_LIMIT) {
			history.shift();
		}
	}

	return history;
}

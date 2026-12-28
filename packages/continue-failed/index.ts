import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const CONTINUE_CUSTOM_TYPE = "continue-failed";
const FAILED_THINKING_ENTRY = "continue-failed-thinking";

/** Thinking text from an assistant message, without redacted blocks. */
export function extractThinking(message: { content?: unknown }): string {
	if (!Array.isArray(message.content)) {
		return "";
	}

	const parts: string[] = [];

	for (const block of message.content) {
		if (typeof block !== "object" || block === null || !("type" in block)) {
			continue;
		}

		if (block.type !== "thinking") {
			continue;
		}

		if (!("thinking" in block) || typeof block.thinking !== "string") {
			continue;
		}

		if ("redacted" in block && block.redacted === true) {
			continue;
		}

		const text = block.thinking.trim();

		if (text) {
			parts.push(text);
		}
	}

	return parts.join("\n\n");
}

function joinThinking(first: string, second: string): string {
	if (!first) {
		return second;
	}

	if (!second || second === first) {
		return first;
	}

	return `${first}\n\n${second}`;
}

/** Replay delta entries (one string per preserved segment, null to clear) in branch order. */
export function readPreservedThinking(entries: readonly unknown[]): string[] {
	const preserved: string[] = [];

	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null) {
			continue;
		}

		const candidate = entry as Record<string, unknown>;

		if (candidate["type"] !== "custom" || candidate["customType"] !== FAILED_THINKING_ENTRY) {
			continue;
		}

		const data = candidate["data"];

		if (data === null) {
			preserved.length = 0;
		} else if (typeof data === "string") {
			preserved.push(data);
		}
	}

	return preserved;
}

/** Thinking buffered by trailing toolUse messages that no terminal message followed. */
export function recoverPendingThinking(entries: readonly unknown[]): string {
	const segments: string[] = [];

	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index];

		if (typeof entry !== "object" || entry === null) {
			continue;
		}

		const candidate = entry as Record<string, unknown>;

		if (candidate["type"] === "custom" && candidate["customType"] === FAILED_THINKING_ENTRY) {
			break;
		}

		if (candidate["type"] !== "message") {
			continue;
		}

		const message = candidate["message"];

		if (typeof message !== "object" || message === null) {
			continue;
		}

		const messageRecord = message as Record<string, unknown>;
		const role = messageRecord["role"];

		if (
			role === "toolResult" ||
			role === "custom" ||
			role === "user" ||
			role === "system" ||
			role === "bashExecution"
		) {
			continue;
		}

		if (role !== "assistant") {
			break;
		}

		const stopReason = messageRecord["stopReason"];

		if (stopReason === "deferred" || stopReason === "pending") {
			continue;
		}

		if (stopReason !== "toolUse") {
			break;
		}

		const thinking = extractThinking({ content: messageRecord["content"] });

		if (thinking) {
			segments.unshift(thinking);
		}
	}

	let joined = "";

	for (const segment of segments) {
		joined = joinThinking(joined, segment);
	}

	return joined;
}

/** Prompt for /continue <instruction>: instruction first, preserved thinking after it. */
export function buildContinuePrompt(instruction: string, preservedThinking: readonly string[]): string {
	if (preservedThinking.length === 0) {
		return instruction;
	}

	const preserved = preservedThinking.join("\n\n---\n\n");

	return [
		instruction,
		"",
		"Preserved thinking from interrupted responses (background; instruction above outranks it):",
		"",
		preserved,
		"",
		"Skip steps the thinking shows as done.",
	].join("\n");
}

export function registerContinueFailed(pi: ExtensionAPI): void {
	let preservedThinking: string[] = [];
	let pendingThinking = "";
	const expectedConsumptionPrompts = new Set<{ prompt: string; preservedBlock: string }>();

	const persistSegment = (thinking: string) => {
		pi.appendEntry(FAILED_THINKING_ENTRY, thinking);
		preservedThinking = [...preservedThinking, thinking];
	};

	const clearPreservedThinking = () => {
		pendingThinking = "";

		if (preservedThinking.length > 0) {
			pi.appendEntry(FAILED_THINKING_ENTRY, null);
			preservedThinking = [];
		}
	};

	// session_start covers reload and session switches; session_tree covers leaf moves.
	// Restore the persisted snapshot and drop in-memory state in both cases.
	const rebuildState = (entries: readonly unknown[]) => {
		preservedThinking = readPreservedThinking(entries);
		pendingThinking = recoverPendingThinking(entries);
		expectedConsumptionPrompts.clear();
	};

	pi.on("session_start", (_event, ctx) => {
		rebuildState(ctx.sessionManager.getBranch());
	});

	pi.on("session_tree", (_event, ctx) => {
		rebuildState(ctx.sessionManager.getBranch());
	});

	pi.on("agent_settled", (event) => {
		// A turn that ends after toolUse never commits pending; an aborted one preserves it.
		if (event.aborted && pendingThinking) {
			persistSegment(pendingThinking);
		}

		pendingThinking = "";
	});

	// Consume preserved thinking only once its prompt starts a run. Input handlers may
	// transform the prompt before this event, so matching is structural, not exact.
	pi.on("before_agent_start", (event) => {
		if (expectedConsumptionPrompts.size === 0) {
			return;
		}

		if (event.messageType !== "user") {
			return;
		}

		const expected = [...expectedConsumptionPrompts].find(
			(entry) =>
				event.prompt === entry.prompt ||
				event.prompt.includes(entry.prompt) ||
				(entry.preservedBlock.length > 0 && event.prompt.includes(entry.preservedBlock)),
		);

		if (expected) {
			expectedConsumptionPrompts.delete(expected);
			clearPreservedThinking();
		}
	});

	pi.on("message_end", (event) => {
		const message = event.message;

		if (message.role !== "assistant") {
			return;
		}

		if (message.stopReason === "error" || message.stopReason === "aborted") {
			const thinking = joinThinking(pendingThinking, extractThinking(message));
			pendingThinking = "";

			if (thinking) {
				persistSegment(thinking);
			}

			return;
		}

		if (message.stopReason === "toolUse") {
			// Buffer in case execution errors or is aborted before a final assistant message.
			pendingThinking = joinThinking(pendingThinking, extractThinking(message));
			return;
		}

		if (message.stopReason === "stop" || message.stopReason === "length") {
			clearPreservedThinking();
			return;
		}

		// deferred/pending placeholders leave the buffered thinking intact.
	});

	pi.registerCommand("continue", {
		description:
			"`/continue [<instruction>]` resumes after interruption, appending preserved thinking only with an instruction.",
		handler: async (args, ctx) => {
			if (!ctx.isIdle()) {
				ctx.ui.notify("Wait for the current turn to finish, then retry /continue.", "warning");
				return;
			}

			const instruction = args.trim();

			if (!instruction) {
				pi.sendMessage(
					{
						customType: CONTINUE_CUSTOM_TYPE,
						content: "Resume the previous task.",
						display: false,
						details: { preservedThinkingCount: preservedThinking.length },
					},
					{ triggerTurn: true },
				);
				return;
			}

			const segments = [...preservedThinking];

			if (pendingThinking && pendingThinking !== segments[segments.length - 1]) {
				segments.push(pendingThinking);
			}

			const prompt = buildContinuePrompt(instruction, segments);

			if (segments.length > 0) {
				expectedConsumptionPrompts.add({ prompt, preservedBlock: segments.join("\n\n---\n\n") });
			}

			pi.sendUserMessage(prompt);
		},
	});
}

export default function (pi: ExtensionAPI): void {
	registerContinueFailed(pi);
}

import type { Api, Context, Model, ModelsSimpleStreamOptions } from "@earendil-works/pi-ai";
import {
	convertToLlm,
	copyToClipboard,
	ModelRuntime,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { createPopup } from "../../lib/popup.js";

interface RequestSnapshot {
	model: Model<Api>;
	context: Context;
	options: ModelsSimpleStreamOptions;
}

interface Question {
	id: number;
	text: string;
	controller: AbortController;
	request: RequestSnapshot;
}

interface Answer {
	id: number;
	question: string;
	text: string;
	failed: boolean;
}

const BLOCKED_IMAGE_TEXT = "Image reading is disabled.";

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	return String(error);
}

function blockImages(context: Context) {
	// Match Pi's placeholders and deduplication so the cache prefix stays identical.
	for (const message of context.messages) {
		if (message.role !== "user" && message.role !== "toolResult") continue;
		if (!Array.isArray(message.content)) continue;

		const content = message.content.map((part) => {
			if (part.type !== "image") return part;
			return { type: "text" as const, text: BLOCKED_IMAGE_TEXT };
		});

		message.content = content.filter((part, index) => {
			if (part.type !== "text" || part.text !== BLOCKED_IMAGE_TEXT) return true;

			const previous = content[index - 1];
			return previous?.type !== "text" || previous.text !== BLOCKED_IMAGE_TEXT;
		});
	}
}

function createFork(
	ctx: ExtensionContext,
	source: Context | undefined,
	question: string,
	imagesBlocked: boolean,
): Context {
	const context = source ?? { messages: convertToLlm(ctx.sessionManager.buildSessionProjection().messages) };
	const fork = structuredClone(context);

	const hasSystemMessage = fork.messages.some((message) => message.role === "system");
	if (fork.systemPrompt === undefined && !hasSystemMessage) {
		fork.messages.unshift({ role: "system", content: ctx.getSystemPrompt(), timestamp: Date.now() });
	}

	if (imagesBlocked) {
		blockImages(fork);
	}

	fork.messages.push({
		role: "user",
		content: `This is a side question, not a new task. Answer concisely from the conversation above. Do not call tools or continue the main task.\n\n${question}`,
		timestamp: Date.now(),
	});

	return fork;
}

async function fetchAnswer(ctx: ExtensionContext, request: RequestSnapshot, signal: AbortSignal): Promise<string> {
	// Share provider/cache settings, but isolate the main request's transport and observers.
	// Keep tool declarations in the prefix without executing any returned tool calls.
	const response = await ctx.modelRegistry
		.streamSimple(request.model, request.context, {
			...request.options,
			signal,
			transport: "sse",
			disableContinuation: true,
			deferred: false,
			onResponse: undefined,
			onProviderStreamEvent: undefined,
		})
		.result();

	if (response.stopReason === "error" || response.stopReason === "aborted") {
		if (signal.aborted) throw new Error("Side question timed out.");
		throw new Error(response.errorMessage || "Side question failed.");
	}

	const text = response.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("\n");

	if (!text.trim()) throw new Error("The model replied without any text. Try asking again.");
	return text;
}

export default function (pi: ExtensionAPI) {
	let parent: ExtensionContext | undefined;
	let snapshot: RequestSnapshot | undefined;

	let nextId = 0;
	let closed = false;
	const running = new Set<AbortController>();
	const answers: Answer[] = [];

	let showing = false;
	let closePopup: (() => void) | undefined;

	const prototype = ModelRuntime.prototype;
	const original = prototype.streamSimple;

	function updateStatus(ctx: ExtensionContext) {
		const parts = [];
		if (running.size) parts.push(`${running.size} running`);
		if (answers.length) parts.push(`${answers.length} ready`);

		if (parts.length === 0) {
			ctx.ui.setStatus("btw", undefined);
			return;
		}

		const label = `/btw ${parts.join(" · ")}`;
		ctx.ui.setStatus("btw", ctx.ui.theme.fg("accent", label));
	}

	function showAnswer(ctx: ExtensionContext, answer: Answer) {
		const title = `/btw #${answer.id}${answer.failed ? " · failed" : ""}`;
		const markdown = `${answer.question}\n\n---\n\n${answer.text}`;

		return ctx.ui.custom<void>(
			(tui, _theme, keybindings, done) => {
				closePopup = () => done();

				return createPopup(
					ctx,
					tui,
					keybindings,
					{
						title,
						markdown,
						error: answer.failed,
						onCopy: () => copyToClipboard(answer.text),
					},
					closePopup,
				);
			},
			{ overlay: true, overlayOptions: { anchor: "center", width: "85%", maxHeight: "80%", margin: 1 } },
		);
	}

	async function showAnswers(ctx: ExtensionContext) {
		if (showing || closed) return;

		// Serialize dialogs, not requests, so simultaneous completions cannot replace each other.
		showing = true;

		try {
			while (!closed && answers.length) {
				const answer = answers.shift()!;
				updateStatus(ctx);

				await showAnswer(ctx, answer);
				closePopup = undefined;
			}
		} catch (error) {
			if (!closed) {
				ctx.ui.notify(`Could not show /btw answer: ${errorMessage(error)}`, "error");
			}
		} finally {
			showing = false;
			closePopup = undefined;
		}
	}

	async function runQuestion(ctx: ExtensionContext, question: Question) {
		const { id, text, controller, request } = question;
		const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5 * 60_000)]);

		try {
			const answer = await fetchAnswer(ctx, request, signal);
			if (closed || controller.signal.aborted) return;

			answers.push({ id, question: text, text: answer, failed: false });
		} catch (error) {
			if (closed || controller.signal.aborted) return;

			let message = errorMessage(error);
			if (signal.aborted) message = "Side question timed out.";

			answers.push({ id, question: text, text: message, failed: true });
		} finally {
			running.delete(controller);

			if (!closed) {
				updateStatus(ctx);
				void showAnswers(ctx);
			}
		}
	}

	// Context events precede the final prompt/image projections. Observe the outgoing
	// request instead, so the fork retains the exact prefix sent to the provider.
	const stream: ModelRuntime["streamSimple"] = function (this: ModelRuntime, model, context, options) {
		const isParentRequest = parent && options?.sessionId === parent.sessionManager.getSessionId();

		if (!closed && isParentRequest && !options?.disableContinuation) {
			snapshot = {
				model,
				context: { ...context, messages: context.messages.slice() },
				options: { ...options },
			};
		}

		return original.call(this, model, context, options);
	};

	prototype.streamSimple = stream;

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode === "tui") parent = ctx;
	});

	pi.on("turn_end", (event) => {
		if (!snapshot || event.message.role !== "assistant") return;
		if (event.message.stopReason === "error" || event.message.stopReason === "aborted") return;

		const messages = convertToLlm([event.message, ...event.toolResults]);
		snapshot = {
			...snapshot,
			context: {
				...snapshot.context,
				messages: [...snapshot.context.messages, ...messages],
			},
		};
	});

	pi.on("session_tree", () => {
		snapshot = undefined;
	});
	pi.on("session_compact", () => {
		snapshot = undefined;
	});
	pi.on("model_select", () => {
		snapshot = undefined;
	});

	pi.registerCommand("btw", {
		description: "Ask a background side question without changing the conversation",
		handler: async (args, ctx) => {
			if (ctx.mode !== "tui") {
				ctx.ui.notify("/btw requires interactive mode", "error");
				return;
			}

			const text = args.trim();
			if (!text) {
				ctx.ui.notify("Usage: /btw <question>", "info");
				return;
			}

			const source = snapshot;
			const model = source?.model ?? ctx.model;
			if (!model) {
				ctx.ui.notify("No model selected", "error");
				return;
			}

			const imagesBlocked = pi.getSettings().images?.blockImages ?? false;
			const context = createFork(ctx, source?.context, text, imagesBlocked);

			let options: ModelsSimpleStreamOptions;
			if (source) {
				options = { ...source.options };
			} else {
				const reasoning = ctx.thinkingLevel === "off" ? undefined : ctx.thinkingLevel;
				options = { reasoning };
			}
			options.sessionId = ctx.sessionManager.getSessionId();

			const controller = new AbortController();
			const question: Question = {
				id: ++nextId,
				text,
				controller,
				request: { model, context, options },
			};

			running.add(controller);
			updateStatus(ctx);
			void runQuestion(ctx, question);
		},
	});

	pi.on("session_shutdown", (_event, ctx) => {
		closed = true;
		parent = undefined;
		snapshot = undefined;

		// A later wrapper may still reference ours; leave it inactive rather than removing theirs.
		if (prototype.streamSimple === stream) {
			prototype.streamSimple = original;
		}

		for (const controller of running) {
			controller.abort();
		}
		running.clear();
		answers.length = 0;

		closePopup?.();
		closePopup = undefined;

		if (ctx.mode === "tui") ctx.ui.setStatus("btw", undefined);
	});
}

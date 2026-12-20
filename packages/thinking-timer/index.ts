import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Loader } from "@earendil-works/pi-tui";
import { formatElapsed } from "../../lib/time.js";
import { RunTimer, type RunTimerOptions } from "../../lib/run-timer.js";

type WorkingLoader = Loader & { kind?: string };
type LoaderInternals = { getRenderedIndicator(this: WorkingLoader): string };

/**
 * Append the elapsed clock to pi's spinner. We patch the indicator instead of
 * taking the `setWorkingMessage` slot so the native spinner keeps animating
 * and other extensions' messages stay visible.
 */
export function registerThinkingTimer(pi: ExtensionAPI, options: RunTimerOptions = {}): void {
	const timer = new RunTimer(options);
	let context: ExtensionContext | undefined;

	const prototype = Loader.prototype as unknown as LoaderInternals;
	const originalIndicator = prototype.getRenderedIndicator;
	const renderIndicator: LoaderInternals["getRenderedIndicator"] = function () {
		const spinner = originalIndicator.call(this);
		if (this.kind !== "working" || !spinner || !context) return spinner;

		const elapsed = timer.elapsedMs();
		if (elapsed === undefined) return spinner;
		return `${spinner} ${context.ui.theme.fg("dim", formatElapsed(elapsed))}`;
	};
	prototype.getRenderedIndicator = renderIndicator;

	const startRun = (ctx: ExtensionContext) => {
		if (ctx.mode !== "tui" || timer.running) return;
		context = ctx;
		timer.start();
	};

	const stopRun = () => {
		timer.stop();
		context = undefined;
	};

	pi.on("input", (_event, ctx) => {
		if (ctx.mode === "tui" && ctx.isIdle()) timer.noteInput();
	});

	pi.on("before_agent_start", (event, ctx) => {
		// Only a user prompt has a waiting submitter to credit; custom runs
		// time from their own start.
		if (event.messageType !== "user") timer.forgetSubmission();
		startRun(ctx);
	});

	pi.on("agent_start", (_event, ctx) => startRun(ctx));

	// agent_end also fires between retries and continuations, before the request is finished.
	pi.on("agent_settled", stopRun);
	pi.on("session_shutdown", () => {
		stopRun();
		if (prototype.getRenderedIndicator === renderIndicator) {
			prototype.getRenderedIndicator = originalIndicator;
		}
	});
}

export default function (pi: ExtensionAPI): void {
	registerThinkingTimer(pi);
}

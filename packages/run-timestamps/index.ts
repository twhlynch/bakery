import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { RunTimer } from "../../lib/run-timer.js";
import { formatRunTiming, type RunTiming } from "./timing.js";
import { RunTimingComponent } from "./view.js";

export const RUN_TIMING_ENTRY = "run-timestamp";

export interface RunTimestampsOptions {
	/** Clock, injectable for tests. */
	now?: () => number;
}

/**
 * Leave a timestamp and duration after every run. Custom entries render in
 * the transcript without entering model context, unlike custom messages.
 */
export function registerRunTimestamps(pi: ExtensionAPI, options: RunTimestampsOptions = {}): void {
	const now = options.now ?? (() => Date.now());
	const timer = new RunTimer({ now });

	pi.registerEntryRenderer<RunTiming>(RUN_TIMING_ENTRY, (entry, { expanded }, theme) => {
		const timing = entry.data;
		if (!timing || typeof timing.timestamp !== "number") {
			return new RunTimingComponent(theme.fg("dim", "—"));
		}
		return new RunTimingComponent(theme.fg("dim", formatRunTiming(timing, expanded)));
	});

	pi.on("input", (_event, ctx) => {
		if (ctx.isIdle()) timer.noteInput();
	});

	pi.on("before_agent_start", (event) => {
		// Custom runs have no submitter to credit.
		if (event.messageType !== "user") timer.forgetSubmission();
		timer.start();
	});

	pi.on("agent_start", () => {
		timer.start();
	});

	// agent_end fires between turns and retries; only the settled run is whole.
	pi.on("agent_settled", () => {
		const timing: RunTiming = {
			timestamp: now(),
			durationMs: timer.elapsedMs(),
		};
		timer.stop();
		pi.appendEntry(RUN_TIMING_ENTRY, timing);
	});

	pi.on("session_shutdown", () => {
		timer.stop();
	});
}

export default function (pi: ExtensionAPI): void {
	registerRunTimestamps(pi);
}

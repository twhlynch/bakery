import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { watchBlockingPrompts } from "../../lib/watch-blocking-prompts.js";
import { KeepAwake, spawnCaffeinate, type SpawnCaffeinate } from "./keep-awake.js";

export interface CaffeinateOptions {
	/** Override the caffeinate spawner, for tests. */
	spawn?: SpawnCaffeinate;
}

export function registerCaffeinate(pi: ExtensionAPI, options: CaffeinateOptions = {}): void {
	const keepAwake = new KeepAwake(options.spawn ?? spawnCaffeinate);
	let restorePrompts: (() => void) | undefined;

	pi.on("session_start", (_event, ctx) => {
		// A restart without a shutdown must not stack wrappers.
		restorePrompts?.();
		keepAwake.startSession();

		restorePrompts = watchBlockingPrompts(ctx.ui, (pending) => {
			keepAwake.setPromptsOpen(pending > 0);
		});
	});

	pi.on("agent_start", () => {
		keepAwake.setRunning(true);
	});

	// agent_end fires between retries and continuations; only the settled run
	// is final.
	pi.on("agent_settled", () => {
		keepAwake.setRunning(false);
	});

	pi.on("session_shutdown", () => {
		restorePrompts?.();
		restorePrompts = undefined;
		keepAwake.shutdown();
	});
}

export default function (pi: ExtensionAPI): void {
	registerCaffeinate(pi);
}

import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readAllowByDefault, readToggleFromBranch, TOGGLE_ENTRY } from "./settings.js";

let instanceCounter = 0;

export default function (pi: ExtensionAPI) {
	instanceCounter += 1;
	const internalCommandName = `reload-agent-now-${process.pid}-${instanceCounter}`;

	let allowByDefault = false;
	let allowed = false;
	let settingsRead = false;
	let reloadPending = false;
	let pendingToken = 0;
	let scheduleCounter = 0;

	const reloadNow = async (ctx: ExtensionCommandContext): Promise<void> => {
		const ui = ctx.ui;

		if (!ctx.isIdle()) {
			ctx.ui.notify("Wait for the current turn to end before reloading.", "warning");
			return;
		}

		if (!allowed) {
			ctx.ui.notify("Agent reload is off, so nothing reloaded.", "error");
			return;
		}

		try {
			await ctx.reload();
		} catch (error) {
			try {
				ui.notify(`Reload failed: ${error instanceof Error ? error.message : String(error)}`, "error");
			} catch {
				// The runner is gone; Pi's own error handling reports the failure.
			}
		}
	};

	const ensureInitialized = (ctx: ExtensionContext) => {
		if (settingsRead) {
			return;
		}

		allowByDefault = readAllowByDefault(pi.getSettings());
		allowed = readToggleFromBranch(ctx.sessionManager.getBranch(), allowByDefault);
		settingsRead = true;
	};

	const restoreToggle = (ctx: ExtensionContext) => {
		allowed = readToggleFromBranch(ctx.sessionManager.getBranch(), allowByDefault);
	};

	pi.on("session_start", (_event, ctx) => {
		allowByDefault = readAllowByDefault(pi.getSettings());
		settingsRead = true;
		restoreToggle(ctx);
		reloadPending = false;
		pendingToken = 0;
	});

	pi.on("session_tree", (_event, ctx) => {
		ensureInitialized(ctx);
		restoreToggle(ctx);
		reloadPending = false;
		pendingToken = 0;
	});

	// Tool contexts have no reload(). Send the internal reload command at agent_settled
	// so it cannot run mid-tool-call or while streaming.
	pi.on("agent_settled", (event) => {
		if (!reloadPending) {
			return;
		}

		reloadPending = false;

		if (event.aborted) {
			pendingToken = 0;
			return;
		}

		pi.sendUserMessage(`/${internalCommandName} ${pendingToken}`, { expandPromptTemplates: true });
	});

	pi.registerTool({
		name: "reload_pi",
		label: "Reload Pi",
		description:
			"Call only when agent reload is on, after editing extensions or settings in this session. Turn it on with reloadAgent.allowByDefault: true in settings.json or /reload-agent on; otherwise the call fails. At the end of the current turn, it reloads extensions, skills, prompt templates, themes, and context files from disk, like /reload.",
		parameters: Type.Object({}, { additionalProperties: false }),
		async execute(_toolCallId, _input, signal, _onUpdate, ctx) {
			if (signal?.aborted) {
				throw new Error("Reload cancelled.");
			}

			// SDK hosts that never bind extensions never emit session_start.
			ensureInitialized(ctx);

			if (!allowed) {
				throw new Error(
					"Agent reload is off. Turn it on with reloadAgent.allowByDefault: true in settings.json or /reload-agent on.",
				);
			}

			scheduleCounter += 1;
			pendingToken = scheduleCounter;
			reloadPending = true;

			return {
				content: [
					{
						type: "text",
						text: "Reload scheduled for the end of the current turn.",
					},
				],
				details: { scheduled: true },
			};
		},
	});

	pi.registerCommand(internalCommandName, {
		description: "Internal: reload Pi for a scheduled reload_pi call",
		handler: async (args, ctx) => {
			if (pendingToken === 0 || args.trim() !== String(pendingToken)) {
				return;
			}

			if (!ctx.isIdle()) {
				// Compaction can end without agent_settled; re-dispatch once idle.
				reloadPending = true;
				void ctx
					.waitForIdle()
					.then(() => {
						if (pendingToken === 0 || !reloadPending) {
							return;
						}

						reloadPending = false;
						pi.sendUserMessage(`/${internalCommandName} ${pendingToken}`, {
							expandPromptTemplates: true,
						});
					})
					.catch(() => {});

				return;
			}

			pendingToken = 0;
			reloadPending = false;
			await reloadNow(ctx);
		},
	});

	pi.registerCommand("reload-agent", {
		description:
			"Show or change agent reload for this session, or reload now while on and idle (on|off|status|now)",
		handler: async (args, ctx) => {
			ensureInitialized(ctx);

			const action = args.trim().toLowerCase();

			if (action === "now") {
				await reloadNow(ctx);
				return;
			}

			if (action === "on" || action === "off") {
				allowed = action === "on";
				pi.appendEntry(TOGGLE_ENTRY, { allowed });
				ctx.ui.notify(`Agent reload ${allowed ? "on" : "off"} for this session.`, "info");
				return;
			}

			if (action === "" || action === "status") {
				const allowedLabel = allowed ? "on" : "off";
				const defaultLabel = allowByDefault ? "on" : "off";

				ctx.ui.notify(
					`Agent reload: ${allowedLabel} (settings default: ${defaultLabel}). /reload-agent on|off changes this session only.`,
					"info",
				);
				return;
			}

			ctx.ui.notify("Usage: /reload-agent [on|off|status|now] (no argument shows status)", "error");
		},
	});
}

import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import {
	type ExtensionAPI,
	type ExtensionCommandContext,
	type SessionInfo,
	SessionManager,
} from "@earendil-works/pi-coding-agent";

type ListSessions = (cwd: string, sessionDir?: string) => Promise<SessionInfo[]>;

const listSessions: ListSessions = (cwd, sessionDir) => SessionManager.list(cwd, sessionDir);

const BUSY_MESSAGE = "Wait for the current response to finish, then run /resume-latest again.";
const CANCELLED_MESSAGE = "Resume cancelled. You are still in the current session.";

let armedSwitchTarget: string | undefined;
let resumeInFlight = false;
let pendingConfirmController: AbortController | undefined;

function errorMessage(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}

	return String(error);
}

function notifySafely(ctx: ExtensionCommandContext, message: string, level: "warning" | "error" | "info"): void {
	try {
		ctx.ui.notify(message, level);
	} catch {
		// The ctx is stale after teardown; Pi's own error handling reports the failure.
	}
}

function resolvedPath(path: string): string {
	const absolute = resolve(path);

	try {
		if (existsSync(absolute)) {
			return realpathSync(absolute);
		}
	} catch {
		// Fall through to the unresolved absolute path.
	}

	return absolute;
}

function isSamePath(firstPath: string, secondPath: string): boolean {
	const first = resolvedPath(firstPath);
	const second = resolvedPath(secondPath);

	if (process.platform === "win32") {
		return first.toLowerCase() === second.toLowerCase();
	}

	return first === second;
}

function findLatestOtherSession(sessions: readonly SessionInfo[], currentSessionFile: string | undefined) {
	const currentPath = currentSessionFile === undefined ? undefined : resolvedPath(currentSessionFile);

	// Sort by modified descending ourselves; SessionManager.list documents no ordering.
	// Header-only forks with no utterances never win.
	const candidates = [...sessions]
		.filter((session) => (session.messageCount ?? 1) > 0)
		.sort((first, second) => second.modified.getTime() - first.modified.getTime());

	for (const candidate of candidates) {
		if (currentPath !== undefined && isSamePath(candidate.path, currentPath)) {
			continue;
		}

		if (candidate.cwd && !existsSync(candidate.cwd)) {
			continue;
		}

		if (!existsSync(candidate.path)) {
			continue;
		}

		return candidate;
	}

	return undefined;
}

async function listSessionsOrNotify(
	ctx: ExtensionCommandContext,
	listSessionsOverride: ListSessions,
): Promise<SessionInfo[] | undefined> {
	try {
		return await listSessionsOverride(ctx.cwd, ctx.sessionManager.getSessionDir());
	} catch (error) {
		notifySafely(ctx, `Could not list sessions: ${errorMessage(error)}`, "error");
		return undefined;
	}
}

/** Resume the last-used session other than the current one. */
export async function resumeLatest(
	ctx: ExtensionCommandContext,
	listSessionsOverride: ListSessions = listSessions,
): Promise<void> {
	if (resumeInFlight) {
		return;
	}

	resumeInFlight = true;

	try {
		await resumeLatestInner(ctx, listSessionsOverride);
	} finally {
		resumeInFlight = false;
	}
}

async function resumeLatestInner(
	ctx: ExtensionCommandContext,
	listSessionsOverride: ListSessions = listSessions,
): Promise<void> {
	if (!ctx.isIdle()) {
		ctx.ui.notify(BUSY_MESSAGE, "warning");
		return;
	}

	const sessionsOrUndefined = await listSessionsOrNotify(ctx, listSessionsOverride);

	if (sessionsOrUndefined === undefined) {
		return;
	}

	let sessions = sessionsOrUndefined;

	let currentSessionFile: string | undefined;
	let hasUnsavedEntries = false;
	let consentedEntryCount = 0;

	try {
		if (!ctx.isIdle() || ctx.hasPendingMessages()) {
			notifySafely(ctx, BUSY_MESSAGE, "warning");
			return;
		}

		currentSessionFile = ctx.sessionManager.getSessionFile();
		consentedEntryCount = ctx.sessionManager.getEntries().length;
		hasUnsavedEntries = currentSessionFile === undefined && consentedEntryCount > 0;
	} catch {
		// The ctx went stale while listing (session replaced or reloaded meanwhile).
		return;
	}

	if (hasUnsavedEntries) {
		let confirmed = false;

		const controller = new AbortController();
		pendingConfirmController = controller;

		try {
			confirmed = await ctx.ui.confirm(
				"Discard unsaved session?",
				"Resume the latest session instead? The current in-memory session has no saved file and will be discarded.",
				{ signal: controller.signal },
			);
		} catch {
			return;
		} finally {
			if (pendingConfirmController === controller) {
				pendingConfirmController = undefined;
			}
		}

		if (!confirmed) {
			notifySafely(ctx, CANCELLED_MESSAGE, "info");
			return;
		}

		// The dialog can stay open indefinitely; re-list so "latest" is current.
		const relistedSessions = await listSessionsOrNotify(ctx, listSessionsOverride);

		if (relistedSessions === undefined) {
			return;
		}

		sessions = relistedSessions;

		try {
			if (!ctx.isIdle() || ctx.hasPendingMessages()) {
				notifySafely(ctx, BUSY_MESSAGE, "warning");
				return;
			}

			const recheckedFile = ctx.sessionManager.getSessionFile();
			const recheckedCount = ctx.sessionManager.getEntries().length;

			if (recheckedFile !== currentSessionFile || recheckedCount !== consentedEntryCount) {
				notifySafely(ctx, CANCELLED_MESSAGE, "info");
				return;
			}
		} catch {
			return;
		}
	}

	const latestOtherSession = findLatestOtherSession(sessions, currentSessionFile);

	if (!latestOtherSession) {
		notifySafely(ctx, "No other session to resume.", "info");
		return;
	}

	armedSwitchTarget = latestOtherSession.path;

	try {
		const result = await ctx.switchSession(latestOtherSession.path);

		if (result.cancelled) {
			notifySafely(ctx, CANCELLED_MESSAGE, "warning");
		}
	} catch (error) {
		notifySafely(ctx, `Could not resume session: ${errorMessage(error)}`, "error");
	} finally {
		if (armedSwitchTarget === latestOtherSession.path) {
			armedSwitchTarget = undefined;
		}
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_shutdown", () => {
		pendingConfirmController?.abort();
	});

	// Close the check-to-teardown window for this command's own switch only:
	// refuse it if work started meanwhile, without vetoing unrelated switches.
	pi.on("session_before_switch", (event, ctx) => {
		if (armedSwitchTarget === undefined) {
			return;
		}

		if (event.reason !== "resume" || event.targetSessionFile === undefined) {
			return;
		}

		if (!isSamePath(event.targetSessionFile, armedSwitchTarget)) {
			return;
		}

		if (!existsSync(armedSwitchTarget)) {
			return { cancel: true };
		}

		if (!ctx.isIdle() || ctx.hasPendingMessages()) {
			return { cancel: true };
		}
	});

	pi.registerCommand("resume-latest", {
		description: "Resume the last-used session other than the current one",
		handler: async (args, ctx) => {
			if (args.trim()) {
				ctx.ui.notify("Usage: /resume-latest", "error");
				return;
			}

			await resumeLatest(ctx);
		},
	});
}

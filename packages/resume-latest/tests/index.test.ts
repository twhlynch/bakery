import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import {
	type ExtensionAPI,
	type ExtensionCommandContext,
	type ExtensionContext,
	type RegisteredCommand,
	type SessionInfo,
} from "@earendil-works/pi-coding-agent";
import registerResumeLatest, { resumeLatest } from "../index.js";

const sessionRoot = mkdtempSync(join(tmpdir(), "resume-latest-test-"));

function session(name: string, modifiedMs = 0, messageCount = 1, cwd: string = sessionRoot): SessionInfo {
	const path = join(sessionRoot, `${name}.jsonl`);
	writeFileSync(path, "{}\n");

	return {
		path,
		id: name,
		cwd,
		created: new Date(0),
		modified: new Date(modifiedMs),
		messageCount,
		firstMessage: "",
		allMessagesText: "",
	};
}

test.after(() => {
	rmSync(sessionRoot, { recursive: true, force: true });
});

interface FixtureOptions {
	idle?: boolean;
	currentFile?: string;
	cancelled?: boolean;
	switchThrows?: boolean;
	confirm?: boolean;
	onConfirm?: () => void;
	entries?: unknown[];
	onSwitch?: (path: string) => boolean;
}

function createContext(options: FixtureOptions) {
	const notifications: { message: string; level: string | undefined }[] = [];
	const switchedTo: string[] = [];
	let idle = options.idle ?? true;

	const ctx = {
		cwd: sessionRoot,
		isIdle: () => idle,
		hasPendingMessages: () => false,
		ui: {
			notify(message: string, level?: string) {
				notifications.push({ message, level });
			},
			confirm: async () => {
				options.onConfirm?.();
				return options.confirm ?? true;
			},
		},
		sessionManager: {
			getSessionDir: () => sessionRoot,
			getSessionFile: () => options.currentFile,
			getEntries: () => options.entries ?? [],
		},
		switchSession: async (path: string) => {
			if (options.switchThrows) {
				throw new Error("session file deleted");
			}

			if (options.onSwitch?.(path)) {
				return { cancelled: true };
			}

			switchedTo.push(path);
			return { cancelled: options.cancelled ?? false };
		},
	} as unknown as ExtensionCommandContext;

	const setIdle = (next: boolean) => {
		idle = next;
	};

	return { ctx, notifications, switchedTo, setIdle };
}

test("switches to the most recently modified session other than the current one", async () => {
	const current = session("current", 300);
	const older = session("older", 100);
	const newest = session("newest", 200);
	const { ctx, switchedTo } = createContext({ currentFile: current.path });

	await resumeLatest(ctx, async () => [older, current, newest]);

	assert.deepEqual(switchedTo, [newest.path]);
});

test("skips header-only sessions with no utterances", async () => {
	const emptyFork = session("empty-fork", 500, 0);
	const real = session("real", 100);
	const { ctx, switchedTo } = createContext({});

	await resumeLatest(ctx, async () => [emptyFork, real]);

	assert.deepEqual(switchedTo, [real.path]);
});

test("skips sessions whose working directory no longer exists", async () => {
	const orphan = session("orphan", 500, 1, "/nonexistent-resume-latest-cwd");
	const real = session("real2", 100);
	const { ctx, switchedTo } = createContext({});

	await resumeLatest(ctx, async () => [orphan, real]);

	assert.deepEqual(switchedTo, [real.path]);
});

test("forwards cwd and session dir to the list function", async () => {
	const { ctx } = createContext({});
	const calls: [string, string | undefined][] = [];

	await resumeLatest(ctx, async (cwd, sessionDir) => {
		calls.push([cwd, sessionDir]);
		return [];
	});

	assert.deepEqual(calls, [[sessionRoot, sessionRoot]]);
});

test("notifies instead of switching when no other session exists", async () => {
	const current = session("only", 100);
	const { ctx, notifications, switchedTo } = createContext({ currentFile: current.path });

	await resumeLatest(ctx, async () => [current]);

	assert.deepEqual(switchedTo, []);
	assert.equal(notifications.length, 1);
	assert.match(notifications[0]?.message ?? "", /No other session/);
});

test("waits while the agent is busy", async () => {
	const { ctx, notifications, switchedTo } = createContext({ idle: false });

	await resumeLatest(ctx, async () => [session("older2")]);

	assert.deepEqual(switchedTo, []);
	assert.equal(notifications[0]?.level, "warning");
});

test("waits if the agent became busy while listing sessions", async () => {
	const { ctx, notifications, switchedTo, setIdle } = createContext({});

	await resumeLatest(ctx, async () => {
		setIdle(false);
		return [session("older3")];
	});

	assert.deepEqual(switchedTo, []);
	assert.equal(notifications[0]?.level, "warning");
});

test("reports a cancelled switch", async () => {
	const { ctx, notifications } = createContext({ cancelled: true });

	await resumeLatest(ctx, async () => [session("older4")]);

	assert.match(notifications[0]?.message ?? "", /still in the current session/);
});

test("reports a failed switch instead of throwing", async () => {
	const { ctx, notifications } = createContext({ switchThrows: true });

	await resumeLatest(ctx, async () => [session("older5")]);

	assert.match(notifications[0]?.message ?? "", /session file deleted/);
	assert.equal(notifications[0]?.level, "error");
});

test("excludes the current session across equivalent path spellings", async () => {
	const current = session("current2");
	const older = session("older6");
	const { ctx, switchedTo } = createContext({
		currentFile: join(sessionRoot, "..", basename(sessionRoot), "current2.jsonl"),
	});

	await resumeLatest(ctx, async () => [current, older]);

	assert.deepEqual(switchedTo, [older.path]);
});

test("asks before discarding an unsaved in-memory session", async () => {
	const declined = createContext({ entries: [{ type: "message" }], confirm: false });

	await resumeLatest(declined.ctx, async () => [session("older7")]);

	assert.deepEqual(declined.switchedTo, []);
	assert.match(declined.notifications[0]?.message ?? "", /still in the current session/);

	const accepted = createContext({ entries: [{ type: "message" }], confirm: true });
	const target = session("older8");

	await resumeLatest(accepted.ctx, async () => [target]);

	assert.deepEqual(accepted.switchedTo, [target.path]);
});

test("reports listing failures instead of throwing", async () => {
	const { ctx, notifications } = createContext({});

	await resumeLatest(ctx, async () => {
		throw new Error("disk gone");
	});

	assert.match(notifications[0]?.message ?? "", /disk gone/);
	assert.equal(notifications[0]?.level, "error");
});

function createExtension() {
	const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
	let command: RegisteredCommand | undefined;

	const pi = {
		on(event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) {
			handlers.set(event, handler);
		},
		registerCommand(name: string, options: Omit<RegisteredCommand, "name" | "sourceInfo">) {
			command = { ...options, name, sourceInfo: {} as RegisteredCommand["sourceInfo"] };
		},
	} as unknown as ExtensionAPI;

	return { pi, handlers, getCommand: () => command };
}

test("the registered handler rejects arguments", async () => {
	const extension = createExtension();

	registerResumeLatest(extension.pi);

	const command = extension.getCommand();
	assert.ok(command);

	const notifications: string[] = [];
	const ctx = {
		ui: {
			notify(message: string) {
				notifications.push(message);
			},
		},
	} as unknown as ExtensionCommandContext;

	await command.handler("extra", ctx);

	assert.deepEqual(notifications, ["Usage: /resume-latest"]);
});

test("session_before_switch veto is scoped to this command's own switch", async () => {
	const extension = createExtension();

	registerResumeLatest(extension.pi);

	const handler = extension.handlers.get("session_before_switch");
	assert.ok(handler);

	const busyCtx = { isIdle: () => false, hasPendingMessages: () => false } as unknown as ExtensionContext;

	// Unrelated switches are never vetoed, even while busy.
	assert.equal(handler({ reason: "resume", targetSessionFile: "/sessions/x.jsonl" }, busyCtx), undefined);
	assert.equal(handler({ reason: "new" }, busyCtx), undefined);

	const target = session("veto-target", 10);

	for (const busy of [
		{ isIdle: () => false, hasPendingMessages: () => false },
		{ isIdle: () => true, hasPendingMessages: () => true },
	]) {
		const busySwitchCtx = busy as unknown as ExtensionContext;
		const { ctx, notifications } = createContext({
			onSwitch: (path) =>
				(
					handler({ reason: "resume", targetSessionFile: path }, busySwitchCtx) as
						{ cancel?: boolean } | undefined
				)?.cancel === true,
		});

		await resumeLatest(ctx, async () => [target]);

		assert.match(notifications[0]?.message ?? "", /still in the current session/);
	}
});

test("a concurrent invocation returns without listing again", async () => {
	const { ctx, switchedTo } = createContext({});
	let listCalls = 0;
	let releaseList: (() => void) | undefined;

	const blockingList = async () => {
		listCalls += 1;
		await new Promise<void>((resolve) => {
			releaseList = resolve;
		});
		return [session("concurrent-target")];
	};

	const first = resumeLatest(ctx, blockingList);
	const second = resumeLatest(ctx, blockingList);

	await second;
	assert.equal(listCalls, 1);

	releaseList?.();
	await first;
	assert.equal(switchedTo.length, 1);
});

test("aborts when entries were appended while the discard confirm was open", async () => {
	const entries: unknown[] = [{ type: "message" }];
	const { ctx, notifications, switchedTo } = createContext({
		entries,
		onConfirm: () => {
			entries.push({ type: "message" });
		},
	});

	await resumeLatest(ctx, async () => [session("confirm-target")]);

	assert.deepEqual(switchedTo, []);
	assert.match(notifications[0]?.message ?? "", /still in the current session/);
});

test("re-lists after the discard confirm so a newer session wins", async () => {
	const entries: unknown[] = [{ type: "message" }];
	const target = session("confirm-stale-target", 100);
	const { ctx, switchedTo } = createContext({ entries });
	let listCalls = 0;

	const freshTarget = session("confirm-fresh-target", 999);

	await resumeLatest(ctx, async () => {
		listCalls += 1;

		if (listCalls === 1) {
			return [target];
		}

		return [freshTarget, target];
	});

	assert.deepEqual(switchedTo, [freshTarget.path]);
});

test("the veto cancels this switch when the armed target was deleted", async () => {
	const extension = createExtension();

	registerResumeLatest(extension.pi);

	const handler = extension.handlers.get("session_before_switch");
	assert.ok(handler);

	const target = session("deleted-target", 10);
	const idleCtx = { isIdle: () => true, hasPendingMessages: () => false } as unknown as ExtensionContext;
	const { ctx, notifications, switchedTo } = createContext({
		onSwitch: (path) => {
			rmSync(path);
			return (
				(handler({ reason: "resume", targetSessionFile: path }, idleCtx) as { cancel?: boolean } | undefined)
					?.cancel === true
			);
		},
	});

	await resumeLatest(ctx, async () => [target]);

	assert.deepEqual(switchedTo, []);
	assert.match(notifications[0]?.message ?? "", /still in the current session/);
});

test("an open discard confirm is aborted on shutdown and releases the guard", async () => {
	const extension = createExtension();

	registerResumeLatest(extension.pi);

	const shutdownHandler = extension.handlers.get("session_shutdown");
	assert.ok(shutdownHandler);

	const entries: unknown[] = [{ type: "message" }];
	const { ctx, switchedTo } = createContext({ entries });

	const mutableCtx = ctx as unknown as {
		ui: { confirm: (title: string, message: string, options?: { signal?: AbortSignal }) => Promise<boolean> };
	};
	mutableCtx.ui.confirm = (_title, _message, options) =>
		new Promise<boolean>((resolve) => {
			options?.signal?.addEventListener("abort", () => resolve(false));
		});

	const pending = resumeLatest(ctx, async () => [session("abort-target")]);

	await new Promise((resolve) => setImmediate(resolve));
	shutdownHandler({}, ctx);
	await pending;

	assert.deepEqual(switchedTo, []);

	const target = session("after-abort-target");
	const afterAbort = createContext({});

	await resumeLatest(afterAbort.ctx, async () => [target]);
	assert.deepEqual(afterAbort.switchedTo, [target.path]);
});

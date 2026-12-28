import assert from "node:assert/strict";
import { test } from "node:test";
import type {
	ExtensionAPI,
	ExtensionCommandContext,
	ExtensionContext,
	RegisteredCommand,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import reloadAgent from "../index.js";
import { readAllowByDefault, readToggleFromBranch, TOGGLE_ENTRY } from "../settings.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;

function textOf(result: Awaited<ReturnType<ToolDefinition["execute"]>>): string {
	const firstBlock = result.content[0];

	if (firstBlock?.type !== "text") {
		return "";
	}

	return firstBlock.text;
}

function createFixture(initialSettings: unknown, initialBranch: unknown[] = []) {
	const handlers = new Map<string, Handler>();
	const commands = new Map<string, RegisteredCommand>();
	const sentMessages: { content: string; options: unknown }[] = [];
	const branch: unknown[] = [...initialBranch];
	let currentSettings = initialSettings;
	let tool: ToolDefinition | undefined;

	const pi = {
		on(event: string, handler: Handler) {
			assert.ok(!handlers.has(event), `duplicate handler for ${event}`);
			handlers.set(event, handler);
		},
		registerTool(definition: ToolDefinition) {
			tool = definition;
		},
		registerCommand(name: string, options: Omit<RegisteredCommand, "name" | "sourceInfo">) {
			commands.set(name, { ...options, name, sourceInfo: {} as RegisteredCommand["sourceInfo"] });
		},
		getSettings: () => currentSettings,
		sendUserMessage(content: string, options?: unknown) {
			sentMessages.push({ content, options });
		},
		appendEntry(customType: string, data?: unknown) {
			branch.push({ type: "custom", customType, data });
		},
	} as unknown as ExtensionAPI;

	reloadAgent(pi);
	assert.ok(tool, "reload-agent did not register a tool");
	assert.equal(tool.name, "reload_pi");

	const internalName = [...commands.keys()].find((name) => name.startsWith("reload-agent-now-"));
	assert.ok(internalName, "reload-agent did not register its internal command");
	assert.ok(commands.has("reload-agent"), "reload-agent did not register the toggle command");

	const makeCtx = (branchEntries: unknown[] = branch) =>
		({
			sessionManager: {
				getBranch: () => branchEntries,
			},
		}) as unknown as ExtensionContext;

	const fire = (event: string, payload: unknown, ctx: ExtensionContext = makeCtx()) => {
		const handler = handlers.get(event);
		assert.ok(handler, `no handler registered for ${event}`);
		handler(payload, ctx);
	};

	const startSession = (branchEntries?: unknown[]) => {
		fire("session_start", {}, makeCtx(branchEntries));
	};

	const settleAgent = (aborted = false) => {
		fire("agent_settled", { aborted });
	};

	const moveTree = (branchEntries: unknown[]) => {
		fire("session_tree", {}, makeCtx(branchEntries));
	};

	const callTool = async (signal: AbortSignal = new AbortController().signal) => {
		return tool!.execute("call", {}, signal, undefined, makeCtx() as never);
	};

	const runCommand = async (
		name: string,
		args: string,
		idle = true,
		reloadThrows = false,
		waitForIdleImpl?: () => Promise<void>,
	) => {
		const command = commands.get(name);
		assert.ok(command, `no command registered for ${name}`);

		const notifications: { message: string; level: string | undefined }[] = [];
		let reloads = 0;
		const commandCtx = {
			isIdle: () => idle,
			waitForIdle: waitForIdleImpl ?? (async () => {}),
			ui: {
				notify(message: string, level?: string) {
					notifications.push({ message, level });
				},
			},
			reload: async () => {
				if (reloadThrows) {
					throw new Error("runtime exploded");
				}

				reloads += 1;
			},
		} as unknown as ExtensionCommandContext;

		await command.handler(args, commandCtx);

		return { notifications, reloads };
	};

	const setSettings = (next: unknown) => {
		currentSettings = next;
	};

	return {
		startSession,
		settleAgent,
		moveTree,
		callTool,
		runCommand,
		setSettings,
		sentMessages,
		tool,
		internalName,
		branch,
	};
}

test("readAllowByDefault only accepts an explicit true", () => {
	assert.equal(readAllowByDefault({ reloadAgent: { allowByDefault: true } }), true);
	assert.equal(readAllowByDefault({ reloadAgent: { allowByDefault: false } }), false);
	assert.equal(readAllowByDefault({ reloadAgent: { allowByDefault: "true" } }), false);
	assert.equal(readAllowByDefault({ reloadAgent: null }), false);
	assert.equal(readAllowByDefault({ reloadAgent: {} }), false);
	assert.equal(readAllowByDefault({}), false);
	assert.equal(readAllowByDefault(null), false);
	assert.equal(readAllowByDefault(undefined), false);
});

test("readToggleFromBranch returns the latest toggle, or the default", () => {
	const toggle = (allowed: boolean) => ({ type: "custom", customType: TOGGLE_ENTRY, data: { allowed } });

	assert.equal(readToggleFromBranch([], true), true);
	assert.equal(readToggleFromBranch([toggle(true)], false), true);
	assert.equal(readToggleFromBranch([toggle(true), toggle(false)], true), false);
	assert.equal(
		readToggleFromBranch([toggle(true), { type: "custom", customType: TOGGLE_ENTRY, data: {} }], false),
		true,
	);
	assert.equal(readToggleFromBranch([{ type: "message" }], false), false);
	assert.equal(readToggleFromBranch([null], true), true);
	assert.equal(
		readToggleFromBranch([{ type: "custom", customType: "other", data: { allowed: true } }], false),
		false,
	);
	assert.equal(readToggleFromBranch([{ type: "custom", customType: TOGGLE_ENTRY, data: null }], true), true);
	assert.equal(
		readToggleFromBranch([{ type: "custom", customType: TOGGLE_ENTRY, data: { allowed: "yes" } }], true),
		false,
	);
});

test("the tool is refused while agent reload is off", async () => {
	const fixture = createFixture({});

	fixture.startSession();

	await assert.rejects(() => fixture.callTool(), /off/);

	fixture.settleAgent();
	assert.deepEqual(fixture.sentMessages, []);
});

test("the tool schedules a reload at settle when the settings default allows it", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	fixture.startSession();

	const result = await fixture.callTool();
	assert.match(textOf(result), /Reload scheduled/);
	assert.deepEqual(result.details, { scheduled: true });
	assert.equal(fixture.sentMessages.length, 0);

	fixture.settleAgent();
	assert.equal(fixture.sentMessages.length, 1);
	assert.match(fixture.sentMessages[0]?.content ?? "", new RegExp(`^/${fixture.internalName} \\d+$`));
	assert.deepEqual(fixture.sentMessages[0]?.options, { expandPromptTemplates: true });

	fixture.settleAgent();
	assert.equal(fixture.sentMessages.length, 1);
});

test("the internal dispatch token reloads exactly once", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	fixture.startSession();
	await fixture.callTool();
	fixture.settleAgent();

	const dispatched = fixture.sentMessages[0]?.content ?? "";
	const token = dispatched.slice(dispatched.lastIndexOf(" ") + 1);

	const wrongToken = await fixture.runCommand(fixture.internalName, "999999");
	assert.equal(wrongToken.reloads, 0);

	const first = await fixture.runCommand(fixture.internalName, token);
	assert.equal(first.reloads, 1);

	const replayed = await fixture.runCommand(fixture.internalName, token);
	assert.equal(replayed.reloads, 0);
});

test("a busy internal dispatch re-arms and dispatches again at settle", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	fixture.startSession();
	await fixture.callTool();
	fixture.settleAgent();

	const dispatched = fixture.sentMessages[0]?.content ?? "";
	const token = dispatched.slice(dispatched.lastIndexOf(" ") + 1);

	let releaseIdle: (() => void) | undefined;
	const idleGate = new Promise<void>((resolve) => {
		releaseIdle = resolve;
	});

	const busy = await fixture.runCommand(fixture.internalName, token, false, false, () => idleGate);
	assert.equal(busy.reloads, 0);
	assert.equal(fixture.sentMessages.length, 1);

	fixture.settleAgent();
	assert.equal(fixture.sentMessages.length, 2);
	assert.equal(fixture.sentMessages[1]?.content, dispatched);

	releaseIdle?.();
	await Promise.resolve();
	await Promise.resolve();
	assert.equal(fixture.sentMessages.length, 2);

	const idle = await fixture.runCommand(fixture.internalName, token, true);
	assert.equal(idle.reloads, 1);
});

test("the tool refuses while the turn's signal is aborted", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	fixture.startSession();

	const controller = new AbortController();
	controller.abort();

	await assert.rejects(() => fixture.callTool(controller.signal), /cancelled/);

	fixture.settleAgent();
	assert.deepEqual(fixture.sentMessages, []);
});

test("an aborted settle cancels a scheduled reload", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	fixture.startSession();
	await fixture.callTool();
	fixture.settleAgent(true);

	assert.deepEqual(fixture.sentMessages, []);
});

test("the toggle command changes access for this session and persists across reload", async () => {
	const fixture = createFixture({});

	fixture.startSession();

	const enabled = await fixture.runCommand("reload-agent", "on");
	assert.equal(enabled.notifications.length, 1);
	assert.equal(enabled.notifications[0]?.level, "info");
	assert.match(enabled.notifications[0]?.message ?? "", /reload on/);
	await fixture.callTool();
	fixture.settleAgent();
	assert.equal(fixture.sentMessages.length, 1);

	const disabled = await fixture.runCommand("reload-agent", "off");
	assert.equal(disabled.notifications.length, 1);
	assert.equal(disabled.notifications[0]?.level, "info");
	assert.match(disabled.notifications[0]?.message ?? "", /reload off/);
	await assert.rejects(() => fixture.callTool(), /off/);

	const status = await fixture.runCommand("reload-agent", "status");
	assert.equal(status.notifications.length, 1);
	assert.match(status.notifications[0]?.message ?? "", /settings default: off/);

	const noArg = await fixture.runCommand("reload-agent", "");
	assert.match(noArg.notifications[0]?.message ?? "", /Agent reload:/);

	const bogus = await fixture.runCommand("reload-agent", "bogus");
	assert.equal(bogus.notifications[0]?.level, "error");
	assert.match(bogus.notifications[0]?.message ?? "", /Usage:/);
});

test("a persisted toggle survives into a fresh instance for the same session", async () => {
	const first = createFixture({});

	first.startSession();
	await first.runCommand("reload-agent", "on");

	const reloaded = createFixture({}, first.branch);

	reloaded.startSession();
	await reloaded.callTool();
	reloaded.settleAgent();

	assert.equal(reloaded.sentMessages.length, 1);
});

test("a new session_start re-reads the settings default when no toggle is persisted", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	fixture.startSession();
	await fixture.callTool();

	fixture.setSettings({});
	fixture.startSession([]);

	await assert.rejects(() => fixture.callTool(), /off/);
	fixture.settleAgent();
	assert.equal(fixture.sentMessages.length, 0);
});

test("moving the tree restores the toggle from the current branch", async () => {
	const fixture = createFixture({});

	fixture.startSession();
	await fixture.runCommand("reload-agent", "on");
	const branchWithToggle = [...fixture.branch];

	fixture.moveTree([]);
	await assert.rejects(() => fixture.callTool(), /off/);

	fixture.moveTree(branchWithToggle);
	await fixture.callTool();

	fixture.moveTree([]);
	fixture.settleAgent();
	assert.equal(fixture.sentMessages.length, 0);
});

test("a failing reload is reported, not thrown", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	fixture.startSession();

	const result = await fixture.runCommand("reload-agent", "now", true, true);

	assert.equal(result.reloads, 0);
	assert.equal(result.notifications[0]?.level, "error");
	assert.match(result.notifications[0]?.message ?? "", /Reload failed: runtime exploded/);
});

test("settings are read lazily when session_start never fires", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	await fixture.callTool();
	fixture.settleAgent();

	assert.equal(fixture.sentMessages.length, 1);
});

test("the now action reloads only while allowed and idle", async () => {
	const fixture = createFixture({ reloadAgent: { allowByDefault: true } });

	fixture.startSession();

	const allowedNow = await fixture.runCommand("reload-agent", "now");
	assert.equal(allowedNow.reloads, 1);

	await fixture.runCommand("reload-agent", "off");
	const refusedNow = await fixture.runCommand("reload-agent", "now");
	assert.equal(refusedNow.reloads, 0);
	assert.equal(refusedNow.notifications[0]?.level, "error");
	assert.match(refusedNow.notifications[0]?.message ?? "", /off/);

	await fixture.runCommand("reload-agent", "on");
	const busyNow = await fixture.runCommand("reload-agent", "now", false);
	assert.equal(busyNow.reloads, 0);
	assert.equal(busyNow.notifications[0]?.level, "warning");
});

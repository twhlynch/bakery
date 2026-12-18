import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PromptDialogs } from "../../../lib/watch-blocking-prompts.js";
import { registerCaffeinate } from "../index.js";
import type { CaffeinateProcess } from "../keep-awake.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;

interface FakeProcess {
	alive: boolean;
	kill(): void;
	onExit(callback: () => void): void;
}

function makeProcess(): FakeProcess {
	const proc: FakeProcess = {
		alive: true,
		kill() {
			proc.alive = false;
		},
		onExit() {
			// onExit must exist for the state machine; nothing here fires it.
		},
	};
	return proc;
}

function createFixture() {
	const handlers = new Map<string, Handler[]>();
	const procs: FakeProcess[] = [];
	const releases: Array<() => void> = [];

	const hold = <T>(): Promise<T> => {
		return new Promise<T>((resolve) => {
			releases.push(() => resolve(undefined as T));
		});
	};

	const originalUi: PromptDialogs = {
		select: () => hold(),
		confirm: () => hold(),
		input: () => hold(),
		editor: () => hold(),
		custom: <T>() => hold<T>(),
	};
	const ui = { ...originalUi };
	const factory = () => ({ render: () => [], invalidate: () => {} });

	const ctx = { ui } as unknown as ExtensionContext;

	const pi = {
		on(event: string, handler: Handler) {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
	} as unknown as ExtensionAPI;

	registerCaffeinate(pi, {
		spawn: () => {
			const proc = makeProcess();
			procs.push(proc);
			return proc;
		},
	});

	const fire = (event: string) => {
		for (const handler of handlers.get(event) ?? []) {
			handler({}, ctx);
		}
	};

	// Let a released dialog settle its finally block before asserting.
	const releaseNext = async () => {
		const release = releases.shift();
		assert.ok(release, "no open dialog to release");
		release();
		await setImmediate();
	};

	const liveProcesses = () => procs.filter((proc) => proc.alive);

	return { ui, originalUi, factory, fire, procs, liveProcesses, releaseNext };
}

test("keeps caffeinate running only while the agent works", () => {
	const { fire, procs, liveProcesses } = createFixture();

	fire("session_start");
	assert.equal(procs.length, 0);

	fire("agent_start");
	assert.equal(liveProcesses().length, 1);

	fire("agent_settled");
	assert.equal(liveProcesses().length, 0);
});

test("lets the machine sleep while a blocking dialog holds the agent", async () => {
	const { ui, fire, procs, liveProcesses, releaseNext } = createFixture();

	fire("session_start");
	fire("agent_start");
	assert.equal(liveProcesses().length, 1);

	const dialog = ui.confirm("Allow?", "Run it?");
	assert.equal(liveProcesses().length, 0);

	await releaseNext();
	await dialog;
	assert.equal(procs.length, 2);
	assert.equal(liveProcesses().length, 1);
});

test("stays awake through passive panels such as the todo list", async () => {
	const { ui, factory, fire, liveProcesses, releaseNext } = createFixture();

	fire("session_start");
	fire("agent_start");

	const panel = ui.custom(factory, { overlay: true, overlayOptions: { nonCapturing: true } });
	assert.equal(liveProcesses().length, 1);

	await releaseNext();
	await panel;
	assert.equal(liveProcesses().length, 1);
});

test("catches permission prompts through the generic dialog path", async () => {
	const { ui, factory, fire, procs, liveProcesses, releaseNext } = createFixture();

	fire("session_start");
	fire("agent_start");
	assert.equal(liveProcesses().length, 1);

	// Permission prompts are ordinary blocked ctx.ui dialogs; no plugin-specific
	// signal is needed to notice them.
	const prompt = ui.custom(factory, { blocked: { kind: "permission", message: "Sandbox access" } });
	assert.equal(liveProcesses().length, 0);

	await releaseNext();
	await prompt;
	assert.equal(procs.length, 2);
	assert.equal(liveProcesses().length, 1);
});

test("session shutdown kills caffeinate and restores the ui", () => {
	const { ui, originalUi, fire, procs, liveProcesses } = createFixture();

	fire("session_start");
	fire("agent_start");
	assert.equal(liveProcesses().length, 1);

	fire("session_shutdown");
	assert.equal(liveProcesses().length, 0);
	assert.equal(ui.confirm, originalUi.confirm);
	assert.equal(ui.custom, originalUi.custom);

	// A later run must not restart caffeinate.
	fire("agent_start");
	assert.equal(procs.length, 1);
});

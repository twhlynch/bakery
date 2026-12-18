import assert from "node:assert/strict";
import { test } from "node:test";
import { type CaffeinateProcess, KeepAwake } from "../keep-awake.js";

interface FakeProcess {
	alive: boolean;
	kill(): void;
	onExit(callback: () => void): void;
	/** Simulate the process dying without our kill. */
	die(): void;
}

function makeProcess(): FakeProcess {
	let onExit: (() => void) | undefined;
	const proc: FakeProcess = {
		alive: true,
		// Real processes report their exit even when we killed them.
		kill() {
			proc.alive = false;
			onExit?.();
		},
		onExit(callback) {
			onExit = callback;
		},
		die() {
			proc.alive = false;
			onExit?.();
		},
	};
	return proc;
}

function createFixture(spawnImpl?: () => CaffeinateProcess | undefined) {
	const procs: FakeProcess[] = [];
	const spawn =
		spawnImpl ??
		((): CaffeinateProcess => {
			const proc = makeProcess();
			procs.push(proc);
			return proc;
		});
	const keepAwake = new KeepAwake(spawn);

	return { keepAwake, procs };
}

function liveProcesses(procs: FakeProcess[]) {
	return procs.filter((proc) => proc.alive);
}

test("runs caffeinate for the duration of a settled run", () => {
	const { keepAwake, procs } = createFixture();

	keepAwake.startSession();
	keepAwake.setRunning(true);
	assert.equal(liveProcesses(procs).length, 1);

	keepAwake.setRunning(false);
	assert.equal(liveProcesses(procs).length, 0);
});

test("does nothing while the agent is idle", () => {
	const { keepAwake, procs } = createFixture();

	keepAwake.startSession();
	keepAwake.setRunning(false);

	assert.equal(procs.length, 0);
});

test("pauses caffeinate while a blocking dialog is open", () => {
	const { keepAwake, procs } = createFixture();

	keepAwake.startSession();
	keepAwake.setRunning(true);
	assert.equal(liveProcesses(procs).length, 1);

	keepAwake.setPromptsOpen(true);
	assert.equal(liveProcesses(procs).length, 0);

	keepAwake.setPromptsOpen(false);
	assert.equal(liveProcesses(procs).length, 1);
	assert.equal(procs.length, 2);
});

test("repeated state changes do not respawn caffeinate", () => {
	const { keepAwake, procs } = createFixture();

	keepAwake.startSession();
	keepAwake.setRunning(true);
	keepAwake.setRunning(true);
	keepAwake.setPromptsOpen(true);
	keepAwake.setPromptsOpen(true);

	assert.equal(procs.length, 1);
	assert.equal(liveProcesses(procs).length, 0);

	keepAwake.setPromptsOpen(false);
	keepAwake.setPromptsOpen(false);

	assert.equal(procs.length, 2);
	assert.equal(liveProcesses(procs).length, 1);
});

test("shutdown kills caffeinate and blocks later restarts", () => {
	const { keepAwake, procs } = createFixture();

	keepAwake.startSession();
	keepAwake.setRunning(true);
	keepAwake.shutdown();

	assert.equal(liveProcesses(procs).length, 0);

	keepAwake.setRunning(true);
	keepAwake.setPromptsOpen(false);
	assert.equal(procs.length, 1);
});

test("startSession revives a shut-down instance", () => {
	const { keepAwake, procs } = createFixture();

	keepAwake.startSession();
	keepAwake.setRunning(true);
	keepAwake.shutdown();
	keepAwake.startSession();

	assert.equal(procs.length, 1);
	assert.equal(liveProcesses(procs).length, 0);

	keepAwake.setRunning(true);
	assert.equal(procs.length, 2);
	assert.equal(liveProcesses(procs).length, 1);
});

test("an unexpected exit releases the handle for the next spawn", () => {
	const { keepAwake, procs } = createFixture();

	keepAwake.startSession();
	keepAwake.setRunning(true);
	procs[0].die();
	assert.equal(liveProcesses(procs).length, 0);

	// A later state flip respawns instead of trusting the dead handle.
	keepAwake.setPromptsOpen(true);
	keepAwake.setPromptsOpen(false);
	assert.equal(procs.length, 2);
	assert.equal(liveProcesses(procs).length, 1);
});

test("a failed spawn is retried on the next state change", () => {
	const procs: FakeProcess[] = [];
	let attempts = 0;
	const { keepAwake } = createFixture(() => {
		attempts++;
		if (attempts === 1) {
			return undefined;
		}
		const proc = makeProcess();
		procs.push(proc);
		return proc;
	});

	keepAwake.startSession();
	keepAwake.setRunning(true);
	assert.equal(attempts, 1);

	keepAwake.setRunning(false);
	keepAwake.setRunning(true);
	assert.equal(attempts, 2);
	assert.equal(liveProcesses(procs).length, 1);
});

import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { watchBlockingPrompts, type PromptDialogs } from "./watch-blocking-prompts.js";

function createFixture() {
	const labels: string[] = [];
	const releases: Array<() => void> = [];
	const pendingChanges: number[] = [];

	const hold = <T>(label: string): Promise<T> => {
		labels.push(label);
		return new Promise<T>((resolve) => {
			releases.push(() => resolve(undefined as T));
		});
	};

	const ui: PromptDialogs = {
		select: () => hold("select"),
		confirm: () => hold("confirm"),
		input: () => hold("input"),
		editor: () => hold("editor"),
		custom: <T>() => hold<T>("custom"),
	};
	const original = { ...ui };

	const restore = watchBlockingPrompts(ui, (pending) => pendingChanges.push(pending));

	// The fake custom() never builds the component, but call sites still need a
	// type-correct factory.
	const component = { render: () => [], invalidate: () => {} };
	const factory = () => component;

	// Let the tracked dialog settle its finally block before asserting.
	const releaseNext = async () => {
		const release = releases.shift();
		assert.ok(release, "no open dialog to release");
		release();
		await setImmediate();
	};

	return { ui, original, restore, factory, labels, pendingChanges, releaseNext };
}

test("counts blocking dialogs while they are open", async () => {
	const { ui, releaseNext, pendingChanges } = createFixture();

	const dialog = ui.confirm("Allow?", "Run it?");
	assert.deepEqual(pendingChanges, [1]);

	await releaseNext();
	await dialog;
	assert.deepEqual(pendingChanges, [1, 0]);
});

test("counts overlapping dialogs once each", async () => {
	const { ui, releaseNext, pendingChanges } = createFixture();

	const first = ui.confirm("Allow?", "First?");
	const second = ui.input("Name?", "value");
	assert.deepEqual(pendingChanges, [1, 2]);

	await releaseNext();
	await first;
	await releaseNext();
	await second;
	assert.deepEqual(pendingChanges, [1, 2, 1, 0]);
});

test("passes non-capturing overlays through without counting them", async () => {
	const { ui, factory, releaseNext, pendingChanges, labels } = createFixture();

	const panel = ui.custom(factory, {
		overlay: true,
		overlayOptions: () => ({ anchor: "top-center", nonCapturing: true }),
	});
	assert.deepEqual(pendingChanges, []);
	assert.deepEqual(labels, ["custom"]);

	await releaseNext();
	await panel;
	assert.deepEqual(pendingChanges, []);
});

test("counts capturing overlays and blocked panels", async () => {
	const { ui, factory, releaseNext, pendingChanges } = createFixture();

	const popup = ui.custom(factory, {
		overlay: true,
		overlayOptions: { anchor: "center" },
	});
	assert.deepEqual(pendingChanges, [1]);
	await releaseNext();
	await popup;

	const permission = ui.custom(factory, {
		overlay: true,
		overlayOptions: { anchor: "center", nonCapturing: true },
		blocked: { kind: "permission", message: "Sandbox access" },
	});
	assert.deepEqual(pendingChanges, [1, 0, 1]);
	await releaseNext();
	await permission;
	assert.deepEqual(pendingChanges, [1, 0, 1, 0]);
});

test("restore puts the original methods back", async () => {
	const { ui, original, restore, releaseNext, pendingChanges, labels } = createFixture();

	const tracked = ui.confirm("Allow?", "Run it?");
	assert.deepEqual(pendingChanges, [1]);
	await releaseNext();
	await tracked;

	restore();
	restore();
	assert.equal(ui.confirm, original.confirm);
	assert.equal(ui.custom, original.custom);
	assert.deepEqual(pendingChanges, [1, 0]);

	const untracked = ui.confirm("Allow?", "Again?");
	await releaseNext();
	await untracked;
	assert.deepEqual(pendingChanges, [1, 0]);
	assert.equal(labels.at(-1), "confirm");
});

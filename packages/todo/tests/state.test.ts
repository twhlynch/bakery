import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, emptyState, type TodoState } from "../state.js";

function createTask(state = emptyState(), title = "Task"): TodoState {
	return applyAction(state, { action: "create", title }).state;
}

test("creates short IDs and defaults to pending without an empty description", () => {
	const original = emptyState();
	const change = applyAction(original, { action: "create", title: " First task ", description: " " });

	assert.deepEqual(change.value, { id: "00", title: "First task", status: "pending" });
	assert.equal(change.changed, true);
	assert.equal(change.state.nextId, 1);
	assert.deepEqual(original, emptyState());
});

test("updates only supplied fields, including clearing an optional description", () => {
	const original = applyAction(emptyState(), {
		action: "create",
		title: "First task",
		description: "Original details",
		status: "progress",
	}).state;
	const updated = applyAction(original, { action: "update", id: "00", title: "Renamed", status: "completed" });

	assert.deepEqual(updated.value, {
		id: "00",
		title: "Renamed",
		description: "Original details",
		status: "completed",
	});
	assert.equal(original.tasks[0].title, "First task");
	assert.equal(original.tasks[0].status, "progress");

	const cleared = applyAction(updated.state, { action: "update", id: "00", description: " " });
	assert.deepEqual(cleared.value, { id: "00", title: "Renamed", status: "completed" });
	assert.equal(updated.state.tasks[0].description, "Original details");
});

test("list and get do not change state and ID matching ignores case", () => {
	const state = createTask({ tasks: [], nextId: 10 });
	const listed = applyAction(state, { action: "list" });
	const found = applyAction(state, { action: "get", id: "0A" });

	assert.equal(listed.state, state);
	assert.equal(found.state, state);
	assert.equal(listed.changed, false);
	assert.equal(found.changed, false);
	assert.deepEqual(listed.value, state.tasks);
	assert.deepEqual(found.value, state.tasks[0]);
});

test("delete and clear never reuse IDs from old tool references", () => {
	const original = createTask(createTask());
	const deleted = applyAction(original, { action: "delete", id: "00" });

	assert.deepEqual(deleted.value, { deleted: "00" });
	assert.deepEqual(
		deleted.state.tasks.map((task) => task.id),
		["01"],
	);
	assert.equal(original.tasks.length, 2);

	const cleared = applyAction(deleted.state, { action: "clear" });
	const recreated = createTask(cleared.state);

	assert.deepEqual(cleared.value, { cleared: 1 });
	assert.equal(recreated.tasks[0].id, "02");
	assert.equal(applyAction(cleared.state, { action: "clear" }).changed, false);
});

test("IDs grow beyond two hex digits instead of wrapping or colliding", () => {
	const first = createTask({ tasks: [], nextId: 255 });
	const second = createTask(first);

	assert.deepEqual(
		second.tasks.map((task) => task.id),
		["ff", "100"],
	);
	assert.equal(second.nextId, 257);
});

test("invalid operations leave the source state untouched", () => {
	const state = createTask();
	const original = structuredClone(state);

	assert.throws(() => applyAction(state, { action: "create", title: " " }), /title/);
	assert.throws(() => applyAction(state, { action: "update", id: "00", title: " " }), /title/);
	assert.throws(() => applyAction(state, { action: "update", id: "00" }), /Provide/);

	for (const action of ["get", "update", "delete"] as const) {
		assert.throws(() => applyAction(state, { action }), /ID is required/);
		assert.throws(() => applyAction(state, { action, id: "ff" }), /not found/);
	}

	assert.deepEqual(state, original);
});

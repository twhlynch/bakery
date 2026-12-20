import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { RunTimingComponent } from "../view.js";

test("right-aligns the line, reserving one chat-padding column on each side", () => {
	const component = new RunTimingComponent("hi");

	assert.deepEqual(component.render(20), [`${" ".repeat(17)}hi `]);
});

test("measures styled text by its visible width", () => {
	const component = new RunTimingComponent("\x1b[2mhi\x1b[0m");
	const [line] = component.render(20);

	assert.ok(line);
	assert.equal(visibleWidth(line), 20);
	assert.equal(stripTerminalSequences(line), `${" ".repeat(17)}hi `);
});

test("truncates text wider than the content area instead of overflowing", () => {
	const component = new RunTimingComponent("0123456789ABC");

	assert.deepEqual(component.render(10).map(stripTerminalSequences), [" 01234567 "]);
});

test("renders nothing at zero width and never exceeds tiny widths", () => {
	const component = new RunTimingComponent("hi");

	assert.deepEqual(component.render(0), []);
	assert.deepEqual(component.render(1), [" "]);
	assert.deepEqual(component.render(2), ["  "]);
});

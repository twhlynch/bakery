import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRunTiming } from "../timing.js";

// Local-time constructor keeps expectations independent of the runner timezone.
const at = (hours: number, minutes: number, seconds: number) =>
	new Date(2026, 0, 15, hours, minutes, seconds).getTime();

test("summarizes a run in one line, with the date when expanded", () => {
	const timing = { timestamp: at(14, 3, 22), durationMs: 65_000 };
	assert.equal(formatRunTiming(timing, false), "14:03:22 · took 1:05");
	assert.equal(formatRunTiming(timing, true), "2026-01-15 14:03:22 · took 1:05");
});

test("omits the duration when the run start was not observed", () => {
	const timing = { timestamp: at(14, 3, 22) };
	assert.equal(formatRunTiming(timing, false), "14:03:22");
});

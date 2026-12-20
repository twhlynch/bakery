import assert from "node:assert/strict";
import { test } from "node:test";
import { formatElapsed, formatTimestamp, formatTimestampWithDate } from "./time.js";

test("formatElapsed uses m:ss under an hour and h:mm:ss past it", () => {
	assert.equal(formatElapsed(0), "0:00");
	assert.equal(formatElapsed(9_000), "0:09");
	assert.equal(formatElapsed(999), "0:00");
	assert.equal(formatElapsed(65_000), "1:05");
	assert.equal(formatElapsed(3_599_000), "59:59");
	assert.equal(formatElapsed(3_600_000), "1:00:00");
	assert.equal(formatElapsed(3_671_000), "1:01:11");
});

// Local-time constructor keeps expectations independent of the runner timezone.
const at = (hours: number, minutes: number, seconds: number) =>
	new Date(2026, 0, 15, hours, minutes, seconds).getTime();

test("formats the local time of day and date", () => {
	assert.equal(formatTimestamp(at(9, 5, 3)), "09:05:03");
	assert.equal(formatTimestamp(at(23, 59, 59)), "23:59:59");
	assert.equal(formatTimestampWithDate(at(9, 5, 3)), "2026-01-15 09:05:03");
});

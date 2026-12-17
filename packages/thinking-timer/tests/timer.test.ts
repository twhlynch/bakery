import assert from "node:assert/strict";
import { test } from "node:test";
import { formatElapsed, WorkingTimer } from "../timer.js";

function createFixture() {
	let now = 0;
	const timer = new WorkingTimer({ now: () => now });
	const advance = (milliseconds: number) => {
		now += milliseconds;
	};

	return { timer, advance };
}

test("formatElapsed uses m:ss under an hour and h:mm:ss past it", () => {
	assert.equal(formatElapsed(0), "0:00");
	assert.equal(formatElapsed(9_000), "0:09");
	assert.equal(formatElapsed(65_000), "1:05");
	assert.equal(formatElapsed(3_599_000), "59:59");
	assert.equal(formatElapsed(3_600_000), "1:00:00");
	assert.equal(formatElapsed(3_671_000), "1:01:11");
});

test("the clock starts at the submission, not the run start", () => {
	const { timer, advance } = createFixture();
	advance(2_000);
	timer.noteInput();
	advance(5_000);
	timer.start();
	advance(1_000);

	assert.equal(timer.elapsedMs(), 6_000);
});

test("without a submission the clock starts at the run", () => {
	const { timer, advance } = createFixture();
	advance(5_000);
	timer.start();
	advance(3_000);

	assert.equal(timer.elapsedMs(), 3_000);
});

test("a forgotten submission does not credit the run", () => {
	const { timer, advance } = createFixture();
	advance(1_000);
	timer.noteInput();
	advance(4_000);
	timer.forgetSubmission();
	timer.start();
	advance(2_000);

	assert.equal(timer.elapsedMs(), 2_000);
});

test("repeated starts keep the original start", () => {
	const { timer, advance } = createFixture();
	advance(1_000);
	timer.noteInput();
	timer.start();
	advance(3_000);
	timer.start();
	advance(2_000);

	assert.equal(timer.elapsedMs(), 5_000);
});

test("input during a run does not restart the clock", () => {
	const { timer, advance } = createFixture();
	timer.start();
	advance(3_000);
	timer.noteInput();
	advance(2_000);

	assert.equal(timer.elapsedMs(), 5_000);
});

test("stop clears the run and any pending submission", () => {
	const { timer, advance } = createFixture();
	advance(5_000);
	timer.noteInput();
	timer.stop();
	advance(10_000);
	timer.start();
	advance(1_000);

	// stop() dropped the pending submission, so this run starts fresh.
	assert.equal(timer.elapsedMs(), 1_000);
});

test("stop is idempotent", () => {
	const { timer, advance } = createFixture();
	timer.start();
	advance(3_000);
	timer.stop();
	timer.stop();

	assert.equal(timer.running, false);
	assert.equal(timer.elapsedMs(), undefined);
});

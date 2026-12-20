import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, type Component } from "@earendil-works/pi-tui";
import { registerRunTimestamps, RUN_TIMING_ENTRY } from "../index.js";
import type { RunTiming } from "../timing.js";

type Handler = (event: never, ctx: ExtensionContext) => unknown;
type EntryRenderer = (entry: { data?: RunTiming }, options: { expanded: boolean }, theme: Theme) => Component;

interface AppendedEntry {
	customType: string;
	data: RunTiming;
}

function createFixture() {
	let now = 0;
	let idle = true;
	const handlers = new Map<string, Handler>();
	const appended: AppendedEntry[] = [];
	let entryRenderer: EntryRenderer | undefined;

	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, handler);
		},
		registerEntryRenderer(_customType: string, renderer: EntryRenderer) {
			entryRenderer = renderer;
		},
		appendEntry(customType: string, data: RunTiming) {
			appended.push({ customType, data });
		},
	} as unknown as ExtensionAPI;

	const theme = { fg: (_style: string, text: string) => text } as unknown as Theme;
	const context = { isIdle: () => idle } as unknown as ExtensionContext;

	registerRunTimestamps(pi, { now: () => now });

	const fire = (event: string, eventPayload: unknown = {}) => {
		const handler = handlers.get(event);
		assert.ok(handler, `no handler registered for ${event}`);
		return handler(eventPayload as never, context);
	};
	const notify = (event: string, eventPayload: unknown = {}) => {
		handlers.get(event)?.(eventPayload as never, context);
	};
	const advance = (milliseconds: number) => {
		now += milliseconds;
	};
	const renderEntry = (data: RunTiming | undefined, expanded = false) => {
		assert.ok(entryRenderer, "no entry renderer registered");
		const component = entryRenderer({ data }, { expanded }, theme);
		return stripTerminalSequences(component.render(80).join("\n"));
	};

	return { fire, notify, advance, appended, renderEntry, setIdle: (value: boolean) => (idle = value) };
}

test("leaves one timestamp and duration after the whole run, not per turn", () => {
	const { fire, notify, advance, appended } = createFixture();

	advance(1_000_000);
	fire("input");
	advance(2_000);
	fire("before_agent_start", { messageType: "user" });
	fire("agent_start");

	notify("turn_start", { turnIndex: 0, timestamp: 1_002_000 });
	advance(30_000);
	notify("turn_end", { turnIndex: 0, outcome: "completed", entries: [] });
	notify("turn_start", { turnIndex: 1, timestamp: 1_032_000 });
	advance(30_000);
	notify("turn_end", { turnIndex: 1, outcome: "completed", entries: [] });
	assert.equal(appended.length, 0);
	notify("agent_end", {});
	assert.equal(appended.length, 0);

	fire("agent_settled", { aborted: false });

	assert.deepEqual(appended, [
		{
			customType: RUN_TIMING_ENTRY,
			data: { timestamp: 1_062_000, durationMs: 62_000 },
		},
	]);
});

test("times a custom run from its own start, not a pending submission", () => {
	const { fire, advance, appended } = createFixture();

	fire("input");
	advance(10_000);
	fire("before_agent_start", { messageType: "custom" });
	advance(2_000);
	fire("agent_settled", { aborted: false });

	assert.equal(appended[0]?.data.durationMs, 2_000);
});

test("keeps the original start across retries and steered input", () => {
	const { fire, notify, advance, appended, setIdle } = createFixture();

	fire("input");
	fire("before_agent_start", { messageType: "user" });
	advance(3_000);
	notify("agent_end", {});
	fire("agent_start");
	setIdle(false);
	fire("input");
	advance(2_000);
	fire("agent_settled", { aborted: false });

	assert.equal(appended[0]?.data.durationMs, 5_000);
});

test("still leaves an entry for an aborted run, and a timestamp when the start was not observed", () => {
	const { fire, advance, appended } = createFixture();

	fire("before_agent_start", { messageType: "user" });
	advance(4_000);
	fire("agent_settled", { aborted: true });
	assert.deepEqual(appended[0]?.data, { timestamp: 4_000, durationMs: 4_000 });

	advance(42_000);
	fire("agent_settled", { aborted: false });
	assert.deepEqual(appended[1]?.data, { timestamp: 46_000, durationMs: undefined });
});

test("forgets a pending run on shutdown", () => {
	const { fire, advance, appended } = createFixture();

	fire("before_agent_start", { messageType: "user" });
	fire("session_shutdown", {});
	advance(3_000);
	fire("agent_settled", { aborted: false });

	assert.equal(appended[0]?.data.durationMs, undefined);
});

test("renders the persisted timing right-aligned, with the date when expanded", () => {
	const { renderEntry } = createFixture();
	const timestamp = new Date(2026, 0, 15, 14, 3, 22).getTime();
	const timing: RunTiming = { timestamp, durationMs: 12_000 };

	// Width 80, one padding column on the right.
	assert.equal(renderEntry(timing), `${" ".repeat(59)}14:03:22 · took 0:12 `);
	assert.equal(renderEntry(timing, true), `${" ".repeat(48)}2026-01-15 14:03:22 · took 0:12 `);
	assert.equal(renderEntry(undefined), `${" ".repeat(78)}— `);
});

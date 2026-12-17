import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Loader } from "@earendil-works/pi-tui";
import { registerThinkingTimer } from "../index.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;

type IndicatorLoader = Loader & { kind?: string };
type LoaderInternals = { getRenderedIndicator(this: IndicatorLoader): string };

function createFixture(mode: ExtensionContext["mode"] = "tui") {
	let now = 0;
	let idle = true;
	const handlers = new Map<string, Handler>();

	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, handler);
		},
	} as unknown as ExtensionAPI;

	const context = {
		mode,
		isIdle: () => idle,
		ui: { theme: { fg: (_style: string, text: string) => `[${text}]` } },
	} as unknown as ExtensionContext;

	// Stand in for pi-tui's renderer so the test observes only our appended text.
	const prototype = Loader.prototype as unknown as LoaderInternals;
	const originalIndicator = prototype.getRenderedIndicator;
	prototype.getRenderedIndicator = function () {
		return "spinner";
	};

	registerThinkingTimer(pi, { now: () => now });

	const fire = (event: string, eventPayload: unknown = {}) => {
		const handler = handlers.get(event);
		assert.ok(handler, `no handler registered for ${event}`);
		handler(eventPayload, context);
	};
	const render = (kind: string) => {
		const indicator = Loader.prototype as unknown as LoaderInternals;
		return indicator.getRenderedIndicator.call({ kind } as IndicatorLoader);
	};
	const advance = (milliseconds: number) => {
		now += milliseconds;
	};
	const shutdown = () => {
		fire("session_shutdown");
		prototype.getRenderedIndicator = originalIndicator;
	};

	return { fire, render, advance, shutdown, setIdle: (value: boolean) => (idle = value) };
}

test("appends a dim elapsed clock to the working indicator while a run is active", () => {
	const { fire, render, advance, shutdown } = createFixture();

	fire("input");
	advance(65_000);
	fire("before_agent_start", { messageType: "user" });
	advance(5_000);

	assert.equal(render("working"), "spinner [1:10]");

	shutdown();
});

test("leaves the spinner untouched when idle, non-working, or outside tui mode", () => {
	const { fire, render, advance, shutdown } = createFixture();

	assert.equal(render("working"), "spinner");

	fire("input");
	advance(1_000);
	fire("agent_start");
	advance(1_000);
	assert.equal(render("loading"), "spinner");
	assert.equal(render("working"), "spinner [0:02]");

	fire("agent_settled");
	assert.equal(render("working"), "spinner");

	shutdown();
});

test("times a custom run from its own start, not a pending submission", () => {
	const { fire, render, advance, shutdown } = createFixture();

	fire("input");
	advance(10_000);
	fire("before_agent_start", { messageType: "custom" });
	advance(2_000);

	assert.equal(render("working"), "spinner [0:02]");

	shutdown();
});

test("ignores input and runs outside tui mode", () => {
	const { fire, render, advance, shutdown } = createFixture("rpc");

	fire("input");
	advance(5_000);
	fire("before_agent_start", { messageType: "user" });
	advance(5_000);

	assert.equal(render("working"), "spinner");

	shutdown();
});

test("skips timing when the prompt was steered mid-run", () => {
	const { fire, render, advance, shutdown, setIdle } = createFixture();

	fire("input");
	fire("agent_start");
	advance(3_000);
	setIdle(false);
	fire("input");
	advance(2_000);

	// The session was busy, so the steer's input was ignored and the clock keeps running from the first send.
	assert.equal(render("working"), "spinner [0:05]");

	shutdown();
});

test("restores the original indicator on shutdown", () => {
	const prototype = Loader.prototype as unknown as LoaderInternals;
	const before = prototype.getRenderedIndicator;
	const { fire } = createFixture();

	fire("session_shutdown");
	prototype.getRenderedIndicator = before;

	assert.equal(prototype.getRenderedIndicator, before);
});

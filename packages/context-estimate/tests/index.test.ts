import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type ContextUsage,
	type ExtensionAPI,
	type ExtensionContext,
	FooterComponent,
	type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { registerContextEstimate } from "../index.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;

interface FakeFooterInternals {
	getSessionStats(): { contextUsage: ContextUsage };
	session: {
		systemPrompt: string;
		sessionManager: {
			getEntries(): SessionEntry[];
			getLeafId(): string;
			getEntryCount(): number;
			getSessionId(): string;
		};
	};
}

function words(count: number): string {
	const parts: string[] = [];

	for (let index = 0; index < count; index++) {
		parts.push(`word${index}`);
	}

	return parts.join(" ");
}

function postCompactionEntries(): SessionEntry[] {
	// Real compaction shape: kept entries precede the compaction entry in
	// the path, firstKeptEntryId points back at them, and the compaction
	// entry carries a snapshot of the system message at compaction time.
	return [
		{
			type: "message",
			id: "message-dropped",
			parentId: null,
			timestamp: "2026-01-15T00:00:00.000Z",
			message: {
				role: "user",
				content: words(100),
				timestamp: 0,
			},
		},
		{
			type: "message",
			id: "message-1",
			parentId: "message-dropped",
			timestamp: "2026-01-15T00:00:01.000Z",
			message: {
				role: "user",
				content: words(8),
				timestamp: 1,
			},
		},
		{
			type: "compaction",
			id: "compaction-1",
			parentId: "message-1",
			timestamp: "2026-01-15T00:00:02.000Z",
			summary: words(40),
			firstKeptEntryId: "message-1",
			tokensBefore: 999_000,
			systemMessage: {
				role: "system",
				content: words(50),
				toolsAdded: [{ name: "read" }],
			},
		},
	] as unknown as SessionEntry[];
}

function createFakePi() {
	const handlers = new Map<string, Handler>();

	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, handler);
		},
	} as unknown as ExtensionAPI;

	return { pi, handlers };
}

function createFixture(usage: ContextUsage, initialEntries: SessionEntry[] = postCompactionEntries()) {
	const { pi, handlers } = createFakePi();
	const prototype = FooterComponent.prototype;
	const realRender = prototype.render;

	// Stand in for Pi's footer so the test controls the `?/<window>` segment
	// and the session entries, without needing a live session.
	const fakeRender = function (this: unknown, width: number): string[] {
		const stats = "?/200k (auto)";
		const model = "some-model";
		const padding = " ".repeat(Math.max(0, width - stats.length - model.length));
		return ["cwd", `${stats}${padding}${model}`];
	};

	prototype.render = fakeRender as typeof prototype.render;

	registerContextEstimate(pi);

	const context = {} as ExtensionContext;
	const entries = initialEntries;
	let leafId: string | null = "compaction-1";
	let entryReads = 0;
	const footer = {
		getSessionStats: () => ({ contextUsage: usage }),
		session: {
			systemPrompt: "",
			sessionManager: {
				getEntries: () => {
					entryReads += 1;
					return entries;
				},
				getLeafId: () => leafId,
				getEntryCount: () => entries.length,
				getSessionId: () => "session-1",
			},
		},
	} as unknown as FakeFooterInternals;

	const render = (width: number): string[] => {
		return prototype.render.call(footer as never, width);
	};

	const fireShutdown = () => {
		handlers.get("session_shutdown")?.({}, context);
	};

	const shutdown = () => {
		fireShutdown();
		prototype.render = realRender;
	};

	const registerAgain = () => {
		const { pi: secondPi, handlers: secondHandlers } = createFakePi();

		registerContextEstimate(secondPi);

		return () => {
			secondHandlers.get("session_shutdown")?.({}, context);
		};
	};

	const setLeafId = (nextLeafId: string | null) => {
		leafId = nextLeafId;
	};

	const getEntryReads = () => entryReads;

	return {
		render,
		shutdown,
		fireShutdown,
		registerAgain,
		setLeafId,
		getEntryReads,
		prototype,
		fakeRender,
		realRender,
	};
}

test("replaces the post-compaction ? with a ~-prefixed estimate", () => {
	const fixture = createFixture({ tokens: null, percent: null, contextWindow: 200_000 });

	// 40 summary words (80 tokens) + 8 kept words (16) + tool JSON (~10) =
	// 106 estimated tokens. The dropped entry and the snapshot prompt text
	// (replaced by the live "" prompt) are not counted.
	const lines = fixture.render(40);

	assert.match(lines[1] ?? "", /~106\/200k \(auto\)/);
	assert.equal(lines[1]?.includes("?/"), false);
	assert.equal(lines[1]?.length, 40);

	fixture.shutdown();
});

test("leaves the footer alone when Pi already knows the usage", () => {
	const fixture = createFixture({ tokens: 123_000, percent: 61.5, contextWindow: 200_000 });

	const lines = fixture.render(40);

	assert.match(lines[1] ?? "", /\?\/200k \(auto\)/);

	fixture.shutdown();
});

test("does not stack a dead wrapper when registered again without shutdown", () => {
	const fixture = createFixture({ tokens: null, percent: null, contextWindow: 200_000 });
	const firstWrapper = fixture.prototype.render;

	// Simulates a reload whose shutdown restore left the first wrapper
	// installed by another plugin on top: re-registering must unwrap it
	// rather than wrap it, so shutdown returns to the true original.
	const fireSecondShutdown = fixture.registerAgain();

	assert.notEqual(fixture.prototype.render, firstWrapper);
	assert.match(fixture.render(40)[1] ?? "", /~106\/200k \(auto\)/);

	fireSecondShutdown();
	assert.equal(fixture.prototype.render, fixture.fakeRender);

	fixture.prototype.render = fixture.realRender;
});

test("renders a zero estimate for an empty context instead of ?", () => {
	const fixture = createFixture({ tokens: null, percent: null, contextWindow: 200_000 }, []);

	fixture.setLeafId(null);

	assert.match(fixture.render(40)[1] ?? "", /~0\/200k \(auto\)/);

	fixture.shutdown();
});

test("caches the estimate until the leaf moves", () => {
	const fixture = createFixture({ tokens: null, percent: null, contextWindow: 200_000 });

	fixture.render(40);
	fixture.render(40);
	assert.equal(fixture.getEntryReads(), 1);

	fixture.setLeafId("message-1");
	fixture.render(40);
	assert.equal(fixture.getEntryReads(), 2);

	fixture.shutdown();
});

test("restores the original footer render on shutdown", () => {
	const fixture = createFixture({ tokens: null, percent: null, contextWindow: 200_000 });
	const before = fixture.prototype.render;

	assert.notEqual(before, fixture.fakeRender);

	fixture.fireShutdown();
	assert.equal(fixture.prototype.render, fixture.fakeRender);

	fixture.prototype.render = fixture.realRender;
});

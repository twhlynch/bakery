import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { initTheme, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
	stripTerminalSequences,
	visibleWidth,
	type KeybindingsManager,
	type TUI,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { createPopup, type PopupOptions } from "./popup.js";

initTheme("dark", false);

const keys = {
	cancel: "\x1b",
	confirm: "\r",
	up: "\x1b[A",
	down: "\x1b[B",
	pageUp: "\x1b[5~",
	pageDown: "\x1b[6~",
	home: "\x1b[H",
	end: "\x1b[F",
};

const longText = Array.from({ length: 80 }, (_, index) => `Line ${String(index).padStart(3, "0")}`).join("\n\n");

function createFixture(options: Partial<PopupOptions> = {}, bindings = { cancel: keys.cancel, confirm: keys.confirm }) {
	let closes = 0;
	let renders = 0;
	let colorize = (_color: string, text: string) => text;
	const notices: Array<[string, string]> = [];

	const tui = {
		terminal: { rows: 20 },
		requestRender: () => {
			renders++;
		},
	};

	const ctx = {
		ui: {
			get theme() {
				return { fg: colorize } as unknown as Theme;
			},
			notify(message: string, type: string) {
				notices.push([message, type]);
			},
		},
	} as unknown as ExtensionContext;

	const keybindings = {
		matches(data: string, action: string) {
			if (action === "tui.select.cancel") return data === bindings.cancel;
			if (action === "tui.select.confirm") return data === bindings.confirm;
			return false;
		},
	} as unknown as KeybindingsManager;

	const popup = createPopup(
		ctx,
		tui as unknown as TUI,
		keybindings,
		{ title: "Preview", markdown: "hello", ...options },
		() => {
			closes++;
		},
	);

	return {
		popup,
		tui,
		notices,
		input: (data: string) => popup.handleInput?.(data),
		mouse: (event: TuiMouseEvent) => popup.handleMouse?.(event),
		lines: (width = 60) => popup.render(width).map(stripTerminalSequences),
		closes: () => closes,
		renders: () => renders,
		setColors(next: typeof colorize) {
			colorize = next;
		},
	};
}

function mouse(type: TuiMouseEvent["type"], wheelDelta = 0): TuiMouseEvent {
	return {
		type,
		button: "none",
		x: 1,
		y: 1,
		screenX: 1,
		screenY: 1,
		width: 60,
		height: 16,
		shift: false,
		alt: false,
		ctrl: false,
		wheelDelta,
	};
}

test("draws rounded corners, continuous side borders, and full-width padding", () => {
	const view = createFixture();
	const lines = view.lines(40);

	assert.equal(lines[0], "╭─ Preview " + "─".repeat(28) + "╮");
	assert.equal(lines[1], "│" + " ".repeat(38) + "│");
	assert.equal(lines[2], "│ hello" + " ".repeat(32) + "│");
	assert.equal(lines.at(-2), lines[1]);
	assert.ok(lines.at(-1)!.startsWith("╰─ ↑↓ scroll"));
	assert.ok(lines.at(-1)!.endsWith("╯"));
	assert.ok(lines.every((line) => visibleWidth(line) === 40));

	for (const line of lines.slice(1, -1)) {
		assert.ok(line.startsWith("│") && line.endsWith("│"));
	}

	for (let index = 0; index < 5; index++) {
		assert.deepEqual(view.lines(40), lines);
	}
});

test("keeps complete frames within narrow widths and short terminals, including styled wide text", () => {
	const view = createFixture({
		title: "\x1b[31m界 👩‍💻 e\u0301 very long title\x1b[0m",
		markdown: "**界 👩‍💻 e\u0301**\n\n```ts\nconst example = 'a long line of code';\n```",
	});

	for (let rows = 0; rows <= 24; rows++) {
		view.tui.terminal.rows = rows;
		const maxHeight = Math.max(0, Math.min(rows - 2, Math.floor(rows * 0.8)));

		for (let width = 0; width <= 60; width++) {
			const lines = view.lines(width);

			assert.ok(lines.length <= maxHeight, `height overflow at ${width}×${rows}`);
			assert.ok(
				lines.every((line) => visibleWidth(line) === width),
				`width mismatch at ${width}×${rows}`,
			);

			if (width >= 2 && maxHeight >= 2) {
				assert.ok(lines[0].startsWith("╭") && lines[0].endsWith("╮"));
				assert.ok(lines.at(-1)!.startsWith("╰") && lines.at(-1)!.endsWith("╯"));
			}
		}
	}
});

test("keeps one blank row around horizontal rules and inside both borders", () => {
	const view = createFixture({ markdown: "Question\n\n---\n\nAnswer" });
	const lines = view.lines(40);
	const blank = "│" + " ".repeat(38) + "│";
	const ruleIndex = lines.findIndex((line) => /^│\s*─+\s*│$/.test(line));

	assert.ok(ruleIndex > 0);
	assert.equal(lines[ruleIndex - 1], blank);
	assert.equal(lines[ruleIndex + 1], blank);
	assert.equal(lines[1], blank);
	assert.equal(lines.at(-2), blank);
});

test("clips long labels without moving the right border", () => {
	const view = createFixture({ title: "A title longer than the available border", onCopy: () => {} });
	const lines = view.lines(18);

	assert.equal(lines[0], "╭─ A title long ─╮");
	assert.ok(lines.every((line) => visibleWidth(line) === 18));
	assert.ok(lines.at(-1)!.endsWith("╯"));
});

test("scrolls by line, page, home, and end while keeping the frame stationary", () => {
	const view = createFixture({ markdown: longText });
	const initial = view.lines();
	assert.ok(initial.join("\n").includes("Line 000"));

	view.input(keys.down);
	assert.ok(!view.lines().join("\n").includes("Line 000"));

	view.input(keys.up);
	assert.deepEqual(view.lines(), initial);

	view.input(keys.pageDown);
	assert.notDeepEqual(view.lines(), initial);

	view.input(keys.pageUp);
	assert.deepEqual(view.lines(), initial);

	view.input(keys.end);
	const end = view.lines();
	assert.ok(end.join("\n").includes("Line 079"));
	assert.equal(end[0], initial[0]);
	assert.equal(end[1], initial[1]);
	assert.equal(end.at(-2), initial.at(-2));
	assert.equal(end.at(-1), initial.at(-1));

	view.input(keys.down);
	assert.deepEqual(view.lines(), end);

	view.input(keys.home);
	assert.deepEqual(view.lines(), initial);
	assert.ok(view.renders() > 0);
});

test("wheel scrolling is contained in the popup and unrelated mouse events pass through", () => {
	const view = createFixture({ markdown: longText });
	const initial = view.lines();

	assert.deepEqual(view.mouse(mouse("wheel", 8)), { handled: true, render: true });
	assert.notDeepEqual(view.lines(), initial);

	view.mouse(mouse("wheel", -1000));
	assert.deepEqual(view.lines(), initial);
	assert.equal(view.mouse(mouse("click")), undefined);
});

test("growing the terminal clamps the scroll offset and preserves the closing border", () => {
	const view = createFixture({ markdown: longText });
	view.tui.terminal.rows = 8;
	view.lines();
	view.input(keys.end);

	for (const rows of [12, 20, 40]) {
		view.tui.terminal.rows = rows;
		const lines = view.lines();

		assert.ok(lines.join("\n").includes("Line 079"));
		assert.ok(lines.at(-1)!.startsWith("╰"));
		assert.ok(lines.at(-1)!.endsWith("╯"));
	}
});

test("uses configured close bindings and ignores input after disposal", () => {
	for (const key of ["q", "z"]) {
		const view = createFixture({}, { cancel: "q", confirm: "z" });

		view.input("unrelated");
		assert.equal(view.closes(), 0);

		view.input(key);
		assert.equal(view.closes(), 1);

		view.popup.dispose();
		view.input(key);
		view.input(keys.down);

		assert.equal(view.mouse(mouse("wheel", 1)), undefined);
		assert.equal(view.closes(), 1);
		assert.equal(view.renders(), 0);
	}
});

test("copy is optional, advertised only when available, and accepts lowercase or uppercase C", async () => {
	const withoutCopy = createFixture();
	assert.ok(!withoutCopy.lines(100).at(-1)!.includes("C copy"));
	withoutCopy.input("c");

	let copies = 0;
	const view = createFixture({
		onCopy: () => {
			copies++;
		},
	});
	assert.ok(view.lines(100).at(-1)!.includes("C copy"));

	view.input("c");
	view.input("C");
	await setImmediate();

	assert.equal(copies, 2);
	assert.deepEqual(view.notices, []);
});

test("reports synchronous and asynchronous copy failures", async () => {
	const failSynchronously = () => {
		throw new Error("clipboard unavailable");
	};
	const failAsynchronously = () => Promise.reject(new Error("clipboard unavailable"));

	for (const onCopy of [failSynchronously, failAsynchronously]) {
		const view = createFixture({ onCopy });

		view.input("c");
		await setImmediate();

		assert.deepEqual(view.notices, [["Could not copy: clipboard unavailable", "error"]]);
	}
});

test("a pending copy failure does not notify a disposed popup", async () => {
	let reject!: (error: Error) => void;
	const pending = new Promise<void>((_resolve, fail) => {
		reject = fail;
	});
	const view = createFixture({ onCopy: () => pending });

	view.input("c");
	await setImmediate();
	view.popup.dispose();

	reject(new Error("late failure"));
	await setImmediate();

	assert.deepEqual(view.notices, []);
});

test("error titles use the error color without recoloring the rounded frame", () => {
	const colors: Array<[string, string]> = [];
	const view = createFixture({ title: "Failure", error: true });
	view.setColors((color, text) => {
		colors.push([color, text]);
		return text;
	});

	view.lines();

	assert.ok(colors.some(([color, text]) => color === "error" && text === "Failure"));
	assert.ok(colors.some(([color, text]) => color === "border" && text.startsWith("╭")));
	assert.ok(colors.some(([color, text]) => color === "border" && text.endsWith("╯")));
});

test("invalidation rebuilds Markdown for the current theme without losing scroll position", () => {
	const view = createFixture({ markdown: longText + "\n\n```ts\nconst value = true;\n```" });
	view.lines();
	view.input(keys.end);
	const before = view.popup.render(60);

	try {
		initTheme("light", false);
		view.popup.invalidate();
		const after = view.popup.render(60);

		assert.deepEqual(after.map(stripTerminalSequences), before.map(stripTerminalSequences));
		assert.notDeepEqual(after.slice(1, -1), before.slice(1, -1));

		view.setColors((_color, text) => `\x1b[34m${text}\x1b[39m`);
		assert.ok(view.popup.render(60)[0].includes("\x1b[34m"));
	} finally {
		initTheme("dark", false);
	}
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import type { Todo } from "../state.js";
import { TodoView } from "../view.js";

const tasks: Todo[] = [
	{ id: "00", title: "Review requirements", status: "completed", description: "Finished details" },
	{ id: "01", title: "Build the interface", status: "progress", description: "Keep the editor focused." },
	{ id: "02", title: "Check persistence", status: "pending", description: "Future details" },
];

function createFixture(items: readonly Todo[] = tasks) {
	let renders = 0;
	let accent = 36;
	const colors: Record<string, number> = { dim: 90, muted: 90, borderMuted: 90, text: 37, success: 32 };
	const theme = {
		fg(color: string, text: string) {
			const code = color === "accent" ? accent : colors[color];
			return `\x1b[${code}m${text}\x1b[39m`;
		},
		bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
		strikethrough: (text: string) => `\x1b[9m${text}\x1b[29m`,
	} as unknown as Theme;
	const ctx = { ui: { theme } } as ExtensionContext;
	const tui = {
		terminal: { rows: 30 },
		requestRender: () => {
			renders++;
		},
	};
	const component = new TodoView(ctx, tui as unknown as TUI, items);

	return {
		component,
		tui,
		lines: (width = 90) => component.render(width).map(stripTerminalSequences),
		renders: () => renders,
		changeAccent() {
			accent = 35;
		},
	};
}

function wheel(delta: number): TuiMouseEvent {
	return {
		type: "wheel",
		button: "none",
		x: 1,
		y: 1,
		screenX: 1,
		screenY: 1,
		width: 90,
		height: 12,
		shift: false,
		alt: false,
		ctrl: false,
		wheelDelta: delta,
	};
}

test("starts with the header and uses only a full-width bottom divider", () => {
	const view = createFixture();
	const lines = view.lines();

	assert.ok(lines[0].startsWith("  1/3 completed"));
	assert.ok(lines[0].endsWith("/todos hide  "));
	assert.equal(lines.at(-1), "─".repeat(90));
	assert.equal(lines.filter((line) => line === "─".repeat(90)).length, 1);
	assert.ok(lines.every((line) => visibleWidth(line) === 90));
	assert.doesNotMatch(lines.join("\n"), /[╭╮╰╯│]/);

	for (let index = 0; index < 5; index++) assert.deepEqual(view.lines(), lines);
});

test("emphasizes current work without showing descriptions or status labels", () => {
	const view = createFixture();
	const raw = view.component.render(90);
	const lines = raw.map(stripTerminalSequences);
	const completed = raw.find((line) => stripTerminalSequences(line).includes("Review requirements"))!;
	const active = raw.find((line) => stripTerminalSequences(line).includes("Build the interface"))!;

	assert.ok(completed.includes("\x1b[9m"));
	assert.ok(completed.includes("\x1b[90m"));
	assert.ok(active.includes("\x1b[1m"));
	assert.ok(active.includes("\x1b[36m"));
	assert.ok(stripTerminalSequences(active).trimEnd().endsWith("Build the interface"));
	assert.ok(!lines.join("\n").includes("TODOS"));
	assert.ok(!lines.join("\n").includes("in progress"));
	assert.ok(!lines.join("\n").includes("Keep the editor focused."));
	assert.ok(!lines.join("\n").includes("Finished details"));
	assert.ok(!lines.join("\n").includes("Future details"));
});

test("stays within narrow widths and short terminals with wide text and long IDs", () => {
	const view = createFixture([
		{ id: "00", title: "界 👩‍💻 **literal Markdown** ".repeat(8), status: "pending" },
		{ id: "100", title: "Longer ID", status: "progress", description: "A wide description 界".repeat(10) },
	]);

	for (let rows = 0; rows <= 30; rows++) {
		view.tui.terminal.rows = rows;
		for (let width = 0; width <= 100; width++) {
			const lines = view.lines(width);
			assert.ok(lines.length <= Math.floor(rows * 0.4), `height at ${width}×${rows}`);
			assert.ok(
				lines.every((line) => visibleWidth(line) === width),
				`width at ${width}×${rows}`,
			);
			if (lines.length) assert.equal(lines.at(-1), "─".repeat(width));
		}
	}
});

test("renders titles literally and removes terminal controls and embedded newlines", () => {
	const view = createFixture([
		{ id: "00", title: "[x] **README** `literal`\n\x1b[31msecond line\x1b[0m", status: "pending" },
	]);
	const raw = view.component.render(100);
	const text = raw.map(stripTerminalSequences).join("\n");

	assert.ok(text.includes("[x] **README** `literal` second line"));
	assert.ok(!raw.join("").includes("\x1b[31m"));
});

test("wheel scrolling keeps the header and bottom divider fixed", () => {
	const many = Array.from({ length: 30 }, (_, index): Todo => ({
		id: index.toString(16).padStart(2, "0"),
		title: `Task ${index}`,
		status: "pending",
	}));
	const view = createFixture(many);
	view.tui.terminal.rows = 20;
	const initial = view.lines();

	assert.ok(initial[0].endsWith("/todos hide  "));
	assert.ok(initial.join("\n").includes("Task 0"));
	assert.deepEqual(view.component.handleMouse(wheel(1000)), { handled: true, render: true });
	const end = view.lines();

	assert.equal(end[0], initial[0]);
	assert.equal(end.at(-1), initial.at(-1));
	assert.ok(end.join("\n").includes("Task 29"));
	assert.ok(!end.join("\n").includes("Task 0"));

	view.component.dispose();
	assert.deepEqual(view.component.render(90), []);
	assert.equal(view.component.handleMouse(wheel(-1)), undefined);
});

test("task updates and theme invalidation refresh cached rows", () => {
	const view = createFixture();
	const before = view.component.render(90);
	view.changeAccent();
	view.component.invalidate();
	const themed = view.component.render(90);

	assert.deepEqual(themed.map(stripTerminalSequences), before.map(stripTerminalSequences));
	assert.notDeepEqual(themed, before);

	const updated = tasks.map((task) => ({ ...task, status: "completed" as const }));
	view.component.update(updated);
	const lines = view.lines();

	assert.ok(lines[0].includes("3/3 completed"));
	assert.ok(!lines.join("\n").includes("in progress"));
	assert.ok(!lines.join("\n").includes("Keep the editor focused."));
	assert.ok(view.renders() > 0);
});

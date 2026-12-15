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

function titlePointer(lines: readonly string[], title: string): TuiMouseEvent {
	const y = lines.findIndex((line) => line.includes(title));
	assert.ok(y >= 0, `task title is visible: ${title}`);
	const start = lines[y].indexOf(title);
	const x = visibleWidth(lines[y].slice(0, start));
	return { ...wheel(0), type: "move", x, y, screenX: x, screenY: y };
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
			assert.ok(lines.length <= Math.floor(rows * 0.25), `height at ${width}×${rows}`);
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
	view.tui.terminal.rows = 32;
	view.lines();
	view.component.handleMouse(wheel(-1000));
	const initial = view.lines();

	assert.ok(initial[0].endsWith("/todos hide  "));
	assert.ok(initial.some((line) => line.endsWith("┃")));
	assert.ok(initial.some((line) => line.endsWith("│")));
	assert.ok(initial.join("\n").includes("Task 0"));
	assert.deepEqual(view.component.handleMouse(wheel(1000)), { handled: true, render: true });
	const end = view.lines();

	assert.equal(end[0], initial[0]);
	assert.equal(end.at(-1), initial.at(-1));
	assert.ok(end.join("\n").includes("Task 29"));
	assert.ok(!end.join("\n").includes("Task 0"));
	const firstThumb = initial.findIndex((line) => line.endsWith("┃"));
	const lastThumb = end.findIndex((line) => line.endsWith("┃"));
	assert.ok(lastThumb > firstThumb);
	assert.ok(end.every((line) => visibleWidth(line) === 90));

	view.component.dispose();
	assert.deepEqual(view.component.render(90), []);
	assert.equal(view.component.handleMouse(wheel(-1)), undefined);
});

test("native scrollbar appears only on overflow and responds to resize and task changes", () => {
	const view = createFixture();
	const hasScrollbar = () => view.lines().some((line) => line.endsWith("┃"));
	assert.equal(hasScrollbar(), false);

	view.tui.terminal.rows = 20;
	assert.equal(hasScrollbar(), true);
	assert.ok(!view.lines()[0].includes("↕ scroll"));
	view.tui.terminal.rows = 40;
	assert.equal(hasScrollbar(), false);

	view.tui.terminal.rows = 20;
	view.component.update(tasks.slice(0, 1));
	assert.equal(hasScrollbar(), false);
});

test("hovering the native scrollbar does not expand the task beside it", () => {
	const view = createFixture();
	view.component.handleMouse(titlePointer(view.lines(), "Build the interface"));
	const expanded = view.lines();
	assert.ok(expanded.join("\n").includes("Keep the editor focused."));
	const trackRow = expanded.findIndex((line) => /[┃│]$/.test(line));
	assert.ok(trackRow > 0);

	view.component.handleMouse({ ...wheel(0), type: "move", x: 89, y: trackRow });
	assert.ok(!view.lines().join("\n").includes("Keep the editor focused."));
});

test("task additions and modifications follow the bottom except during wheel scrolling", (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	let items = Array.from({ length: 12 }, (_, index): Todo => ({
		id: index.toString(16).padStart(2, "0"),
		title: `Task ${index}`,
		status: "pending",
	}));
	const view = createFixture(items);
	assert.ok(view.lines().join("\n").includes("Task 11"));

	items = [...items, { id: "0c", title: "New task", status: "pending" }];
	view.component.update(items);
	assert.ok(view.lines().join("\n").includes("New task"));
	items = items.map((task) => (task.id === "0c" ? { ...task, title: "Modified task" } : task));
	view.component.update(items);
	assert.ok(view.lines().join("\n").includes("Modified task"));

	view.component.handleMouse(wheel(-1000));
	assert.ok(view.lines().join("\n").includes("Task 0"));
	items = [...items, { id: "0d", title: "Added while reading", status: "pending" }];
	view.component.update(items);
	assert.ok(view.lines().join("\n").includes("Task 0"));
	assert.ok(!view.lines().join("\n").includes("Added while reading"));

	items = items.map((task) => (task.id === "00" ? { ...task, title: "Updated while reading" } : task));
	view.component.update(items);
	assert.ok(view.lines().join("\n").includes("Updated while reading"));
	assert.ok(!view.lines().join("\n").includes("Added while reading"));

	view.component.handleMouse(wheel(1000));
	view.lines();
	items = [...items, { id: "0e", title: "Following again", status: "pending" }];
	view.component.update(items);
	assert.ok(view.lines().join("\n").includes("Following again"));
});

test("task updates resume following after wheel input has been idle for 1.5 seconds", (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	let items = Array.from({ length: 12 }, (_, index): Todo => ({
		id: index.toString(16).padStart(2, "0"),
		title: `Task ${index}`,
		status: "pending",
	}));
	const view = createFixture(items);
	view.lines();
	view.component.handleMouse(wheel(-1000));
	assert.ok(view.lines().join("\n").includes("Task 0"));

	t.mock.timers.tick(1000);
	view.component.handleMouse(wheel(-1));
	t.mock.timers.tick(1499);
	items = [...items, { id: "0c", title: "Added during scrolling", status: "pending" }];
	view.component.update(items);
	assert.ok(view.lines().join("\n").includes("Task 0"));
	assert.ok(!view.lines().join("\n").includes("Added during scrolling"));

	t.mock.timers.tick(1);
	items = items.map((task) => (task.id === "0c" ? { ...task, title: "Updated after scrolling" } : task));
	view.component.update(items);
	assert.ok(view.lines().join("\n").includes("Updated after scrolling"));

	view.component.handleMouse(wheel(-1000));
	view.lines();
	t.mock.timers.tick(1500);
	items = [...items, { id: "0d", title: "Added after scrolling", status: "pending" }];
	view.component.update(items);
	assert.ok(view.lines().join("\n").includes("Added after scrolling"));
});

test("hover shows only that task's description and remains stable over its detail rows", () => {
	const view = createFixture();
	const initial = view.lines();
	const move = titlePointer(initial, "Build the interface");

	assert.equal(view.component.handleMouse(move), undefined);
	const hovered = view.lines();
	const title = hovered.findIndex((line) => line.includes("Build the interface"));
	assert.ok(hovered[title + 1].includes("Keep the editor focused."));
	assert.ok(!hovered.join("\n").includes("Finished details"));
	assert.ok(!hovered.join("\n").includes("Future details"));

	const renders = view.renders();
	for (let offset = 0; offset < 5; offset++) {
		view.component.handleMouse({ ...move, x: move.x + offset, y: title + 1 });
		assert.deepEqual(view.lines(), hovered);
	}
	assert.equal(view.renders(), renders);
	view.component.clearHover();
	assert.deepEqual(view.lines(), initial);
});

test("description text beyond a short title keeps hover open, but description padding does not", () => {
	const description = "Description wider than title";
	const view = createFixture([{ id: "00", title: "Hi", status: "pending", description }]);
	view.tui.terminal.rows = 40;
	const title = titlePointer(view.lines(), "Hi");

	for (const outside of [title.x - 1, title.x + visibleWidth(description), 89]) {
		view.component.handleMouse(title);
		const expanded = view.lines();
		const detail = titlePointer(expanded, description);
		view.component.handleMouse({ ...detail, x: detail.x + visibleWidth(description) - 1 });
		assert.deepEqual(view.lines(), expanded);

		view.component.handleMouse({ ...detail, x: outside });
		assert.ok(!view.lines().join("\n").includes(description));
	}
});

test("only visible title columns trigger hover, excluding icons, IDs, and padding", () => {
	for (const task of [
		{ id: "00", title: "Hi", status: "pending" as const, description: "Short task details" },
		{ id: "100", title: "A longer task name", status: "completed" as const, description: "Long task details" },
	]) {
		const view = createFixture([task]);
		view.tui.terminal.rows = 40;
		const pointer = titlePointer(view.lines(), task.title);
		const titleEnd = pointer.x + visibleWidth(task.title);

		for (let x = 0; x < 90; x++) {
			view.component.handleMouse({ ...pointer, x });
			const expanded = view.lines().join("\n").includes(task.description);
			assert.equal(expanded, x >= pointer.x && x < titleEnd, `hover at column ${x} for ${task.title}`);
		}
	}
});

test("hover bounds use terminal columns for wide and truncated titles", () => {
	const view = createFixture([
		{ id: "100", title: "界 👩‍💻 é ".repeat(10), status: "progress", description: "Details" },
	]);
	view.tui.terminal.rows = 40;
	const lines = view.lines(22);
	const pointer = titlePointer(lines, "界");
	const titleEnd = visibleWidth(lines[pointer.y].trimEnd());
	assert.ok(titleEnd > pointer.x);

	for (let x = 0; x < 22; x++) {
		view.component.handleMouse({ ...pointer, x, width: 22 });
		assert.equal(
			view.lines(22).join("\n").includes("Details"),
			x >= pointer.x && x < titleEnd,
			`hover at terminal column ${x}`,
		);
	}
});

test("hovered descriptions stay bounded, sanitized, and visible at the bottom of a scrolled panel", () => {
	const many = Array.from({ length: 30 }, (_, index): Todo => ({
		id: index.toString(16).padStart(2, "0"),
		title: `Task ${index}`,
		status: "pending",
		description: `Details ${index} 界\n\x1b[31m` + "long text ".repeat(30),
	}));
	const view = createFixture(many);
	view.tui.terminal.rows = 32;
	view.lines();
	view.component.handleMouse(wheel(1000));
	const scrolled = view.lines();
	const row = scrolled.findIndex((line) => line.includes("Task 29"));
	assert.ok(row > 0);

	view.component.handleMouse(titlePointer(scrolled, "Task 29"));
	const hovered = view.lines();
	const title = hovered.findIndex((line) => line.includes("Task 29"));
	assert.ok(title > 0);
	assert.ok(hovered[title + 1].includes("Details 29 界"));
	assert.ok(!view.component.render(90).join("").includes("\x1b[31m"));
	assert.ok(hovered.length <= 8);
	assert.equal(hovered.at(-1), "─".repeat(90));

	for (let width = 1; width <= 100; width++) {
		const lines = view.lines(width);
		assert.ok(lines.length <= 8);
		assert.ok(lines.every((line) => visibleWidth(line) === width));
	}

	view.component.handleMouse(wheel(-1000));
	assert.ok(!view.lines().join("\n").includes("Details 29"));
});

test("moving onto panel chrome or updating tasks clears hover details", () => {
	const view = createFixture();
	const hoverTask = () => {
		view.component.handleMouse(titlePointer(view.lines(), "Build the interface"));
		assert.ok(view.lines().join("\n").includes("Keep the editor focused."));
	};
	hoverTask();
	view.component.handleMouse({ ...wheel(0), type: "move", y: 0 });
	assert.ok(!view.lines().join("\n").includes("Keep the editor focused."));
	hoverTask();
	view.component.update(tasks.filter((task) => task.id !== "01"));
	assert.ok(!view.lines().join("\n").includes("Keep the editor focused."));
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

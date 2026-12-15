import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	type TUI,
	type TuiMouseEvent,
	sliceByColumn,
	stripTerminalSequences,
	visibleWidth,
} from "@earendil-works/pi-tui";
import { AnchoredFloatHost, type FloatCorner } from "./anchored-float.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;
type RawMouse = { button: number; x: number; y: number; release: boolean };

function mouse(
	type: TuiMouseEvent["type"],
	x: number,
	y: number,
	overrides: Partial<TuiMouseEvent> = {},
): TuiMouseEvent {
	return {
		type,
		button: "left",
		x,
		y,
		screenX: x,
		screenY: y,
		width: 20,
		height: 3,
		shift: false,
		alt: false,
		ctrl: false,
		...overrides,
	};
}

function fixture(mode: ExtensionContext["mode"] = "tui") {
	const handlers = new Map<string, Handler[]>();
	let theme = { fg: (_color: string, text: string) => text } as unknown as Theme;
	let widget: Component | undefined;
	let route: (() => void) | undefined;
	let renders = 0;
	const originalMouse = (_raw: RawMouse) => {
		route?.();
	};
	const tui = {
		requestRender: () => {
			renders++;
		},
		handleMouseEvent: originalMouse,
	};
	const ctx = {
		mode,
		ui: {
			get theme() {
				return theme;
			},
			setWidget(_id: string, factory: (tui: TUI, theme: Theme) => Component) {
				widget = factory(tui as unknown as TUI, theme);
			},
		},
	} as unknown as ExtensionContext;
	const pi = {
		on(name: string, handler: Handler) {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
			return () => {};
		},
	} as unknown as ExtensionAPI;
	const host = new AnchoredFloatHost(pi);
	const emit = (name: string) => {
		for (const handler of handlers.get(name) ?? []) handler({}, ctx);
	};
	emit("session_start");
	return {
		host,
		tui,
		originalMouse,
		renders: () => renders,
		route(handler?: () => void) {
			route = handler;
		},
		setTheme(next: Theme) {
			theme = next;
			widget?.invalidate();
		},
		close() {
			emit("session_shutdown");
		},
	};
}

function child(lines = [".".repeat(20), ".".repeat(20), ".".repeat(20)]) {
	let invalidations = 0;
	return {
		lines,
		render: () => lines,
		invalidate: () => {
			invalidations++;
		},
		invalidations: () => invalidations,
	};
}

for (const [corner, row, column] of [
	["top-left", 0, 2],
	["top-right", 0, 15],
	["bottom-left", 2, 2],
	["bottom-right", 2, 15],
] as Array<[FloatCorner, number, number]>) {
	test(`positions badges at ${corner} without mutating child output`, () => {
		const f = fixture();
		try {
			const source = child();
			const before = [...source.lines];
			const float = f.host.anchor(source, { corner, padding: 2, render: () => " C " });
			const result = float.render(20);
			assert.equal(stripTerminalSequences(sliceByColumn(result[row], column, 3)), " C ");
			assert.ok(result.every((line) => visibleWidth(line) === 20));
			assert.deepEqual(source.lines, before);
			assert.notEqual(result, source.lines);
		} finally {
			f.close();
		}
	});
}

test("uses visible columns for colored wide badges and reuses unchanged render arrays", () => {
	const f = fixture();
	try {
		const source = child();
		const float = f.host.anchor(source, { padding: 1, render: () => "\x1b[31m界\x1b[0m" });
		const first = float.render(20);
		assert.equal(stripTerminalSequences(sliceByColumn(first[0], 17, 2)), "界");
		assert.equal(visibleWidth(first[0]), 20);
		assert.equal(float.render(20), first);
		float.update({ rowOffset: 1 });
		assert.notEqual(float.render(20), first);
		assert.equal(stripTerminalSequences(sliceByColumn(float.render(20)[1], 17, 2)), "界");
		float.invalidate();
		assert.equal(source.invalidations(), 1);
	} finally {
		f.close();
	}
});

test("returns untouched child lines when hidden, empty, out of bounds, or too narrow", () => {
	const f = fixture();
	try {
		for (const [lines, width, rowOffset, badge] of [
			[[], 20, 0, " C "],
			[["x"], 1, 0, " C "],
			[["abc"], 3, -1, "C"],
			[["abc"], 3, 2, "C"],
			[["abc"], 3, 0, undefined],
		] as Array<[string[], number, number, string | undefined]>) {
			const source = child(lines);
			const float = f.host.anchor(source, { rowOffset, render: () => badge });
			assert.equal(float.render(width), source.lines);
		}
	} finally {
		f.close();
	}
});

test("row offsets and half-open hover bounds cover the whole block, not only its badge", () => {
	const f = fixture();
	try {
		let clicks = 0;
		const source = child(Array(5).fill(".".repeat(20)));
		const float = f.host.anchor(source, {
			rowOffset: 2,
			hoverRows: { start: 2, end: 4 },
			padding: 1,
			render: ({ hovered }) => (hovered ? " C " : undefined),
			onClick: () => {
				clicks++;
			},
		});
		assert.equal(float.handleMouse(mouse("move", 2, 1)), undefined);
		assert.equal(float.isHovered, false);
		float.handleMouse(mouse("move", 2, 3));
		assert.equal(float.isHovered, true);
		assert.equal(stripTerminalSequences(sliceByColumn(float.render(20)[2], 16, 3)), " C ");
		assert.equal(float.handleMouse(mouse("click", 17, 4)), undefined);
		assert.deepEqual(float.handleMouse(mouse("press", 17, 2)), { handled: true, render: false });
		assert.equal(clicks, 0);
		assert.deepEqual(float.handleMouse(mouse("click", 17, 2)), { handled: true, render: true });
		assert.equal(clicks, 1);
		assert.equal(float.handleMouse(mouse("click", 17, 2, { button: "right" })), undefined);
		assert.equal(float.handleMouse(mouse("click", 2, 2)), undefined);
		float.update({ onClick: () => false });
		assert.deepEqual(float.handleMouse(mouse("click", 17, 2)), { handled: true, render: false });
	} finally {
		f.close();
	}
});

test("nested floats retain hover on repeated moves and use separate parent/child hitboxes", () => {
	const f = fixture();
	try {
		const clicks: string[] = [];
		const block = f.host.anchor(child(), {
			rowOffset: 1,
			hoverRows: { start: 1, end: 3 },
			padding: 1,
			render: ({ hovered }) => (hovered ? " B " : undefined),
			onClick: () => {
				clicks.push("block");
			},
		});
		const message = f.host.anchor(block, {
			padding: 1,
			render: ({ hovered }) => (hovered || block.isHovered ? " M " : undefined),
			onClick: () => {
				clicks.push("message");
			},
		});
		for (let column = 2; column < 6; column++) {
			assert.equal(message.handleMouse(mouse("move", column, 2))?.handled, true);
			assert.equal(block.isHovered, true);
			assert.equal(message.isHovered, false);
		}
		message.handleMouse(mouse("click", 17, 1));
		message.handleMouse(mouse("click", 17, 0));
		assert.deepEqual(clicks, ["block", "message"]);
		message.handleMouse(mouse("move", 17, 0));
		assert.equal(message.isHovered, true);
		assert.equal(block.isHovered, false);
	} finally {
		f.close();
	}
});

test("host clears hover only when pointer motion leaves all float regions", () => {
	const f = fixture();
	try {
		const float = f.host.anchor(child(), { render: ({ hovered }) => (hovered ? " C " : undefined) });
		f.route(() => {
			float.handleMouse(mouse("move", 5, 1));
		});
		f.tui.handleMouseEvent({ button: 35, x: 5, y: 1, release: false });
		assert.equal(float.isHovered, true);
		f.route();
		f.tui.handleMouseEvent({ button: 0, x: 0, y: 0, release: false });
		assert.equal(float.isHovered, true);
		f.tui.handleMouseEvent({ button: 35, x: 0, y: 0, release: false });
		assert.equal(float.isHovered, false);
		assert.equal(f.renders(), 1);
	} finally {
		f.close();
	}
});

test("passive hover regions report enter and leave without requesting keyboard focus", () => {
	const f = fixture();
	const changes: boolean[] = [];
	try {
		const region = f.host.anchor(child(), {
			render: () => undefined,
			onHoverChange: (hovered) => changes.push(hovered),
		});
		f.route(() => {
			const result = region.handleMouse(mouse("move", 5, 1));
			assert.equal(result?.handled, true);
			assert.equal(result?.focus, undefined);
		});
		f.tui.handleMouseEvent({ button: 35, x: 5, y: 1, release: false });
		f.tui.handleMouseEvent({ button: 35, x: 6, y: 1, release: false });
		assert.deepEqual(changes, [true]);

		f.route();
		f.tui.handleMouseEvent({ button: 35, x: 0, y: 0, release: false });
		assert.deepEqual(changes, [true, false]);
	} finally {
		f.close();
	}
});

test("theme changes use current colors and shutdown restores the original mouse handler", () => {
	const f = fixture();
	const source = child();
	const float = f.host.anchor(source, { render: (_state, theme) => theme.fg("accent", " C ") });
	try {
		const first = float.render(20);
		f.setTheme({ fg: (_color: string, text: string) => `\x1b[31m${text}\x1b[0m` } as unknown as Theme);
		assert.notEqual(float.render(20), first);
		assert.ok(float.render(20)[0].includes("\x1b[31m"));
		f.host.requestRender();
		assert.equal(f.renders(), 1);
	} finally {
		f.close();
	}
	assert.equal(f.tui.handleMouseEvent, f.originalMouse);
	assert.equal(f.host.theme, undefined);
	assert.equal(float.render(20), source.lines);
	f.close();
});

test("non-TUI sessions do not attach mouse handlers or supply badges", () => {
	const f = fixture("rpc");
	try {
		const source = child();
		const float = f.host.anchor(source, { render: () => " C " });
		assert.equal(f.tui.handleMouseEvent, f.originalMouse);
		assert.equal(float.render(20), source.lines);
		f.host.requestRender();
		assert.equal(f.renders(), 0);
	} finally {
		f.close();
	}
});

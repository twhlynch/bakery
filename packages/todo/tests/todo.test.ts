import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import {
	type ExtensionAPI,
	type ExtensionContext,
	type ExtensionToolContext,
	type SessionEntry,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, type Component, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import todo from "../index.js";
import { TODO_ENTRY, type Todo, type TodoInput } from "../state.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;
interface View {
	component: Component & { dispose?(): void };
	closed: boolean;
	close(): void;
	options: {
		overlay: boolean;
		overlayOptions: { anchor: string; nonCapturing: boolean; width: string; margin: number; maxHeight: string };
		blocked?: unknown;
	};
}

function createFixture(initial: SessionEntry[] = [], mode: ExtensionContext["mode"] = "tui") {
	let branch = structuredClone(initial);
	let tool: ToolDefinition;
	let toggle: (args: string, ctx: ExtensionContext) => Promise<void>;
	let failWrites = false;
	const handlers = new Map<string, Handler[]>();
	const views: View[] = [];
	const notices: string[] = [];
	const theme = {
		fg: (_color: string, text: string) => text,
		bold: (text: string) => text,
		strikethrough: (text: string) => text,
	};
	const tui = { terminal: { rows: 40 }, requestRender() {} } as unknown as TUI;
	const keybindings = { matches: () => false } as unknown as KeybindingsManager;

	const ctx = {
		mode,
		sessionManager: { getBranch: () => branch },
		ui: {
			theme,
			notify: (message: string) => notices.push(message),
			setWidget(_id: string, factory: (tui: TUI, theme: unknown) => Component) {
				factory(tui, theme);
			},
			custom(
				factory: (tui: TUI, theme: unknown, keys: KeybindingsManager, done: () => void) => View["component"],
				options: View["options"],
			) {
				return new Promise<void>((resolve) => {
					const view: View = {
						component: undefined!,
						closed: false,
						options,
						close() {
							if (view.closed) return;
							view.closed = true;
							view.component.dispose?.();
							resolve();
						},
					};
					view.component = factory(tui, theme, keybindings, () => view.close());
					views.push(view);
				});
			},
		},
	} as unknown as ExtensionContext;

	const pi = {
		on(event: string, handler: Handler) {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
		registerTool(definition: ToolDefinition) {
			tool = definition;
		},
		registerCommand(name: string, options: { handler: typeof toggle }) {
			assert.equal(name, "todos");
			toggle = options.handler;
		},
		appendEntry(customType: string, data: unknown) {
			if (failWrites) throw new Error("Write failed");
			branch.push({
				type: "custom",
				id: String(branch.length),
				parentId: branch.at(-1)?.id ?? null,
				timestamp: new Date().toISOString(),
				customType,
				data,
			});
		},
	} as unknown as ExtensionAPI;
	todo(pi);

	const emit = (name: string) => {
		for (const handler of handlers.get(name) ?? []) handler({}, ctx);
	};
	emit("session_start");

	function execute(input: TodoInput, signal = new AbortController().signal) {
		return tool.execute("call", input, signal, undefined, ctx as ExtensionToolContext);
	}

	async function run(input: TodoInput) {
		const result = await execute(input);
		const content = result.content[0];
		assert.equal(content.type, "text");
		return JSON.parse(content.text);
	}

	return {
		views,
		notices,
		handlers,
		emit,
		execute,
		run,
		entries: () => structuredClone(branch),
		tool: () => tool,
		setBranch(entries: SessionEntry[]) {
			branch = structuredClone(entries);
		},
		failWrites() {
			failWrites = true;
		},
		toggle: () => toggle("", ctx),
		lines: () => views.at(-1)!.component.render(80).map(stripTerminalSequences).join("\n"),
	};
}

test("persists changes as branch metadata, not injected context or read side effects", async () => {
	const fixture = createFixture();
	try {
		const task = await fixture.run({ action: "create", title: "First task", description: "Details" });
		assert.deepEqual(task, { id: "00", title: "First task", description: "Details", status: "pending" });
		assert.equal(fixture.entries().length, 1);
		assert.equal(fixture.entries()[0].type, "custom");
		assert.equal((fixture.entries()[0] as { customType: string }).customType, TODO_ENTRY);

		assert.deepEqual(await fixture.run({ action: "list" }), [task]);
		assert.deepEqual(await fixture.run({ action: "get", id: "00" }), task);
		assert.equal(fixture.entries().length, 1);
		assert.equal(fixture.handlers.has("context"), false);
		assert.equal(fixture.handlers.has("before_agent_start"), false);
	} finally {
		fixture.emit("session_shutdown");
	}
});

test("reload, compaction, and branch restoration recover the selected branch's state", async () => {
	const parent = createFixture();
	await parent.run({ action: "create", title: "Original" });
	const forkPoint = parent.entries();
	await parent.run({ action: "update", id: "00", status: "completed" });

	const reloaded = createFixture(parent.entries());
	const fork = createFixture(forkPoint);
	try {
		reloaded.emit("session_compact");
		assert.equal((await reloaded.run({ action: "get", id: "00" })).status, "completed");
		assert.equal((await fork.run({ action: "get", id: "00" })).status, "pending");

		await fork.run({ action: "update", id: "00", title: "Fork only" });
		assert.equal((await parent.run({ action: "get", id: "00" })).title, "Original");

		fork.setBranch(parent.entries());
		fork.emit("session_tree");
		assert.equal((await fork.run({ action: "get", id: "00" })).status, "completed");

		fork.setBranch([]);
		fork.emit("session_tree");
		assert.deepEqual(await fork.run({ action: "list" }), []);
	} finally {
		parent.emit("session_shutdown");
		reloaded.emit("session_shutdown");
		fork.emit("session_shutdown");
	}
});

test("shows a live, non-capturing top popup and closes it when the list is cleared", async () => {
	const fixture = createFixture();
	try {
		assert.equal(fixture.views.length, 0);
		await fixture.run({ action: "create", title: "Task" });
		assert.equal(fixture.views[0].options.overlayOptions.anchor, "top-center");
		assert.equal(fixture.views[0].options.overlayOptions.nonCapturing, true);
		assert.equal(fixture.views[0].options.overlayOptions.width, "100%");
		assert.equal(fixture.views[0].options.overlayOptions.margin, 0);
		assert.equal(fixture.views[0].options.overlayOptions.maxHeight, "25%");
		assert.equal(fixture.views[0].options.blocked, undefined);
		assert.ok(fixture.lines().startsWith("  0/1 completed"));
		assert.match(fixture.lines().split("\n").at(-1)!, /^─+$/);
		assert.doesNotMatch(fixture.lines(), /[╭╮╰╯│]/);
		assert.ok(fixture.lines().includes("◇"));
		assert.ok(!fixture.lines().includes("Esc close"));

		await fixture.run({ action: "update", id: "00", status: "progress" });
		assert.equal(fixture.views.length, 1);
		assert.ok(fixture.lines().includes("◈"));

		await fixture.run({ action: "update", id: "00", status: "completed" });
		assert.ok(fixture.lines().includes("◆"));
		assert.ok(fixture.lines().includes("1/1 completed"));

		await fixture.toggle();
		assert.equal(fixture.views[0].closed, true);
		await fixture.toggle();
		assert.equal(fixture.views.length, 2);

		await fixture.run({ action: "clear" });
		assert.equal(fixture.views[1].closed, true);
	} finally {
		fixture.emit("session_shutdown");
	}
});

test("todo guidance asks the agent to clean up old tasks as it works", () => {
	const fixture = createFixture();
	try {
		assert.match(fixture.tool().description, /delete old completed or obsolete tasks as you go/);
		assert.match(fixture.tool().promptGuidelines?.join(" ") ?? "", /delete old completed or obsolete tasks/);
	} finally {
		fixture.emit("session_shutdown");
	}
});

test("the first agent-created task opens the panel by default and explicit hiding is respected", async () => {
	const fixture = createFixture();
	try {
		await fixture.run({ action: "create", title: "First", description: "Hover details" });
		assert.equal(fixture.views.length, 1);
		assert.equal(fixture.views[0].closed, false);
		const view = fixture.views[0];
		const lines = view.component.render(80).map(stripTerminalSequences);
		const row = lines.findIndex((line) => line.includes("First"));
		const titleStart = lines[row].indexOf("First");
		const result = view.component.handleMouse?.({
			type: "move",
			button: "none",
			x: titleStart,
			y: row,
			screenX: titleStart,
			screenY: row,
			width: 80,
			height: lines.length,
			shift: false,
			alt: false,
			ctrl: false,
		});
		assert.equal(result?.focus, undefined);
		assert.ok(fixture.lines().includes("Hover details"));
		assert.equal(view.options.overlayOptions.nonCapturing, true);
		assert.equal(view.options.blocked, undefined);

		await fixture.toggle();
		await fixture.run({ action: "create", title: "Second" });
		assert.equal(fixture.views.length, 1);
		assert.equal(view.closed, true);
		await fixture.toggle();
		assert.equal(fixture.views.length, 2);
		assert.ok(fixture.lines().includes("Second"));
	} finally {
		fixture.emit("session_shutdown");
	}
});

test("rapid clear/create does not let an old popup close the new one", async () => {
	const fixture = createFixture();
	try {
		await fixture.run({ action: "create", title: "Old" });
		const clear = fixture.execute({ action: "clear" });
		const create = fixture.execute({ action: "create", title: "New" });
		await Promise.all([clear, create]);
		await setImmediate();

		assert.equal(fixture.views.length, 2);
		assert.equal(fixture.views[0].closed, true);
		assert.equal(fixture.views[1].closed, false);
		assert.ok(fixture.lines().includes("New"));
	} finally {
		fixture.emit("session_shutdown");
	}
});

test("concurrent tool calls keep every task and assign distinct IDs", async () => {
	const fixture = createFixture();
	try {
		await Promise.all(
			Array.from({ length: 8 }, (_, index) => fixture.run({ action: "create", title: `Task ${index}` })),
		);
		const tasks = await fixture.run({ action: "list" });

		assert.deepEqual(
			tasks.map((task: { id: string }) => task.id),
			["00", "01", "02", "03", "04", "05", "06", "07"],
		);
		assert.equal(fixture.entries().length, 8);
		assert.equal(fixture.views.length, 1);
	} finally {
		fixture.emit("session_shutdown");
	}
});

test("failed persistence and cancelled operations do not publish state", async () => {
	const fixture = createFixture();
	try {
		const controller = new AbortController();
		controller.abort();
		await assert.rejects(fixture.execute({ action: "create", title: "Cancelled" }, controller.signal), /cancelled/);

		fixture.failWrites();
		await assert.rejects(fixture.run({ action: "create", title: "Not saved" }), /Write failed/);
		assert.deepEqual(await fixture.run({ action: "list" }), []);
		assert.equal(fixture.entries().length, 0);
		assert.equal(fixture.views.length, 0);
	} finally {
		fixture.emit("session_shutdown");
	}
});

test("bounds tool output without discarding task details or suggesting a repeated get", async () => {
	const fixture = createFixture();
	const description = "x".repeat(70_000);

	try {
		const created = await fixture.execute({ action: "create", title: "Large task", description });
		assert.equal((created.details as { value: Todo }).value.description, description);

		const found = await fixture.execute({ action: "get", id: "00" });
		assert.equal((found.details as { value: Todo }).value.description, description);
		assert.equal(found.content[0].type, "text");
		assert.ok(found.content[0].text.endsWith("Output truncated."));
		assert.ok(!found.content[0].text.includes("Use get"));

		const listed = await fixture.execute({ action: "list" });
		assert.equal(listed.content[0].type, "text");
		assert.ok(listed.content[0].text.endsWith("Use get to inspect individual tasks."));
		assert.equal(fixture.entries().length, 1);
	} finally {
		fixture.emit("session_shutdown");
	}
});

test("non-TUI sessions retain tool functionality without opening a popup", async () => {
	const fixture = createFixture([], "rpc");
	try {
		await fixture.run({ action: "create", title: "Headless" });
		assert.equal((await fixture.run({ action: "list" })).length, 1);
		assert.equal(fixture.views.length, 0);
	} finally {
		fixture.emit("session_shutdown");
	}
});

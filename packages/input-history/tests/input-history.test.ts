import assert from "node:assert/strict";
import { test } from "node:test";
import {
	CustomEditor,
	type ExtensionAPI,
	type ExtensionContext,
	type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { EditorComponent, EditorTheme, TUI } from "@earendil-works/pi-tui";
import inputHistory from "../index.js";
import { INPUT_HISTORY_ENTRY } from "../history.js";

type Factory = NonNullable<ReturnType<ExtensionContext["ui"]["getEditorComponent"]>>;
type Handler = (event: unknown, ctx: ExtensionContext) => void;

function fixture(
	initial: SessionEntry[] = [],
	mode: ExtensionContext["mode"] = "tui",
	previous?: Factory,
	settings: unknown = {},
) {
	let entries = structuredClone(initial);
	let currentFactory = previous;
	let editor: EditorComponent;
	let failWrites = false;
	const handlers = new Map<string, Handler[]>();
	const notices: string[] = [];
	const dispatched: string[] = [];
	const tui = { terminal: { rows: 30 }, requestRender() {} } as unknown as TUI;
	const theme = { borderColor: (text: string) => text, selectList: {} } as EditorTheme;
	const keybindings = { matches: () => false } as unknown as Parameters<Factory>[2];

	const base = () => ({
		id: String(entries.length),
		parentId: entries.at(-1)?.id ?? null,
		timestamp: new Date().toISOString(),
	});
	const dispatch = (text: string) => {
		dispatched.push(text);
		if (text.startsWith("/")) return;
		editor.addToHistory?.(text);
		entries.push({ ...base(), type: "message", message: { role: "user", content: text, timestamp: Date.now() } });
	};
	const ctx = {
		mode,
		sessionManager: { getBranch: () => entries },
		ui: {
			notify: (message: string) => notices.push(message),
			getEditorComponent: () => currentFactory,
			setEditorComponent(factory?: Factory) {
				currentFactory = factory;
				editor = factory?.(tui, theme, keybindings) ?? new CustomEditor(tui, theme, keybindings);
				editor.onSubmit = dispatch;
			},
		},
	} as unknown as ExtensionContext;
	const pi = {
		getSettings: () => settings,
		on(event: string, handler: Handler) {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
		appendEntry(customType: string, data: unknown) {
			if (failWrites) throw new Error("Disk unavailable");
			entries.push({ ...base(), type: "custom", customType, data });
		},
	} as unknown as ExtensionAPI;
	inputHistory(pi);
	const emit = (name: string) => {
		for (const handler of handlers.get(name) ?? []) handler({}, ctx);
	};
	emit("session_start");

	return {
		emit,
		notices,
		dispatched,
		entries: () => structuredClone(entries),
		editor: () => editor,
		factory: () => currentFactory,
		submit: (text: string) => editor.onSubmit?.(text),
		setEntries(next: SessionEntry[]) {
			entries = structuredClone(next);
		},
		failWrites() {
			failWrites = true;
		},
		replayTranscript() {
			for (const entry of entries) {
				if (
					entry.type === "message" &&
					entry.message.role === "user" &&
					typeof entry.message.content === "string"
				) {
					editor.addToHistory?.(entry.message.content);
				}
			}
		},
		previous() {
			editor.handleInput("\x1b[A");
			return editor.getText();
		},
	};
}

test("reload restores messages and slash commands from the same session without replay writes", () => {
	const first = fixture();
	first.submit("Hello");
	first.submit("/todos");
	first.submit("/reload");
	const saved = first.entries();
	first.emit("session_shutdown");

	const reloaded = fixture(saved);
	try {
		reloaded.replayTranscript();
		assert.deepEqual(reloaded.entries(), saved);
		assert.equal(reloaded.previous(), "/reload");
		assert.equal(reloaded.previous(), "/todos");
		assert.equal(reloaded.previous(), "Hello");
		assert.equal(
			saved.filter((entry) => entry.type === "custom" && entry.customType === INPUT_HISTORY_ENTRY).length,
			3,
		);
		assert.deepEqual(reloaded.notices, []);
	} finally {
		reloaded.emit("session_shutdown");
	}
});

test("ignore settings filter saved commands on reload and prevent new history records", () => {
	const first = fixture();
	first.submit("Hello");
	first.submit("/reload");
	const saved = first.entries();
	first.emit("session_shutdown");

	const f = fixture(saved, "tui", undefined, { inputHistory: { ignore: ["/reload"] } });
	try {
		f.replayTranscript();
		assert.equal(f.previous(), "Hello");
		assert.equal(f.previous(), "Hello");
		f.submit("/reload");
		assert.deepEqual(f.dispatched, ["/reload"]);
		assert.deepEqual(f.entries(), saved);
	} finally {
		f.emit("session_shutdown");
	}
});

test("ignored inputs are removed from an existing Pi-compatible editor's native history", () => {
	const previous: Factory = (tui, theme, keys) => {
		const editor = new CustomEditor(tui, theme, keys);
		editor.addToHistory("/reload");
		return editor;
	};
	const f = fixture([], "tui", previous, { inputHistory: { ignore: ["/reload"] } });
	try {
		assert.equal(f.previous(), "");
		assert.deepEqual(f.entries(), []);
	} finally {
		f.emit("session_shutdown");
	}
});

test("tree navigation rebuilds history from the selected branch and a new session starts empty", () => {
	const f = fixture();
	try {
		f.submit("Parent prompt");
		f.submit("/todos");
		const forkPoint = f.entries();
		f.submit("Other branch prompt");

		f.setEntries(forkPoint);
		f.emit("session_tree");
		assert.equal(f.previous(), "/todos");
		assert.equal(f.previous(), "Parent prompt");
		assert.equal(f.previous(), "Parent prompt");
	} finally {
		f.emit("session_shutdown");
	}

	const fresh = fixture();
	assert.equal(fresh.previous(), "");
	fresh.emit("session_shutdown");
});

test("existing editor factories are composed and restored on shutdown", () => {
	let lastEditor: CustomEditor | undefined;
	const previous: Factory = (tui, theme, keys) => {
		lastEditor = new CustomEditor(tui, theme, keys);
		return lastEditor;
	};
	const f = fixture([], "tui", previous);
	assert.equal(f.editor(), lastEditor);
	f.submit("/model example");
	assert.equal(f.previous(), "/model example");
	f.emit("session_shutdown");
	assert.equal(f.factory(), previous);
});

test("a persistence failure is reported without blocking the submitted message", () => {
	const f = fixture();
	try {
		f.failWrites();
		f.submit("Still send this");
		assert.deepEqual(f.dispatched, ["Still send this"]);
		assert.match(f.notices[0], /Could not save input history: Disk unavailable/);
		assert.equal(f.previous(), "Still send this");
	} finally {
		f.emit("session_shutdown");
	}
});

test("non-TUI sessions do not install an editor or write history", () => {
	const f = fixture([], "rpc");
	assert.equal(f.factory(), undefined);
	assert.deepEqual(f.entries(), []);
	f.emit("session_shutdown");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { Editor, type EditorTheme, type TUI } from "@earendil-works/pi-tui";
import { attachHistory } from "../editor.js";

function fixture(history: string[] = [], ignored: ReadonlySet<string> = new Set()) {
	const tui = { terminal: { rows: 30 }, requestRender() {} } as unknown as TUI;
	const theme = { borderColor: (text: string) => text, selectList: {} } as EditorTheme;
	const editor = new Editor(tui, theme);
	const saved: string[] = [];
	const restore = attachHistory(editor, history, (text) => saved.push(text), ignored);
	return { editor, saved, restore };
}

function previous(editor: Editor): string {
	editor.handleInput("\x1b[A");
	return editor.getText();
}

test("restored slash commands remain newer than transcript replay and Up/Down preserves drafts", () => {
	const { editor, saved, restore } = fixture(["First message", "/todos", "/reload"]);
	try {
		editor.addToHistory("First message");
		editor.setText("Unsubmitted draft");
		editor.render(80);
		assert.equal(previous(editor), "Unsubmitted draft");
		assert.equal(previous(editor), "/reload");
		assert.equal(previous(editor), "/todos");
		assert.equal(previous(editor), "First message");
		editor.handleInput("\x1b[B");
		assert.equal(editor.getText(), "/todos");
		editor.handleInput("\x1b[B");
		editor.handleInput("\x1b[B");
		assert.equal(editor.getText(), "Unsubmitted draft");
		assert.deepEqual(saved, []);
	} finally {
		restore();
	}
});

test("submission is saved before dispatch, including commands with no input event", () => {
	const { editor, saved, restore } = fixture();
	const dispatched: string[] = [];
	try {
		editor.onSubmit = (text) => {
			assert.equal(saved.at(-1), text.trim());
			dispatched.push(text);
			// Normal prompts are also added by Pi; do not capture them twice.
			if (!text.startsWith("/")) editor.addToHistory(text);
		};
		editor.onSubmit("Hello");
		editor.onSubmit("/model example");
		editor.onSubmit("/reload");

		assert.deepEqual(saved, ["Hello", "/model example", "/reload"]);
		assert.deepEqual(dispatched, saved);
		assert.equal(previous(editor), "/reload");
		assert.equal(previous(editor), "/model example");
		assert.equal(previous(editor), "Hello");
	} finally {
		restore();
	}
});

test("Enter captures multiline submissions and leaves the editor empty", () => {
	const { editor, saved, restore } = fixture();
	let submitted = "";
	try {
		editor.onSubmit = (text) => {
			submitted = text;
		};
		editor.setText("First line\nSecond line");
		editor.handleInput("\r");
		assert.equal(submitted, "First line\nSecond line");
		assert.deepEqual(saved, [submitted]);
		assert.equal(editor.getText(), "");
		assert.equal(previous(editor), submitted);
	} finally {
		restore();
	}
});

test("live history additions capture follow-up submissions that bypass onSubmit", () => {
	const { editor, saved, restore } = fixture();
	try {
		editor.handleInput("x");
		editor.addToHistory("Queued follow-up");
		editor.setText("");
		assert.deepEqual(saved, ["Queued follow-up"]);
		assert.equal(previous(editor), "Queued follow-up");
	} finally {
		restore();
	}
});

test("blank submissions are not saved and repeated prompts use native deduplication", () => {
	const { editor, saved, restore } = fixture();
	try {
		editor.onSubmit?.("  ");
		editor.onSubmit?.("First");
		editor.onSubmit?.("Second");
		editor.onSubmit?.("First");
		assert.deepEqual(saved, ["First", "Second", "First"]);
		assert.equal(previous(editor), "First");
		assert.equal(previous(editor), "Second");
		assert.equal(previous(editor), "Second");
	} finally {
		restore();
	}
});

test("native Up navigation restores 1000 inputs rather than silently dropping to 100", () => {
	const history = Array.from({ length: 1050 }, (_, index) => `Input ${index}`);
	const { editor, saved, restore } = fixture(history);
	try {
		const browsed = Array.from({ length: 1000 }, () => previous(editor));
		assert.deepEqual(browsed, history.slice(-1000).reverse());
		assert.equal(previous(editor), "Input 50");
		assert.deepEqual(saved, []);
	} finally {
		restore();
	}
});

test("live inputs retain 1000 entries and repeating the oldest does not discard another entry", () => {
	const { editor, saved, restore } = fixture();
	try {
		for (let index = 0; index < 1005; index++) editor.onSubmit?.(`Input ${index}`);
		const before = Array.from({ length: 1000 }, () => previous(editor));
		assert.equal(new Set(before).size, 1000);
		assert.equal(before[0], "Input 1004");
		assert.equal(before.at(-1), "Input 5");
		assert.equal(previous(editor), "Input 5");

		editor.setText("");
		editor.onSubmit?.("Input 5");
		const after = Array.from({ length: 1000 }, () => previous(editor));
		assert.deepEqual(after, ["Input 5", ...before.slice(0, -1)]);
		assert.equal(previous(editor), "Input 6");
		assert.equal(saved.length, 1006);
	} finally {
		restore();
	}
});

test("ignored inputs execute but are neither saved nor added to restored or live history", () => {
	const { editor, saved, restore } = fixture(["Older prompt", "/reload"], new Set(["/reload"]));
	const dispatched: string[] = [];
	try {
		editor.onSubmit = (text) => {
			dispatched.push(text);
			editor.addToHistory(text);
		};
		editor.onSubmit(" /reload ");
		editor.onSubmit("/reload extra");
		editor.onSubmit("/Reload");
		assert.deepEqual(dispatched, [" /reload ", "/reload extra", "/Reload"]);
		assert.deepEqual(saved, ["/reload extra", "/Reload"]);
		assert.equal(previous(editor), "/Reload");
		assert.equal(previous(editor), "/reload extra");
		assert.equal(previous(editor), "Older prompt");
		assert.equal(previous(editor), "Older prompt");
	} finally {
		restore();
	}
});

test("cleanup restores methods and the latest submission callback", () => {
	const tui = { terminal: { rows: 30 }, requestRender() {} } as unknown as TUI;
	const theme = { borderColor: (text: string) => text, selectList: {} } as EditorTheme;
	const editor = new Editor(tui, theme);
	const originalInput = editor.handleInput;
	const originalAdd = editor.addToHistory;
	const saved: string[] = [];
	const restore = attachHistory(editor, [], (text) => saved.push(text));
	let dispatched = "";
	const callback = (text: string) => {
		dispatched = text;
	};
	editor.onSubmit = callback;
	restore();
	restore();
	assert.equal(editor.handleInput, originalInput);
	assert.equal(editor.addToHistory, originalAdd);
	assert.equal(editor.onSubmit, callback);
	editor.onSubmit("After cleanup");
	assert.equal(dispatched, "After cleanup");
	assert.deepEqual(saved, []);
});

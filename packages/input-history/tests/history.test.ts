import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { INPUT_HISTORY_ENTRY, readHistory } from "../history.js";

const base = { id: "entry", parentId: null, timestamp: "2026-01-01T00:00:00.000Z" };

function user(content: string): SessionEntry {
	return { ...base, type: "message", message: { role: "user", content, timestamp: 0 } };
}

function input(text: string): SessionEntry {
	return { ...base, type: "custom", customType: INPUT_HISTORY_ENTRY, data: { text } };
}

test("legacy sessions recover user text and shell commands without assistant or tool content", () => {
	const entries: SessionEntry[] = [
		user("First prompt"),
		{
			...base,
			type: "message",
			message: {
				role: "user",
				content: [
					{ type: "text", text: "Text before image" },
					{ type: "image", data: "image-data", mimeType: "image/png" },
					{ type: "text", text: "Text after image" },
				],
				timestamp: 0,
			},
		},
		{
			...base,
			type: "message",
			message: {
				role: "bashExecution",
				command: "pwd",
				output: "/project",
				exitCode: 0,
				cancelled: false,
				truncated: false,
				timestamp: 0,
			},
		},
		{
			...base,
			type: "message",
			message: {
				role: "bashExecution",
				command: "ls",
				output: "files",
				exitCode: 0,
				cancelled: false,
				truncated: false,
				timestamp: 0,
				excludeFromContext: true,
			},
		},
		{
			...base,
			type: "message",
			message: {
				role: "toolResult",
				toolCallId: "tool",
				toolName: "bash",
				content: [{ type: "text", text: "ignore" }],
				isError: false,
				timestamp: 0,
			},
		},
	];

	assert.deepEqual(readHistory(entries), ["First prompt", "Text before image\nText after image", "!pwd", "!!ls"]);
});

test("exact submissions replace expanded or injected messages after capture begins", () => {
	assert.deepEqual(
		readHistory([
			user("Older prompt"),
			input("/skill:review src"),
			user("Expanded skill instructions"),
			input("/model example"),
			input("/reload"),
			user("Injected follow-up"),
			input("New prompt"),
			user("New prompt"),
		]),
		["Older prompt", "/skill:review src", "/model example", "/reload", "New prompt"],
	);
});

test("ignored history is filtered without reintroducing its transcript after capture begins", () => {
	const ignored = new Set(["/reload", "Skip this"]);
	assert.deepEqual(
		readHistory(
			[
				user("Skip this"),
				user("Older prompt"),
				input("/reload"),
				user("Injected follow-up"),
				input("Skip this"),
				input("/reload extra"),
				input("Latest prompt"),
			],
			ignored,
		),
		["Older prompt", "/reload extra", "Latest prompt"],
	);
});

test("invalid metadata does not prevent legacy recovery", () => {
	const invalid = [null, {}, { text: 42 }, { text: "  " }].map((data): SessionEntry => ({
		...base,
		type: "custom",
		customType: INPUT_HISTORY_ENTRY,
		data,
	}));
	assert.deepEqual(readHistory([...invalid, user("Still available")]), ["Still available"]);
});

test("history trims inputs, moves duplicates to most recent, and retains the last 1000", () => {
	const entries = Array.from({ length: 1005 }, (_, index) => input(`Input ${index}`));
	entries.push(input(" Input 5 "), input("\n"));
	const history = readHistory(entries);

	assert.equal(history.length, 1000);
	assert.equal(history[0], "Input 6");
	assert.equal(history.at(-1), "Input 5");
	assert.equal(history.filter((text) => text === "Input 5").length, 1);
});

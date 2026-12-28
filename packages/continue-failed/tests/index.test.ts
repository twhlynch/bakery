import assert from "node:assert/strict";
import { test } from "node:test";
import type {
	ExtensionAPI,
	ExtensionCommandContext,
	ExtensionContext,
	RegisteredCommand,
} from "@earendil-works/pi-coding-agent";
import { buildContinuePrompt, extractThinking, readPreservedThinking, registerContinueFailed } from "../index.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;

interface SentCustomMessage {
	customType: string;
	content: unknown;
	display?: boolean;
	details?: unknown;
}

function assistantMessage(stopReason: string, thinking: string) {
	return {
		role: "assistant",
		stopReason,
		content: [{ type: "thinking", thinking }],
	};
}

function segmentEntry(data: string | null) {
	return { type: "custom", customType: "continue-failed-thinking", data };
}

function countOccurrences(message: string, fragment: string): number {
	return message.split(fragment).length - 1;
}

function messageEntry(message: ReturnType<typeof assistantMessage>) {
	return { type: "message", message };
}

function createFixture(initialBranch: unknown[] = []) {
	const handlers = new Map<string, Handler>();
	const customMessages: { message: SentCustomMessage; options?: { triggerTurn?: boolean } }[] = [];
	const userMessages: string[] = [];
	let branchEntries: unknown[] = [...initialBranch];
	let command: RegisteredCommand | undefined;

	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, handler);
		},
		registerCommand(name: string, options: Omit<RegisteredCommand, "name" | "sourceInfo">) {
			command = { ...options, name, sourceInfo: {} as RegisteredCommand["sourceInfo"] };
		},
		sendMessage(message: SentCustomMessage, options?: { triggerTurn?: boolean }) {
			customMessages.push({ message, options });
		},
		sendUserMessage(content: string) {
			userMessages.push(content);
		},
		appendEntry(customType: string, data?: unknown) {
			branchEntries.push({ type: "custom", customType, data });
		},
	} as unknown as ExtensionAPI;

	registerContinueFailed(pi);
	assert.ok(command, "continue-failed did not register a command");

	const makeCtx = () =>
		({
			sessionManager: {
				getBranch: () => branchEntries,
			},
		}) as unknown as ExtensionContext;

	const fire = (event: string, payload: unknown) => {
		const handler = handlers.get(event);
		assert.ok(handler, `no handler registered for ${event}`);
		handler(payload, makeCtx());
	};

	const endMessage = (message: ReturnType<typeof assistantMessage>) => {
		fire("message_end", { type: "message_end", message });
	};

	const startSession = (reason: string) => {
		fire("session_start", { type: "session_start", reason });
	};

	const moveTree = () => {
		fire("session_tree", { type: "session_tree" });
	};

	const fireBeforeAgentStart = (payload?: unknown) => {
		fire("before_agent_start", payload ?? { messageType: "user", prompt: userMessages[userMessages.length - 1] });
	};

	const settleAgent = (aborted = false) => {
		fire("agent_settled", { type: "agent_settled", aborted });
	};

	const setBranch = (next: unknown[]) => {
		branchEntries = next;
	};

	const runCommand = async (args: string, idle = true) => {
		const notifications: { message: string; level: string | undefined }[] = [];
		const commandCtx = {
			isIdle: () => idle,
			ui: {
				notify(message: string, level?: string) {
					notifications.push({ message, level });
				},
			},
		} as unknown as ExtensionCommandContext;

		await command!.handler(args, commandCtx);

		return notifications;
	};

	return {
		endMessage,
		startSession,
		moveTree,
		settleAgent,
		fireBeforeAgentStart,
		setBranch,
		runCommand,
		customMessages,
		userMessages,
		getBranch: () => branchEntries,
	};
}

test("extractThinking joins thinking blocks and skips redacted or empty ones", () => {
	const message = {
		content: [
			{ type: "text", text: "visible answer" },
			{ type: "thinking", thinking: "first part" },
			{ type: "thinking", thinking: "secret", redacted: true },
			{ type: "thinking", thinking: "  " },
			{ type: "thinking", thinking: "second part" },
			null,
			"junk",
		],
	};

	assert.equal(extractThinking(message), "first part\n\nsecond part");
	assert.equal(extractThinking({}), "");
	assert.equal(extractThinking({ content: "not blocks" }), "");
});

test("readPreservedThinking replays delta entries in order", () => {
	assert.deepEqual(readPreservedThinking([]), []);
	assert.deepEqual(readPreservedThinking([segmentEntry("one"), segmentEntry("two")]), ["one", "two"]);
	assert.deepEqual(readPreservedThinking([segmentEntry("one"), segmentEntry(null), segmentEntry("two")]), ["two"]);
	assert.deepEqual(
		readPreservedThinking([
			segmentEntry("one"),
			{ type: "custom", customType: "continue-failed-thinking", data: ["x"] },
			segmentEntry("two"),
		]),
		["one", "two"],
	);
	assert.deepEqual(readPreservedThinking([null, "junk", segmentEntry("one")]), ["one"]);
});

test("buildContinuePrompt puts the instruction first, then the preserved thinking", () => {
	assert.equal(buildContinuePrompt("keep going", []), "keep going");

	const prompt = buildContinuePrompt("keep going", ["one", "two"]);

	assert.match(prompt, /^keep going\n\nPreserved thinking from interrupted responses/);
	assert.match(prompt, /one\n\n---\n\ntwo/);
	assert.match(prompt, /Skip steps the thinking shows as done\./);
});

test("/continue with no argument re-triggers without a user message and keeps preserved thinking", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("error", "was thinking this"));

	await fixture.runCommand("");

	assert.deepEqual(fixture.userMessages, []);
	assert.equal(fixture.customMessages.length, 1);
	assert.equal(fixture.customMessages[0]?.message.customType, "continue-failed");
	assert.equal(fixture.customMessages[0]?.message.content, "Resume the previous task.");
	assert.equal(fixture.customMessages[0]?.message.display, false);
	assert.deepEqual(fixture.customMessages[0]?.message.details, { preservedThinkingCount: 1 });
	assert.equal(fixture.customMessages[0]?.options?.triggerTurn, true);

	await fixture.runCommand("pick it up");
	assert.match(fixture.userMessages[0] ?? "", /was thinking this/);
});

test("/continue with an argument sends the instruction plus accumulated thinking, then clears it", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("error", "first failed attempt"));
	fixture.endMessage(assistantMessage("error", "second failed attempt"));

	await fixture.runCommand("pick it up");
	fixture.fireBeforeAgentStart();

	assert.equal(fixture.userMessages.length, 1);
	assert.match(fixture.userMessages[0] ?? "", /^pick it up/);
	assert.match(fixture.userMessages[0] ?? "", /first failed attempt/);
	assert.match(fixture.userMessages[0] ?? "", /second failed attempt/);

	await fixture.runCommand("again");

	assert.equal(fixture.userMessages[1], "again");
});

test("a successful or truncated assistant message clears preserved thinking", async () => {
	for (const stopReason of ["stop", "length"]) {
		const fixture = createFixture();

		fixture.endMessage(assistantMessage("error", "stale thinking"));
		fixture.endMessage(assistantMessage(stopReason, "fresh thinking"));

		await fixture.runCommand("next please");

		assert.equal(fixture.userMessages[0], "next please");
	}
});

test("toolUse thinking joins the failed message's own thinking", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("toolUse", "before the tool call"));
	fixture.endMessage(assistantMessage("error", "partial after failure"));

	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /before the tool call/);
	assert.match(fixture.userMessages[0] ?? "", /partial after failure/);
});

test("multiple toolUse steps accumulate into the pending thinking", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("toolUse", "step one reasoning"));
	fixture.endMessage(assistantMessage("toolUse", "step two reasoning"));
	fixture.endMessage(assistantMessage("aborted", ""));

	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /step one reasoning/);
	assert.match(fixture.userMessages[0] ?? "", /step two reasoning/);
});

test("a stop clears pending so a later empty failure does not resurrect it", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("toolUse", "turn one reasoning"));
	fixture.endMessage(assistantMessage("stop", "done"));
	fixture.endMessage(assistantMessage("error", ""));

	await fixture.runCommand("carry on");

	assert.equal(fixture.userMessages[0], "carry on");
});

test("a deferred placeholder leaves pending thinking intact", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("toolUse", "buffered reasoning"));
	fixture.endMessage(assistantMessage("deferred", ""));
	fixture.endMessage(assistantMessage("error", ""));

	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /buffered reasoning/);
});

test("an aborted settle commits pending thinking from a toolUse message", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("toolUse", "reasoning before abort"));
	fixture.settleAgent(true);

	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /reasoning before abort/);
});

test("a normal settle drops pending thinking so it cannot leak into the next turn", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("toolUse", "previous turn reasoning"));
	fixture.settleAgent(false);
	fixture.endMessage(assistantMessage("error", ""));

	await fixture.runCommand("carry on");

	assert.equal(fixture.userMessages[0], "carry on");
});

test("preserved thinking survives a reload via the persisted snapshot", async () => {
	const first = createFixture();

	first.endMessage(assistantMessage("error", "thinking before reload"));

	const reloaded = createFixture(first.getBranch());

	reloaded.startSession("reload");
	await reloaded.runCommand("resume it");

	assert.match(reloaded.userMessages[0] ?? "", /thinking before reload/);
});

test("cleared thinking does not resurrect after reload", async () => {
	const first = createFixture();

	first.endMessage(assistantMessage("error", "consumed thinking"));
	await first.runCommand("use it");
	first.fireBeforeAgentStart();

	const reloaded = createFixture(first.getBranch());

	reloaded.startSession("reload");
	await reloaded.runCommand("fresh");

	assert.equal(reloaded.userMessages[0], "fresh");
});

test("moving the tree rebuilds state from the new branch", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("error", "abandoned branch thinking"));
	fixture.setBranch([]);
	fixture.moveTree();

	await fixture.runCommand("carry on");

	assert.equal(fixture.userMessages[0], "carry on");
});

test("pending thinking is recovered after reload from a trailing toolUse entry", async () => {
	const branch = [
		{
			type: "message",
			message: assistantMessage("toolUse", "reasoning before the reload"),
		},
	];
	const fixture = createFixture(branch);

	fixture.startSession("reload");
	fixture.endMessage(assistantMessage("aborted", ""));

	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /reasoning before the reload/);
});

test("/continue waits while the agent is busy", async () => {
	const fixture = createFixture();

	const notifications = await fixture.runCommand("", false);

	assert.equal(notifications[0]?.level, "warning");
	assert.match(notifications[0]?.message ?? "", /retry \/continue/);
	assert.deepEqual(fixture.customMessages, []);
	assert.deepEqual(fixture.userMessages, []);
});

test("identical thinking from toolUse and the failure is included once", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("toolUse", "same reasoning"));
	fixture.endMessage(assistantMessage("error", "same reasoning"));

	await fixture.runCommand("carry on");

	assert.equal(countOccurrences(fixture.userMessages[0] ?? "", "same reasoning"), 1);
});

test("extractThinking skips blocks with missing or non-string thinking", () => {
	assert.equal(extractThinking({ content: [{ type: "thinking" }, { type: "thinking", thinking: 42 }] }), "");
});

test("pending recovery after reload collects every trailing toolUse step", async () => {
	const branch = [
		messageEntry(assistantMessage("toolUse", "step one")),
		{ type: "message", message: { role: "toolResult", content: "result" } },
		messageEntry(assistantMessage("toolUse", "step two")),
		messageEntry(assistantMessage("deferred", "")),
	];
	const fixture = createFixture(branch);

	fixture.startSession("reload");
	fixture.endMessage(assistantMessage("aborted", ""));

	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /step one/);
	assert.match(fixture.userMessages[0] ?? "", /step two/);
});

test("preserved thinking is cleared only once the prompt actually starts", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("error", "kept until start"));
	await fixture.runCommand("use it");

	// No before_agent_start yet: a repeated instruction still carries the thinking.
	await fixture.runCommand("use it again");
	assert.match(fixture.userMessages[1] ?? "", /kept until start/);

	fixture.fireBeforeAgentStart();
	await fixture.runCommand("fresh");

	assert.equal(fixture.userMessages[2], "fresh");
});

test("pending recovery skips intra-run user messages trailing the toolUse steps", async () => {
	const branch = [
		messageEntry(assistantMessage("toolUse", "trailing steer reasoning")),
		{ type: "message", message: { role: "user", content: "steering note" } },
	];
	const fixture = createFixture(branch);

	fixture.startSession("reload");
	fixture.endMessage(assistantMessage("aborted", ""));

	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /trailing steer reasoning/);
});

test("an abort-committed segment is not recovered again as pending after reload", async () => {
	const first = createFixture();

	first.endMessage(assistantMessage("toolUse", "committed on abort"));
	first.settleAgent(true);

	const reloaded = createFixture(first.getBranch());

	reloaded.startSession("reload");
	reloaded.endMessage(assistantMessage("error", ""));

	await reloaded.runCommand("carry on");

	assert.equal(countOccurrences(reloaded.userMessages[0] ?? "", "committed on abort"), 1);
});

test("a non-matching run start does not consume preserved thinking", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("error", "awaiting its run"));
	await fixture.runCommand("use it");

	fixture.fireBeforeAgentStart({ messageType: "custom", prompt: "unrelated" });

	await fixture.runCommand("use again");
	assert.match(fixture.userMessages[1] ?? "", /awaiting its run/);

	fixture.fireBeforeAgentStart();
	await fixture.runCommand("fresh");

	assert.equal(fixture.userMessages[2], "fresh");
});

test("recovered pending thinking is materialized into the instruction prompt", async () => {
	const branch = [messageEntry(assistantMessage("toolUse", "recovered pending reasoning"))];
	const fixture = createFixture(branch);

	fixture.startSession("reload");
	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /recovered pending reasoning/);
});

test("walk-back skips a trailing bashExecution entry", async () => {
	const branch = [
		messageEntry(assistantMessage("toolUse", "reasoning before bash")),
		{ type: "message", message: { role: "bashExecution", command: "!ls", output: "x" } },
	];
	const fixture = createFixture(branch);

	fixture.startSession("reload");
	fixture.endMessage(assistantMessage("aborted", ""));

	await fixture.runCommand("carry on");

	assert.match(fixture.userMessages[0] ?? "", /reasoning before bash/);
});

test("a transformed prompt containing the preserved block still consumes it", async () => {
	const fixture = createFixture();

	fixture.endMessage(assistantMessage("error", "block survives transform"));
	await fixture.runCommand("use it");

	const sent = fixture.userMessages[0] ?? "";
	fixture.fireBeforeAgentStart({ messageType: "user", prompt: `prefix ${sent} suffix` });

	await fixture.runCommand("fresh");

	assert.equal(fixture.userMessages[1], "fresh");
});

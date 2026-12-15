import { truncateHead, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { AnchoredFloatHost } from "../../lib/anchored-float.js";
import { TodoPanel } from "./panel.js";
import { applyAction, emptyState, TODO_ACTIONS, TODO_ENTRY, TODO_STATUSES, type TodoState } from "./state.js";

const parameters = Type.Object(
	{
		action: Type.Enum(TODO_ACTIONS, { type: "string" }),
		id: Type.Optional(
			Type.String({ pattern: "^[0-9a-fA-F]{2,}$", description: "Task ID for update, get, or delete." }),
		),
		title: Type.Optional(Type.String({ minLength: 1 })),
		description: Type.Optional(
			Type.String({ description: "Optional detail. An empty string removes it on update." }),
		),
		status: Type.Optional(Type.Enum(TODO_STATUSES, { type: "string" })),
	},
	{ additionalProperties: false },
);

function readState(ctx: ExtensionContext): TodoState {
	const branch = ctx.sessionManager.getBranch();

	for (let index = branch.length - 1; index >= 0; index--) {
		const entry = branch[index];
		if (entry.type === "custom" && entry.customType === TODO_ENTRY) {
			return structuredClone(entry.data as TodoState);
		}
	}

	return emptyState();
}

export default function (pi: ExtensionAPI) {
	let state = emptyState();
	const hover = new AnchoredFloatHost(pi, "todo-hover-host");
	const panel = new TodoPanel(hover);

	function restore(ctx: ExtensionContext) {
		state = readState(ctx);
		panel.update(ctx, state.tasks);
	}

	pi.on("session_start", (_event, ctx) => restore(ctx));
	pi.on("session_tree", (_event, ctx) => restore(ctx));
	pi.on("session_compact", (_event, ctx) => restore(ctx));
	pi.on("session_shutdown", () => panel.dispose());

	pi.registerTool({
		name: "todo",
		label: "Todo",
		description:
			"Manage session todos. Actions: create (title, optional description/status; defaults to pending), update (id and changed fields), list, get (id), delete (id), clear (all tasks). IDs are assigned automatically. Omitted update fields are kept; an empty description removes it. Keep the list current: mark completed work and delete old completed or obsolete tasks as you go; clear the list before starting unrelated work.",
		promptGuidelines: [
			"Keep todo focused on current work: update statuses as you go, delete old completed or obsolete tasks, and clear the list before starting unrelated work.",
		],
		parameters,
		async execute(_toolCallId, input, signal, _onUpdate, ctx) {
			if (signal?.aborted) throw new Error("Todo operation cancelled.");

			const change = applyAction(state, input);
			if (change.changed) {
				// Custom entries follow the branch but never enter the model's context.
				// Persist before publishing the new state to the tools and popup.
				pi.appendEntry(TODO_ENTRY, structuredClone(change.state));
				state = change.state;
			}

			panel.update(ctx, state.tasks);

			const value = structuredClone(change.value);
			const output = truncateHead(JSON.stringify(value));
			let text = output.content;
			if (output.truncated) {
				text += "\nOutput truncated.";
				if (input.action === "list") text += " Use get to inspect individual tasks.";
			}

			return {
				content: [{ type: "text", text }],
				details: { action: input.action, value },
			};
		},
	});

	pi.registerCommand("todos", {
		description: "Show or hide the session todo popup",
		handler: async (_args, ctx) => panel.toggle(ctx, state.tasks),
	});
}

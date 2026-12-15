import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { attachHistory } from "./editor.js";
import { INPUT_HISTORY_ENTRY, readHistory } from "./history.js";
import { readIgnoredInputs } from "./settings.js";

export default function (pi: ExtensionAPI) {
	let restoreHooks: (() => void) | undefined;
	let restoreFactory: (() => void) | undefined;
	let refresh: ((ctx: ExtensionContext) => void) | undefined;

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") {
			return;
		}

		const saveInput = (text: string) => {
			try {
				pi.appendEntry(INPUT_HISTORY_ENTRY, { text });
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				ctx.ui.notify(`Could not save input history: ${message}`, "error");
			}
		};

		const ignored = readIgnoredInputs(pi.getSettings());
		const previous = ctx.ui.getEditorComponent();
		const factory: NonNullable<typeof previous> = (tui, theme, keybindings) => {
			restoreHooks?.();
			restoreHooks = undefined;
			const editor = previous?.(tui, theme, keybindings) ?? new CustomEditor(tui, theme, keybindings);
			const history = readHistory(ctx.sessionManager.getBranch(), ignored);

			try {
				restoreHooks = attachHistory(editor, history, saveInput, ignored);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				ctx.ui.notify(`Could not restore input history: ${message}`, "error");
			}

			return editor;
		};

		ctx.ui.setEditorComponent(factory);
		refresh = (context) => {
			if (context.ui.getEditorComponent() === factory) {
				context.ui.setEditorComponent(factory);
			}
		};
		restoreFactory = () => {
			if (ctx.ui.getEditorComponent() === factory) {
				ctx.ui.setEditorComponent(previous);
			}
		};
	});

	pi.on("session_tree", (_event, ctx) => refresh?.(ctx));
	pi.on("session_shutdown", () => {
		restoreHooks?.();
		restoreFactory?.();
		restoreHooks = undefined;
		restoreFactory = undefined;
		refresh = undefined;
	});
}

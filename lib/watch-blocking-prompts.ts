import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";

/** The dialog methods that hold the agent until the user answers. */
export type PromptDialogs = Pick<ExtensionUIContext, "select" | "confirm" | "input" | "editor" | "custom">;

type CustomOptions = Parameters<PromptDialogs["custom"]>[1];

/**
 * Wrap ui's dialog calls and report the open count; the returned function
 * restores the originals. Pi's ui_prompt events also fire for passive overlays
 * and coalesce nested dialogs, so callers count their own calls instead.
 */
export function watchBlockingPrompts(ui: PromptDialogs, onPendingChange: (pending: number) => void): () => void {
	const original = {
		select: ui.select,
		confirm: ui.confirm,
		input: ui.input,
		editor: ui.editor,
		custom: ui.custom,
	};

	let pending = 0;

	const track = async <T>(run: () => Promise<T>): Promise<T> => {
		pending++;
		onPendingChange(pending);
		try {
			return await run();
		} finally {
			pending--;
			onPendingChange(pending);
		}
	};

	const wrapped: PromptDialogs = {
		select: (...args) => track(() => original.select(...args)),
		confirm: (...args) => track(() => original.confirm(...args)),
		input: (...args) => track(() => original.input(...args)),
		editor: (...args) => track(() => original.editor(...args)),
		custom: (factory, options) => {
			if (isPassiveOverlay(options)) {
				return original.custom(factory, options);
			}
			return track(() => original.custom(factory, options));
		},
	};

	ui.select = wrapped.select;
	ui.confirm = wrapped.confirm;
	ui.input = wrapped.input;
	ui.editor = wrapped.editor;
	ui.custom = wrapped.custom;

	let restored = false;
	return () => {
		if (restored) {
			return;
		}
		restored = true;
		// Another extension may have wrapped on top of us; only undo our own hooks.
		if (ui.select === wrapped.select) {
			ui.select = original.select;
		}
		if (ui.confirm === wrapped.confirm) {
			ui.confirm = original.confirm;
		}
		if (ui.input === wrapped.input) {
			ui.input = original.input;
		}
		if (ui.editor === wrapped.editor) {
			ui.editor = original.editor;
		}
		if (ui.custom === wrapped.custom) {
			ui.custom = original.custom;
		}
	};
}

/** A non-capturing overlay (such as the todo panel) never waits for the user. */
function isPassiveOverlay(options: CustomOptions): boolean {
	if (!options?.overlay || options.blocked) {
		return false;
	}
	const layout = typeof options.overlayOptions === "function" ? options.overlayOptions() : options.overlayOptions;
	return layout?.nonCapturing === true;
}

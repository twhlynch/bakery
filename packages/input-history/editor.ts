import type { EditorComponent } from "@earendil-works/pi-tui";
import { HISTORY_LIMIT } from "./history.js";

function readNativeHistory(editor: EditorComponent): string[] | undefined {
	const history: unknown = Reflect.get(editor, "history");
	if (!Array.isArray(history)) {
		return undefined;
	}
	if (!history.every((entry) => typeof entry === "string")) {
		return undefined;
	}

	return history;
}

function createHistoryWriter(
	editor: EditorComponent,
	originalAddToHistory: NonNullable<EditorComponent["addToHistory"]>,
	ignored: ReadonlySet<string>,
) {
	const historyBuffer = readNativeHistory(editor);
	if (historyBuffer) {
		const retained = historyBuffer.filter((text) => !ignored.has(text.trim()));
		historyBuffer.splice(0, historyBuffer.length, ...retained);
	}

	return (text: string) => {
		const trimmed = text.trim();
		if (!trimmed || ignored.has(trimmed)) {
			return;
		}
		if (!historyBuffer) {
			originalAddToHistory.call(editor, trimmed);
			return;
		}

		// Pi hard-caps addToHistory at 100. Preserve its side effects, then restore
		// our larger window in its internal buffer so native navigation still works.
		const otherEntries = historyBuffer.filter((entry) => entry !== trimmed);
		const retained = otherEntries.slice(0, HISTORY_LIMIT - 1);
		originalAddToHistory.call(editor, trimmed);
		historyBuffer.splice(0, historyBuffer.length, trimmed, ...retained);
	};
}

function restoreSubmitHandler(
	editor: EditorComponent,
	descriptor: PropertyDescriptor | undefined,
	handler: EditorComponent["onSubmit"],
) {
	if (descriptor && !("value" in descriptor)) {
		Object.defineProperty(editor, "onSubmit", descriptor);
		descriptor.set?.call(editor, handler);
		return;
	}

	Object.defineProperty(editor, "onSubmit", {
		configurable: true,
		enumerable: true,
		writable: true,
		...descriptor,
		value: handler,
	});
}

/** Capture submissions before command dispatch, which bypasses Pi's input event. */
export function attachHistory(
	editor: EditorComponent,
	history: readonly string[],
	save: (text: string) => void,
	ignored: ReadonlySet<string> = new Set(),
) {
	const originalAddToHistory = editor.addToHistory;
	if (!originalAddToHistory) {
		throw new Error("The current editor does not support input history.");
	}

	const submitDescriptor = Object.getOwnPropertyDescriptor(editor, "onSubmit");
	if (submitDescriptor?.configurable === false) {
		throw new Error("The current editor does not allow submission hooks.");
	}

	const addToEditor = createHistoryWriter(editor, originalAddToHistory, ignored);
	for (const text of history) {
		addToEditor(text);
	}

	const originalHandleInput = editor.handleInput;
	let submitHandler = editor.onSubmit;
	let receivedInput = false;
	let attached = true;
	let submittingText: string | undefined;

	const remember = (text: string) => {
		const trimmed = text.trim();
		if (!trimmed || ignored.has(trimmed)) {
			return;
		}

		save(trimmed);
		addToEditor(trimmed);
	};

	const handleInput = (data: string) => {
		receivedInput = true;
		return originalHandleInput.call(editor, data);
	};

	const addToHistory = (text: string) => {
		// Startup transcript replay must not overwrite the restored command order.
		if (!attached || !receivedInput || text.trim() === submittingText) {
			return;
		}

		remember(text);
	};

	const onSubmit = (text: string) => {
		if (!attached) {
			return submitHandler?.call(editor, text);
		}

		receivedInput = true;
		remember(text);
		submittingText = text.trim();

		try {
			return submitHandler?.call(editor, text);
		} finally {
			submittingText = undefined;
		}
	};

	const getSubmitHandler = () => onSubmit;
	// Pi assigns onSubmit after the factory returns; retain and wrap that callback.
	Object.defineProperty(editor, "onSubmit", {
		configurable: true,
		enumerable: submitDescriptor?.enumerable ?? true,
		get: getSubmitHandler,
		set: (handler: EditorComponent["onSubmit"]) => {
			submitHandler = handler;
		},
	});
	editor.handleInput = handleInput;
	editor.addToHistory = addToHistory;

	return () => {
		attached = false;
		if (editor.handleInput === handleInput) {
			editor.handleInput = originalHandleInput;
		}
		if (editor.addToHistory === addToHistory) {
			editor.addToHistory = originalAddToHistory;
		}

		const currentSubmitDescriptor = Object.getOwnPropertyDescriptor(editor, "onSubmit");
		if (currentSubmitDescriptor?.get === getSubmitHandler) {
			restoreSubmitHandler(editor, submitDescriptor, submitHandler);
		}
	};
}

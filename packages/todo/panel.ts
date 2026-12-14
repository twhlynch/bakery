import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Todo } from "./state.js";
import { TODO_HEIGHT_PERCENT, TodoView } from "./view.js";

interface PanelView {
	tasks: readonly Todo[];
	component?: TodoView;
	close?: () => void;
}

export class TodoPanel {
	private enabled = true;
	private disposed = false;
	private view?: PanelView;

	update(ctx: ExtensionContext, tasks: readonly Todo[]) {
		if (this.disposed) return;

		if (ctx.mode !== "tui" || !this.enabled || tasks.length === 0) {
			this.close();
			return;
		}

		if (this.view) {
			this.view.tasks = tasks;
			this.view.component?.update(tasks);
			return;
		}

		const view: PanelView = { tasks };
		this.view = view;
		void this.open(ctx, view);
	}

	toggle(ctx: ExtensionContext, tasks: readonly Todo[]) {
		if (ctx.mode !== "tui") {
			ctx.ui.notify("/todos requires interactive mode", "error");
			return;
		}
		if (tasks.length === 0) {
			ctx.ui.notify("No todos", "info");
			return;
		}

		this.enabled = !this.enabled;
		this.update(ctx, tasks);
	}

	dispose() {
		this.disposed = true;
		this.close();
	}

	private close() {
		const view = this.view;
		this.view = undefined;
		view?.close?.();
	}

	private async open(ctx: ExtensionContext, view: PanelView) {
		try {
			await ctx.ui.custom<void>(
				(tui, _theme, _keybindings, done) => {
					view.close = () => done();
					view.component = new TodoView(ctx, tui, view.tasks);

					// A clear, session change, or newer panel may have superseded this opening.
					if (this.view !== view) {
						view.component.dispose();
						done();
					}

					return view.component;
				},
				{
					overlay: true,
					overlayOptions: {
						anchor: "top-center",
						width: "100%",
						maxHeight: `${TODO_HEIGHT_PERCENT}%`,
						margin: 0,
						nonCapturing: true,
					},
				},
			);
		} catch (error) {
			if (!this.disposed && this.view === view) {
				const message = error instanceof Error ? error.message : String(error);
				ctx.ui.notify(`Could not show todos: ${message}`, "error");
			}
		} finally {
			if (this.view === view) this.view = undefined;
		}
	}
}

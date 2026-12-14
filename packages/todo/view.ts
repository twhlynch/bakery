import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
	ScrollView,
	stripTerminalSequences,
	truncateToWidth,
	visibleWidth,
	type Component,
	type TUI,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type { Todo } from "./state.js";

// Share this limit with the overlay so the bottom divider is never clipped.
export const TODO_HEIGHT_PERCENT = 40;

const STATUS = {
	pending: { icon: "◇", color: "dim" },
	progress: { icon: "◈", color: "accent" },
	completed: { icon: "◆", color: "success" },
} as const;

function singleLine(text: string): string {
	return stripTerminalSequences(text).replace(/\s+/g, " ").trim();
}

function padLine(text: string, width: number): string {
	const clipped = truncateToWidth(text, width, "");
	return clipped + " ".repeat(width - visibleWidth(clipped));
}

function alignSides(left: string, right: string, width: number): string {
	const gap = width - visibleWidth(left) - visibleWidth(right);
	if (gap < 2) return padLine(left, width);

	return left + " ".repeat(gap) + right;
}

function taskTitle(theme: Theme, task: Todo): string {
	const title = singleLine(task.title);
	if (task.status === "progress") return theme.bold(theme.fg("accent", title));
	if (task.status === "completed") return theme.fg("dim", theme.strikethrough(title));
	return theme.fg("text", title);
}

export class TodoView implements Component {
	private tasks: readonly Todo[];
	private disposed = false;
	private cachedWidth?: number;
	private cachedLines?: string[];
	private readonly scroll: ScrollView;

	constructor(
		private readonly ctx: ExtensionContext,
		private readonly tui: TUI,
		tasks: readonly Todo[],
	) {
		this.tasks = tasks;
		this.scroll = new ScrollView(
			{ render: (width) => this.taskLines(width), invalidate: () => this.invalidate() },
			{ scrollbar: "hidden", overscroll: "contain" },
		);
	}

	update(tasks: readonly Todo[]) {
		if (this.disposed || this.tasks === tasks) return;

		this.tasks = tasks;
		this.invalidate();
		this.tui.requestRender();
	}

	invalidate() {
		this.cachedWidth = undefined;
		this.cachedLines = undefined;
	}

	dispose() {
		this.disposed = true;
		this.invalidate();
	}

	render(width: number): string[] {
		const height = Math.max(0, Math.floor((this.tui.terminal.rows * TODO_HEIGHT_PERCENT) / 100));
		if (this.disposed || width <= 0 || height === 0) return [];

		const theme = this.ctx.ui.theme;
		const divider = theme.fg("borderMuted", "─".repeat(width));
		if (height === 1) return [divider];

		const padding = height >= 5 ? [" ".repeat(width)] : [];
		const viewportHeight = height - 2 - padding.length * 2;
		const content = this.scroll.render(width);
		this.scroll.updateLayout(content.length, viewportHeight, () => this.tui.requestRender());

		const header = this.header(width);
		const body = content.slice(this.scroll.scrollTop, this.scroll.scrollTop + viewportHeight);

		return [header, ...padding, ...body, ...padding, divider];
	}

	handleMouse(event: TuiMouseEvent) {
		if (this.disposed || event.type !== "wheel") return;

		this.scroll.scrollBy(event.wheelDelta ?? 0);
		this.tui.requestRender();
		return { handled: true, render: true };
	}

	private header(width: number): string {
		const theme = this.ctx.ui.theme;
		const completed = this.tasks.filter((task) => task.status === "completed").length;
		let left = `  ${theme.fg("muted", `${completed}/${this.tasks.length} completed`)}`;

		if (width >= 70) {
			const filled = this.tasks.length ? Math.round((completed / this.tasks.length) * 8) : 0;
			const progress = theme.fg("success", "━".repeat(filled));
			const remaining = theme.fg("borderMuted", "─".repeat(8 - filled));
			left += `  ${progress}${remaining}`;
		}

		const right = theme.fg("dim", "/todos hide  ");
		return alignSides(left, right, width);
	}

	private taskLines(width: number): string[] {
		if (this.cachedWidth === width && this.cachedLines) return this.cachedLines;

		const theme = this.ctx.ui.theme;
		const lines: string[] = [];
		let idWidth = 2;
		for (const task of this.tasks) {
			idWidth = Math.max(idWidth, task.id.length);
		}

		for (const task of this.tasks) {
			const status = STATUS[task.status];
			const icon = theme.fg(status.color, status.icon);
			const id = theme.fg("dim", task.id.padStart(idWidth));
			const prefix = `  ${icon} ${id}  `;

			const titleWidth = Math.max(0, width - visibleWidth(prefix) - 2);
			const title = truncateToWidth(taskTitle(theme, task), titleWidth);
			lines.push(padLine(prefix + title, width));
		}

		this.cachedWidth = width;
		this.cachedLines = lines;
		return lines;
	}
}

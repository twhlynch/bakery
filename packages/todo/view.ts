import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
	ScrollView,
	stripTerminalSequences,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
	type Component,
	type TUI,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type { Todo } from "./state.js";

// Share this limit with the overlay so the bottom divider is never clipped.
export const TODO_HEIGHT_PERCENT = 25;

const MANUAL_SCROLL_PAUSE_MS = 1500;

interface TaskRow {
	taskId: string;
	title?: { start: number; end: number };
	description?: { start: number; end: number };
}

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
	private contentRows: TaskRow[] = [];
	private renderedRows: (TaskRow | undefined)[] = [];
	private hoveredId?: string;
	private revealHover = false;
	private lastWheelAt = -Infinity;
	private readonly scroll: ScrollView;

	constructor(
		private readonly ctx: ExtensionContext,
		private readonly tui: TUI,
		tasks: readonly Todo[],
	) {
		this.tasks = tasks;
		this.scroll = new ScrollView(
			{ render: (width) => this.taskLines(width), invalidate: () => this.invalidate() },
			{
				scrollbar: "hidden",
				overscroll: "contain",
				follow: "end",
				scrollbarTrackStyle: (text) => this.ctx.ui.theme.fg("borderMuted", text),
				scrollbarThumbStyle: (text) => this.ctx.ui.theme.fg("accent", text),
			},
		);
	}

	update(tasks: readonly Todo[]) {
		if (this.disposed || this.tasks === tasks) return;

		this.tasks = tasks;
		this.hoveredId = undefined;
		// Only an active wheel gesture should suppress following task changes.
		if (Date.now() - this.lastWheelAt >= MANUAL_SCROLL_PAUSE_MS) this.scroll.scrollToEnd();
		this.invalidate();
		this.tui.requestRender();
	}

	invalidate() {
		this.cachedWidth = undefined;
		this.cachedLines = undefined;
	}

	dispose() {
		this.disposed = true;
		this.renderedRows = [];
		this.invalidate();
	}

	clearHover() {
		this.setHover(undefined);
	}

	render(width: number): string[] {
		const height = Math.max(0, Math.floor((this.tui.terminal.rows * TODO_HEIGHT_PERCENT) / 100));
		this.renderedRows = [];
		if (this.disposed || width <= 0 || height === 0) return [];

		const theme = this.ctx.ui.theme;
		const divider = theme.fg("borderMuted", "─".repeat(width));
		if (height === 1) return [divider];

		const padding = height >= 5 ? [" ".repeat(width)] : [];
		const viewportHeight = height - 2 - padding.length * 2;
		const body = this.renderBody(width, viewportHeight);
		const header = this.header(width);
		this.renderedRows = [
			undefined,
			...padding.map(() => undefined),
			...this.contentRows.slice(this.scroll.scrollTop, this.scroll.scrollTop + viewportHeight),
			...padding.map(() => undefined),
			undefined,
		];

		return [header, ...padding, ...body, ...padding, divider];
	}

	handleMouse(event: TuiMouseEvent) {
		if (this.disposed) return;

		if (event.type === "move") {
			const row = this.renderedRows[event.y];
			const title = row?.title;
			const description = row?.description;
			const overTitle = title !== undefined && event.x >= title.start && event.x < title.end;
			const overDescription =
				row?.taskId === this.hoveredId &&
				description !== undefined &&
				event.x >= description.start &&
				event.x < description.end;
			this.setHover(overTitle || overDescription ? row?.taskId : undefined);
			// Let the enclosing hover region track pointer leave without taking focus.
			return;
		}
		if (event.type !== "wheel") return;

		if (event.wheelDelta) this.lastWheelAt = Date.now();
		this.clearHover();
		this.scroll.scrollBy(event.wheelDelta ?? 0);
		this.tui.requestRender();
		return { handled: true, render: true };
	}

	private renderBody(width: number, height: number): string[] {
		const content = this.taskLines(width);
		const requestRender = () => this.tui.requestRender();
		if (height <= 0 || content.length === 0) {
			this.scroll.updateLayout(content.length, Math.max(0, height), requestRender);
			this.revealHover = false;
			return [];
		}

		const overflow = content.length > height && width > 1;
		this.scroll.setScrollbar(overflow ? "always" : "hidden");
		const bodyHeight = Math.min(height, content.length);

		// Overlays are composited outside Pi's layout pass, so drive the scroll
		// state and slice the visible frame here the way renderLayoutFrame would.
		const contentWidth = this.scroll.getContentWidth(width);
		const scrollContent = this.taskLines(contentWidth);
		this.scroll.updateLayout(scrollContent.length, bodyHeight, requestRender);
		this.revealHoveredTask();

		const start = this.scroll.scrollTop;
		const rows: string[] = [];
		for (let row = 0; row < bodyHeight; row++) {
			rows.push(scrollContent[start + row] ?? "");
		}
		if (overflow) {
			this.paintScrollbar(rows, scrollContent.length, width);
		}
		return rows;
	}

	/** Draw the scrollbar column into the frame, matching Pi's layout renderer. */
	private paintScrollbar(rows: string[], contentHeight: number, width: number): void {
		const trackHeight = rows.length;
		const minThumbHeight = Math.min(2, trackHeight);
		const thumbHeight = Math.max(
			minThumbHeight,
			Math.min(trackHeight, Math.round((trackHeight * trackHeight) / contentHeight)),
		);
		const maxScrollTop = Math.max(0, contentHeight - trackHeight);
		const maxThumbTop = trackHeight - thumbHeight;
		const thumbTop = maxScrollTop === 0 ? 0 : Math.round((this.scroll.scrollTop / maxScrollTop) * maxThumbTop);

		for (let row = 0; row < trackHeight; row++) {
			const isThumb = row >= thumbTop && row < thumbTop + thumbHeight;
			const cell = isThumb
				? this.scroll.scrollbarThumbStyle(this.scroll.isScrollbarActive ? "█" : "┃")
				: this.scroll.scrollbarTrackStyle("│");
			// Reset styling and close any link before the cell, as pi does.
			rows[row] = `${padLine(rows[row], width - 1)}\x1b[0m\x1b]8;;\x07${cell}`;
		}
	}

	private revealHoveredTask(): void {
		const reveal = this.revealHover;
		this.revealHover = false;
		if (!reveal || !this.hoveredId || this.scroll.viewportHeight <= 1) {
			return;
		}

		const taskIds = this.contentRows.map((row) => row.taskId);
		const start = taskIds.indexOf(this.hoveredId);
		const end = Math.min(taskIds.lastIndexOf(this.hoveredId), start + this.scroll.viewportHeight - 1);
		if (end < this.scroll.scrollTop + this.scroll.viewportHeight) {
			return;
		}

		this.scroll.scrollTo(end - this.scroll.viewportHeight + 1);
	}

	private setHover(id: string | undefined) {
		if (this.disposed || this.hoveredId === id) return;
		this.hoveredId = id;
		this.revealHover = id !== undefined;
		this.invalidate();
		this.tui.requestRender();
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
		this.contentRows = [];
		let idWidth = 2;
		for (const task of this.tasks) {
			idWidth = Math.max(idWidth, task.id.length);
		}

		for (const task of this.tasks) {
			const status = STATUS[task.status];
			const icon = theme.fg(status.color, status.icon);
			const id = theme.fg("dim", task.id.padStart(idWidth));
			const prefix = `  ${icon} ${id}  `;

			const titleStart = visibleWidth(prefix);
			const titleWidth = Math.max(0, width - titleStart - 2);
			const title = truncateToWidth(taskTitle(theme, task), titleWidth);
			lines.push(padLine(prefix + title, width));
			this.contentRows.push({
				taskId: task.id,
				title: { start: titleStart, end: titleStart + visibleWidth(title) },
			});

			if (task.id === this.hoveredId && task.description && titleWidth > 0) {
				const description = singleLine(task.description);
				const wrapped = wrapTextWithAnsi(description, titleWidth);
				const detailLines = wrapped.slice(0, 3);
				if (wrapped.length > detailLines.length) {
					const last = detailLines.length - 1;
					detailLines[last] = truncateToWidth(detailLines[last] + "…", titleWidth);
				}
				const indent = " ".repeat(visibleWidth(prefix));
				for (const detail of detailLines) {
					lines.push(padLine(indent + theme.fg("muted", detail), width));
					this.contentRows.push({
						taskId: task.id,
						description: { start: titleStart, end: titleStart + visibleWidth(detail) },
					});
				}
			}
		}

		this.cachedWidth = width;
		this.cachedLines = lines;
		return lines;
	}
}

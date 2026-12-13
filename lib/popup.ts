import { getMarkdownTheme, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
	Markdown,
	ScrollView,
	matchesKey,
	truncateToWidth,
	visibleWidth,
	type Component,
	type KeybindingsManager,
	type TUI,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";

export interface PopupOptions {
	title: string;
	markdown: string;
	error?: boolean;
	onCopy?: () => void | Promise<void>;
}

function renderBorder(
	theme: Theme,
	width: number,
	left: string,
	right: string,
	label: string,
	color: "accent" | "error" | "dim",
): string {
	const innerWidth = width - 2;

	// Leave a stroke and a space on each side of the label.
	const labelWidth = Math.max(0, innerWidth - 4);
	const text = truncateToWidth(label, labelWidth, "");
	const textWidth = visibleWidth(text);

	if (textWidth === 0) {
		return theme.fg("border", left + "─".repeat(innerWidth) + right);
	}

	const leading = theme.fg("border", `${left}─ `);
	const title = theme.fg(color, text);
	const remainingWidth = innerWidth - textWidth - 3;
	const trailing = theme.fg("border", ` ${"─".repeat(remainingWidth)}${right}`);

	return leading + title + trailing;
}

function renderBodyLine(theme: Theme, innerWidth: number, line: string): string {
	const text = truncateToWidth(line, innerWidth, "");
	const padding = " ".repeat(innerWidth - visibleWidth(text));
	const border = theme.fg("border", "│");

	return border + text + padding + border;
}

export function createPopup(
	ctx: ExtensionContext,
	tui: TUI,
	keybindings: KeybindingsManager,
	options: PopupOptions,
	done: () => void,
): Component & { dispose(): void } {
	let disposed = false;
	const makeMarkdown = () => new Markdown(options.markdown, 1, 0, getMarkdownTheme());
	let markdown = makeMarkdown();

	const scroll = new ScrollView(
		{ render: (width) => markdown.render(width), invalidate: () => markdown.invalidate() },
		{ scrollbar: "hidden", overscroll: "contain" },
	);

	function move(lines: number) {
		scroll.scrollBy(lines);
		tui.requestRender();
	}

	async function copy() {
		try {
			await options.onCopy?.();
		} catch (error) {
			if (disposed) return;

			const message = error instanceof Error ? error.message : String(error);
			ctx.ui.notify(`Could not copy: ${message}`, "error");
		}
	}

	return {
		dispose() {
			disposed = true;
		},
		invalidate() {
			markdown = makeMarkdown();
		},
		render(width) {
			const terminalRows = tui.terminal.rows;
			const height = Math.max(0, Math.min(terminalRows - 2, Math.floor(terminalRows * 0.8)));
			if (width <= 0 || height === 0) return [];

			const theme = ctx.ui.theme;
			if (width === 1) return [theme.fg("border", "│")];

			const titleColor = options.error ? "error" : "accent";
			const top = renderBorder(theme, width, "╭", "╮", options.title, titleColor);
			if (height === 1) return [top];

			const innerWidth = width - 2;
			const verticalPadding = height >= 4 ? 1 : 0;
			const viewportHeight = height - 2 - verticalPadding * 2;
			const content = scroll.render(innerWidth);
			scroll.updateLayout(content.length, viewportHeight, () => tui.requestRender());

			const visibleLines = content.slice(scroll.scrollTop, scroll.scrollTop + viewportHeight);
			const body = visibleLines.map((line) => renderBodyLine(theme, innerWidth, line));

			const controls = ["↑↓ scroll", "PgUp/PgDn"];
			if (options.onCopy) controls.push("C copy");
			controls.push("Esc close");

			const bottom = renderBorder(theme, width, "╰", "╯", controls.join(" · "), "dim");
			const padding = verticalPadding ? [renderBodyLine(theme, innerWidth, "")] : [];

			return [top, ...padding, ...body, ...padding, bottom];
		},
		handleInput(data) {
			if (disposed) return;

			const shouldClose =
				keybindings.matches(data, "tui.select.cancel") || keybindings.matches(data, "tui.select.confirm");

			if (shouldClose) {
				done();
				return;
			}

			if (matchesKey(data, "up")) {
				move(-1);
			} else if (matchesKey(data, "down")) {
				move(1);
			} else if (matchesKey(data, "pageUp")) {
				move(-Math.max(1, scroll.viewportHeight - 1));
			} else if (matchesKey(data, "pageDown")) {
				move(Math.max(1, scroll.viewportHeight - 1));
			} else if (matchesKey(data, "home")) {
				move(-scroll.scrollTop);
			} else if (matchesKey(data, "end")) {
				move(Number.MAX_SAFE_INTEGER);
			} else if (options.onCopy && (matchesKey(data, "c") || matchesKey(data, "shift+c"))) {
				void copy();
			}
		},
		handleMouse(event: TuiMouseEvent) {
			if (disposed || event.type !== "wheel") return;

			move(event.wheelDelta ?? 0);
			return { handled: true, render: true };
		},
	};
}

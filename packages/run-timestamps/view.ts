import { truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";

// Pi pads chat content by `outputPad` (1 by default) on both sides, but entry
// renderers are not told its value, so alignment reserves that default.
export const CHAT_PADDING = 1;

export class RunTimingComponent implements Component {
	private readonly text: string;

	constructor(text: string) {
		this.text = text;
	}

	render(width: number): string[] {
		if (width <= 0) {
			return [];
		}

		const contentWidth = Math.max(0, width - CHAT_PADDING * 2);
		const text = truncateToWidth(this.text, contentWidth, "");
		const leading = CHAT_PADDING + (contentWidth - visibleWidth(text));
		const trailing = Math.max(0, width - leading - visibleWidth(text));

		return [`${" ".repeat(leading)}${text}${" ".repeat(trailing)}`];
	}

	invalidate(): void {}
}

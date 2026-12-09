import { type ContextUsage, type ExtensionAPI, FooterComponent } from "@earendil-works/pi-coding-agent";

type FooterInternals = { getSessionStats?(): { contextUsage?: ContextUsage } };

function formatTokens(count: number): string {
	if (count < 1_000) return String(count);

	const scale = count < 1_000_000 ? 1_000 : 1_000_000;
	const value = count / scale;
	return `${value < 10 ? value.toFixed(1) : Math.round(value)}${scale === 1_000 ? "k" : "M"}`;
}

export default function (pi: ExtensionAPI) {
	const prototype = FooterComponent.prototype;
	const original = prototype.render;
	let enabled = true;

	const render = function (this: FooterComponent, width: number): string[] {
		const lines = original.call(this, width);
		if (!enabled) return lines;

		const usage = (this as unknown as FooterInternals).getSessionStats?.().contextUsage;
		if (usage?.tokens == null || usage.percent == null) return lines;

		const previous = `${usage.percent.toFixed(1)}%/`;
		const next = `${formatTokens(usage.tokens)}/`;

		// Reflow stats without changing cwd or status widths.
		const statsWidth = Math.max(0, width + previous.length - next.length);
		const stats = (statsWidth === width ? lines : original.call(this, statsWidth))[1];
		if (!stats?.includes(previous)) return lines;

		return lines.map((line, index) => (index === 1 ? stats.replace(previous, next) : line));
	};

	prototype.render = render;

	pi.on("session_shutdown", () => {
		enabled = false;
		if (prototype.render === render) prototype.render = original;
	});
}

import { type ContextUsage, type ExtensionAPI, FooterComponent } from "@earendil-works/pi-coding-agent";
import { formatTokens } from "../../lib/format-tokens.js";
import { stampOriginalRender, unwrapStaleWrappers } from "../../lib/footer-wrapper.js";

const OWNER = Symbol.for("bakery.contextTokensOwner");

type FooterInternals = { getSessionStats?(): { contextUsage?: ContextUsage } | undefined };

export default function (pi: ExtensionAPI) {
	const prototype = FooterComponent.prototype;

	unwrapStaleWrappers(prototype, OWNER);

	const originalRender = prototype.render;
	let enabled = true;

	const render = function (this: FooterComponent, width: number): string[] {
		const lines = originalRender.call(this, width);

		if (!enabled) {
			return lines;
		}

		const usage = (this as unknown as FooterInternals).getSessionStats?.()?.contextUsage;

		if (!usage || usage.tokens == null || usage.percent == null) {
			return lines;
		}

		const previous = `${usage.percent.toFixed(1)}%/`;
		const next = `${formatTokens(usage.tokens)}/`;

		// Reflow stats without changing cwd or status widths.
		const statsWidth = Math.max(0, width + previous.length - next.length);
		let stats = lines[1];

		if (statsWidth !== width) {
			stats = originalRender.call(this, statsWidth)[1];
		}

		if (!stats?.includes(previous)) {
			return lines;
		}

		return lines.map((line, index) => {
			if (index === 1) {
				return stats.replace(previous, next);
			}

			return line;
		});
	};

	stampOriginalRender(
		render,
		originalRender,
		OWNER,
		() => !enabled,
		() => {
			enabled = false;
		},
	);
	prototype.render = render;

	pi.on("session_shutdown", () => {
		enabled = false;

		if (prototype.render === render) {
			prototype.render = originalRender;
		}
	});
}

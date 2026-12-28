import {
	buildSessionContext,
	type ContextUsage,
	type ExtensionAPI,
	FooterComponent,
} from "@earendil-works/pi-coding-agent";
import { formatTokens } from "../../lib/format-tokens.js";
import { stampOriginalRender, unwrapStaleWrappers } from "../../lib/footer-wrapper.js";
import { estimateContextTokens } from "./estimate.js";

const OWNER = Symbol.for("bakery.contextEstimateOwner");

// Pi types the footer session/stats as private; cast narrowly, guard each access.
type SessionEntries = Parameters<typeof buildSessionContext>[0];

interface FooterSessionInternals {
	systemPrompt?: unknown;
	sessionManager?: {
		getEntries(): SessionEntries;
		getLeafId(): string | null;
		getEntryCount?(): number;
		getSessionId?(): string;
	};
}

interface FooterInternals {
	getSessionStats?(): { contextUsage?: ContextUsage } | undefined;
	session?: FooterSessionInternals;
}

interface CachedEstimate {
	sessionId: string | undefined;
	leafId: string | null;
	entryCount: number | undefined;
	systemPrompt: string | undefined;
	tokens: number;
}

function readSystemPrompt(session: FooterSessionInternals | undefined): string | undefined {
	if (typeof session?.systemPrompt === "string") {
		return session.systemPrompt;
	}

	return undefined;
}

function matchesCachedEstimate(
	cached: CachedEstimate | undefined,
	sessionId: string | undefined,
	leafId: string | null,
	entryCount: number | undefined,
	systemPrompt: string | undefined,
): boolean {
	if (!cached) {
		return false;
	}

	return (
		cached.sessionId === sessionId &&
		cached.leafId === leafId &&
		cached.entryCount === entryCount &&
		cached.systemPrompt === systemPrompt
	);
}

export function registerContextEstimate(pi: ExtensionAPI): void {
	const prototype = FooterComponent.prototype;

	unwrapStaleWrappers(prototype, OWNER);

	const originalRender = prototype.render;
	let enabled = true;
	let cachedEstimate: CachedEstimate | undefined;

	const estimateForFooter = (footer: FooterInternals): number | undefined => {
		try {
			const session = footer.session;
			const sessionManager = session?.sessionManager;

			if (!sessionManager) {
				return undefined;
			}

			const systemPrompt = readSystemPrompt(session);
			const leafId = sessionManager.getLeafId();
			const sessionId = sessionManager.getSessionId?.();
			const entryCount = sessionManager.getEntryCount?.();

			if (matchesCachedEstimate(cachedEstimate, sessionId, leafId, entryCount, systemPrompt)) {
				return cachedEstimate?.tokens;
			}

			const messages = buildSessionContext(sessionManager.getEntries(), leafId).messages;
			const tokens = estimateContextTokens(messages, systemPrompt);

			cachedEstimate = { sessionId, leafId, entryCount, systemPrompt, tokens };

			return tokens;
		} catch {
			// Never fail a footer render over an estimate.
			return undefined;
		}
	};

	const readUsage = (footer: FooterInternals): ContextUsage | undefined => {
		try {
			return footer.getSessionStats?.()?.contextUsage;
		} catch {
			return undefined;
		}
	};

	// Pi renders ?/<window> when percent is null; estimate only then.
	const patchedRender = function (this: FooterComponent, width: number): string[] {
		const lines = originalRender.call(this, width);

		if (!enabled) {
			return lines;
		}

		const footer = this as unknown as FooterInternals;
		const usage = readUsage(footer);

		if (!usage || usage.percent !== null) {
			return lines;
		}

		const estimatedTokens = estimateForFooter(footer);

		if (estimatedTokens === undefined) {
			return lines;
		}

		const questionSegment = "?/";
		const estimateSegment = `~${formatTokens(estimatedTokens)}/`;

		const statsWidth = Math.max(0, width + questionSegment.length - estimateSegment.length);
		let stats: string | undefined = lines[1];

		if (statsWidth !== width) {
			stats = originalRender.call(this, statsWidth)[1];
		}

		if (!stats?.includes(questionSegment)) {
			return lines;
		}

		return lines.map((line, index) => {
			if (index === 1) {
				return stats.replace(questionSegment, estimateSegment);
			}

			return line;
		});
	};

	stampOriginalRender(
		patchedRender,
		originalRender,
		OWNER,
		() => !enabled,
		() => {
			enabled = false;
		},
	);
	prototype.render = patchedRender;

	pi.on("session_shutdown", () => {
		enabled = false;

		if (prototype.render === patchedRender) {
			prototype.render = originalRender;
		}
	});
}

export default function (pi: ExtensionAPI): void {
	registerContextEstimate(pi);
}

import type { FooterComponent } from "@earendil-works/pi-coding-agent";

export type FooterRender = FooterComponent["render"];

interface WrapperPayload {
	originalRender: FooterRender;
	owner: symbol;
	isStale: () => boolean;
	deactivate: () => void;
}

// Symbol.for so the tag survives separately loaded copies of this module. Shutdown
// restore is conditional on a wrapper still heading the chain, so stale wrappers can
// remain installed after reload; unwrapStaleWrappers removes consecutive tagged
// wrappers at the head (stale ones, or this owner's) before a new wrapper stacks on
// them, and deactivates buried duplicates of this owner below live foreign wrappers.
const FOOTER_ORIGINAL_RENDER_TAG = Symbol.for("bakery.footerOriginalRender");

export function stampOriginalRender(
	render: FooterRender,
	originalRender: FooterRender,
	owner: symbol,
	isStale: () => boolean,
	deactivate: () => void,
): void {
	const payload: WrapperPayload = { originalRender, owner, isStale, deactivate };

	Object.defineProperty(render, FOOTER_ORIGINAL_RENDER_TAG, { value: payload, configurable: true });
}

const LEGACY_TAG_DESCRIPTIONS = new Set(["bakery.contextTokensOriginalRender", "bakery.contextEstimateOriginalRender"]);

function readWrapperPayload(render: FooterRender): WrapperPayload | undefined {
	const tagged: unknown = Reflect.get(render, FOOTER_ORIGINAL_RENDER_TAG);

	if (tagged === undefined) {
		// Copies predating the shared tag stamped under per-package local symbols.
		for (const symbol of Object.getOwnPropertySymbols(render)) {
			if (!LEGACY_TAG_DESCRIPTIONS.has(symbol.description ?? "")) {
				continue;
			}

			const legacy: unknown = Reflect.get(render, symbol);

			if (typeof legacy === "function") {
				return {
					originalRender: legacy as FooterRender,
					owner: symbol,
					isStale: () => true,
					deactivate: () => {},
				};
			}
		}
	}

	if (typeof tagged === "function") {
		// Legacy stamp: the bare previous render, from copies predating payloads.
		return {
			originalRender: tagged as FooterRender,
			owner: FOOTER_ORIGINAL_RENDER_TAG,
			isStale: () => true,
			deactivate: () => {},
		};
	}

	if (typeof tagged !== "object" || tagged === null) {
		return undefined;
	}

	const candidate = tagged as Partial<WrapperPayload>;

	if (
		typeof candidate.originalRender !== "function" ||
		typeof candidate.isStale !== "function" ||
		typeof candidate.owner !== "symbol" ||
		typeof candidate.deactivate !== "function"
	) {
		return undefined;
	}

	return candidate as WrapperPayload;
}

/** Remove stale (or this owner's) tagged wrappers from the head of the render chain. */
export function unwrapStaleWrappers(prototype: typeof FooterComponent.prototype, owner: symbol): void {
	const visited = new Set<FooterRender>();
	let payload = readWrapperPayload(prototype.render);

	while (payload && !visited.has(prototype.render)) {
		if (!payload.isStale() && payload.owner !== owner) {
			break;
		}

		visited.add(prototype.render);
		prototype.render = payload.originalRender;
		payload = readWrapperPayload(prototype.render);
	}

	// Deactivate buried live duplicates of this owner below live foreign wrappers.
	let current: FooterRender = prototype.render;
	let currentPayload = readWrapperPayload(current);

	while (currentPayload && !visited.has(current)) {
		visited.add(current);

		if (currentPayload.owner === owner && !currentPayload.isStale()) {
			currentPayload.deactivate();
		}

		current = currentPayload.originalRender;
		currentPayload = readWrapperPayload(current);
	}
}

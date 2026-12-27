import type { FooterComponent } from "@earendil-works/pi-coding-agent";

export type FooterRender = FooterComponent["render"];

/**
 * Stamp a wrapper with the render it replaced. Pi runs `session_shutdown`
 * handlers FIFO, so conditional restore cannot unwind a chain of footer
 * wrappers on reload; the tag lets the next registration remove its own
 * package's stale wrappers instead of stacking on them.
 */
export function stampOriginalRender(render: FooterRender, original: FooterRender, tag: symbol): void {
	Object.defineProperty(render, tag, { value: original });
}

function readTaggedOriginal(render: FooterRender, tag: symbol): unknown {
	return Reflect.get(render, tag);
}

/** Remove this package's tagged wrappers from the head of the render chain. */
export function unwrapStaleWrappers(prototype: typeof FooterComponent.prototype, tag: symbol): void {
	let taggedOriginalRender: unknown = readTaggedOriginal(prototype.render, tag);

	while (typeof taggedOriginalRender === "function") {
		prototype.render = taggedOriginalRender as FooterRender;
		taggedOriginalRender = readTaggedOriginal(prototype.render, tag);
	}
}

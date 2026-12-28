import assert from "node:assert/strict";
import { test } from "node:test";
import type { FooterComponent } from "@earendil-works/pi-coding-agent";
import { stampOriginalRender, unwrapStaleWrappers, type FooterRender } from "./footer-wrapper.js";

type Prototype = typeof FooterComponent.prototype;

const OWNER_A = Symbol.for("test.ownerA");
const OWNER_B = Symbol.for("test.ownerB");
const OWNER_C = Symbol.for("test.ownerC");

interface FakeWrapper {
	state: { enabled: boolean };
	render: FooterRender;
	originalRender: FooterRender;
}

function createPrototype(): Prototype {
	const baseRender: FooterRender = () => ["base"];

	return { render: baseRender } as unknown as Prototype;
}

/** Mirror a package's register function: unwrap own stale layers, then wrap and stamp. */
function registerWrapper(prototype: Prototype, owner: symbol, tag: string): FakeWrapper {
	unwrapStaleWrappers(prototype, owner);

	const originalRender = prototype.render;
	const state = { enabled: true };
	const render: FooterRender = function (this: FooterComponent, width: number): string[] {
		const lines = originalRender.call(this, width);

		if (!state.enabled) {
			return lines;
		}

		return [...lines, tag];
	};

	stampOriginalRender(
		render,
		originalRender,
		owner,
		() => !state.enabled,
		() => {
			state.enabled = false;
		},
	);
	prototype.render = render;

	return { state, render, originalRender };
}

function fireShutdownsInOrder(prototype: Prototype, wrappers: FakeWrapper[]): void {
	for (const wrapper of wrappers) {
		wrapper.state.enabled = false;

		if (prototype.render === wrapper.render) {
			prototype.render = wrapper.originalRender;
		}
	}
}

test("sequential registration keeps every live wrapper", () => {
	const prototype = createPrototype();

	registerWrapper(prototype, OWNER_A, "a");
	registerWrapper(prototype, OWNER_B, "b");
	registerWrapper(prototype, OWNER_C, "c");

	assert.deepEqual(prototype.render.call({} as never, 80), ["base", "a", "b", "c"]);
});

test("the shared tag unwinds a whole stale chain on re-registration", () => {
	const prototype = createPrototype();
	const wrappers = [
		registerWrapper(prototype, OWNER_A, "a"),
		registerWrapper(prototype, OWNER_B, "b"),
		registerWrapper(prototype, OWNER_C, "c"),
	];

	// FIFO shutdown: only the head wrapper's conditional restore fires.
	fireShutdownsInOrder(prototype, wrappers);

	assert.equal(prototype.render, wrappers[1]?.render);

	const reRegistered = registerWrapper(prototype, OWNER_A, "a2");

	assert.deepEqual(prototype.render.call({} as never, 80), ["base", "a2"]);
});

test("unwrapStaleWrappers is a no-op on an untagged prototype", () => {
	const prototype = createPrototype();
	const baseRender = prototype.render;

	unwrapStaleWrappers(prototype, OWNER_A);

	assert.equal(prototype.render, baseRender);
});

test("re-registering deactivates a buried live duplicate below a live foreign wrapper", () => {
	const prototype = createPrototype();
	registerWrapper(prototype, OWNER_A, "a");
	registerWrapper(prototype, OWNER_B, "b");
	registerWrapper(prototype, OWNER_A, "a2");

	assert.deepEqual(prototype.render.call({} as never, 80), ["base", "b", "a2"]);
});

test("a legacy per-package stamped wrapper is unwrapped as stale", () => {
	const prototype = createPrototype();
	const baseRender = prototype.render;
	const legacyRender: FooterRender = function (this: FooterComponent, width: number): string[] {
		return baseRender.call(this, width);
	};

	Object.defineProperty(legacyRender, Symbol("bakery.contextTokensOriginalRender"), { value: baseRender });
	prototype.render = legacyRender;

	unwrapStaleWrappers(prototype, OWNER_A);

	assert.equal(prototype.render, baseRender);
});

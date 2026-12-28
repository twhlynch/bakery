import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type ExtensionAPI, type ExtensionContext, FooterComponent } from "@earendil-works/pi-coding-agent";
import { registerSandboxStatus, stripSandboxLock } from "../index.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;

test("stripSandboxLock only removes the lock before Sandbox:", () => {
	assert.equal(stripSandboxLock("🔒 Sandbox: all domains, 2 write paths"), "Sandbox: all domains, 2 write paths");
	assert.equal(stripSandboxLock("\u001b[36m🔒 Sandbox: x\u001b[39m"), "\u001b[36mSandbox: x\u001b[39m");
	assert.equal(stripSandboxLock("🔒\u001b[39m Sandbox: x"), "Sandbox: x");
	assert.equal(stripSandboxLock("🔒 Sandb…"), "Sandb…");
	assert.equal(stripSandboxLock("🔒 Sandb\u001b[90m...\u001b[0m"), "Sandb\u001b[90m...\u001b[0m");
	assert.equal(stripSandboxLock("🔒 \u001b[90m...\u001b[0m"), "...\u001b[0m");
	assert.equal(stripSandboxLock("🔒 Locked"), "🔒 Locked");
	assert.equal(stripSandboxLock("no lock here"), "no lock here");
	assert.equal(stripSandboxLock("🔒 other • 🔒 Sandbox: x"), "🔒 other • Sandbox: x");
	assert.equal(stripSandboxLock("🔒 S\u001b[39m"), "🔒 S\u001b[39m");
	assert.equal(stripSandboxLock("🔒\u001b[38:2::1:2:3m Sandbox: x"), "Sandbox: x");
	assert.equal(stripSandboxLock("🔒\u001b_abc\u0007 Sandbox: x"), "Sandbox: x");
	assert.equal(
		stripSandboxLock("🔒 Sandb\u001b]8;;\u0007\u001b[0m\u001b[90m...\u001b[0m"),
		"Sandb\u001b]8;;\u0007\u001b[0m\u001b[90m...\u001b[0m",
	);
});

function createFixture(t: TestContext) {
	const prototype = FooterComponent.prototype;
	const realRender = prototype.render;

	t.after(() => {
		prototype.render = realRender;
	});

	const fakeRender = function (): string[] {
		return ["cwd", "stats", "🔒 Sandbox: all domains, 2 write paths • 🔒 Other status"];
	};

	prototype.render = fakeRender as typeof prototype.render;

	const createPi = () => {
		const localHandlers = new Map<string, Handler>();

		return {
			pi: {
				on(event: string, handler: Handler) {
					localHandlers.set(event, handler);
				},
			} as unknown as ExtensionAPI,
			fireShutdown: () => {
				localHandlers.get("session_shutdown")?.({}, {} as ExtensionContext);
			},
		};
	};

	const first = createPi();
	registerSandboxStatus(first.pi);

	const render = () => prototype.render.call({} as never, 80);

	return { prototype, fakeRender, render, fireShutdown: first.fireShutdown, createPi };
}

test("removes the lock from the rendered sandbox status", (t) => {
	const fixture = createFixture(t);

	assert.deepEqual(fixture.render(), ["cwd", "stats", "Sandbox: all domains, 2 write paths • 🔒 Other status"]);
});

test("restores the original render on shutdown", (t) => {
	const fixture = createFixture(t);
	const installedRender = fixture.prototype.render;

	assert.notEqual(installedRender, fixture.fakeRender);

	fixture.fireShutdown();
	assert.equal(fixture.prototype.render, fixture.fakeRender);
});

test("does not stack a dead wrapper when registered again without shutdown", (t) => {
	const fixture = createFixture(t);
	const second = fixture.createPi();

	registerSandboxStatus(second.pi);

	second.fireShutdown();
	assert.equal(fixture.prototype.render, fixture.fakeRender);
});

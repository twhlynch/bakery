import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Image, ProcessTerminal, type TUI, resetCapabilitiesCache } from "@earendil-works/pi-tui";
import { PLACEHOLDER, placeholderRows, virtualImageUpload, wrapKitty } from "../../../lib/kitty-placeholders.js";
import tmuxImages from "../index.js";

type Handler = (event: unknown, ctx: ExtensionContext) => void;

const upload = "\x1b_Ga=T,f=100,q=2,c=2,r=1,i=42,m=1;QUJD\x1b\\\x1b_Gm=0;REVG\x1b\\";
const deletion = "\x1b_Ga=d,d=I,i=42,q=2\x1b\\";
const environmentKeys = ["TMUX", "TMUX_PANE", "TERM", "GHOSTTY_RESOURCES_DIR", "KITTY_WINDOW_ID", "PI_IMAGE_PROTOCOL"];

function fixture(tmux: boolean, term: string, images?: string | boolean) {
	const environment = new Map(environmentKeys.map((key) => [key, process.env[key]]));
	for (const key of environmentKeys) {
		delete process.env[key];
	}
	if (tmux) {
		process.env.TMUX = "/tmp/test-tmux,123,0";
	}
	process.env.TERM = term;
	process.env.KITTY_WINDOW_ID = "1";
	resetCapabilitiesCache();

	const originalRender = Image.prototype.render;
	const originalWrite = ProcessTerminal.prototype.write;
	const writes: string[] = [];
	const nativeRender = () => [upload];
	Image.prototype.render = nativeRender;
	ProcessTerminal.prototype.write = (data) => {
		writes.push(data);
	};

	const handlers = new Map<string, Handler>();
	const terminal = Object.create(ProcessTerminal.prototype) as ProcessTerminal;
	const image = Object.assign(Object.create(Image.prototype) as Image, { getImageId: () => 42 });
	const tui = { terminal, invalidate() {}, requestRender() {} } as unknown as TUI;
	const ctx = {
		mode: "tui",
		ui: {
			setWidget(_key: string, factory: (tui: TUI) => unknown) {
				factory(tui);
			},
		},
	} as unknown as ExtensionContext;
	const pi = {
		getSettings: () => ({ terminal: { images } }),
		on(name: string, handler: Handler) {
			handlers.set(name, handler);
		},
		registerCommand() {},
	} as unknown as ExtensionAPI;

	tmuxImages(pi);

	return {
		writes,
		image,
		terminal,
		nativeRender,
		start() {
			handlers.get("session_start")?.({}, ctx);
			writes.length = 0;
		},
		shutdown() {
			handlers.get("session_shutdown")?.({}, ctx);
		},
		restore() {
			handlers.get("session_shutdown")?.({}, ctx);
			Image.prototype.render = originalRender;
			ProcessTerminal.prototype.write = originalWrite;
			for (const [key, value] of environment) {
				if (value === undefined) {
					delete process.env[key];
				} else {
					process.env[key] = value;
				}
			}
			resetCapabilitiesCache();
		},
	};
}

for (const environment of [
	{ name: "plain Kitty terminal", tmux: false, term: "xterm-kitty", directTmux: false },
	{ name: "direct tmux", tmux: true, term: "tmux-256color", directTmux: true },
	{ name: "forwarding terminal", tmux: false, term: "xterm-256color", directTmux: false },
	{ name: "forwarding terminal inside tmux", tmux: true, term: "xterm-256color", directTmux: false },
]) {
	test(`${environment.name}: uploads and deletes using the immediate terminal's protocol`, () => {
		const state = fixture(environment.tmux, environment.term);
		const wrap = (sequence: string) => {
			if (environment.directTmux) {
				return wrapKitty(sequence);
			}
			return sequence;
		};

		try {
			state.start();
			const rows = state.image.render(80);
			assert.deepEqual(rows, placeholderRows(42, 2, 1));
			assert.deepEqual(state.writes, []);

			const firstPaint = rows[0].replace(PLACEHOLDER, virtualImageUpload(upload, wrap) + PLACEHOLDER);
			state.terminal.write(rows[0]);
			assert.deepEqual(state.writes, [firstPaint]);

			state.terminal.write(rows[0]);
			assert.equal(state.writes[1], rows[0], "repainting does not re-upload an unchanged image");

			state.terminal.write(deletion);
			assert.equal(state.writes[2], wrap(deletion));
			state.terminal.write(rows[0]);
			assert.equal(state.writes[3], firstPaint);

			state.shutdown();
			assert.equal(state.writes[4], wrap(deletion), "shutdown uses the same transport");
			assert.equal(Image.prototype.render, state.nativeRender);
			assert.equal(process.env.PI_IMAGE_PROTOCOL, undefined);
		} finally {
			state.restore();
		}
	});
}

test("supports an explicitly configured Kitty terminal without a known terminal brand", () => {
	const state = fixture(true, "custom-forwarding-terminal");
	try {
		delete process.env.KITTY_WINDOW_ID;
		process.env.PI_IMAGE_PROTOCOL = "kitty";
		state.start();
		assert.deepEqual(state.image.render(80), placeholderRows(42, 2, 1));
		state.shutdown();
		assert.equal(process.env.PI_IMAGE_PROTOCOL, "kitty");
	} finally {
		state.restore();
	}
});

test("respects disabled images in forwarding terminals", () => {
	const state = fixture(true, "xterm-256color", "none");
	try {
		state.start();
		assert.equal(Image.prototype.render, state.nativeRender);
		assert.equal(process.env.PI_IMAGE_PROTOCOL, undefined);
	} finally {
		state.restore();
	}
});

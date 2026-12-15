import assert from "node:assert/strict";
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { needsTmuxPassthrough } from "./tmux-passthrough.js";

test(
	"detects the output connection rather than the terminal application",
	{ skip: process.platform === "win32" },
	async (t) => {
		const directory = mkdtempSync(join(tmpdir(), "bakery-tmux-"));
		const environmentKeys = ["TMUX", "TMUX_PANE", "TERM", "PATH", "BAKERY_TEST_PANE_TTY"];
		const environment = new Map(environmentKeys.map((key) => [key, process.env[key]]));
		const outputFd = openSync("/dev/null", "r");
		const ordinaryFile = join(directory, "output");
		writeFileSync(ordinaryFile, "");
		const fileFd = openSync(ordinaryFile, "r");

		t.after(() => {
			closeSync(outputFd);
			closeSync(fileFd);
			rmSync(directory, { recursive: true, force: true });
			for (const [key, value] of environment) {
				if (value === undefined) {
					delete process.env[key];
				} else {
					process.env[key] = value;
				}
			}
		});

		writeFileSync(join(directory, "tmux"), '#!/bin/sh\nprintf "%s\\n" "$BAKERY_TEST_PANE_TTY"\n', { mode: 0o755 });
		process.env.PATH = directory;
		process.env.TMUX = "/tmp/test-tmux,123,0";
		process.env.TMUX_PANE = "%42";

		await t.test("matches the pane device even with a custom TERM", () => {
			process.env.TERM = "custom-terminal";
			process.env.BAKERY_TEST_PANE_TTY = "/dev/null";
			assert.equal(needsTmuxPassthrough(outputFd), true);
		});

		await t.test("does not wrap for an intermediary, even with an inherited tmux TERM", () => {
			process.env.TERM = "tmux-256color";
			process.env.BAKERY_TEST_PANE_TTY = "/dev/zero";
			assert.equal(needsTmuxPassthrough(outputFd), false);
		});

		await t.test("does not mistake matching ordinary files for a TTY", () => {
			process.env.BAKERY_TEST_PANE_TTY = ordinaryFile;
			assert.equal(needsTmuxPassthrough(fileFd), false);
		});

		await t.test("uses conventional TERM identities only when the pane cannot be queried", () => {
			process.env.BAKERY_TEST_PANE_TTY = join(directory, "missing-device");
			for (const term of ["tmux", "tmux-256color", "screen", "screen-256color"]) {
				process.env.TERM = term;
				assert.equal(needsTmuxPassthrough(outputFd), true, term);
			}
			for (const term of ["xterm-256color", "xterm-kitty", "screenish", ""]) {
				process.env.TERM = term;
				assert.equal(needsTmuxPassthrough(outputFd), false, term);
			}
		});

		await t.test("uses the same fallback when TMUX_PANE is absent", () => {
			delete process.env.TMUX_PANE;
			process.env.TERM = "tmux-256color";
			assert.equal(needsTmuxPassthrough(outputFd), true);
			process.env.TERM = "xterm-256color";
			assert.equal(needsTmuxPassthrough(outputFd), false);
		});

		await t.test("never adds tmux envelopes outside tmux", () => {
			delete process.env.TMUX;
			process.env.TERM = "tmux-256color";
			assert.equal(needsTmuxPassthrough(outputFd), false);
		});
	},
);

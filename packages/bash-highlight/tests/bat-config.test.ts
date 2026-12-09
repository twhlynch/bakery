import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createBatConfig } from "../bat-config.js";
import { runFormatter } from "../../../lib/async-render.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const realBat = (process.env.PATH ?? "")
	.split(delimiter)
	.map((directory) => join(directory, "bat"))
	.find(existsSync);
const skip =
	process.platform === "win32" || !realBat || spawnSync(realBat, ["--version"], { stdio: "ignore" }).status !== 0;
const theme = `<?xml version="1.0"?><plist version="1.0"><dict><key>name</key><string>UserTest</string><key>settings</key><array><dict><key>settings</key><dict><key>foreground</key><string>#123456</string><key>background</key><string>#111111</string></dict></dict></array></dict></plist>`;

async function fixture() {
	const temporary = await mkdtemp(join(tmpdir(), "bakery-private-bat-"));
	const userConfig = join(temporary, "user-config");
	const userCache = join(temporary, "user-cache");
	const cacheHome = join(temporary, "cache-home");
	const bin = join(temporary, "bin");
	const log = join(temporary, "calls.jsonl");
	await mkdir(join(userConfig, "themes"), { recursive: true });
	await mkdir(join(userConfig, "syntaxes"));
	await mkdir(userCache);
	await mkdir(bin);
	await writeFile(join(userConfig, "config"), '--theme="UserTest"\n');
	await writeFile(join(userConfig, "themes/UserTest.tmTheme"), theme);
	await writeFile(join(userConfig, "syntaxes/Ignored.sublime-syntax"), "not a valid syntax\n");
	await writeFile(join(userCache, "untouched"), "original cache\n");
	await writeFile(
		join(bin, "bat"),
		[
			"#!/usr/bin/env node",
			"const {appendFileSync} = require('node:fs');",
			"const {spawnSync} = require('node:child_process');",
			`appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');`,
			"if (process.argv[2] === '--version' && process.env.BAKERY_TEST_BAT_VERSION) { console.log(process.env.BAKERY_TEST_BAT_VERSION); process.exit(0); }",
			`const result = spawnSync(${JSON.stringify(realBat)}, process.argv.slice(2), {stdio: 'inherit'});`,
			"process.exit(result.status ?? 1);",
		].join("\n"),
		{ mode: 0o700 },
	);

	const names = [
		"PATH",
		"BAT_CONFIG_DIR",
		"BAT_CONFIG_PATH",
		"BAT_CACHE_PATH",
		"BAT_THEME",
		"XDG_CACHE_HOME",
		"BAKERY_TEST_BAT_VERSION",
	];
	const previous = new Map(names.map((name) => [name, process.env[name]]));
	process.env.PATH = bin + delimiter + process.env.PATH;
	process.env.BAT_CONFIG_DIR = userConfig;
	process.env.BAT_CACHE_PATH = userCache;
	process.env.XDG_CACHE_HOME = cacheHome;
	delete process.env.BAT_CONFIG_PATH;
	delete process.env.BAT_THEME;
	delete process.env.BAKERY_TEST_BAT_VERSION;
	const configs: ReturnType<typeof createBatConfig>[] = [];

	return {
		userConfig,
		userCache,
		cacheHome,
		create() {
			const config = createBatConfig();
			configs.push(config);
			return config;
		},
		async builds() {
			const calls = (await readFile(log, "utf8"))
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line) as string[]);
			return calls.filter((args) => args[0] === "cache" && args[1] === "--build").length;
		},
		async close() {
			for (const config of configs) config.dispose();
			for (const [name, value] of previous) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
			await rm(temporary, { recursive: true, force: true });
		},
	};
}

test("private bat profile links user assets and builds once across jobs and Pi instances", { skip }, async () => {
	const f = await fixture();
	try {
		const config = f.create();
		const first = config.get(root);
		assert.equal(config.get(root), first);
		const env = await first;
		assert.ok(env);
		assert.ok((await lstat(join(env.BAT_CONFIG_DIR, "themes"))).isSymbolicLink());
		assert.equal(await readlink(join(env.BAT_CONFIG_DIR, "config")), join(f.userConfig, "config"));
		assert.ok(!(await lstat(join(env.BAT_CONFIG_DIR, "syntaxes"))).isSymbolicLink());
		assert.deepEqual(await readdir(join(env.BAT_CONFIG_DIR, "syntaxes")), ["PiBash.sublime-syntax"]);
		assert.ok((await lstat(join(env.BAT_CONFIG_DIR, "syntaxes/PiBash.sublime-syntax"))).isSymbolicLink());
		assert.equal(await f.builds(), 1);
		assert.deepEqual(await f.create().get(root), env);
		assert.equal(await f.builds(), 1);

		const output = await runFormatter(
			"bat",
			["--language=PiBash", "--color=always", "--style=plain", "--paging=never"],
			"printf hello\n",
			{
				cwd: root,
				signal: new AbortController().signal,
				env: { ...env, COLORTERM: "truecolor" },
			},
		);
		assert.ok(output);
		assert.match(output, /38;2;18;52;86m/);
		assert.equal(await readFile(join(f.userConfig, "config"), "utf8"), '--theme="UserTest"\n');
		assert.equal(await readFile(join(f.userConfig, "themes/UserTest.tmTheme"), "utf8"), theme);
		assert.deepEqual(await readdir(f.userCache), ["untouched"]);
		assert.equal(process.env.BAT_CONFIG_DIR, f.userConfig);
		assert.equal(process.env.BAT_CACHE_PATH, f.userCache);
	} finally {
		await f.close();
	}
});

test("custom config paths and an explicitly disabled config are respected", { skip }, async () => {
	const f = await fixture();
	try {
		const selected = join(f.userConfig, "selected.conf");
		await writeFile(selected, '--theme="ansi"\n');
		process.env.BAT_CONFIG_PATH = selected;
		const env = await f.create().get(root);
		assert.ok(env);
		assert.equal(await readlink(join(env.BAT_CONFIG_DIR, "config")), selected);

		process.env.BAT_CONFIG_PATH = "";
		const disabled = await f.create().get(root);
		assert.ok(disabled);
		assert.equal(disabled.BAT_CONFIG_PATH, devNull);
		assert.ok(!existsSync(join(disabled.BAT_CONFIG_DIR, "config")));
	} finally {
		await f.close();
	}
});

test("first use works without a user config directory", { skip }, async () => {
	const f = await fixture();
	try {
		await rm(f.userConfig, { recursive: true });
		const env = await f.create().get(root);
		assert.ok(env);
		assert.equal(env.BAT_CONFIG_PATH, devNull);
		assert.deepEqual(await readdir(env.BAT_CONFIG_DIR), ["syntaxes"]);
	} finally {
		await f.close();
	}
});

test(
	"concurrent Pi instances publish one complete profile without leftover staging directories",
	{ skip },
	async () => {
		const f = await fixture();
		try {
			const [first, second] = await Promise.all([f.create().get(root), f.create().get(root)]);
			assert.ok(first);
			assert.deepEqual(first, second);
			assert.equal((await readdir(join(f.cacheHome, "pi-bakery/bash-highlight"))).length, 1);
			assert.ok(existsSync(join(first.BAT_CACHE_PATH, "syntaxes.bin")));
		} finally {
			await f.close();
		}
	},
);

test("bat version changes select a fresh profile", { skip }, async () => {
	const f = await fixture();
	try {
		process.env.BAKERY_TEST_BAT_VERSION = "bat test-version-one";
		const first = await f.create().get(root);
		process.env.BAKERY_TEST_BAT_VERSION = "bat test-version-two";
		const second = await f.create().get(root);
		assert.ok(first && second);
		assert.notEqual(first.BAT_CACHE_PATH, second.BAT_CACHE_PATH);
		assert.equal(await f.builds(), 2);
	} finally {
		await f.close();
	}
});

test("missing bat and cancelled setup retain the native renderer fallback", { skip }, async () => {
	const f = await fixture();
	try {
		const cancelled = f.create();
		const pending = cancelled.get(root);
		cancelled.dispose();
		assert.equal(await pending, undefined);
		process.env.PATH = join(f.cacheHome, "no-bat-here");
		assert.equal(await f.create().get(root), undefined);
	} finally {
		await f.close();
	}
});

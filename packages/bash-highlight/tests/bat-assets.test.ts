import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const packageDir = fileURLToPath(new URL("../", import.meta.url));
const batAvailable = spawnSync("bat", ["--version"], { stdio: "ignore", timeout: 2000 }).status === 0;

test(
	"bundled PiBash syntax builds and highlights with a built-in bat theme",
	{ skip: !batAvailable, timeout: 20000 },
	async () => {
		const temporary = await mkdtemp(join(tmpdir(), "bakery-bat-"));
		try {
			const config = join(temporary, "config");
			await cp(join(packageDir, "assets/bat"), config, { recursive: true });
			const env = {
				...process.env,
				BAT_CONFIG_DIR: config,
				BAT_CACHE_PATH: join(temporary, "cache"),
				BAT_CONFIG_PATH: devNull,
				BAT_THEME: "ansi",
			};
			const options = { env, timeout: 15000, maxBuffer: 2 * 1024 * 1024 };
			await run("bat", ["cache", "--build"], options);

			const source = [
				"python3 - <<'PY'",
				'import json; print(json.dumps({"enabled": True}))',
				"PY",
				"node --eval 'console.log({ enabled: true })'",
				"cat <<'JSON'",
				'{"enabled": true}',
				"JSON",
				"",
			].join("\n");
			const fixture = join(temporary, "commands.sh");
			await writeFile(fixture, source);
			const output = await run(
				"bat",
				["--language=PiBash", "--style=plain", "--color=always", "--paging=never", "--wrap=never", fixture],
				options,
			);
			assert.equal(output.stderr, "");
			assert.ok(output.stdout.includes("\x1b["));
			assert.equal(output.stdout.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ""), source);
		} finally {
			await rm(temporary, { recursive: true, force: true });
		}
	},
);

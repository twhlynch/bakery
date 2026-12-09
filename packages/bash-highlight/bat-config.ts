import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { devNull, homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const syntaxPath = fileURLToPath(new URL("./assets/bat/syntaxes/PiBash.sublime-syntax", import.meta.url));

type BatEnvironment = {
	BAT_CONFIG_DIR: string;
	BAT_CONFIG_PATH: string;
	BAT_CACHE_PATH: string;
};

async function exists(path: string) {
	try {
		await access(path);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}

async function prepareEnvironment(cwd: string, signal: AbortSignal): Promise<BatEnvironment> {
	const options = {
		cwd,
		signal,
		timeout: 30000,
		maxBuffer: 1024 * 1024,
		env: { ...process.env, BAT_CONFIG_PATH: devNull },
	};
	const [directory, version, syntax] = await Promise.all([
		run("bat", ["--config-dir"], options),
		run("bat", ["--version"], options),
		readFile(syntaxPath),
	]);
	const configDir = resolve(cwd, directory.stdout.trim());
	const configuredFile = process.env.BAT_CONFIG_PATH;
	const configFile = configuredFile === "" ? devNull : resolve(cwd, configuredFile ?? join(configDir, "config"));
	const hasConfig = configFile !== devNull && (await exists(configFile));
	const entries = await readdir(configDir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return [];
		throw error;
	});

	// One reusable profile per bat version, source location, and bundled syntax revision.
	const key = createHash("sha256")
		.update(
			JSON.stringify([
				version.stdout.trim(),
				configDir,
				configFile,
				hasConfig,
				syntaxPath,
				entries.map((entry) => entry.name).sort(),
			]),
		)
		.update(syntax)
		.digest("hex")
		.slice(0, 16);
	const cacheHome = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
	const cacheRoot = resolve(cwd, cacheHome, "pi-bakery", "bash-highlight");
	const profile = join(cacheRoot, key);
	const environment = (path: string): BatEnvironment => ({
		BAT_CONFIG_DIR: join(path, "config"),
		BAT_CONFIG_PATH: hasConfig ? join(path, "config", "config") : devNull,
		BAT_CACHE_PATH: join(path, "cache"),
	});
	if (await exists(join(profile, "ready"))) return environment(profile);

	await mkdir(cacheRoot, { recursive: true, mode: 0o700 });
	const temporary = await mkdtemp(join(cacheRoot, ".prepare-"));
	try {
		const privateConfig = join(temporary, "config");
		await mkdir(join(privateConfig, "syntaxes"), { recursive: true });
		// Leave the user's assets live-linked, but give PiBash its own real syntax directory.
		await Promise.all(
			entries
				.filter((entry) => entry.name !== "syntaxes" && entry.name !== "config")
				.map((entry) =>
					symlink(
						join(configDir, entry.name),
						join(privateConfig, entry.name),
						entry.isDirectory() ? "dir" : "file",
					),
				),
		);
		if (hasConfig) await symlink(configFile, join(privateConfig, "config"), "file");
		await symlink(syntaxPath, join(privateConfig, "syntaxes", "PiBash.sublime-syntax"), "file");

		// Cache compilation needs asset sources, not the user's rendering/pager options.
		await run("bat", ["cache", "--build"], {
			...options,
			env: { ...process.env, ...environment(temporary), BAT_CONFIG_PATH: devNull },
		});
		signal.throwIfAborted();
		await writeFile(join(temporary, "ready"), version.stdout.trim() + "\n");
		try {
			await rename(temporary, profile);
		} catch (error) {
			// Another Pi process may have completed this exact profile in the meantime.
			if (!(await exists(join(profile, "ready")))) throw error;
		}
		return environment(profile);
	} finally {
		await rm(temporary, { recursive: true, force: true });
	}
}

export function createBatConfig() {
	const controller = new AbortController();
	let preparation: Promise<BatEnvironment | undefined> | undefined;

	return {
		get(cwd: string) {
			// Concurrent render jobs share preparation; failures retain Pi's native fallback.
			return (preparation ??= prepareEnvironment(cwd, controller.signal).catch(() => undefined));
		},
		dispose() {
			controller.abort();
		},
	};
}

import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { RenderQueue, runFormatter } from "./async-render.js";

async function waitFor(predicate: () => boolean): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (predicate()) return;
		await delay(5);
	}
	assert.fail("Timed out waiting for render work");
}

test("queue defers work, favors newest rows, and bounds concurrency", async () => {
	const queue = new RenderQueue();
	const started: number[] = [];
	const finish: (() => void)[] = [];
	try {
		for (let index = 0; index < 4; index++) {
			queue.enqueue({}, async () => {
				started.push(index);
				await new Promise<void>((resolve) => finish.push(resolve));
			});
		}
		assert.deepEqual(started, []);
		await waitFor(() => started.length === 2);
		assert.deepEqual(started, [3, 2]);
		finish[0]();
		await waitFor(() => started.length === 3);
		assert.deepEqual(started, [3, 2, 1]);
		finish[1]();
		await waitFor(() => started.length === 4);
		assert.deepEqual(started, [3, 2, 1, 0]);
	} finally {
		queue.dispose();
		for (const resolve of finish) resolve();
	}
});

test("replacing a row cancels active work and waits before starting its replacement", async () => {
	const queue = new RenderQueue();
	const owner = {};
	let signal: AbortSignal | undefined;
	let finish!: () => void;
	let replaced = false;
	try {
		queue.enqueue(owner, async (current) => {
			signal = current;
			await new Promise<void>((resolve) => {
				finish = resolve;
			});
		});
		await waitFor(() => signal !== undefined);
		queue.enqueue(owner, async () => {
			replaced = true;
		});
		assert.equal(signal?.aborted, true);
		await delay(10);
		assert.equal(replaced, false);
		finish();
		await waitFor(() => replaced);
	} finally {
		queue.dispose();
		finish?.();
	}
});

test("debounce coalesces replacements; cancel removes pending work", async () => {
	const queue = new RenderQueue({ debounceMs: 40 });
	const owner = {};
	const cancelled = {};
	const started: string[] = [];
	try {
		queue.enqueue(owner, async () => {
			started.push("old");
		});
		queue.enqueue(cancelled, async () => {
			started.push("cancelled");
		});
		queue.cancel(cancelled);
		await delay(10);
		queue.enqueue(owner, async () => {
			started.push("new");
		});
		await delay(10);
		assert.deepEqual(started, []);
		await waitFor(() => started.length > 0);
		assert.deepEqual(started, ["new"]);
	} finally {
		queue.dispose();
	}
});

test("failed jobs do not stall the queue", async () => {
	const queue = new RenderQueue({ concurrency: 1 });
	let finished = false;
	try {
		queue.enqueue({}, async () => {
			finished = true;
		});
		queue.enqueue({}, async () => {
			throw new Error("formatter failed");
		});
		await waitFor(() => finished);
	} finally {
		queue.dispose();
	}
});

test("dispose aborts active work and discards pending and future jobs", async () => {
	const queue = new RenderQueue({ concurrency: 1 });
	let signal: AbortSignal | undefined;
	let unexpected = false;
	queue.enqueue({}, async (current) => {
		signal = current;
		await new Promise<void>((resolve) => current.addEventListener("abort", () => resolve(), { once: true }));
	});
	await waitFor(() => signal !== undefined);
	queue.enqueue({}, async () => {
		unexpected = true;
	});
	queue.dispose();
	queue.dispose();
	queue.enqueue({}, async () => {
		unexpected = true;
	});
	assert.equal(signal?.aborted, true);
	await delay(10);
	assert.equal(unexpected, false);
});

test("formatter writes stdin, uses cwd, and strips erases but preserves colors and whitespace", async () => {
	const output = await runFormatter(
		process.execPath,
		[
			"-e",
			'process.stdin.pipe(process.stdout); process.stdin.on("end", () => process.stdout.write(process.cwd()))',
		],
		"\x1b[2K\x1b[31mhello\x1b[0m \n",
		{ cwd: "/tmp", signal: new AbortController().signal },
	);
	// The child reports its canonical cwd; /tmp is a symlink on macOS.
	assert.equal(output, `\x1b[31mhello\x1b[0m \n${realpathSync("/tmp")}`);
});

test("formatter retains only requested line-fill escapes for downstream parsing", async () => {
	const output = await runFormatter(
		process.execPath,
		["-e", "process.stdin.pipe(process.stdout)"],
		"\x1b[2K\x1b[41mshort\x1b[K\x1b[0m\n\x1b[1K\x1b[42m日本\x1b[0K\x1b[0m",
		{ cwd: process.cwd(), signal: new AbortController().signal, preserveLineFill: true },
	);
	assert.equal(output, "\x1b[41mshort\x1b[K\x1b[0m\n\x1b[42m日本\x1b[0K\x1b[0m");
});

test("formatter restricts terminal identity without dropping unrelated environment", async () => {
	const overrides = {
		TERM: "xterm-256color",
		TERM_PROGRAM: "test-terminal",
		TERM_PROGRAM_VERSION: "1.0",
		TERMINAL_EMULATOR: "test",
		TERMINAL_NAME: "test",
		TERMINAL_VERSION_TEST: "1.0",
		COLORTERM: "truecolor",
		PI_RENDER_ENV_TEST: "preserved",
	};
	const previous = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
	try {
		Object.assign(process.env, overrides);
		const output = await runFormatter(
			process.execPath,
			[
				"-e",
				`process.stdout.write(JSON.stringify(Object.fromEntries(${JSON.stringify(Object.keys(overrides))}.map(key => [key, process.env[key]]))))`,
			],
			"",
			{ cwd: process.cwd(), signal: new AbortController().signal },
		);
		assert.deepEqual(JSON.parse(output!), {
			TERM: "dumb",
			COLORTERM: "truecolor",
			PI_RENDER_ENV_TEST: "preserved",
		});
	} finally {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
});

test("formatter environment overrides stay local to the child and retain terminal sanitizing", async () => {
	const previous = { config: process.env.BAT_CONFIG_DIR, term: process.env.TERM };
	const output = await runFormatter(
		process.execPath,
		[
			"-e",
			"process.stdout.write(JSON.stringify({config: process.env.BAT_CONFIG_DIR, cache: process.env.BAT_CACHE_PATH, term: process.env.TERM, program: process.env.TERM_PROGRAM}))",
		],
		"",
		{
			cwd: process.cwd(),
			signal: new AbortController().signal,
			env: {
				BAT_CONFIG_DIR: "/private/config",
				BAT_CACHE_PATH: "/private/cache",
				TERM: "xterm-256color",
				TERM_PROGRAM: "override",
			},
		},
	);
	assert.deepEqual(JSON.parse(output!), { config: "/private/config", cache: "/private/cache", term: "dumb" });
	assert.equal(process.env.BAT_CONFIG_DIR, previous.config);
	assert.equal(process.env.TERM, previous.term);
});

test("formatter failures and cancellation return the fallback sentinel", async () => {
	const options = { cwd: process.cwd(), signal: new AbortController().signal };
	assert.equal(await runFormatter("/nonexistent/pi-render-formatter", [], "input", options), undefined);
	assert.equal(await runFormatter(process.execPath, ["-e", "process.exit(1)"], "input", options), undefined);
	assert.equal(
		await runFormatter(process.execPath, ["-e", 'process.stdout.write("too much")'], "", {
			...options,
			maxBuffer: 1,
		}),
		undefined,
	);
	assert.equal(
		await runFormatter(process.execPath, ["-e", ""], "", { ...options, signal: AbortSignal.abort() }),
		undefined,
	);
});

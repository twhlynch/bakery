import { spawn, type ChildProcess } from "node:child_process";

/** A caffeinate process we spawned. */
export interface CaffeinateProcess {
	kill(): void;
	/** Register a callback fired whenever the process exits. */
	onExit(callback: () => void): void;
}

export type SpawnCaffeinate = () => CaffeinateProcess | undefined;

/**
 * Keeps one caffeinate process alive while the agent works. A blocking dialog
 * means pi waits on the user, so the machine may sleep.
 */
export class KeepAwake {
	private readonly spawn: SpawnCaffeinate;
	private proc: CaffeinateProcess | undefined;
	private running = false;
	private promptsOpen = false;
	private stopped = false;

	constructor(spawn: SpawnCaffeinate) {
		this.spawn = spawn;
	}

	/** Clear session state for session_start; also revives a shut-down instance. */
	startSession(): void {
		this.stopped = false;
		this.running = false;
		this.promptsOpen = false;
		this.sync();
	}

	setRunning(running: boolean): void {
		if (this.running === running) {
			return;
		}
		this.running = running;
		this.sync();
	}

	setPromptsOpen(promptsOpen: boolean): void {
		if (this.promptsOpen === promptsOpen) {
			return;
		}
		this.promptsOpen = promptsOpen;
		this.sync();
	}

	/** Kill caffeinate and refuse to restart it; for session_shutdown. */
	shutdown(): void {
		this.stopped = true;
		this.sync();
	}

	private sync(): void {
		const want = this.running && !this.promptsOpen && !this.stopped;

		if (want) {
			this.startProcess();
			return;
		}
		this.stopProcess();
	}

	private startProcess(): void {
		if (this.proc) {
			return;
		}
		const proc = this.spawn();
		if (!proc) {
			return;
		}
		this.proc = proc;
		// Our own kill already cleared this.proc, so this matters only for
		// unexpected deaths, which must free the next spawn attempt.
		proc.onExit(() => {
			if (this.proc === proc) {
				this.proc = undefined;
			}
		});
	}

	private stopProcess(): void {
		const proc = this.proc;
		if (!proc) {
			return;
		}
		this.proc = undefined;
		proc.kill();
	}
}

/** Spawn `caffeinate -udim` (user activity, display, idle, disk) so sleep cannot interrupt a run. */
export function spawnCaffeinate(): CaffeinateProcess | undefined {
	let child: ChildProcess;
	try {
		child = spawn("caffeinate", ["-udim"], { stdio: "ignore" });
	} catch (error) {
		console.error("caffeinate: spawn failed", String(error));
		return undefined;
	}

	// A missing binary surfaces as an async error event, which would otherwise
	// crash the process.
	child.once("error", (error) => {
		console.error("caffeinate:", error.message);
	});

	return {
		kill: () => {
			child.kill();
		},
		onExit: (callback) => {
			child.once("exit", callback);
		},
	};
}

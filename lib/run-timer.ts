export interface RunTimerOptions {
	/** Clock, injectable for tests. */
	now?: () => number;
}

/**
 * Elapsed-time state for one run. A run spans `before_agent_start` through
 * `agent_settled`; `agent_end` fires per loop iteration and does not end it.
 * The clock starts at the prompt submission when one was seen, because the
 * user waits from the keystroke, not from the request.
 */
export class RunTimer {
	private readonly now: () => number;
	private submittedAt: number | undefined;
	private startedAt: number | undefined;

	constructor(options: RunTimerOptions = {}) {
		this.now = options.now ?? (() => performance.now());
	}

	get running(): boolean {
		return this.startedAt !== undefined;
	}

	noteInput(): void {
		if (this.startedAt !== undefined) return;
		this.submittedAt = this.now();
	}

	forgetSubmission(): void {
		this.submittedAt = undefined;
	}

	/** Idempotent so retries and queued continuations keep the original start. */
	start(): void {
		const submission = this.submittedAt;
		this.submittedAt = undefined;
		if (this.startedAt !== undefined) return;
		this.startedAt = submission ?? this.now();
	}

	stop(): void {
		this.submittedAt = undefined;
		this.startedAt = undefined;
	}

	/** Milliseconds elapsed, or undefined while idle. */
	elapsedMs(): number | undefined {
		if (this.startedAt === undefined) return undefined;
		return this.now() - this.startedAt;
	}
}

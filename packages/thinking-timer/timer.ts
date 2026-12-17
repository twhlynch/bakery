/** Elapsed request time as `m:ss`, or `h:mm:ss` past the hour. */
export function formatElapsed(milliseconds: number): string {
	const totalSeconds = Math.floor(milliseconds / 1000);
	const seconds = String(totalSeconds % 60).padStart(2, "0");
	const minutes = Math.floor(totalSeconds / 60);
	if (minutes < 60) return `${minutes}:${seconds}`;
	return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${seconds}`;
}

export interface WorkingTimerOptions {
	/** Clock, injectable for tests. */
	now?: () => number;
}

/**
 * Elapsed-time state behind the spinner clock. One run spans `before_agent_start`
 * through `agent_settled`; `agent_end` fires per loop iteration and does not end
 * it. The clock starts at the prompt submission when one was seen, because the
 * user waits from the keystroke, not from the request.
 */
export class WorkingTimer {
	private readonly now: () => number;
	private submittedAt: number | undefined;
	private startedAt: number | undefined;

	constructor(options: WorkingTimerOptions = {}) {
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

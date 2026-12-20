import { formatElapsed, formatTimestamp, formatTimestampWithDate } from "../../lib/time.js";

export interface RunTiming {
	/** When the run settled. */
	timestamp: number;
	/** Undefined when the run start was not observed. */
	durationMs?: number;
}

/** Transcript summary, e.g. `14:03:22 · took 0:12`. */
export function formatRunTiming(timing: RunTiming, expanded: boolean): string {
	const parts: string[] = [];

	if (expanded) {
		parts.push(formatTimestampWithDate(timing.timestamp));
	} else {
		parts.push(formatTimestamp(timing.timestamp));
	}

	if (timing.durationMs !== undefined) {
		parts.push(`took ${formatElapsed(timing.durationMs)}`);
	}

	return parts.join(" · ");
}

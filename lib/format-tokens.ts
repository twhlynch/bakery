/**
 * Format a token count the way Pi's footer does: raw below 1k, one decimal
 * in `k`/`M` below 10 of the scaled unit, rounded above that. Shared by the
 * footer extensions so the segments match Pi's own formatting.
 */
export function formatTokens(count: number): string {
	if (count < 1_000) {
		return String(count);
	}

	const scale = count < 1_000_000 ? 1_000 : 1_000_000;
	const suffix = scale === 1_000 ? "k" : "M";
	const value = count / scale;

	if (value < 10) {
		return `${value.toFixed(1)}${suffix}`;
	}

	return `${Math.round(value)}${suffix}`;
}

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

/** Elapsed time as `m:ss`, or `h:mm:ss` past the hour. */
export function formatElapsed(milliseconds: number): string {
	const totalSeconds = Math.floor(milliseconds / 1000);
	const seconds = pad(totalSeconds % 60);
	const minutes = Math.floor(totalSeconds / 60);

	if (minutes < 60) {
		return `${minutes}:${seconds}`;
	}

	return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${seconds}`;
}

/** Local time of day as `HH:MM:SS`. */
export function formatTimestamp(milliseconds: number): string {
	const date = new Date(milliseconds);
	const hours = pad(date.getHours());
	const minutes = pad(date.getMinutes());
	const seconds = pad(date.getSeconds());
	return `${hours}:${minutes}:${seconds}`;
}

export function formatTimestampWithDate(milliseconds: number): string {
	const date = new Date(milliseconds);
	const year = String(date.getFullYear()).padStart(4, "0");
	const month = pad(date.getMonth() + 1);
	const day = pad(date.getDate());
	return `${year}-${month}-${day} ${formatTimestamp(milliseconds)}`;
}

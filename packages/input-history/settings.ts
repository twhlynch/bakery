export function readIgnoredInputs(settings: unknown): ReadonlySet<string> {
	const ignored = new Set<string>();
	if (typeof settings !== "object" || settings === null || !("inputHistory" in settings)) {
		return ignored;
	}

	const config = settings.inputHistory;
	if (typeof config !== "object" || config === null || !("ignore" in config)) {
		return ignored;
	}
	if (!Array.isArray(config.ignore)) {
		return ignored;
	}

	for (const value of config.ignore) {
		if (typeof value !== "string") {
			continue;
		}

		const trimmed = value.trim();
		if (trimmed) {
			ignored.add(trimmed);
		}
	}

	return ignored;
}

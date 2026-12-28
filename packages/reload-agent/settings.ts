export const TOGGLE_ENTRY = "reload-agent-toggle";

export function readAllowByDefault(settings: unknown): boolean {
	if (typeof settings !== "object" || settings === null || !("reloadAgent" in settings)) {
		return false;
	}

	const config = settings.reloadAgent;

	if (typeof config !== "object" || config === null || !("allowByDefault" in config)) {
		return false;
	}

	return config.allowByDefault === true;
}

/** Latest persisted toggle for this session, or the settings default when there is none. */
export function readToggleFromBranch(entries: readonly unknown[], allowByDefault: boolean): boolean {
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index];

		if (typeof entry !== "object" || entry === null || !("type" in entry) || entry.type !== "custom") {
			continue;
		}

		if (!("customType" in entry) || entry.customType !== TOGGLE_ENTRY) {
			continue;
		}

		if (!("data" in entry) || typeof entry.data !== "object" || entry.data === null || !("allowed" in entry.data)) {
			continue;
		}

		return entry.data.allowed === true;
	}

	return allowByDefault;
}

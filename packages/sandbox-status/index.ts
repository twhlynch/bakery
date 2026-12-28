import { type ExtensionAPI, FooterComponent } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { stampOriginalRender, unwrapStaleWrappers } from "../../lib/footer-wrapper.js";

const OWNER = Symbol.for("bakery.sandboxStatusOwner");

const LOCK = "🔒";
const SANDBOX_PREFIX = "Sandbox:";

function skipTerminalSequence(line: string, cursor: number): number {
	const rest = line.slice(cursor);
	const csi = /^\x1b\[[\x30-\x3f]*[\x20-\x2f]*[@-~]/.exec(rest);

	if (csi) {
		return csi[0].length;
	}

	const osc = /^\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/.exec(rest);
	const apc = /^\x1b_[^\x07\x1b]*(?:\x07|\x1b\\)/.exec(rest);

	if (osc) {
		return osc[0].length;
	}

	if (apc) {
		return apc[0].length;
	}

	return 0;
}

function sandboxTextCursorAfterLock(line: string, lockIndex: number): number {
	let cursor = lockIndex + LOCK.length;

	// Skip whitespace and terminal sequences between the lock and the status text.
	while (cursor < line.length) {
		const char = line[cursor];

		if (char === " " || char === "\t") {
			cursor += 1;
			continue;
		}

		const sequenceLength = skipTerminalSequence(line, cursor);

		if (sequenceLength > 0) {
			cursor += sequenceLength;
			continue;
		}

		break;
	}

	const following = line.slice(cursor);

	if (following.startsWith(SANDBOX_PREFIX)) {
		return cursor;
	}

	// Pi truncates with a dim-wrapped "..."; check the remainder with sequences stripped.
	const stripped = stripTerminalSequences(following);
	let hadEllipsis = false;
	let checkText = stripped;

	if (checkText.endsWith("...")) {
		hadEllipsis = true;
		checkText = checkText.slice(0, -3);
	} else if (checkText.endsWith("…")) {
		hadEllipsis = true;
		checkText = checkText.slice(0, -1);
	}

	if (!hadEllipsis) {
		return -1;
	}

	if (checkText.length === 0 || SANDBOX_PREFIX.startsWith(checkText)) {
		return cursor;
	}

	return -1;
}

/** Remove the 🔒 in pi-sandbox's 🔒 Sandbox: prefix. */
export function stripSandboxLock(line: string): string {
	let searchFrom = 0;

	while (searchFrom < line.length) {
		const lockIndex = line.indexOf(LOCK, searchFrom);

		if (lockIndex < 0) {
			return line;
		}

		const cursor = sandboxTextCursorAfterLock(line, lockIndex);

		if (cursor >= 0) {
			return line.slice(0, lockIndex) + line.slice(cursor);
		}

		searchFrom = lockIndex + LOCK.length;
	}

	return line;
}

export function registerSandboxStatus(pi: ExtensionAPI): void {
	const prototype = FooterComponent.prototype;

	unwrapStaleWrappers(prototype, OWNER);

	const originalRender = prototype.render;
	let enabled = true;

	const patchedRender = function (this: FooterComponent, width: number): string[] {
		const lines = originalRender.call(this, width);

		if (!enabled) {
			return lines;
		}

		return lines.map((line) => stripSandboxLock(line));
	};

	stampOriginalRender(
		patchedRender,
		originalRender,
		OWNER,
		() => !enabled,
		() => {
			enabled = false;
		},
	);
	prototype.render = patchedRender;

	pi.on("session_shutdown", () => {
		enabled = false;

		if (prototype.render === patchedRender) {
			prototype.render = originalRender;
		}
	});
}

export default function (pi: ExtensionAPI): void {
	registerSandboxStatus(pi);
}

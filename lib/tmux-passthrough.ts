import { execFileSync } from "node:child_process";
import { fstatSync, statSync } from "node:fs";

/** Whether output reaches tmux directly, rather than an intermediary terminal. */
export function needsTmuxPassthrough(outputFd: number = process.stdout.fd): boolean {
	if (!process.env.TMUX) {
		return false;
	}

	const paneId = process.env.TMUX_PANE;
	if (paneId) {
		try {
			const paneTty = execFileSync("tmux", ["display-message", "-p", "-t", paneId, "#{pane_tty}"], {
				encoding: "utf8",
				stdio: ["ignore", "pipe", "ignore"],
				timeout: 1000,
			}).trim();
			const output = fstatSync(outputFd);
			const pane = statSync(paneTty);

			return output.isCharacterDevice() && pane.isCharacterDevice() && output.rdev === pane.rdev;
		} catch {
			// A remote or unavailable tmux server may prevent checking the pane TTY.
		}
	}

	// Fall back to the immediate terminal's conventional terminfo identity,
	// never an application-specific flag or an inherited outer-terminal hint.
	return /^(?:tmux|screen)(?:-|$)/.test(process.env.TERM ?? "");
}

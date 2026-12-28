# Bakery

Collection of Pi extensions.

```jsonc
// ~/.pi/agent/settings.json
{
	"packages": [
		// install all extensions
		"git:github.com/twhlynch/bakery",
		// install only a selection of extensions
		{
			"source": "git:github.com/twhlynch/bakery",
			"extensions": ["packages/plugin-name/index.ts"],
		},
	],
}
```

## Packages

| Package                                     | Purpose                                   |
| ------------------------------------------- | ----------------------------------------- |
| [cd](#cd)                                   | Change a session's working directory      |
| [vim-quit](#vim-quit)                       | Vim-style quit                            |
| [command-keybindings](#command-keybindings) | Slash-command shortcuts in settings       |
| [input-history](#input-history)             | Session-local message and command history |
| [thinking](#thinking)                       | Random "Thinking" spinner messages        |
| [thinking-timer](#thinking-timer)           | Elapsed request timer                     |
| [docs-tool](#docs-tool)                     | Hide Pi docs behind a tool call           |
| [copy-button](#copy-button)                 | Message and code-block copy buttons       |
| [delta](#delta)                             | Edit tool patch rendering                 |
| [bash-highlight](#bash-highlight)           | Shell highlighting and embedded languages |
| [tmux-images](#tmux-images)                 | Inline Kitty images in tmux               |
| [context-tokens](#context-tokens)           | Context usage as token counts             |
| [context-estimate](#context-estimate)       | Estimated context tokens after compaction |
| [btw](#btw)                                 | Ephemeral background side questions       |
| [todo](#todo)                               | Session todos with a live popup           |
| [caffeinate](#caffeinate)                   | Keep the Mac awake while the agent works  |
| [run-timestamps](#run-timestamps)           | Timestamp and duration after every run    |
| [reload-agent](#reload-agent)               | Allow agents to reload Pi                 |
| [resume-latest](#resume-latest)             | Resume the last-used other session        |
| [sandbox-status](#sandbox-status)           | Remove the `🔒` from pi-sandbox's status  |
| [continue-failed](#continue-failed)         | Continue aborted thinking                 |

### cd

`/cd <path>` forks the session into another directory.

### vim-quit

Enter `:q` as a prompt to exit.

### command-keybindings

Allows slash-commands in `keybindings.json`, for example:

```json
{
	"/reload": ["ctrl+alt+r"]
}
```

### input-history

Restores Up/Down editor history after `/reload` or resuming a session, including
slash commands, shell commands, and raw skill/template invocations. Retains the
latest 1,000 distinct inputs.

Exclude exact inputs in Pi's `settings.json`:

```json
{
	"inputHistory": {
		"ignore": ["/reload"]
	}
}
```

### thinking

Random Claude-like thinking messages each turn instead of the default
`Thinking...`.

### thinking-timer

Displays total request time beside the spinner, including tools and retries.

### docs-tool

Keeps pi's `<docs>` section out of the system prompt and serves it through a
`pi_docs` tool call instead.

### copy-button

Hover to show a copy button for messages and markdown code blocks in messages.

> Requires fullscreen mouse support and a working clipboard backend, such as
> `wl-copy` on Wayland.

### delta

Uses `delta` for asynchronous edit tool patch rendering.

> Requires `delta` installed.

### bash-highlight

Uses `bat` to highlight bash tool calls including custom heredoc and nested code
snippets support.

> Requires `bat`. Automatically adds the bundled
> [syntax](packages/bash-highlight/assets/bat/syntaxes/PiBash.sublime-syntax) to
> a private bat cache, symlinking the user config into
> `${XDG_CACHE_HOME:-~/.cache}/pi-bakery/bash-highlight/`.

### tmux-images

Fixes images not working within tmux with cell placeholders.

> Requires Kitty graphics support and `set -g allow-passthrough on` in tmux.

### context-tokens

Shows used context tokens in the footer, e.g. `128k/200k` instead of
`64.0%/200k`.

### context-estimate

Replace post-compaction `?` context tokens with a `~` prefixed estimate.
e.g. `~12k/200k`.

### btw

`/btw <question>` asks a one-shot side question using the last turn's context in
a popup window.

### todo

`todo` tool for session local task management and `/todos` UI.

### caffeinate

Runs `caffeinate -udim` while the agent is working so sleep cannot interrupt a
request.

> Requires macOS `caffeinate`.

### run-timestamps

Adds a `HH:MM:SS · took 0:12` line in the message history after every run.

### reload-agent

`/reload-agent on|off|status` allows agents to reload Pi at the end of the
turn. Is off by default unless enabled by in `settings.json`:

```json
{
	"reloadAgent": { "allowByDefault": true }
}
```

### resume-latest

`/resume-latest` to immediately resume the last-used session.

### sandbox-status

Removes the `🔒` from pi-sandbox's `🔒 Sandbox: ...` footer status.

### continue-failed

`/continue` to resume with a hidden message. `/continue <instruction>` sends an
instruction, and preserved thinking from the interrupted response.

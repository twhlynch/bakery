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

| Package                                     | Purpose                              |
| ------------------------------------------- | ------------------------------------ |
| [cd](#cd)                                   | Change a session's working directory |
| [vim-quit](#vim-quit)                       | Vim-style quit                       |
| [command-keybindings](#command-keybindings) | Slash-command shortcuts in settings  |
| [thinking](#thinking)                       | Random "Thinking" spinner messages   |
| [thinking-timer](#thinking-timer)           | Elapsed request timer                |
| [copy-button](#copy-button)                 | Message and code-block copy buttons  |
| [delta](#delta)                             | Edit tool patch rendering            |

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

### thinking

Random Claude-like thinking messages each turn instead of the default
`Thinking...`.

### thinking-timer

Displays total request time beside the spinner, including tools and retries.

### copy-button

Hover to show a copy button for messages and markdown code blocks in messages.

> Requires fullscreen mouse support and a working clipboard backend, such as
> `wl-copy` on Wayland.

### delta

Uses `delta` for asynchronous edit tool patch rendering.

> Requires `delta` installed.

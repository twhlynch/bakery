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

| Package               | Purpose                              |
| --------------------- | ------------------------------------ |
| [cd](#cd)             | Change a session's working directory |
| [vim-quit](#vim-quit) | Vim-style quit                       |

### cd

`/cd <path>` forks the session into another directory.

### vim-quit

Enter `:q` as a prompt to exit.

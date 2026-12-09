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

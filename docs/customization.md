# Themes and plugins

[Home](../README.md) · [简体中文](customization.zh-CN.md)

## Custom themes

The 1.4 preview includes Nightfall and Daybreak alongside Catppuccin Mocha and Latte. To add another scheme, drop
a JSON into `~/.config/term-manager/themes/` and it appears in the settings page (the
directory is created on first launch). The mode setting (dark/light/follow-system) stays
as-is; **Dark scheme / Light scheme** selects independently pick what each side uses —
follow-system switches between the two.

```json
{
  "name": "Gruvbox Dark",
  "type": "dark",
  "ui": { "bg": "#282828", "accent": "#b8bb26" },
  "terminal": { "background": "#282828", "foreground": "#ebdbb2", "green": "#98971a" }
}
```

- `type` declares which side the scheme belongs to (drives which select lists it).
- `ui` overrides the whitelisted CSS variables (17 keys — the app chrome palette);
  values are `#hex` or `rgba()` only. `terminal` overrides the xterm palette
  (background/foreground/cursor/selection + 16 ANSI colors).
- Any field you don't declare **inherits from the built-in scheme of that side** (the
  terminal palette is explicitly merged onto builtins — undeclared ANSI colors keep the
  Catppuccin values rather than falling back to xterm defaults).
- The filename (without `.json`) becomes the scheme id; `mocha`/`latte` are reserved.
  Bad JSON files are skipped, invalid color fields are dropped individually (with a log),
  never taking the app down. Selecting a scheme whose file later disappears falls back
  to the built-in side automatically.
- Files are re-scanned whenever the settings page or command palette opens — edit or add
  themes while running, no restart needed. Pure local data: no code execution, no network.

## Declarative plugins

Plugins are **data, not code**: a folder with a `manifest.json` under
`~/.config/term-manager/plugins/` contributes profiles, command-palette entries and theme
packs. Zero code execution, zero network — installing a plugin means trusting the content
it declares (a `launch` action runs only when you trigger it yourself by name). A plugin
is active while its folder exists; delete the folder to remove it.

```
plugins/docker-tools/
├─ manifest.json
└─ themes/night.json        # optional theme pack (same format as global themes)
```

```json
{
  "id": "docker-tools",
  "name": "Docker 工具",
  "version": "1.0.0",
  "profiles": [
    { "id": "shell", "name": "Docker Shell", "command": "docker",
      "args": ["run", "--rm", "-it", "alpine", "/bin/sh"], "color": "#ffcc80" }
  ],
  "commands": [
    { "id": "prune", "label": "Docker：清理", "keywords": "docker prune",
      "action": { "type": "launch", "profile": "shell" } },
    { "id": "open-set", "label": "打开设置", "action": { "type": "open-settings" } }
  ]
}
```

- **profiles** appear in the `+` menu / sidebar / palette (and can be set as the default
  terminal). Ids are namespaced to `plugin-id:local-id`, availability probed on PATH like
  any profile. The renderer never sends command bodies over IPC — `term:create` only
  accepts ids resolved main-side.
- **commands** are palette entries with a closed action vocabulary: `launch(profile)` /
  `open-settings` / `toggle-sidebar` / `set-theme(mode)` / `set-scheme(id)`. `launch`
  referencing a non-existent profile of the same plugin drops the command; a `set-scheme`
  id that no longer exists grays the entry out.
- **theme packs**: `themes/*.json` inside the plugin folder use the same format as global
  themes, with namespaced ids (`docker-tools/night`) selectable in the scheme selects.
- Validation follows the profiles.json culture: bad manifests are skipped, bad entries
  dropped individually with a log; duplicate plugin ids keep the first (directory order).
  The directory is re-scanned whenever the palette, `+` menu or settings page opens.
- Distribute declarative plugins as folders. Review the commands and arguments before use. Built-in IDs take priority over managed packages and developer folders.

Writing your own plugin? The complete author reference — manifest fields, validation
rules, the theme format, the code-level API, limits and debugging — lives in
**[docs/plugins.md](plugins.md)**, with copyable examples in
[docs/examples/declarative-plugin/](examples/declarative-plugin/) and
[docs/examples/code-plugin/](examples/code-plugin/).

## Code-level plugins (isolated host)

For new work, start with the [API 2 author tools](plugin-sdk.md). The legacy folder examples below require approval of full terminal access.

Declarative plugins cover *data-shaped* extensions. When you need **behavior** (watching
output, automated actions, status-bar display), add an `"entry"` to the manifest and the
plugin ships code:

```
plugins/my-tools/
├─ manifest.json      { "id": "my-tools", "name": "My Tools", "entry": "main.mjs" }
└─ main.mjs           entry script (ES module; may relatively import other files in the plugin folder)
```

Every code plugin runs in its own **sandboxed iframe** (`tmplug://<plugin-id>/` gives each
plugin a unique origin): the browser sandbox keeps it away from the UI DOM and
`window.api`; the only channel is the postMessage bridge the app sets up — and the
`termManager` API exposed over it is the entire capability surface:

```js
// main.mjs (runs inside the plugin's own sandboxed frame)
const tm = termManager.init('my-tools')

tm.registerCommand({
  id: 'ping',
  label: 'My Tools: Ping',
  run: () => tm.statusbar.setItem('ping', { text: 'pong' })
})
tm.registerTheme({ id: 'midnight', name: 'Midnight', type: 'dark', terminal: { background: '#0b0d12' } })
tm.on('tab-created', async (e) => console.log('new tab', e.id))
tm.statusbar.setItem('clock', { text: '⏳', onClick: () => tm.tabs.create() })
```

API surface (v1; full types in `src/shared/contracts/plugins.ts`, `TmScopedApi`). Under the isolated
host the API travels over RPC: methods that return values (`registerCommand` /
`registerTheme` / `tabs.list` / `tabs.active`) resolve **Promises**; everything else
keeps its semantics:

| Group | Capability |
| --- | --- |
| Commands | `registerCommand` / `unregisterCommand` (palette entries, key `code:plugin-id:cmd-id`) |
| Themes | `registerTheme` / `unregisterTheme` (dynamic color schemes, ids namespaced `plugin-id/local-id`, validated like theme files) |
| Events | `on('tab-created' / 'tab-closed' / 'tab-activated' / 'tab-renamed' / 'theme-changed' / 'scheme-changed' / 'language-changed', cb)` returning an unsubscribe |
| Tabs | `tabs.list() / active() / activate(id) / create(profileId?, cwd?)` |
| UI | `ui.setTheme(mode) / setScheme(id) / toggleSidebar() / openSettings()` (same vocabulary as manifest actions) |
| Terminals | `terminals.subscribe(id, cb)` (live output stream, no historical replay) and `terminals.write(id, data)` (input injection, straight to tmux, no broadcast fan-out) |
| Status bar | `statusbar.setItem(itemId, { text, color?, tooltip?, onClick? } | null)` — the bottom status bar only appears while a plugin item exists |

### Permissions and maintenance

Review sources, permissions and runtime state in **Settings → Plugins**. API 2 panels load on first use by default. API 2 allows individual permissions and session-only decisions. Denying terminal access stops activation. Scripts requesting only filesystem or network access can run in restricted mode after denial. A change to the source or contents requires a new decision.

- Only declared and approved origins enter the plugin CSP's `connect-src`. Terminal input can execute shell commands and filesystem permissions cover paths accessible to your account. Install code only from sources you trust.
- Disabling or reloading destroys the old frame and removes registered contributions. Removing a managed package clears its grants. Move manual installations out of the developer folder yourself. A plugin with the same ID can read previously saved local browser data.

See [packaging and permissions](plugin-sdk.md), the [API reference](plugins.md) and a [legacy script example](examples/code-plugin/).

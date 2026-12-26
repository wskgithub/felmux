# Themes and plugins

[Home](../README.md) · [简体中文](customization.zh-CN.md)

## Custom themes

Beyond the built-in Catppuccin Mocha/Latte pair, color schemes are plain data files: drop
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
- Deliberately **no marketplace, no updater, no telemetry**: the app itself never makes
  network connections (renderer CSP enforces it). Distribution is a git clone or a
  downloaded folder. A marketplace, if ever wanted, is expected to be built *as a plugin*
  by the ecosystem — that tier of the roadmap comes with an isolated, permission-declaring
  plugin host and is not part of this declarative stage.

Writing your own plugin? The complete author reference — manifest fields, validation
rules, the theme format, the code-level API, limits and debugging — lives in
**[docs/plugins.md](plugins.md)**, with copyable examples in
[docs/examples/declarative-plugin/](examples/declarative-plugin/) and
[docs/examples/code-plugin/](examples/code-plugin/).

## Code-level plugins (isolated host)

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

API surface (v1; full types in `src/shared/types.ts`, `TmScopedApi`). Under the isolated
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

**Declared network permissions**: the per-plugin CSP starts at zero network. Origins that
are *declared in the manifest* and *approved by the user* are the only ones let into the
plugin frame's `connect-src`:

```json
{ "id": "my-tools", "entry": "main.mjs",
  "permissions": { "connect": ["https://api.github.com"] } }
```

- Origin rules: `https://` any host, or `http://localhost` / `http://127.0.0.1`
  (scheme://host[:port], no path); at most 8 per plugin. The first load after declaring
  shows an approval dialog (allow / deny; Esc counts as deny).
- Decisions persist in `userData/plugin-permissions.json`. **Changing the declared list
  re-prompts** — an old approval never covers new addresses.
- Denying does not block the plugin: the code runs normally, just without network.

- **Refresh/unload semantics**: loaded at startup; the palette / `+` menu / settings page
  trigger rescans — new plugins mount on the fly, and a deleted plugin's registrations
  (commands/themes/status items/subscriptions) **and its sandbox frame are destroyed
  together** (under the isolated host, plugins truly unload). Putting the folder back
  with a bumped version rebuilds the frame and re-executes it.
- The entry is validated main-side: relative path, `.js`/`.mjs`, ≤1 MB. `tmplug://` only
  serves allowlisted file types inside the plugin folder (js/mjs/css/json/png/svg) plus
  two synthesized resources (the frame host page / the frame bridge), with path traversal
  doubly rejected (`..` segment check + resolved-prefix containment).

**Security model (read before installing)** — the Tier 2 isolated host:

- **Sandbox isolation**: plugin frames are `sandbox="allow-scripts allow-same-origin"`
  and cross-origin to the app page (unique `tmplug://` origin per plugin) — the DOM,
  `window.api` and the app's localStorage are all unreachable; only data and callback
  tokens cross the bridge. `termManager` is the sole capability surface.
- **Zero network by default, declared opt-in**: per-plugin CSP `default-src 'none'`,
  `connect-src` limited to user-approved origins; the app page's own CSP remains
  `connect-src 'none'` as a technical guarantee.
- **Writing to a terminal = shell command injection**: `terminals.write` can silently
  inject input into an existing terminal, and shells have network access. Granting
  network permission and allowing terminal writes are two stacking grants of trust —
  do not install code plugins you do not trust.
- A plugin gets storage on its own origin (localStorage is per-plugin; uninstalling and
  reinstalling starts clean); errors inside plugin frames are forwarded to the host
  console (reachable via `--remote-debugging-port`).

A complete, copyable example lives at [`docs/examples/code-plugin/`](examples/code-plugin/);
the full API walkthrough, limits and debugging notes are in the
[plugin development guide](plugins.md).

**Managing installed plugins** — Settings → *Plugins*: every installed plugin appears as
a card (name, version, declarative / code-level type) with an **enable toggle** —
disabling immediately removes all of its contributions (profiles, commands, themes) and
destroys its sandbox frame; the state persists across restarts (`plugin-state.json`).
Code-level plugins that declared network permissions list each origin with its granted
state, plus a **re-ask** button that clears the stored decision and re-shows the
approval dialog (deny keeps the plugin at zero network). The plugins directory path is
shown with an open-directory button; folder add/remove remains the install/uninstall
semantic.

# Felmux Plugin Development Guide

**Start with [API 2 and portable packages](plugin-sdk.md)** for new plugins. This reference covers legacy folder manifests and the shared bridge. In 1.1, legacy scripts require confirmation of full terminal access. API 2 requests declared capabilities.

The [“Declarative plugins”](customization.md#declarative-plugins) and
[“Code-level plugins”](customization.md#code-level-plugins-isolated-host) sections of the
customization guide are feature overviews; this document is the full reference.

## Contents

1. [Plugin model at a glance](#plugin-model-at-a-glance)
2. [Quick start: a plugin in five minutes](#quick-start-a-plugin-in-five-minutes)
3. [Install, refresh, uninstall](#install-refresh-uninstall)
4. [manifest.json field reference](#manifestjson-field-reference)
5. [Profile field reference](#profile-field-reference)
6. [Palette commands and the action vocabulary](#palette-commands-and-the-action-vocabulary)
7. [Theme format reference](#theme-format-reference)
8. [Code-level plugins: entry and runtime model](#code-level-plugins-entry-and-runtime-model)
9. [termManager API reference](#termmanager-api-reference)
10. [Limits and validation rules summary](#limits-and-validation-rules-summary)
11. [Debugging guide](#debugging-guide)
12. [Security model (read before installing)](#security-model-read-before-installing)
13. [Known limitations and roadmap](#known-limitations-and-roadmap)
14. [Bundled official plugins](#bundled-official-plugins)
15. [Examples index](#examples-index)

## Plugin model at a glance

Each legacy plugin lives in a folder under `plugins/` containing a `manifest.json`.

| | Declarative (data) | Code-level (behavior) |
| --- | --- | --- |
| Contents | manifest.json + optional themes/ | same + an `entry` script |
| Can contribute | profiles, palette commands, theme packs | all of that + runtime commands/themes, events, tab operations, terminal read/write, status-bar items |
| Has code | No — pure data | Yes — an ES module running in its own sandboxed iframe (isolated host) |
| Good for | new terminal types, quick actions, color schemes | reacting to output, automation, status display |

Review executable names and arguments even for declarative profiles. Legacy folders can combine profiles and scripts. Portable packages only support API 2 scripts.

## Quick start: a plugin in five minutes

```bash
mkdir -p ~/.config/term-manager/plugins/hello
cat > ~/.config/term-manager/plugins/hello/manifest.json <<'EOF'
{
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0",
  "profiles": [
    { "id": "py", "name": "Python REPL", "command": "python3", "color": "#f9e2af" }
  ],
  "commands": [
    { "id": "greet", "label": "Hello: open settings", "keywords": "hello settings",
      "action": { "type": "open-settings" } }
  ]
}
EOF
```

Then open the command palette with `Ctrl+Shift+P` (or the `+` menu, or the settings page)
— **the directory is rescanned at that moment**, so the new plugin takes effect without a
restart:

- “Python REPL” appears in the `+` menu (requires `python3` on PATH; otherwise grayed out);
- “Hello: open settings” is searchable in the palette.

That's a complete declarative plugin. To add code, see
[Code-level plugins](#code-level-plugins-entry-and-runtime-model).

## Install, refresh, uninstall

If Settings reports an unreadable `plugin-state.json`, activation pauses for all plugins. If only `plugin-permissions.json` is unreadable, plugins requesting permissions stay paused. You can keep using the terminal. Quit, back up the affected file in the parent of the developer folder, restore a known good copy or fix its permissions, then restart. The app preserves the unreadable file.

Import a `.tmplugin` file in Settings → Plugins or use a real directory under `~/.config/term-manager/plugins/`. Check the developer folder shown in Settings for the actual path. Rescan detects changes. Reload recreates the frame. Disabling removes contributions while keeping settings. Removing a managed package clears permission decisions. For manual installations, move the directory out. Browser storage persists.

## manifest.json field reference

| Field | Required | Type | Validation | On violation |
| --- | --- | --- | --- | --- |
| `id` | ✅ | string | `[a-z0-9-]{1,64}` (all lowercase) | whole plugin skipped |
| `name` | ✅ | string | non-empty, truncated at 80 chars | whole plugin skipped |
| `version` | — | string | non-empty, ≤32 chars | field ignored |
| `entry` | — | string | see “entry validation” below | field dropped; plugin degrades to purely declarative |
| `panel` | — | object | see “panel validation” below | field dropped; the code frame stays headless |
| `permissions` | — | object | see “permissions validation” below | bad entries dropped individually; all-bad drops the field |
| `profiles` | — | array | each per [profile fields](#profile-field-reference), max 50 | bad entries dropped individually |
| `commands` | — | array | each per the [action vocabulary](#palette-commands-and-the-action-vocabulary), max 100 | bad entries dropped individually |
| (subdir) `themes/` | — | dir | `themes/*.json`, one theme per file, max 50 | bad files dropped whole |

`id` is the namespace root; these global identifiers derive from it (pick a collision-free
name when distributing):

- profile global id: `pluginId:localId` (e.g. `hello:py`)
- theme id: `pluginId/stem` (e.g. `hello/night`)
- code command palette key: `code:pluginId:commandId`

**entry validation** (all must pass, otherwise the field is dropped + a main-process log):

- a relative path matching `^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}` with no `..` segment;
- ends with `.js` or `.mjs`;
- the file exists and is ≤ 1MB.

**panel validation** (`{ "title": "Files", "icon": "icon.svg" }` — the visible form of a
code plugin; meaningless without `entry`, in which case the field is dropped):

- `title` required, non-empty, truncated at 40 chars — shown in the panel header;
- `icon` optional: a relative path under the plugin folder (same charset rule as `entry`),
  `.svg` or `.png`, existing and ≤ 256KB; served via `tmplug://` and rendered in the
  panel tab. A bad icon is dropped individually, the panel itself survives.

A `panel` plugin's sandbox iframe is mounted **visible** inside the app's collapsible
right-side panel (opened with `Ctrl+Shift+G`, the tab-bar folder button, or the palette
entry "Files panel") instead of the headless hidden container. The frame stays resident —
toggling the panel is pure CSS, the plugin realm survives open/close. Keyboards go to the
focused frame; `Esc`-to-close is the plugin's own call to `tm.panel.close()` (the app then
returns focus to the terminal).

**permissions validation** (vocabulary: `connect` network allow-list + `fs` file-system
scopes):

```json
"permissions": {
  "connect": ["https://api.github.com", "http://127.0.0.1:8080"],
  "fs": ["read", "write"]
}
```

`connect`:

- each origin looks like `scheme://host[:port]` (no path): `https://` any host; `http://`
  only `localhost` / `127.0.0.1`;
- ≤200 chars each, deduplicated in order, max 8 entries;
- approved origins enter the plugin frame CSP's `connect-src`.

`fs` (scopes: `read` covers `fs.list` / `fs.stat` / `fs.readText` / `fs.readBase64` /
`fs.find`; `write` covers `fs.create` / `fs.write` / `fs.mkdir` / `fs.rename` / `fs.trash` / `fs.copy` /
`fs.move`):

- API 2 panels can request `pick` or `folder` for read-only access through a [user selection](plugin-sdk.md#file-pickers-in-12). Review or revoke grants under Settings → Plugins → Permissions.
- The broad `read` and `write` permissions cover paths accessible to your account. `fs.write` can overwrite files. Deletion uses the system trash. `rename` refuses to overwrite, while `copy` and `move` require explicit `overwrite: true` to do so.
- API 2 allows individual permissions and session-only decisions. Denying terminal access stops activation. API 2 scripts requesting only file or network access can still run in restricted mode.
- the decision applies to the displayed plugin, its source directory, entry and
  declared permissions. If any of these changes, the app discards pending clicks
  and asks again. Upgrading from records without a source requires one new
  confirmation. A user plugin cannot inherit a bundled plugin's grant.

Linux file moves and renames that must preserve an existing target use GNU
coreutils `mv -nT`. Both `fs.create` and `fs.write` require an existing parent directory.

Both dimensions are meaningful only for plugins with an `entry` (purely declarative
plugins have no code to call anything).

**Validation culture** (inherited from profiles.json — expect these behaviors while
developing):

- bad JSON, missing id/name, invalid id → **whole plugin skipped**, logged main-side;
- bad entries inside profiles / commands / themes are **dropped individually** — they don't
  take down good entries of the same plugin;
- duplicate plugin ids → sorted by folder name, **first wins**, the rest are skipped with
  a log (when debugging locally, rename your folder to sort earlier).

## Profile field reference

| Field | Required | Type | Notes |
| --- | --- | --- | --- |
| `id` | ✅ | string | local id, `[A-Za-z0-9_-]{1,64}`; exposed as `pluginId:localId` |
| `name` | ✅ | string | display name (`+` menu / palette / sidebar) |
| `command` | — | string | executable name, probed on PATH; grayed out in menus when not found. Missing = always available |
| `args` | — | string[] | arguments to command (list-form, never shell-joined) |
| `env` | — | object | extra environment variables (all values strings) |
| `cwd` | — | string | working directory (absolute) |
| `color` | — | string | tab color dot (`#rrggbb`) |

Profiles join the `+` menu / sidebar / palette / default-terminal picker with the same
standing as built-in shells. The renderer **never sends command bodies** — `term:create`
accepts ids only and commands are resolved main-side, so plugin profiles share the same
security boundary as the user's profiles.json.

## Palette commands and the action vocabulary

Each manifest `commands` entry: `{ id, label, keywords?, hint?, action }` (`id`/`label`/
`action` required; `label` ≤120, `keywords` ≤200, `hint` ≤80 chars). Actions are a
**closed vocabulary** of five:

| action | fields | effect |
| --- | --- | --- |
| `{ "type": "launch", "profile": "py" }` | profile = a local profile id of **your own** plugin | open a new tab with that profile. Referencing a non-existent own profile drops the whole command |
| `{ "type": "open-settings" }` | — | open the settings page |
| `{ "type": "toggle-sidebar" }` | — | toggle the group sidebar |
| `{ "type": "set-theme", "mode": "dark" }` | mode = `dark` / `light` / `system` | switch the theme tri-state |
| `{ "type": "set-scheme", "id": "hello/night" }` | id matching `[A-Za-z0-9/_-]{1,80}` | switch color scheme (any theme: built-in `mocha`/`latte`, global themes, `pluginId/stem`). Unknown at runtime → grayed out in the palette, not dropped |

Palette search matches `label` and `keywords` (fuzzy subsequence, case-insensitive);
`hint` is display-only. The palette shows at most 60 matches — use a more specific query
when many tabs are open.

## Theme format reference

A theme is either a JSON file in the plugin's `themes/` directory (a theme pack, active
declaratively) or registered dynamically by a code plugin via `registerTheme`. **Both use
the same data format**:

```json
{
  "name": "Night (example)",
  "type": "dark",
  "ui": { "bg": "#0b0d12", "accent": "#7aa2f7" },
  "terminal": { "background": "#0b0d12", "foreground": "#a9b1d6" }
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `name` | ✅ | display name (settings selects), non-empty, ≤80 chars |
| `type` | ✅ | `dark` or `light` — which side's select it belongs to (“follow system” applies each side independently) |
| `ui` | — | UI CSS variable overrides, keys below |
| `terminal` | — | terminal xterm color overrides, keys below |

Invalid `name` or `type` → the whole theme is dropped; inside `ui`/`terminal` **bad keys
are dropped individually** (one typo'd color doesn't void the scheme); if everything is
dropped the section counts as absent.

**Color value formats** (anything else is dropped):

- `#hex`: 3 / 4 / 6 / 8 digits (`#abc`, `#abcd`, `#aabbcc`, `#aabbccdd`)
- `rgba(R, G, B, A)`: components 0–255, alpha a 0–1 decimal

**Inheritance**: `ui` / `terminal` may be absent or partially declared — undeclared fields
**inherit from the builtin of the same side** (UI via CSS cascade fallback, terminal via an
explicit merge at parse time). A minimal theme that only sets the background is legal.

### ui keys (17)

| Key | Affects |
| --- | --- |
| `bg` | global background (tab bar, content area) |
| `bg-deep` | deeper background (terminal well, sidebar, settings nav column) |
| `bg-inset` | inset panel background (preview boxes) |
| `surface` | control surfaces (settings rows, inputs, button fills) |
| `surface-hover` | control hover surface |
| `text` | regular text |
| `text-bright` | emphasized text (hover, headings) |
| `accent` | accent color (selection, focus, active toggles) |
| `warn` | warning color (error banner, broadcast high-risk state) |
| `hairline` | thin separators |
| `hover-wash` | hover tint on interactive items |
| `menu-bg` | popup menu background |
| `kbd` | palette keybinding hint text |
| `kbd-strong` | keybinding hint emphasis on hover |
| `thumb` | scrollbar thumb |
| `thumb-hover` | thumb hover |
| `thumb-active` | thumb pressed |

### terminal keys (22)

`background`, `foreground`, `cursor`, `cursorAccent`, `selectionBackground`,
`selectionForeground`, plus the ANSI 16 colors: `black` `red` `green` `yellow` `blue`
`magenta` `cyan` `white` `brightBlack` `brightRed` `brightGreen` `brightYellow` `brightBlue`
`brightMagenta` `brightCyan` `brightWhite`.

> Keys align with xterm's ITheme; reference palettes (Catppuccin Mocha / Latte) live in
> `src/shared/themes.ts` — copy one and tweak.

### Theme packs and the global themes directory

- Plugin theme pack: `<plugin folder>/themes/<stem>.json`, stem matching
  `[A-Za-z0-9_-]{1,64}`, registered as `pluginId/stem`;
- Global themes directory: `~/.config/term-manager/themes/<stem>.json` (no namespace, the
  stem is the id); `mocha` / `latte` are reserved;
- both feed the settings “Dark scheme / Light scheme” selects, split by `type`.

## Code-level plugins: entry and runtime model

Add `"entry": "main.mjs"` to the manifest to become a code-level plugin:

```
plugins/my-tools/
├─ manifest.json      { "id": "my-tools", "name": "My Tools", "version": "1.0.0", "entry": "main.mjs" }
├─ main.mjs           entry (ES module)
└─ lib/…              optional: other files imported relatively by main.mjs
```

Runtime model essentials:

1. **Loading (isolated host)**: the app creates one **sandboxed iframe** per code plugin,
   loading a host page synthesized by the main process at
   `tmplug://<pluginId>/__tmplug_host__?entry=main.mjs` (a unique origin per plugin),
   which then loads your entry as a `<script type="module">`. The frame is **cross-origin
   to the UI** — it cannot touch the UI DOM or `window.api`; the only channel is the
   `termManager` API exposed by the in-frame bridge (postMessage RPC: value-returning
   methods are async, see below). The sandbox attribute is
   `allow-scripts allow-same-origin`; the frame gets localStorage on its own origin.
2. **Boilerplate**: the first line obtains the namespaced API — the argument must exactly
   match the manifest `id`:

   ```js
   const tm = termManager.init('my-tools')
   ```

   `init` is idempotent (repeated calls with the same id return the same object); a
   mismatched id or an entry dropped by validation throws (check main-process logs, see
   [Debugging](#debugging-guide)).
3. **Multiple files**: `main.mjs` may relatively import other files inside the plugin
   folder (`import './lib/util.js'`) and use dynamic `import()`. `tmplug://` serves only
   whitelisted file types inside the plugin folder: `.js` `.mjs` `.css` `.json` `.png`
   `.svg` — referencing other types (e.g. `.txt`) returns 403 and fails the module load.
4. **The runtime is the renderer, not Node**: no `require` / `fs` / `process`, and no npm
   package-name resolution — a bare `import 'lodash'` cannot resolve. Bundle third-party
   libraries (e.g. with esbuild) into a single entry file. Local file access exists as a
   **permission-gated RPC** (`tm.fs.*`, see the API reference) — every call is validated
   and executed in the main process, never by the frame itself.
5. **Persistence**: v1 has no plugin storage API. `localStorage` works and is
   **naturally isolated** — the plugin frame's origin is `tmplug://<pluginId>/`, distinct
   from the app and from every other plugin (no key prefixing needed). An installation with the same ID can read earlier local data.
6. **Error isolation**: if your command run, event listener, data subscription or
   status-bar click callback throws, the app catches it and logs a console error without
   crashing or affecting sibling plugins. Failed loads are **not retried** (see refresh
   semantics).

## termManager API reference

Full type definitions live in `TmScopedApi` in [`src/shared/contracts/plugins.ts`](../src/shared/contracts/plugins.ts)
(point your IDE there for completions). Grouped walkthrough below.

### General

```ts
tm.version            // '1'
tm.info               // { id, name, version? } — from the manifest
```

> **Async semantics under the isolated host**: the API travels over postMessage RPC, so
> value-returning methods — `registerCommand`, `registerTheme`, `tabs.list`,
> `tabs.active` — resolve **Promises** (e.g. `const ok = await tm.registerCommand(…)`,
> `const tabs = await tm.tabs.list()`). Ignoring the return value is fine, semantics are
> unchanged; the unsubscribe functions returned by event/data subscriptions stay
> synchronous.

### Commands: into the palette

```ts
const ok = tm.registerCommand({
  id: 'build',                       // local id: [A-Za-z0-9_-]{1,64}
  label: 'My Tools: run build',      // required non-empty, ≤120 chars
  keywords: 'build make',            // optional, feeds palette fuzzy search, ≤200 chars
  hint: 'runs in the current tab',   // optional, display-only, ≤80 chars
  run: () => { /* sync or async */ } // required function
})
tm.unregisterCommand('build')
```

- Returns `boolean`: `false` on invalid input or over the cap (silent, doesn't break the script);
- the palette key is `code:my-tools:build`; users search `label` and `keywords`;
- re-registering the **same id overwrites** the old definition (the supported way to
  refresh labels/callbacks).

### Themes: dynamic registration

```ts
tm.registerTheme({
  id: 'midnight',        // local id; registered globally as my-tools/midnight
  name: 'Midnight',
  type: 'dark',
  ui: { bg: '#0b0d12' },
  terminal: { background: '#0b0d12', foreground: '#a9b1d6' }
})
tm.unregisterTheme('midnight')   // takes the local id
```

The data format is identical to [theme files](#theme-format-reference) (same validation);
registered themes appear immediately in the settings select of their side. Returns
`boolean`; invalid `name`/`type` rejects the whole theme, bad color fields drop
individually.

### Events: subscribing to app changes

```ts
const off = tm.on('tab-created', (e) => console.log(e.id, e.profileId))
off()   // unsubscribe (optional — everything is torn down on plugin removal anyway)
```

| Event | Payload | When |
| --- | --- | --- |
| `tab-created` | `{ id, profileId? }` | a tab was created |
| `tab-closed` | `{ id }` | a tab was closed |
| `tab-activated` | `{ id }` | active tab switched (incl. Ctrl+Tab) |
| `tab-renamed` | `{ id, title }` | tab renamed (incl. double-click rename) |
| `language-changed` | `{ language }` with the resolved `en` or `zh-CN` | UI language changed. Update labels in place to preserve panel state. |
| `theme-changed` | `{ theme }` where `theme` is `dark`/`light`/`system` | theme tri-state switched |
| `scheme-changed` | `{ schemeId }` | active color scheme changed (either side) |

Throwing listeners are caught; the app and other listeners are unaffected.

### Tabs: query and operate

```ts
tm.tabs.list()      // TermInfo[]: { id, profileId, title, color?, pinned?, groupId? } (copies, mutate freely)
tm.tabs.active()    // active tab id (undefined when no tabs)
tm.tabs.activate(id)     // switch (silently ignored for unknown ids)
const info = await tm.tabs.create()            // new tab: default terminal (default profile → first available)
const info2 = await tm.tabs.create('my-tools:sh', '/tmp')  // explicit profile (global id) and cwd
```

`create` resolves to `Promise<TermInfo | undefined>` — `undefined` when the backend is
unavailable (e.g. tmux missing). Note `profileId` uses the **global id** form: your own
profiles are `pluginId:localId`; built-in/user profiles use their original ids.

### UI: same effects as the manifest action vocabulary

```ts
tm.ui.setTheme('dark')      // 'dark' | 'light' | 'system'
tm.ui.setScheme('my-tools/midnight')  // only ids present in the current theme list (builtin/global/packs/dynamic)
tm.ui.toggleSidebar()
tm.ui.openSettings()
const language = await tm.ui.language() // 'en' or 'zh-CN', including in System mode
const colors = await tm.ui.colors()   // current scheme's ui color tokens (see below)
```

`setScheme` lands on the dark or light settings side per the theme's `type`; unknown ids
are silently ignored. `colors()` resolves the **17 ui keys of the active scheme**
(`bg`, `surface`, `accent`, … — the same keys theme files use) to their current CSS
values — the data source for panel plugins to theme their own UI; re-pull it on the
`scheme-changed` event.

### Terminals: reading output and writing input

```ts
// Read: subscribe to a tab's live output (from subscription time, no history replay;
// data is decoded text with multi-byte characters kept whole)
const off = tm.terminals.subscribe(tabId, (data) => {
  if (data.includes('DONE')) tm.statusbar.setItem('done', { text: '✓ DONE' })
})

// Write: inject input into a tab (straight to tmux, not the broadcast fan-out)
tm.terminals.write(tabId, 'make -j4\n')

// Where is that tab right now? The active pane's current working directory
const cwd = await tm.terminals.cwd(tabId)   // '/home/me/project' | undefined
```

`write` constraints (violations are **silently no-op**): `tabId` must exist in
`tabs.list()`; payload ≤ 16384 chars; empty strings are ignored. `cwd` resolves
`undefined` for unknown tabs or when the backend can't answer (tmux not ready) — treat it
as best-effort (it powers the Files panel's "follow terminal" feature).

> ⚠️ `write` can inject arbitrary shell commands into terminals — that is the v1
> capability surface, see [Security model](#security-model-read-before-installing).
> Declare what you write in your plugin's README.

### Files: permission-gated filesystem access

Declared via `permissions.fs` (see the manifest reference). All calls travel to the main
process — the scope check, path defense and size caps all happen there; the frame never
touches the filesystem itself. Every method **throws** on denial/error (the bridge
normalizes the main-process `{ok:false,error}` into exceptions — `try/catch` is the one
pattern you need).

```ts
const { entries, truncated } = await tm.fs.list('/home/me/project')
// entries: { name, kind: 'dir'|'file'|'symlink'|'other', size, mtime }[] (raw stat data,
// sorting is the plugin's business); capped at 20000 entries per directory (truncated=true)
const st = await tm.fs.stat('/path/to/file')       // + symlink target when applicable
const text = await tm.fs.readText('/path/to/file') // { text, size, truncated }: ≤2MB, ≤500
//                                                   lines is your concern; a NUL byte in the
//                                                   first 8KB rejects as binary
const blob = await tm.fs.readBase64('/img.png')    // { data, size, truncated }: ≤8MB (image previews)
await tm.fs.create('/path/new.txt')                // exclusively create an empty file
await tm.fs.write('/path/new.txt', 'content')      // creates or overwrites up to 1 MB
await tm.fs.mkdir('/path/new-dir')                 // recursive
await tm.fs.rename('/from', '/to')                 // refuses when the target exists
await tm.fs.trash('/path')                         // the only deletion path — system trash
await tm.fs.copy('/from', '/to')                   // file or directory tree; refuses an existing
//                                                   target unless { overwrite: true }; ≤2GiB /
//                                                   ≤20000 items per op; dst may not be inside src
await tm.fs.move('/from', '/to')                   // same-device rename; cross-device copies then
//                                                   removes the source inside the op (still no
//                                                   exposed delete); same guards as copy
const { items } = await tm.fs.find('/home/me', 'notes')
// items: { rel, kind, size, mtime }[] — case-insensitive subsequence match on the
// basename, depth ≤6, ≤50000 walked, ≤200 results (truncated=true past the caps)
```

Guards (all enforced main-side, in `src/main/plugins/pluginFs.ts`): paths must be absolute,
NUL-free and ≤4096 chars; per-plugin in-flight concurrency ≤8 (a pathological plugin
cannot flood the process — serialize your own calls). `write`-scope operations on an
ungranted plugin fail the same as reads — the gate is symmetric.

### Panel: the visible host

```ts
tm.panel.close()   // ask the app to collapse the panel and return focus to the terminal
```

Only meaningful for plugins declaring `panel` (otherwise a no-op). This is the frame-side
half of the `Esc`-to-close convention: the app doesn't intercept keys inside your frame.

### Status bar: the bottom strip

```ts
tm.statusbar.setItem('clock', { text: '⏳', color: '#a6e3a1', tooltip: 'current task', onClick: () => {} })
tm.statusbar.setItem('clock', null)   // remove the item
```

- `itemId`: `[A-Za-z0-9_-]{1,64}`; setting the **same id updates** it (the right way to
  refresh your status — doesn't accumulate against the cap);
- `text` required non-empty ≤200; `color`/`tooltip` optional (same formats as
  [theme colors](#theme-format-reference)); an `onClick` makes the item render clickable,
  and the app returns keyboard focus to the terminal after the click;
- the bottom status bar **renders only when at least one plugin item exists** — without
  plugin items the app looks exactly as before;
- tooltips are automatically prefixed with the plugin name, so users always see which
  plugin an item belongs to.

## Limits and validation rules summary

Per-plugin caps against pathological plugins (over-cap registrations silently return
`false` / no-op):

| Registration | Cap | Other constraints |
| --- | --- | --- |
| manifest profiles | 50 | — |
| manifest commands | 100 | — |
| manifest theme-pack files | 50 | — |
| `registerCommand` | 50 | label≤120 / keywords≤200 / hint≤80 |
| `registerTheme` | 20 | — |
| `statusbar.setItem` | 8 | text≤200 / tooltip≤200 |
| event listeners (`on`, across all events) | 64 | — |
| terminal data subscriptions (`subscribe`, across all tabs) | 32 | — |
| `terminals.write` per call | ≤ 16384 chars | target tab must exist |
| `fs.list` per directory | ≤ 20000 entries | `truncated: true` when cut |
| `fs.readText` | ≤ 2MB | binary (NUL in first 8KB) rejected |
| `fs.readBase64` | ≤ 8MB | truncated payload flagged |
| `fs.write` content | ≤ 1MB | parent directory must exist |
| `fs.copy` / `fs.move` per op | ≤ 2GiB, ≤ 20000 items | target must not exist (or `overwrite`); dst may not be inside src |
| `fs.find` | depth ≤ 6, ≤ 50000 walked, ≤ 200 results | non-empty pattern; `truncated` flagged |
| `fs.*` in flight per plugin | 8 | excess calls rejected, not queued |
| panel icon file | ≤ 256KB | `.svg` / `.png` |
| entry file | ≤ 1MB | `.js` / `.mjs` |

Character-set rules in one place:

| Identifier | Rule |
| --- | --- |
| plugin id (manifest) | `[a-z0-9-]{1,64}` |
| local ids (command/theme/statusbar/profile/theme filename) | `[A-Za-z0-9_-]{1,64}` |
| entry relative path | `^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}` with no `..` segment |
| `set-scheme` referenced id | `[A-Za-z0-9/_-]{1,80}` |

## Debugging guide

**Logs go to two places**:

| Log | Where | How to view |
| --- | --- | --- |
| manifest validation (`[plugins] …` / `[themes] …`), profile probing | main-process console | start the app from a terminal: `npx electron .` from source, `term-manager` installed |
| plugin script runtime (console.error, uncaught promises, load failures `[plugin-host] …`) | renderer console | use the Chromium debug channel: start with `term-manager --remote-debugging-port=9222` (`npx electron . --remote-debugging-port=9222` from source), then open `http://127.0.0.1:9222` in any Chromium browser and pick the page for DevTools (CDP is a separate debug channel, unaffected by the production CSP). `npm run dev` also works when developing from source |

> Watch the userData path: running from source (`npx electron .` or `npm run dev`) uses
> `~/.config/term-manager`; `npx electron out/main/index.js` uses `~/.config/Electron`
> (and the plugins directory follows). Debug plugins with the former so paths match the
> installed app.

**Symptom quick reference**:

| Symptom | Check |
| --- | --- |
| `termManager.init: unknown plugin id` | argument doesn't match the manifest `id`; or entry validation dropped the field (main-process `[plugins]` log: bad path / missing file / over 1MB) |
| script doesn't run, no error | Check the entry and open the panel for on-demand loading. Review the state and permissions in Plugin Center or reload the plugin. |
| `[plugin-host] script load failed / in-frame error: tmplug://…` | wrong path; imported a non-whitelisted type (`.txt` etc.); import escaped the plugin folder; the `in-frame error` prefix forwards plugin runtime exceptions (with stack) |
| `registerCommand` returns false | id charset / empty label / over the per-plugin cap (see summary) |
| command not findable in the palette | type a more specific query first (the palette caps at 60 matches); confirm registration returned true |
| `terminals.write` does nothing | tab id not in `tabs.list()`; payload over 16KB; empty string |
| theme missing from the select | `name`/`type` missing or invalid — whole theme dropped (main-process `[themes]` log); or `type` doesn't match the select you're looking at |
| profile grayed out | `command` not found on PATH — use a more portable command name, or accept the graying |

**Reference implementation**: the e2e suites `--e2e-plugins` / `--e2e-code-plugins` (see
[Regression testing](testing.md)) ship good/broken plugin fixtures and assert most behaviors
described here — readable as an executable spec.

## Security model (read before installing)

1. **Runtime**. Each plugin runs in a sandboxed frame on its own origin and communicates with the host through `termManager`. Installations with the same ID share a `tmplug://` origin and local data. Check who published an update before installing it.
2. **Network requests**. Only approved origins enter a plugin's CSP `connect-src`. For example, a plugin using the GitHub API can declare `https://api.github.com`. Changing the declaration requires approval again.
3. **Terminal access**. Output can contain credentials. Input can run shell commands. Creating tabs can start configured programs. Consider the filesystem and network access of those programs before granting these capabilities.
4. **File access**. The main process checks permissions, paths and sizes in `src/main/plugins/pluginFs.ts`. A plugin with write permission can overwrite files writable by your account.
5. **Persistent permission decisions** reside in `plugin-permissions.json`. Denying terminal access stops script activation. API 2 plugins requesting only filesystem or network permissions can run with those capabilities blocked.

## Known limitations and roadmap

API 2 allows individual permissions and session-only decisions. Only one panel is visible at a time. Frames remain mounted after switching by default. Persist data that needs to survive reloads.

## Bundled official plugins

The read-only `resources/plugins/` comes from `plugins-builtin/`. Built-in IDs take priority over user plugins. All plugins share the same bridge, permission checks and enable switch.

## Examples index

| Example | Contents |
| --- | --- |
| [`docs/examples/declarative-plugin/`](examples/declarative-plugin/) | declarative plugin: profiles + palette commands (launch/open-settings) + a theme pack, zero code |
| [`docs/examples/code-plugin/`](examples/code-plugin/) | code-level plugin: commands / dynamic theme / events / status bar (incl. clickable) across every API group |
| [`plugins-builtin/files/`](../plugins-builtin/files/) | bundled official plugin: a full panel plugin — visible host + `fs` read/write + terminal integration + theming, with its own keyboard map and virtual-scrolling list |
| [Snippets](../plugins-builtin/snippets/) · [Log Lens](../plugins-builtin/log-lens/) · [JSON Lab](../plugins-builtin/json-lab/) | On-demand API 2 panels |
| [Focus timer](../examples/focus-timer/) | Portable package sample |
| [Themes and plugins](customization.md) | feature overview and security model |

More examples include [Git workbench](../plugins-builtin/git-workbench/), [System monitor](../plugins-builtin/system-monitor/), [Task alerts](../plugins-builtin/task-notes/), [Text codec](../plugins-builtin/codec/) and [Text statistics](../examples/text-stats/).

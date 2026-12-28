# Build a Felmux plugin with API 2

[简体中文](plugin-sdk.zh-CN.md) · [API reference](plugins.md) · [Timer source](../examples/focus-timer/main.js)

## Ship a panel

From a checkout with Node.js 22 and dependencies installed via `npm ci`, run the following commands.

```bash
work=$(mktemp -d)
npm run plugin -- create "$work/my-panel"
npm run plugin -- check "$work/my-panel"
npm run plugin -- pack "$work/my-panel" "$work/my-panel.tmplugin"
npm run plugin -- check "$work/my-panel.tmplugin"
echo "$work"
```

The last two commands should print the same SHA-256. In **Settings → Plugins → Install package**, select the file and review the source, version, activation, permissions and digest. Install it, open the panel and change the UI language to see the greeting update. The CLI refuses to overwrite an existing file. For updates, bump the version, pack to a new filename and import it. Review the old and new versions. Reimporting a previous build also works.

For local development, copy the source directory into the developer folder and use Rescan. Reload destroys the old frame, timers, commands and subscriptions. Save edits first. Use one installation method per ID.

## Sign a local package

After building the example above, try the following commands with a disposable key.

```bash
npm run plugin -- keygen "$work/publisher.pem"
npm run plugin -- sign "$work/my-panel.tmplugin" "$work/publisher.pem" "$work/my-panel-signed.tmplugin"
npm run plugin -- check "$work/my-panel-signed.tmplugin"
```

The fingerprint printed after `Ed25519` should match for all three commands. The package digest on the `OK` line changes after signing. Format 2 wraps the original format 1 text, a public key and a signature. The outer file must fit within 2 MiB. Keep the private PEM outside the repository and plugin directory. It is unencrypted, created with mode 0600 and never overwritten. Back up the same private key securely for subsequent releases.

On first install, compare the fingerprint through an independent publisher channel. The signature alone cannot verify who owns that key. Updates and rollbacks require the original key. Uninstall retains local data and its key binding. Key rotation is not supported yet. Signed and unsigned packages cannot replace one another directly. Choose a fresh ID for a separate publisher or development fork.

## TypeScript and debugging

```bash
work=$(mktemp -d)
npm run plugin -- create-ts "$work/my-panel"
npm run plugin -- build "$work/my-panel" "$work/my-panel.tmplugin"
npm run plugin -- check "$work/my-panel.tmplugin"
```

The scaffold derives `term-manager.d.ts` from the public interfaces. Edit `main.ts` and keep `main.js` reserved for the generated module and manifest entry. Build type-checks in strict mode before bundling for the browser. Only build projects you trust.

The app and CLI parse JavaScript and resolve relative imports, re-exports and literal dynamic imports inside the package. Include extensions, as in `./helper.js`. Computed paths, bare names, external URLs and missing files fail validation. Check exported names and initialization in a real panel. Use Runtime to review errors, activation time and subscriptions. Updates keep one previous package. Review version, author, permissions and digest before restoring it. Local data stays unchanged. Removal also deletes the backup.

## Manifest

```json
{
  "apiVersion": 2,
  "id": "my-panel",
  "name": "我的面板",
  "version": "1.0.0",
  "author": "Example",
  "description": "显示问候语",
  "locale": { "name": "My panel", "description": "Shows a greeting", "title": "Hello" },
  "entry": "main.js",
  "panel": { "title": "问候" },
  "activation": "panel"
}
```

- Start the ID with a lowercase letter. Use lowercase letters, digits and hyphens, up to 64 characters. Keep it stable because it identifies the storage origin. Built-in IDs take priority, followed by managed packages and developer folders.
- Entry points must be nonempty .js or .mjs modules. Panels load when first opened. Use `activation: "startup"` for background commands and status items. This is the default without a panel.
- `termManager.init('my-panel')` returns [TmScopedApi](../src/shared/contracts/plugins.ts). Call `tm.panel.useTheme()` for host controls and colors. Read `tm.ui.language()` and subscribe to `language-changed`. Optional English strings in `locale` appear in the plugin center.
- A package is UTF-8 JSON shaped like `{"format":1,"files":{"manifest.json":"...","main.js":"..."}}`. Limits are 2 MiB total, 64 text resources, 1,000,000 bytes per file and 64 KiB for the manifest. Use ASCII names starting with a letter or digit. Supported resources are .js, .mjs, .css, .json and .svg. The packer skips hidden files and node_modules and rejects symlinks. Package a clean directory and check its contents for private configuration.

## Panel controls in 1.4

The 1.4.0 `create` and `create-ts` templates use `tm.panel.useKit(render)`. Call it once per frame. It applies host colors and calls `render` on initial localization and language changes. For older hosts, keep using `useTheme()` and language events.

```js
const tm = termManager.init('my-panel')
const ui = tm.panel.useKit(render)
const title = ui.el('h2')
const copy = ui.el('button', 'primary')
const header = ui.el('header')
header.append(title, copy)
document.body.append(header)
function render() {
  title.textContent = ui.t('本地工具', 'Local tools')
  copy.textContent = ui.t('复制', 'Copy')
}
copy.onclick = () => ui.copy(title.textContent)
```

- `ui.el(tag, className, text)` creates an element with plain text. Use `.tools` for toolbars and `.segments` with `aria-pressed` buttons for choices. Use `.badge`, `.empty`, `.timeline`, `.event` and `.editor` for status, empty states, history and text. Theme variables include `--ink`, `--amber`, `--muted` and `--line`.
- `ui.feedback(text)` shows a short status message. Call copy during a user action in the focused panel. Custom layouts can use the boolean result of `tm.panel.copyText(text)` to display their own feedback. Neither method reads the clipboard.
- Ctrl+F selects the first search field. Escape clears search then closes the panel. Preserve input when rendering. Stop sampling and output subscriptions while hidden. Check both languages with long paths at 260 px.
- `tm.terminals.has(scope)` reports terminal access at frame startup. Use it to disable unavailable controls. The host still checks every request.
- `await tm.terminals.writeChecked(id, data)` reports whether the host accepted input. Missing `terminal.input` permission rejects the request. Acceptance does not guarantee execution.

## Permissions and lifetime

Declare only necessary capabilities in `permissions`. Log Lens uses `{"terminal":["tabs","output"]}`. API 2 allows individual permissions and session-only decisions. Changes to the source or contents require another decision. Denying a terminal request stops activation. A plugin requesting only files or network access may still run with those capabilities blocked.

| Declaration | Access |
| --- | --- |
| terminal.tabs | List, select and activate tabs, read directories and receive tab events |
| terminal.output | `tm.terminals.subscribe(id, (data, dropped) => ...)` receives new output, possibly including secrets |
| terminal.input | `tm.terminals.write` can execute shell commands |
| terminal.create | `tm.tabs.create` can launch configured programs |
| terminal.selection | `tm.editor.selection()` returns up to 65,536 UTF-16 code units |
| terminal.tasks | `tm.on('task-completed', cb)` reports tab ID, exit code and duration for OSC 133 completions |
| terminal.git | `tm.insights.git()` returns status, the last 12 commits and changes in the active repository |
| terminal.system | `tm.insights.system()` reports CPU, memory, root volume and load |
| fs | Array of `pick` for one text file, `folder` for the chosen folder, or `read` and `write` for broad filesystem access |
| connect | Up to eight HTTPS origins. HTTP is limited to localhost and 127.0.0.1 |

Call the function returned by subscribe to stop. API 2 batches live output per plugin and tab every 40 ms, keeping the latest 65,536 UTF-16 code units. The second argument reports omitted code units. Use this for monitoring. For lossless archives, capture at the source. Closing a panel preserves its frame. Listen for `panel-visibility` to suspend work while hidden, as in [Log Lens](../plugins-builtin/log-lens/main.js).

Existing declarative profiles, commands and themes use the [folder format](plugins.md). Legacy scripts require confirmation of full terminal access. Earlier grants require review. Removing a managed package clears its grant and retains origin-local data. Move a manual folder out of the plugins directory to uninstall it.

### File pickers in 1.2

[Report viewer source](../examples/test-explorer/main.js) uses `"permissions": {"fs":["pick","folder"]}`. Request only the scopes you use. Invoke a picker on a click in the visible panel. Handle cancellation (`null`) and errors including denied access.

- `await tm.fs.pickText()` returns `{name, text}`. The plugin does not receive a full path.
- `await tm.fs.pickFolder()` returns `{name, files, token, truncated}`. The host examines up to 2,000 direct entries and lists regular files only. A folder grant can read all listed text files, including hidden files.
- `await tm.fs.readFolderText(token, name)` reads a listed name. Symlinks and subdirectories are excluded. The token expires on another folder selection, revocation, disabling the plugin or quitting. Never persist it.
- Both methods read complete UTF-8 files up to 2,000,000 bytes. No write access is implied. Older API 2 hosts do not support these scopes or signed packages.

### Author notes

- `tm.workspace.active()` requires `terminal.tabs` and returns the active tab ID and directory. Space calls to the insights API by at least 500 ms. Handle denials, missing repositories and timeouts.
- `tm.storage` and `tm.settings` provide separate localStorage namespaces with synchronous `get`, `set` and `remove`. Keys are limited to 96 characters, serialized values to 65,536 UTF-16 code units each. Keep credentials out.
- `await tm.i18n.text('中文','English')` selects UI text. `tm.commands.execute(id)` runs a command registered by this plugin. `tm.notifications.show(text)` shows an in-app message at most once every three seconds per plugin.
- Set `suspendAfter` to an integer between 1 and 86400 seconds for a panel to unload after being hidden. By default frames stay loaded. Users can also suspend a panel manually. Save important input before suspension.
- Deny stops scripts requesting terminal permissions. Allowing a subset still starts the script. Calls without permission reject or are ignored. The broad `read` and `write` grants cover paths accessible to the current user.

## Share with the community

Publish the package, source and license in your repository, post the SHA-256 independently and share an [issue](https://github.com/wskgithub/term-manager/issues) describing supported versions, permissions, storage and steps to try it. For example contributions, include both UI languages and test permission denial, repeated activation and narrow panels. Author names are self-reported and hashes verify file contents. Install only trusted code. Distribution is offline, without a hosted store or automatic updates.
## Preview and submit

Run `npm run plugin:dev -- "$work/my-panel"` to preview a JS folder, TypeScript project or package in a temporary profile. Open the panel from the command palette and inspect errors under Runtime. Quit and rerun after editing. The terminal prints the temporary profile and log location. Use trusted projects only. Profile isolation does not restrict host operations you grant.

Generate a review submission using the signed package above. Choose the actual license for your plugin.

```bash
npm run plugin -- inspect "$work/my-panel-signed.tmplugin"
npm run plugin -- submit "$work/my-panel-signed.tmplugin" "$work/review" MIT
npm run plugin -- index "$work/review" "$work/review/index.json"
```

Fill in REVIEW.md with source revision, rationale for permissions and reproduction steps. Reviewers independently verify the fingerprint, source, resources, license, upgrade and rollback. Place approved pairs of `<id>.tmplugin` and `<id>.tmplugin.json` into one directory. The index command validates signatures and metadata and writes a new file. Human review is still required. Publish only index.json and the matching packages together over HTTPS. Keep keys private.

Enter the full index.json URL under Settings → Plugins → Discover and click Load catalog. Search by author or name. Updates lists newer versions signed by the same key. Verify permissions before installing a downloaded preview. Only the last successful URL is saved. Loading is manual. Use Forget URL to remove it. Redirects, credentials and query strings are rejected. Limits are 200 entries and 256 KiB per catalog, 2 MiB per package and 12 seconds per request.

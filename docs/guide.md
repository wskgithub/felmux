# User guide

[Home](../README.md) · [简体中文](guide.zh-CN.md)

## Keyboard shortcuts

- In Bash, `Alt+B` and `Alt+F` move by word, `Ctrl+/` undoes an edit and
  `Ctrl+C` interrupts the running command.
- `Ctrl+Shift+C` or `Ctrl+Insert` copies the selection. `Ctrl+Shift+V` pastes the
  clipboard. `Shift+Insert` and middle-click paste the Linux primary selection.
  If your Wayland compositor does not expose that selection, use `Ctrl+Shift+V` with the standard clipboard.
- When an application such as Vim requests mouse events, clicks and scrolling go to
  that application. Hold `Shift` to select text or right-click for the terminal menu.
- `Ctrl++` and `Ctrl+-` zoom the interface. `Ctrl+0` resets the zoom.
- `Ctrl+Shift+T` new tab (default profile)
- `Ctrl+Shift+W` close current tab (has no effect on pinned tabs — prevents accidental
  closes); with multiple panes in the tab it first closes the active pane instead
- `Ctrl+Tab` / `Ctrl+Shift+Tab` switch tabs
- `Ctrl+Shift+Q` request exit and confirm if a foreground task is running
- `Ctrl+Shift+H` global search, `Ctrl+Shift+O` workspaces
- `Ctrl+Shift+R` command history and favorites
- `Ctrl+Alt+Shift+Arrow` swap adjacent panes, `Ctrl+Alt+Shift+T` tile panes
- `Ctrl+Shift+B` toggle the group sidebar (works whether focus is in a terminal or not)
- `Ctrl+Shift+P` toggle the command palette (same; see [Command palette](#command-palette))
- `Ctrl+Shift+F` terminal buffer search, scrollback included (see
  [Terminal search](#terminal-search))
- `Ctrl+Shift+D` / `Ctrl+Shift+E` split the active pane side by side / stacked (iTerm
  convention, nests freely; see [Split panes](#split-panes))
- `Ctrl+Alt+Arrow keys` move focus between panes of the active tab
- `Ctrl+Shift+Enter` zoom the active pane to fill its tab; the same shortcut zooms out
  (see [Split panes](#split-panes))
- `Ctrl+,` toggle settings page (`Esc` or clicking a tab closes it)
- Double-click a tab to rename (after a manual rename the shell-reported title no longer
  overrides it)
- Tab right-click menu: pin/unpin (always at the left, narrow, no close button), add to a
  new group / move into an existing group / remove from group, close

New tabs and splits default to `COLORTERM=truecolor`. If tmux uses the eight-color
`screen` default, Felmux sets `screen-256color` for its own session. Check
the color count with `tput colors`. Explicit profile values for `TERM` and
`COLORTERM` take precedence. Running processes keep their existing environment.

## Profile model

The `+` dropdown mimics Windows Terminal: it lists **shell types** (bash, zsh, fish, pwsh,
Docker Shell), not machines. On first launch the main process probes candidates along
`PATH` (the login shell `$SHELL` comes first); shells that are not installed are removed
from the menu. `profiles.json` (`{ "version": 2, "profiles": [...] }`) accepts any custom
profile you add, for example an ssh remote:

```json
{
  "version": 2,
  "profiles": [
    { "id": "gpu-27", "name": "GPU box", "command": "ssh", "args": ["user@192.168.1.100"], "color": "#aed581" }
  ]
}
```

Legacy v1 configs (no `version` field) are detected and regenerated with default shells.

## Settings

Open Settings from the `+` menu or press `Ctrl+,`. The sidebar contains Appearance,
Terminal, Shortcuts, AI Agent, SSH connections, Plugins and About. Use **Shortcuts** to record,
disable or reset application bindings. Conflicts are shown before saving. The
shortcuts in this guide are the defaults. Disabled bindings pass through to xterm.

**In 1.4**, press `/` outside a text field or choose **Search settings** from `Ctrl+Shift+P`. Try `idle`, `休眠` or `OSC 52`. Select a result with the arrow keys, press Enter to locate the row, then Tab to edit. If a prerequisite is off, search takes you to its switch without enabling it. Escape clears the query first, then returns to the terminal.

Choose Nightfall and Daybreak independently. Preview font changes on a read-only sample without starting a shell. Expand **Font sample** to check combining characters and Nerd Font icons. If a write fails, Settings restores the saved values. Check disk space and folder permissions, then retry or discard the changes. SSH connections have a separate Save action in the editor.

- **Appearance → Language** changes the interface immediately. Choose English,
  简体中文 or System (default). System uses the first nonempty value of
  `LC_ALL`, `LC_MESSAGES`, `LANGUAGE` and `LANG`, then the desktop locale.
  Chinese locales use Simplified Chinese. Other locales use English.
  The `language` field in `settings.json` stores `en`, `zh-CN` or `system`.
  Switching leaves shell variables, command output, user labels and paths alone.
  Third-party plugins supply their own text. Native file dialogs follow the desktop.
- **Theme**: dark / light / follow-system, applied live (including the native title bar —
  on X11 it follows instantly via `_GTK_THEME_VARIANT`). Two additional selects pick the
  color scheme for each side (see [Custom themes](customization.md#custom-themes)).
- **Font**: dropdown of local monospace fonts (enumerated by the main process via
  `fc-list :mono`). The default "auto" is a Nerd-Font-first stack
  (`JetBrainsMono Nerd Font` → `FiraCode Nerd Font` → … → CJK monospace fallback);
  choosing a Latin-only font automatically appends a CJK fallback.
- **Font size**: 8–48 px, stepper or direct input.
- **Group sidebar** (Appearance page): show the "group → tab" tree panel on the left
  (replacing the top tab bar; **off by default**, toggle any time with `Ctrl+Shift+B` —
  see [Group sidebar](#group-sidebar) below).
- **Session** (Terminal page): the "keep sessions on exit" toggle (on by default, see
  [Session persistence](#session-persistence) below).
- **Scrollback** on the Terminal page accepts 100 to 1,000,000 lines and defaults to
  2,000. The display buffer updates immediately. tmux sets its history capacity when
  it creates a pane, so the new limit takes full effect in new tabs and splits.
- **Group broadcast** (Terminal page): the "broadcast input to group" toggle
  (**off by default**, see [Group broadcast](#group-broadcast) below).
- **OSC 52 clipboard** (Terminal page): the "terminal programs may write the clipboard"
  toggle (on by default, see [Clickable links & OSC 52 clipboard](#clickable-links--osc-52-clipboard)
  below).
- **AI Agent** (AI Agent page): detection status and visibility for the built-in agent
  list, plus custom agent entries (see [AI Agent launching](#ai-agent-launching-auto-discovery)
  below).

Settings → About Felmux shows the version, build information and links to the repository, issue tracker and license. Try lighting up the stars on the rooftop.

Settings persist in `settings.json`. About Felmux → Version and diagnostics shows the
version, revision and build time. Its JSON export includes display scaling,
runtime versions and pane counts. It excludes terminal contents, paths and command lines.

## Health, backup and safe start

Press `Ctrl+,` and open **About Felmux**. Search for “backup”, “health” or “safe mode” to jump to the controls.

- **System health** samples on entry and on demand. Memory is the PSS of Electron application processes. A dash means the sample was unavailable. Idle terminals may use DOM rendering with on-demand acceleration. Plugin counts reflect enabled entries. Expand the issues list for load failures and their causes.
- **Export settings** saves language, appearance, terminal preferences, shortcuts, selected local color schemes and a plugin inventory. SSH connections, history, grants and account credentials stay local. Optional custom agents include command arguments. Optional local templates include absolute paths and titles. Review plain text before sharing. Remote or incompatible workspaces are skipped and startup commands are removed.
- **Import settings** accepts Felmux files up to 2 MiB. Preview the differences before applying. Only new local workspace names are appended. Install missing plugins separately. Review commands and explicitly confirm before replacing custom agents. Import never runs those commands. You can repair missing directories when restoring a workspace.
- **Preview restore** offers local settings from before the upgrade, import or last edit. Restore replaces settings, including SSH connections. The pre-import option also removes unchanged templates added by the import. The configuration directory holds one private copy per recovery point. Keep these files private. If settings are damaged, Felmux tries the last successful save, other recovery points and then defaults. Saving preserves the damaged original.
- **Safe start next time** leaves current terminals running. It pauses third-party plugins and GPU acceleration for the next full launch only. Cancel before quitting if needed. If Settings is unavailable, fully quit and run `felmux --safe-mode`. Use `--safe-plugins` or `--disable-gpu` individually, or append the options to the AppImage filename. An existing instance keeps its current mode.

## CLI input and task status

- A scrollable preview shows the full paste for text containing a line break or
  over 4096 characters. A separate warning flags a trailing newline. Change this
  under Terminal → Input and tasks. A paste to multiple terminals always shows the
  recipients. Send to the current pane only, confirm all, or cancel with `Esc`.
  Use the broadcast badge to pause and resume. Each destination uses its own
  bracketed paste mode. Control bytes other than tabs and line breaks are filtered.
- Double-click a word, triple-click a line, or hold `Alt` while dragging to select
  columns. `Shift+End` or the floating button returns to the bottom. The terminal
  uses Unicode 11 cell widths. Install a Nerd Font for Powerline icons.
- Enable the optional `Shift+Enter` CSI u setting for CLIs that expect `ESC [ 13 ; 2 u`.
  Kitty keyboard negotiation uses separate stacks for normal and alternate screens.
  Press `Ctrl+Alt+P` to pass application shortcuts through until switched off or focus changes.
  Profile bindings are editable in Settings. Unicode 15 grapheme clusters are opt-in.
- Inactive tabs show unread output. The foreground process offers a running hint.
  OSC 133 shell markers add command navigation with `Ctrl+Shift+Up/Down`, exit codes
  and duration. Enable shell markers for **new Bash terminals** to supply
  `PS0` and `PROMPT_COMMAND`. Shell startup files may override them. Optional desktop
  notifications cover completed tasks lasting at least ten seconds in an unfocused
  window, inactive tab or parked terminal. While the app is running, the background
  list tracks marked commands and refreshes automatically. Exit codes missed during
  disconnection remain unknown.

<details>
<summary>Optional Zsh command markers</summary>

If automatic integration is off and your prompt does not emit OSC 133, load these hooks in the Zsh sessions
where you want command status and navigation. The application leaves `.zshrc` unchanged.

```zsh
autoload -Uz add-zsh-hook
term_manager_preexec() {
  printf '\033]133;C\007'
}
term_manager_precmd() {
  local tm_code=$?
  printf '\033]133;D;%d\007\033]133;A\007' "$tm_code"
}
add-zsh-hook preexec term_manager_preexec
add-zsh-hook precmd term_manager_precmd
PROMPT+=$'%{\e]133;B\a%}'
```

</details>

## Command history, splits and status bar

Press `Ctrl+Shift+R` to open command history. Recording is off by default. Turn it on
and open a new Bash, Zsh or Fish terminal. Zsh and Fish integration applies to profiles without extra arguments. Search across tabs by command or directory, or filter
by the active Git root (current directory and descendants outside a repository).
Use the arrow keys to select a command. Enter fills the current idle pane without
sending a newline or broadcasting. Review the text before running it.

Recent history holds up to 500 entries in memory by default. Terminal settings allow
1, 7 or 30 days of local plain-text storage. Turning recording off clears recent
entries. Filters skip common secret arguments and custom comma-separated keywords,
but cannot detect every secret. Filter failures by exit code or search by subsequence.
Edit a favorite to set a group or use a template such as `git log -- {{path}}`.
Use placeholders as standalone arguments. Values are single-quoted for a POSIX shell. Starred commands and paths persist locally in plain text until unstarred (up to
200 entries). Commands can contain secrets. Recording uses single-line echoes
delimited by OSC 133 A, B and C on the normal screen. It skips leading whitespace,
control characters and commands over 4096 characters. Custom prompts, resizes and
redraws can affect capture. Shell history files and shell retention policies are
independent of this setting.

Use `Ctrl+Shift+A` or the magnifier in either tab layout to search by title, group, directory or process. Matches include collapsed groups. Cancel to leave them collapsed. Recently closed tabs appear separately. Click an entry to start a new shell in its directory.
Enable `Ctrl+1` through `Ctrl+9` in Settings → Shortcuts to select by position. The default passes these keys to the shell. `Ctrl+Alt+Y` returns to the last tab.
Drag a pane handle to the tab bar to detach it, or drag an unpinned, single-pane
tab onto another terminal to join it. These operations keep the tmux process alive.
Use `Alt+Shift+Arrow` to resize, double-click a divider to equalize, or open the
palette to name a pane or apply a main-pane layout.

Drag a pane's top-right handle onto another pane in the same tab to swap them,
or press Esc to cancel. Drag a divider to resize. The command palette offers
tiling, equal columns and equal rows. Click the zoom badge to restore the layout.

Settings → Terminal lets you toggle the directory, Git branch and task status
individually. Click the path to copy it. The directory and Git branch reflect the
active pane's local environment, including during SSH sessions. Git is optional.
Exit codes and durations require shell markers.

## Global search and workspaces

Open either tool from `+` or the command palette. `Ctrl+Shift+H` searches tabs,
current processes, working directories, marked commands, errors and screen text.
Use case-sensitive, whole-word or regular expression matching. Each pane shows
its first five results and has its own **Show more** button. Searches cover up to
4096 characters per line and the most recent 500 lines in parked panes. Selecting
a parked result restores its tab and highlights the text if it is still available.
Regular expressions run in a worker with a timeout. Global search works with command history disabled.

Use `Ctrl+Shift+O` to save a named workspace. Restoring it adds new terminals to
the current window and applies the saved window size, font, tabs, groups, pins,
profile references, split layout and local working directories. SSH profiles
reconnect using the local profile definition. Use **Background terminals** to
resume an existing process. Templates live in local app storage. Optional startup
commands are saved in plain text and require explicit opt-in on each restore.
Keep secrets out of templates. The command targets the first local shell only.
The app checks all profiles and local directories before opening any tabs.
Enter a replacement absolute path for this restore or skip affected tabs.
Repairs, skips and partial failures suppress the startup command.

### Reuse a project layout

In `Ctrl+Shift+O`, name a template and choose **Save current project**. The active pane's working directory becomes the project root. Only whole tabs with all panes running local shells in that directory or below it are kept. For a tab with a mix of projects, use **Save current window** instead.

Select a saved local layout, expand **Reuse in another project**, and specify a new name and existing absolute directory. Check the displayed common root. All relative subdirectories must exist. The copy preserves splits, drops startup commands and leaves the original intact. No files are copied. Choose Restore separately to open the terminals.

### Plugin panels

In Settings → Plugins → Discover, install Diff Viewer, Test Explorer or Project Tasks from the offline list. The file picker and report folder are separate grants. Review or revoke them under Permissions. A saved [community catalog](plugin-sdk.md) connects only when explicitly loaded or when downloading a package preview. Independently check the author fingerprint on first install.

With a panel focused, the active profile's shortcuts for palette, settings, plugins, workspaces and quit still work. Input inside the terminal keeps its normal pass-through behavior.

### Reading output and managing SSH connections

Use Ctrl+wheel to change terminal font size. Right-click a pane or press
`Ctrl+Shift+P` to make it read-only for the current app run, pause following
output, copy the last command's output, or export the current text buffer.
Read-only panes reject broadcast input too. Pausing keeps a reading position
while the program runs. Older output can still be trimmed. Copying requires
OSC 133 command markers in the buffer. Check exported logs for sensitive data.

Double-click the pane title to toggle zoom or a separator to balance neighboring
panes. Use the palette to undo the last layout adjustment. Tab previews are
opt-in under Terminal settings. The shortcuts editor imports and exports JSON.

Under SSH settings, enter a host or an alias from `~/.ssh/config`. Leave user and
port empty to use OpenSSH defaults. Keepalives default to 30 seconds with three
unanswered probes. Connection names, hosts, users, ports and keepalive settings
are stored in `settings.json`. OpenSSH handles authentication. The status strip
tracks the local client. After exit, reconnect in a new tab to keep the old output.

### Recovery and resource limits

After an interrupted session, the startup notice opens the recovery center
(`Ctrl+Shift+O`). It shows how many live tabs reattached and which were missing.
Connect to a background terminal to continue a running process. Reopening a
recently closed directory creates a new local shell. Up to 20 entries are kept
for the current run. Preview captured layouts and select tabs or individual panes.
Partial selections use a tiled layout for affected tabs and skip startup commands.
If the renderer crashes, the app tries to reattach to live tasks up to three times
per minute. You can retry skipped or failed workspace tabs individually.
Any partially restored terminals stay open.

Enable automatic snapshots in Terminal settings to save the layout after an
initial delay and then once a minute. Keep the last 2, 5 or 10 snapshots. Identical
consecutive snapshots share one slot. Paths and titles are stored in plain text.
Disabling the option deletes all automatic snapshots.
JSON import and export support local Bash, Zsh, Fish and PowerShell layouts
up to 2 MiB. Only import trusted files, review paths before restoring and check
the exported paths before sharing. Startup commands are omitted.

The optional window scrollback budget divides the line limit among mounted
xterm panes. Active tabs may optionally receive double weight. Adding or switching
panes can trim older lines. The separate tmux limit remains
fixed when each pane is created. The background list samples Linux process trees
while open. RSS totals can count shared pages more than once. CPU percentages
sum the lifetime averages of individual processes. Open the resource monitor from
the palette to see individual panes and their output rates. Optional idle sleep
unmounts inactive terminal views, excluding pinned, grouped, busy and paused tabs.
Selecting a tab or starting global search rebuilds views from tmux. Selections
and command markers are lost. A process exiting during sleep leaves no screen to replay.

After `npm run build`, use `xvfb-run -a bash ci/stress.sh` for 20, 50 and 100 tabs.
Each run streams 100,000 lines into each of two hidden terminals and checks X11
typing in the active tab. `E2E_STRESS` separately samples 32 xterm input-to-parse
round trips under load. `E2E_RESULT` records tab creation latencies and Electron
memory after the stream. Run `TM_SOAK_SECONDS=86400 xvfb-run -a bash ci/stress.sh 20`
for 24 hours of periodic background writes and foreground echo checks. Run
`npm run test:core` for state tests. Under Xvfb, use `bash ci/real-cli.sh` for Vim,
htop, nested tmux and raw Ctrl+J after pane transfer, or `bash ci/ssh-local.sh`
for local OpenSSH login and reconnection via stdio with disposable keys and no
listening port. The latter requires OpenSSH and `/usr/sbin/sshd`.
To check an upgrade under Xvfb, run `bash ci/check-release.sh NEW_DIR OLD_DIR`
with unpacked app directories. The old build seeds a live tmux session for the new one.

## Idle tabs

Idle suspension is off by default. Choose a fixed delay or **Only under memory pressure**. The latter checks available system memory every 15 seconds and releases display buffers after one idle minute when less than 10% is available. Missing measurements do not trigger suspension.

Manual and automatic suspension skip active, pinned, grouped and busy tabs. A selection, command marker, paused output following, scrollback position or alternate screen in any pane protects the whole tab. Switching back or searching all tabs rebuilds the screen from tmux. If the process exits while suspended, its screen is unavailable.

## Session persistence

With **Keep sessions on exit** enabled (the default), idle tabs close immediately.
If a job is running, you can move the tab to the background, end it, or cancel.
All split panes in a tab move together.

- When closing the window, choose **Move to background** to close idle tabs and
  leave running jobs on tmux. The host and tmux server must keep running. Rebooting
  ends local processes. The next launch asks once whether to restore surviving jobs.
  Deferring restoration leaves the jobs running in the background.
- Choose **Close idle tabs only** to keep the window open. `Ctrl+Shift+Q` asks
  before quitting with busy foreground terminals. Closing a busy split offers
  cancellation, ending that pane, or parking the entire tab. Existing parked
  terminals stay alive.
- During a tmux control disconnect the screen stays visible and input and tab
  creation pause. After three quick attempts, retries back off from 10 to 60
  seconds. Click **Reconnect now** to retry immediately. The saved session remains
  intact even if you quit while disconnected. Reconnection checks pane layouts,
  repaints the screen and parks unrecorded windows from the same session.
  Pending keystrokes are discarded to prevent duplicate execution.
- Open **Background terminals** from the new-tab menu to see commands and working
  directories, restore or end individual terminals, or restore them all. Restored
  tabs retain their splits, groups, pins and custom names. Screen contents replay
  and the terminals remain interactive.
  Filter the list by title, command or path. Clear the filter to enable **Restore all**.
  Ending a terminal requires confirmation. Esc cancels that decision first, then
  clears a search, then closes the list.

The app replaces `sessions.json` atomically and stores up to 200 UTF-16 code
units per title. If it cannot save background jobs on exit, it keeps the window
open for a retry. After a crash it reconnects to the saved tmux session and
leaves unrelated servers alone. Launching from the file manager with `--open-dir` or
the agent submenu handles session restoration before opening the requested directory.

Splitting an agent tab starts the same agent using its current configuration and
the source pane's working directory.

## Group broadcast

When operating many machines at once (e.g. running the same command across a cluster),
a tab group can be set to **synchronize keyboard input** (paste included) across all of
its terminals: light up the broadcast toggle on the group head (or use the group
context menu's "Broadcast input to group"), and whatever is typed into any tab of that
group goes once to the active pane of each tab in the group. Groups are user-defined logical sets, not tied
to window layout — more flexible than Terminator's split-pane-bound broadcast groups.

Mistakenly broadcasting is expensive (a password or `rm` hitting several machines at
once), so the design is deliberately defensive:

- A master toggle in Settings (Terminal → Group broadcast), **off by default**; no
  broadcast UI exists until it is enabled
- Broadcast state is **not kept across restarts** — relaunching always resets it to
  off, so it can never be silently left on
- While broadcasting it is always visible: the group-head toggle lights up in warning
  color, the group container deepens, and a persistent "broadcasting to N terminals"
  badge sits in the top-right of the terminal area whenever the active tab belongs to
  a broadcasting group

## Group sidebar

With many tabs the horizontal tab bar runs out of room. The **group sidebar** (Settings →
Appearance, off by default; `Ctrl+Shift+B` or the button at the left edge of the tab bar
toggles it) replaces the tab bar with a vertical tree panel: pinned tabs on top, groups
as collapsible tree nodes (colored dot, name, member count), ungrouped tabs at the root
level — same order as the tab bar, just vertical.

- Full management parity with the tab bar: click to switch, double-click to rename,
  right-click context menus (pin/group/move/close, rename/recolor/dissolve/broadcast),
  `+` new-tab dropdown and settings entry in the sidebar header
- **Tree drag-and-drop**: reorder within the same parent, drop a tab onto a group node
  to join it, drop a group member onto an ungrouped row to leave it (the pin/group
  ordering invariants are maintained centrally by the app state)
- The terminal area is re-fit live when the sidebar opens/closes (tmux panes are
  resized accordingly); group collapse state is shared with the tab bar and persists
  across restarts with the session

## Command palette

In 1.4, type `?` or `？` to [browse settings](screenshots/felmux-palette.png). Try `?idle`, `?字体` or `?gpuRendering`, select a result with the arrow keys, then press Enter to locate it. Escape closes the palette and returns focus to the previous settings control or terminal.

`Ctrl+Shift+P` opens a VS Code-style top-center palette (works whether focus is in a
terminal or not). Fuzzy search (subsequence matching with hit highlighting; Chinese
commands also match their English keywords), ↑↓ to select, Enter to run, Esc to close
and hand focus back to the terminal. Four command families:

- **Tab actions**: new tab (default + one entry per profile, with color dots), rename
  the current tab (a second input step inside the palette, Enter commits), pin/unpin,
  close (grayed out on pinned tabs — same anti-misclick semantics as the shortcut)
- **Quick tab switching**: "switch to tab: <title>" — one entry per tab (with
  pin/group markers), so the palette doubles as a tab switcher, faster than Ctrl+Tab
  cycling once tabs pile up
- **Grouping & broadcast**: add to a new group, leave the group, broadcast toggle
  (gated by the master settings switch; the enabling action is shown in warning color)
- **App-level**: sidebar toggle, settings page, theme switching (current theme grayed
  out and marked), close all foreground terminals and quit (warning color)

Every command maps onto existing app callbacks (no new IPC or data flow);
context-sensitive entries appear and flip with state (e.g. "leave group" only exists
inside a group; close grays out once pinned).

## Terminal search

`Ctrl+Shift+F` opens a find bar for the active terminal's buffer — scrollback included,
not just the visible screen. Type to search as you go: every match is highlighted, the
active one stronger, with an `i/n` counter. `Enter` / `Shift+Enter` jump to the next /
previous match (the viewport scrolls into scrollback as needed), `Esc` closes and hands
focus back to the terminal. Three toggles cover case-sensitive, whole-word and regex
matching. While the bar is open it always acts on the *active* tab: switching tabs with
`Ctrl+Tab` re-runs the search on the new terminal; reopening later pre-fills the last
query.

The shortcut is deliberately `Ctrl+Shift+F` (terminal-emulator convention: GNOME
Terminal, Konsole), not `Ctrl+F` — plain `Ctrl+F` is the readline forward-char binding
and keeps reaching the shell untouched.

## Clickable links & OSC 52 clipboard

Click a local link in terminal output to open the **Files** panel, select the file and preview it. Review the built-in plugin's permissions on first use. Click a title emitted by a CLI as an OSC 8 file link, or a path such as `file:///tmp/report.html`, `/tmp/chart.png`, `~/notes.md` or `./data.json`. Relative paths use the clicked pane's current working directory. Quote paths containing spaces or escape the spaces. Links like `src/main.ts:42:3` and `./README.md#L20` open the file at the top.

Use **Shift + click** when a terminal application captures mouse input. HTTP and HTTPS links still open in your browser. Local files stay in the built-in Files panel. Felmux SSH profiles and file links pointing to other hosts do not support local preview.

OSC 52 lets *terminal programs* write the system clipboard — the main path for copying
from SSH remotes: run `vim`/`tmux copy-mode`/`wl-copy`-style tools on the remote host
and the text lands in your local clipboard, no X forwarding needed. It works with zero
tmux configuration: the tmux control-mode `%output` stream is a pre-parser tap of the
pane's raw bytes, so the escape sequence reaches this app's xterm parser no matter what
the remote or the tmux server does with it. Each write accepts up to 1 MiB of decoded
text. Felmux ignores clipboard read queries (`?`). A settings toggle (Terminal page, on by default) disables the
whole pathway.

## Plugin Center

A permission request leaves the terminal keyboard focus alone. Press F6 to focus **Deny**. Tab and Shift+Tab stay in the request. Use Space to change selected scopes and Esc to deny. Review the plugin identity, permissions and signing key before allowing access.


In 1.4, type `?plugins` in the palette to go directly to Plugin Center. Filter installed plugins by source or enabled state. Escape clears the search text first. If nothing matches, select **Reset filters** to see the full list.

Press `Ctrl+Shift+P` and search for “Open Plugin Center” or a panel name. In **Settings → Plugins**, inspect sources, runtime states, permissions and scan diagnostics. Toggle the side panel with `Ctrl+Shift+G` and select a plugin at the top. Settings temporarily hides the panel. Focus the left divider and press the arrow keys to resize. Hold Shift for larger steps, use Home and End for the limits or press Enter to restore the default. Files provides Back, Forward, Up and Filter controls. Click the path to type an address. The copy button in source and formatted JSON views copies the displayed text, including only the excerpt for truncated files.

- **Command snippets** stores up to 150 one-line commands locally. Create snippets above the list, categorize, pin, edit in place or copy them. Cancel an edit to return focus to the snippet. Ctrl+F searches names, commands and categories. Escape clears the search. Check your active terminal and existing input first. Insertion does not send Enter. Keep credentials out of snippets.
- **Log Lens** captures new output from the chosen tab, including split panes. It retains up to 65,536 UTF-16 code units and shows the last 500 lines. Ctrl+F filters. Enter and Shift+Enter move between matching lines. Freeze holds the view while capture continues. Go live returns to the latest output. Switching panels, opening settings or hiding the panel stops observation. Use source logs for full archives.
- **JSON Lab** validates, formats, compacts and supports one-step undo. It preserves large numbers, duplicate keys and numeric spelling. Click a key or array index in Tree to copy its path. The tree shows up to 1,000 nodes and 64 levels below the root. Return to Source to see the full input.
- **Focus timer** is an optional community example. Install it offline and start a countdown to see the time in the status bar.

- **Git workbench** needs local Git. Each file shows its status, including staged, unstaged, partially staged, untracked and conflicting changes. Refresh after switching directories. Diff compares against HEAD and excludes untracked files. Preview opens a changed file in Files with its own permission check.
- **System monitor** samples every two seconds and stops while hidden. Charts show up to 30 samples and flag usage at 90% or more. Hidden monitor and Git panels unload after one and two minutes respectively.
- **Task alerts** listens for OSC 133 completions after first use, even in the background. Filter the latest 30 results by success or failure to inspect the duration and exit code. Clearing affects only the results in the current filter when you start the action. New results stay in the timeline. Press Escape to cancel or pause monitoring to stop recording.
- **Text codec** converts UTF-8 Base64 and URL encoding locally as you type. Swap moves the result to the input and reverses direction. Results longer than 65,536 characters are available to copy.

Discover offers two offline examples. Updates compares versions from the bundled catalog only. Restore the previous package from its card after an update. Stored data stays unchanged. Runtime displays status, startup time and subscriptions. Suspending a panel discards unsaved input.

Review individual API 2 permissions or limit your decision to this session. For troubleshooting, quit the application and launch `term-manager --safe-plugins` to skip third-party plugins. Legacy scripts require confirmation of full terminal access. See the [author guide](plugin-sdk.md) for package installation, updates and removal.

## Files panel (bundled official plugin)

Choose Files in the side panel. First use requests file read/write, tab and directory access, terminal input and creation of tabs. Deletions use the system trash and rename refuses to overwrite. Choose another ID for custom forks.

- **Browse**: virtual-scrolling list (huge directories stay smooth), directories first,
  vim keys (`j/k` move, `Enter`/`l` enter, `h`/`Backspace` up, `gg`/`G`/`Home`/`End`,
  `r` refresh, `.` toggles dotfiles); sort cycles via `,n`/`,m`/`,s` (name/mtime/size)
  with `,d` toggling the directories-first grouping;
- **Filter**: just type — fuzzy subsequence matching with highlighted hits (`Esc`
  clears; letters taken by actions go through `/` explicitly);
- **Preview**. Select a file, then drag the top edge of the preview to resize it or click the title to fold it.
  Double-click a file or press `Enter` to fill the panel. Press `Esc` to return to the list and `r` to refresh the selected file.
  The Shortcuts button shows the other keys. Folding the preview stops new preview reads.
  - **Images**. Preview PNG, JPEG, GIF, WebP, BMP, SVG, ICO and AVIF files up to 8 MB.
    Double-click the image to switch between fit and actual size. Use `−` and `+` to zoom.
  - **HTML**. Switch between Source and Preview. The sandboxed static view preserves common markup,
    embedded styles and supported Base64 images. Scripts, forms, navigation and external resources are disabled.
    Referenced local stylesheets and image files are also excluded.
  - **Markdown and JSON**. Read headings, lists, quotes, tables, bold text and code blocks. Links and badges show their labels.
    Format JSON without changing large integers or duplicate keys. Invalid JSON falls back to source.
  - **Text and limits**. Toggle line wrapping. Source previews show up to 500 lines and 150,000 characters.
    Documents over 512 KB or above the complexity limits use source view. Folders show an item summary,
    symbolic links show their target, and binary files show their size.
- **Terminal integration**: `y` yanks the selected path(s) as quoted arguments into the
  active terminal, `c` sends `cd` to it, `t` opens a new tab in that directory; an
  optional "follow terminal" mode re-navigates on tab switches;
- **Bulk selection & clipboard**: `Space` toggles a mark, `v`/`V` visual-range select,
  `Ctrl+A` selects/clears all; `Y` copies, `X` cuts, `p` pastes into the current
  directory (skipping existing targets — `P` overwrites); marked items are what `x`
  (trash, with a confirm step) and `y` act on;
- **Navigate further**: `m`+char sets a bookmark and `'`+char jumps back, `H`/`L` walk
  navigation history, `:` jumps to an absolute path, `s` runs a recursive fuzzy
  find (depth-capped, `Esc` leaves the results view);
- **File operations**: `a` create (trailing `/` = directory), `F2` rename.

The panel's plugin-system foundations — a visible panel host for `panel` plugins, the
`fs` permission vocabulary and RPC, `terminals.cwd` and `ui.colors` — are general plugin
capabilities; see the [plugin guide](plugins.md) for the full reference.

## Drag-and-drop file paths

Drop a file (or a multi-selection) from the file manager onto a terminal and its
absolute path is inserted at the cursor as a quoted argument — the same convenience as
GNOME Terminal. Each path is single-quoted POSIX-style (`'/home/user/my file.txt'`; an
embedded `'` becomes `'\''`), so spaces, glob characters and command substitution stay
literal; multiple files are joined with spaces. The insert goes through the terminal's
paste path: under bracketed-paste mode it lands on the command line as plain text
without executing, and a broadcast group receives it like any other input. Only file
drops are claimed — the tab/sidebar drag-and-drop reorder is unaffected.

## Split panes

Drag a divider to preview the size of the pane on the right or below. Release to apply, or press Esc to cancel. Nested layouts still obey tmux size limits. With the divider focused, use the arrow keys for one cell, Shift with an arrow for five, Enter to balance adjacent panes and Esc to focus the terminal.


`Ctrl+Shift+D` splits the active pane side by side, `Ctrl+Shift+E` stacks it (iTerm
convention; both nest freely). The new pane runs the same profile as its tab and
inherits the source pane's working directory, and gets the focus. Move between panes
with `Ctrl+Alt+Arrow keys` or by clicking; the focused pane is outlined. `Ctrl+Shift+W`
degrades gracefully: with multiple panes it closes the active pane (survivors stretch
to fill the gap, even on pinned tabs — pinning protects the tab, not the pane), with a
single pane it closes the tab as before. Drag a separator to resize: the layout is
recomputed by tmux and pushed back to every pane.

The tmux server is the single source of truth for pane geometry — the renderer acts
as its client: it only reports the overall window size, and pane rectangles arrive via
the control-mode `%layout-change` notification (reconciled through `list-panes`, which
is also how pane death is detected on tmux 3.2a, which has no pane-died notification).
Splits therefore survive session keep-and-restore: the layout is rebuilt from tmux
state on attach, panes included.

`Ctrl+Shift+Enter` zooms the active pane to fill the whole tab (tmux `resize-pane -Z`);
the same shortcut zooms back out — the layout is restored to the exact geometry it had
before. The hidden panes stay alive with their buffers intact, and zoom state lives in
the tmux server, so it survives session keep-and-restore too. Navigating away
(`Ctrl+Alt+Arrow keys`), splitting, or closing the zoomed pane zooms out automatically
(tmux semantics); a small badge in the corner reminds you that you are zoomed and how
to leave.

## GPU rendering

By default, a quiet prompt starts with DOM rendering. The visible pane requests WebGL when you scroll back, receive rapid output or enter the alternate screen in an app such as Vim. The terminal keeps its selection and scrollback. An accelerated pane can remain cached after output stops.

On SwiftShader, llvmpipe and softpipe, on-demand mode switches to DOM for reading history three or more lines above the bottom. The prompt stays in DOM mode at the bottom. Hidden panes and ordinary prompts with 1.5 seconds of output inactivity release software WebGL buffers. A visible full-screen app keeps its renderer. Rapid output at the bottom or opening a full-screen application can request acceleration again. Hardware and unidentified renderers keep their current path.

Choose a rendering policy under **Settings → Terminal → Rendering**.

- Leave **GPU rendering** and **Enable GPU rendering on demand** on to avoid allocating WebGL buffers for quiet prompts.
- Turn off **Enable GPU rendering on demand** to request WebGL as soon as a pane is eligible.
- Turn off **GPU rendering** to use DOM rendering everywhere. The terminal also falls back to DOM rendering if the driver is unavailable or a context is lost.

These settings apply immediately. Up to six panes can use WebGL, prioritizing the focused pane and visible splits. Above six tabs, an uncached tab becomes eligible after 250 ms of focus, with at most one extra pane cached in the background.

## AI Agent launching (auto-discovery)

Right-click any terminal pane and the "Launch AI Agent" submenu lists the AI Agent CLIs
discovered on this machine (Claude Code, Codex, OpenCode, CodeBuddy, Gemini CLI,
Qwen Code, Aider, Crush, iFlow CLI). Clicking one opens a new tab running that agent
**in the pane's current working directory**; the tab closes when the agent exits, the
same lifecycle as any other tab.

- **Discovery**: probes `$PATH` plus common global bin dirs (`~/.local/bin`,
  `~/.npm-global/bin`, `~/.bun/bin`, `~/.volta/bin`), re-checked every time the menu
  opens (newly installed agents appear without a restart). Launching uses the resolved
  absolute path, so "visible in the menu" always means "launchable" even when the
  desktop session's PATH is narrower than your shell's. The built-in registry
  (`src/shared/agents.json`) is also the data source for the Nautilus extension.
- **Settings → AI Agent**: per-agent detection status with visibility checkboxes, plus
  custom agent entries (name + command with args; the command charset is whitelisted,
  no shell metacharacters). Custom entries appear in both the in-app submenu and the
  Nautilus right-click submenu.
- **Fallback**: if the binary can no longer be resolved at click time (just uninstalled
  / PATH changed), a plain terminal tab opens in that directory instead and a desktop
  notification explains why — the click is never silently lost.

## Nautilus context-menu integration

The file manager's right-click menu (on a directory or in the empty area of a directory)
offers "Open in Felmux" as a parent item with a submenu (shaped like the built-in
"New Document" entry): the first child "Open terminal tab" opens a tab in that directory,
and below it the discovered AI Agent CLIs launch in that directory directly. When the app
is already running the existing window is reused and focused (single instance); the
command line also accepts `term-manager --open-dir=<dir>` (or `term-manager <dir>`),
paired with `--agent=<id>` to launch a specific agent (the Nautilus submenu uses exactly
this path).

- The deb installs the extension to
  `/usr/share/nautilus-python/extensions/term_manager_nautilus.py` together with the
  agent registry `term-manager-agents.json` (same bytes as `src/shared/agents.json`),
  and Recommends `python3-nautilus`: `apt install ./*.deb` pulls it in automatically, `dpkg -i` needs a
  manual `sudo apt install python3-nautilus`. The rpm carries the same files (install
  `python3-nautilus` manually — rpm has no Recommends here); the AppImage does not include
  it. Without that dependency the extension
  silently does nothing (the app itself is unaffected).
- After installing, run `nautilus -q` (or log out/in) so the file manager reloads
  extensions.
- For debugging, point the environment variable `TERM_MANAGER_BIN` at a local build.

## Fonts

- powerline/Nerd glyphs depend on font coverage: the default font stack prefers Nerd Fonts,
  and you can pick manually in settings; when the selected font lacks a glyph Chromium
  falls back per glyph, though a non-Nerd font may still show placeholder boxes.

## Screenshots

![Edit, test and run a sample project in one tab](screenshots/workspace.png)

![Tab groups & pinning](screenshots/tab-groups.png) ![New-tab dropdown: shell profile picker](screenshots/newtab-menu.png)

![Command palette (Ctrl+Shift+P fuzzy search)](screenshots/palette.png)

![Group sidebar tree view](screenshots/sidebar-tree.png) ![Settings in Felmux](screenshots/felmux-settings.png)

The workspace screenshot shows a sample project in Felmux.
Some feature screenshots show earlier builds and may differ in appearance.

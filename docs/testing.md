# Regression testing

[Home](../README.md) · [简体中文](testing.zh-CN.md)

## Felmux workspace checks

Run the following after `npm run build` in a disposable home with a private `TMUX_TMPDIR`. The regression script creates both directories itself.

```sh
xvfb-run -a bash ci/regressions.sh
xvfb-run -a bash ci/wayland.sh settings
```

The brand suite checks text, muted labels, focus accents, warnings and errors against three surfaces across four built-in themes. The minimum ratio is 4.5 to 1. User-supplied palettes and terminal ANSI colors are outside this check. The split, language and session suites exercise real key events, pointer release, cancellation, focus and the shell input counter. Check 150% and 200% scales using `--force-device-scale-factor` with `--e2e-language` and `--e2e-brand`.

## Transport and performance comparisons

On Linux x86-64, install Python 3, Rust, Cargo, Node.js, tmux, Xvfb, xauth, xdotool and Bash. Run `npm ci` first.

```sh
npm run test:native
TERM_MANAGER_CORE=typescript npm run bench:transport
TERM_MANAGER_CORE=rust npm run bench:transport
TERM_MANAGER_CORE=rust npm run bench:terminal
TERM_MANAGER_CORE=typescript npm run bench:terminal
```

The deterministic comparison replays 1,000 rounds of fragmented frames and checks text, ordering, modes and replies. Microbenchmarks cover plain output, colored logs and interleaved panes. The 100-tab benchmark installs 50 fixture plugins, activates 10, and verifies the order and destination of 600,000 rows per background pane across two panes. Real X11 input is checked separately. Alternate runs on the same machine.

- `E2E_STRESS.echo` reports 1,000 xterm input-to-parsed-echo samples in milliseconds. `nativeBytes` counts protocol bytes consumed by Rust.
- `E2E_PERF` measures tab creation through receipt of a token assembled by the shell. The first switch and 40 warm switches end at the animation frame following focus. Scroll intervals cover 60 programmatic scroll steps. Physical display latency is outside these measures.
- `keydownMs` times synchronous dispatch of 200 synthetic keydown events, excluding shell echo. `mainCpuMs` and `rendererCpuMs` count CPU time for the main process and the window renderer during the background workload. Renderer time is `null` when unavailable. `electronPssMiB` sums proportional memory across Electron processes, excluding tmux and shells. The load is paced, so elapsed time does not measure peak throughput.

Alternate builds on one machine with identical probes and workloads. Save one 100-tab run per log. Pass baseline and candidate logs in pairs. The comparison checks plugins, keyboard input, line counts, ordering and pane identity before averaging the per-run percentiles. The optional `--min-p95 50` requires a reduction of at least 50% in mean foreground echo P95. Other metrics are reported separately.

```sh
node tests/performance/compare-terminal.mjs --min-p95 50 old-1.log new-1.log old-2.log new-2.log old-3.log new-3.log
```

The stress test also checks 100 consecutive final rows in each xterm buffer. When upgrading xterm, review the 5.5 render service adapter in `selectionRefresh.ts`. Missing fields preserve standard behavior. Run `--e2e-scroll` to check moving and clearing selections and the 100-tab benchmark to catch renewed redraws for empty selections.

Also run `--force-device-scale-factor=1.5 --e2e-scroll` to check that the first wheel movement works after returning from the alternate screen. Review the guarded xterm 5.5 viewport fields in `viewportScroll.ts` on upgrades.

Build the test app with `npm run build:native && npm run build`. Run `TM_SOAK_TRANSPORT=1 TERM_MANAGER_CORE=rust bash ci/plugin-soak.sh 86400` for an isolated 24-hour soak. Every sample checks plugin heartbeats, terminal output and new native bytes. Require `PASSED` and at least 86,400,000 ms in `report.json`.

The RC5 checks also validate sample order, the final heartbeat, the installed and active counts and the selected Rust transport when required. An interval longer than the sampling period plus 15 seconds fails validation. A RUNNING file alone cannot prove continued progress. Check that the sample number and elapsed time in `console.log` keep increasing.

The startup suite runs twice. The second run uses `--e2e-startup --saved-graphemes` to check the widths of a joined emoji and a Chinese character in the first shell output, followed by 6,000 numbered rows. The cold-start test isolates the user font cache. A system font cache with an incompatible version can still require a scan before application code loads.

## Cold starts and idle memory

Substitute two trusted Linux builds. The Python 3 script runs them in alternating order with xdotool on a private Xvfb display, using `--no-sandbox` for testing. Each launch gets a fresh process, profile, home directory and tmux directory.

```sh
old=dist/baseline/linux-unpacked/term-manager
new=dist/candidate/linux-unpacked/term-manager
python3 tests/performance/bench-startup.py --runs 7 "$old" "$new"
python3 tests/performance/bench-startup.py --runs 5 --empty-font-cache "$old" "$new"
python3 tests/performance/bench-startup.py --runs 3 --tabs 100 --swiftshader --burst "$old" "$new"
python3 tests/performance/bench-startup.py --runs 3 --swiftshader --eager-gpu "$old" "$new"
```

`shownMs` measures process launch to a visible window. `readyMs` waits for a Bash Ctrl+G binding to write a marker and includes key polling overhead. The default run primes a private user font cache. Compare `--empty-font-cache` separately. Neither mode clears the OS page cache.

`electronPssMiB` sums Linux `smaps_rollup` across Electron processes one second after the first response, excluding tmux and shells. With `--tabs`, the probe opens tabs using Ctrl+Shift+T, checks a distinct Bash process for each response and samples `workspacePssMiB` after two idle seconds. No garbage collection is forced. `--swiftshader` provides software WebGL. With on-demand rendering, a quiet prompt can still use the DOM. After idle sampling, `--burst` writes 1,024 lines from the foreground Bash and samples `afterOutputPssMiB` two seconds later. Use `--eager-gpu` to compare immediate acceleration with a temporary settings file. Above six tabs, uncached tabs become eligible after 250 ms of focus. Visible panes have priority, with at most one additional background pane and six contexts in total. Use `--e2e-webgl` and `--e2e-webgl-fallback` to check fallback and reactivation.

Each sample also groups PSS by process role in `initialByProcessMiB`, `workspaceByProcessMiB` and `afterOutputByProcessMiB` when those stages are present. The comparison script verifies alternating pairs, recomputes medians and can fail a run when the permitted percentage increase is exceeded. Thresholds require at least three pairs. Use a quiet host and set budgets from repeated measurements on the same hardware.

```sh
python3 tests/performance/bench-startup.py --runs 6 --tabs 100 --burst "$old" "$new" > startup.jsonl
python3 tests/performance/compare-startup.py startup.jsonl --max-ready-regression 10 --max-memory-regression 5
```

The package CI job appends five fresh starts to its Markdown summary and saves the raw samples separately in `linux-startup`. Hosted runner times are informational. On an isolated host with a Vulkan driver, set `TM_GPU_VENDOR=Intel` (or the expected vendor string) before `xvfb-run -a bash ci/stress.sh 100`. The test checks the visible terminal canvas and fails if the requested renderer is missing. Default stress runs keep SwiftShader.

## Local checks

Run `npm run check` without a display. The standalone `npm run test:unit`
suite covers fragmented CSI, OSC, UTF-8 and tmux frames, pane isolation, replay and pending input.
`npm run test:core` covers background writes, selection redraws, device responses, workspaces, command history, wrapped lines and command markers in a simulated million-line buffer.
`npm run audit:deps` includes development and packaging dependencies.

`npm run bench:transport` measures frame assembly and 512 KiB paste encoding in the main process.
Each case reports the median of 11 measurements after three warmups. Compare builds on the same machine and Node.js version.
The benchmark excludes tmux, PTY and rendering time. See `E2E_STRESS` for echo latency.
`ci/regressions.sh` checks large pastes byte for byte, read-only transitions and modifier release order through a raw PTY.
It also verifies that workspace retries preserve tab groups after a missing directory is repaired.

Run `xvfb-run -a bash ci/stress.sh` after building to exercise 20, 50 and 100 tabs.
In each run the renderer checks the pane and sequence number of every load row.
Each entry in `E2E_STRESS.streams` must report 100,000 rows and zero errors.

## Plugin checks

Run `TM_BENCH_PLUGINS=1 npm run test:unit` to measure registry refresh and listing with 24 developer folders, 24 unsigned packages and 24 signed packages separately. It also runs 1,000 signed install, upgrade, rollback and uninstall cycles. Each script is about 64 KB. Check `PLUGIN_REFRESH_MS` for 30 measurements after one warmup. Frame startup and rendering are excluded.

The same run reports `PLUGIN_FRAGMENT_MS` for queuing and flushing 131,072 single-character writes into one live output subscription. It verifies the retained 65,536 characters and dropped count. This measures queue work only. The ecosystem test separately checks that Log Lens filters split title and colour sequences in a running terminal.

`npm run test:plugins` scaffolds a panel, checks all built-ins, compares the sample package to its source and exercises a syntax failure. After building, run
`xvfb-run -a node_modules/.bin/electron out/main/index.js --no-sandbox --e2e-ecosystem --e2e-quit`.
It uses temporary data to test narrow preview layouts, package removal, denial and reactivation, input and a 30,000-line burst. Add `--e2e-out="$PWD/dist/panel-review"` to switch languages and themes through Settings and capture the eight official panels at default and minimum widths. Checks include clipboard contents, keyboard resizing, Git to Files permission and Markdown preview, log freeze and resume, JSON tree, task filters and hidden sampling.

Look for `E2E_ECOSYSTEM_RESULT ok`. Distribution packages exclude test entry points.

### Plugin load and soak tests

Run `TM_STRESS_PLUGINS=1 xvfb-run -a bash ci/stress.sh` to repeat the 20, 50 and 100 tab tests with 50 packages installed. The test checks all 10 active frames and their status messages before and after the output burst. The `plugins` field in `E2E_STRESS` records the counts.

`npm run test:unit` covers 100 install, permission, update, disable, rollback and removal cycles. After a regular `npm run build`, use `bash ci/plugin-soak.sh 60` for a quick run or `bash ci/plugin-soak.sh 28800` for eight hours. The script isolates 50 packages with 10 active scripts and 40 on-demand panels. It checks heartbeats and terminal echo every 3 seconds for runs up to 600 seconds and every 60 seconds for longer runs. Set `TM_SOAK_TRANSPORT=1` to add about 8 KiB of output per sample. Look for both `PASSED` in `status` and `report.json` under `dist/plugin-soak-*/`. PSS requires access to Linux smaps_rollup. Startup time includes test harness waits.

## Package and upgrade checks

After `npm run dist`, run `bash ci/verify-packages.sh` to extract and launch all three
formats, check their icons and bundled Files translations, and generate `dist/SHA256SUMS`.
To test an upgrade with a live session, run
`xvfb-run -a bash ci/check-release.sh dist/linux-unpacked /path/to/old/linux-unpacked`.
The old build starts a job. The new build must recover the same tmux server and pane processes.

## E2E tests

With Weston and xdotool installed, run `xvfb-run -a bash ci/wayland.sh` after building.
It starts Weston inside Xvfb, removes `DISPLAY` from the app environment and checks
first launch, clipboard transfers, screenshots and links using native Wayland. Run `xvfb-run -a bash ci/wayland.sh settings` to check a 720 × 480 fullscreen output including client-side window decorations.

After building, run `xvfb-run -a node_modules/.bin/electron out/main/index.js --no-sandbox --e2e-brand --e2e-quit`
to check theme and type previews, settings search, IME composition, save recovery, About, compact layouts and reduced motion. An expected `EISDIR` in the log comes from blocking one temporary write in the isolated profile. Append `--e2e-out=/tmp/felmux-brand` for screenshots. Add `--e2e-settings-cycles` to open and close Settings 50 times and check focus, terminal input and retained documents, DOM nodes and event listeners after garbage collection.

Run `npm run build` first. For the bilingual UI, run
`xvfb-run -a node_modules/.bin/electron out/main/index.js --no-sandbox --e2e-language --e2e-quit`.
It checks live language switching, saved preferences, the terminal input label,
a running shell and job, the Files iframe and the seven settings sections at 720 × 480.

Smoke and E2E runs isolate `HOME`, app configuration
and `TMUX_TMPDIR` automatically. The files, language and code plugin suites enable the
Files permission prompt. For multi-phase tests, pass the same fresh `mktemp -d`
directory to each phase via `--e2e-user-data`. The phases share its `.tm-test`
subdirectory. Release builds omit the test runner.

```bash
# Click OSC 8 and plain file paths, grant access and check the selected file and rendered preview.
npx electron out/main/index.js --e2e-files --e2e-quit --no-sandbox
```

```bash
# 20-tab end-to-end: batch create → per-tab echo latency → screenshots → keyboard
# injection → performance summary → auto-quit
npx electron out/main/index.js --e2e-tabs=20 --e2e-out="$(mktemp -d)" --e2e-quit --no-sandbox
```

Watch the `E2E_RESULT` log line; screenshots land in `--e2e-out` (boot/tabs5/all-tabs/
after-typing). Add `--e2e-settings` to also open the settings page and capture
`05-settings.png`.

```bash
# AI Agent launch regression: CLI cold-start queueing (--open-dir + --agent) → submenu
# visibility and keyboard navigation (→ opens, Esc closes the submenu first) →
# click-to-launch (cwd = the right-clicked pane's real working directory) → the settings
# hide toggle and custom-agent flow end to end → hot delivery and unresolved-agent
# fallback. The fixture is a fake agent on a prepended PATH dir; assertions never
# depend on what is actually installed on the machine
npx electron out/main/index.js --e2e-agents --e2e-quit --no-sandbox
```

```bash
# Real input-path regression: sendInputEvent trusted events — focus lands in the
# terminal after a real tab click, Ctrl+Tab switches without leaking \t into the shell,
# high-volume CJK text shows no mojibake, and group broadcast behaves (settings-gated
# UI, delivery to both group panes but not outsiders, independence restored when off)
npx electron out/main/index.js --e2e-input --e2e-quit --no-sandbox

# Verify the bytes received by the PTY for keys, device replies and mouse events.
# Run in a separate display because this writes to both CLIPBOARD and PRIMARY.
xvfb-run -a npx electron out/main/index.js --e2e-cli --e2e-quit --no-sandbox
# Includes a controlled tmux detach, workspace restoration and a 50,000-line stream.
xvfb-run -a npx electron out/main/index.js --e2e-workflow --e2e-quit --no-sandbox
xvfb-run -a npx electron out/main/index.js --e2e-resilience --e2e-quit --no-sandbox
```

```bash
# Check scroll position across screen switches, shell scrollback, and wheel events
# in full-screen programs before and after restoring a background tab.
npx electron out/main/index.js --e2e-scroll --e2e-quit --no-sandbox

# Exercise the background menu, splits and quit choices, then defer restoration
# and recover the terminal from the list on the following launch.
npx electron out/main/index.js --e2e-park=ui --e2e-user-data="$(mktemp -d)" --no-sandbox
U=$(mktemp -d)
for phase in seed no again; do
  npx electron out/main/index.js --e2e-park="$phase" --e2e-user-data="$U" --no-sandbox || break
done
```

```bash
# Session-persistence two-phase regression (isolated userData; two processes simulate
# an app restart). Phase 1 creates tabs + pin + group + rename + a marker string, then
# exits keeping the session; phase 2 re-attaches and asserts tabs/pin/group/rename/
# screen replay/interactivity, then terminates and cleans up.
U=$(mktemp -d)
M=$(npx electron out/main/index.js --e2e-session=phase1 --e2e-user-data="$U" --no-sandbox 2>&1 \
  | grep -oE 'E2E_SESS1_MARKER [A-Za-z0-9_]+' | cut -d' ' -f2)
npx electron out/main/index.js --e2e-session=phase2 --e2e-user-data="$U" --e2e-sess-marker=$M --no-sandbox
```

```bash
# Kept-session × external-directory cold start regression (isolated userData, two
# phases): seed creates a tab with a marker and exits keeping the session; open
# cold-starts with --open-dir=<dir> like the Nautilus right-click menu and asserts
# the restored tab and the directory tab coexist, both interactive (historical bug:
# new-window raced the attach flow, landed in the throwaway session and was killed
# with it, leaving a permanently blank tab). prune covers exit-time reclamation:
# 3 idle tabs + 1 busy (foreground sleep) → only the busy window survives, pruned
# tabs flip to "session exited" in the UI, and sessions.json keeps just the busy tab.
U=$(mktemp -d)
mkdir "$U/open"
npx electron out/main/index.js --e2e-keep=seed --e2e-user-data="$U" --no-sandbox
npx electron out/main/index.js --e2e-keep=open --e2e-user-data="$U" --open-dir="$U/open" --no-sandbox
U=$(mktemp -d)
npx electron out/main/index.js --e2e-keep=prune --e2e-user-data="$U" --no-sandbox
```

```bash
# Group sidebar regression: all three toggle paths (tab-bar button / sidebar close /
# Ctrl+Shift+B through the real input pipeline), tree structure vs the tab array,
# menu-driven grouping + rename, synthetic-drag into/out-of-group and same-parent
# reorder, collapsed group search and cancellation, Home and End in scrolling menus,
# click-to-activate focus ownership, live terminal re-fit on toggle
npx electron out/main/index.js --e2e-sidebar --e2e-quit --no-sandbox
```

```bash
# Command palette regression: Ctrl+Shift+P through the real input pipeline (including
# xterm penetration while a terminal has focus), fuzzy filtering, arrow/Enter/mouse
# execution, two-step rename, context-sensitive commands (close grayed on pinned tabs,
# broadcast gated by settings, current theme grayed), Esc close and focus return.
# Check a single highlight after switching from mouse to keyboard, IME composition,
# direct settings navigation via ? and ？, and unchanged persisted values.
npx electron out/main/index.js --e2e-palette --e2e-quit --no-sandbox
```

```bash
# Terminal search regression: Ctrl+Shift+F through the real input pipeline (terminal
# focused, focus elsewhere, refocus-while-open), match counter and Enter/Shift+Enter
# navigation, matches seeded into scrollback with viewport jumps, case/regex toggles,
# no-match wording, Esc close with focus returned to the shell, last-query prefill on
# reopen, re-run on Ctrl+Tab while the bar is open, typing never leaks into the shell
npx electron out/main/index.js --e2e-search --e2e-quit --no-sandbox
```

```bash
# Split-pane regression: Ctrl+Shift+D/E through the real input pipeline (nesting
# included), tmux-authoritative geometry vs xterm measured cols, new-pane focus,
# Ctrl+Alt+Arrow navigation and click-to-focus (arrow keys driven via the CDP debugger
# — sendInputEvent emits them with an empty key/code), typing lands in the focused
# pane only, Ctrl+Shift+W semantics (close pane / collapse / pinned-tab guard),
# separator drag-resize with row conservation, tab close cascades to every pane
npx electron out/main/index.js --e2e-splits --e2e-quit --no-sandbox
```

```bash
# Pane-zoom regression: Ctrl+Shift+Enter toggle path (TermView interception),
# full-tab geometry and input delivery, focus retention, zoom kept across tab
# switches, exact layout restore on zoom-out, Ctrl+Alt+Arrow navigation
# auto-unzooming (tmux select-pane semantics), closing the zoomed pane, single-pane
# guard
npx electron out/main/index.js --e2e-zoom --e2e-quit --no-sandbox
```

```bash
# Links & OSC 52 regression: real full-path OSC 52 writes (printf → pane output →
# %output → xterm parser → clipboard IPC, asserted by reading the clipboard in the
# main process), UTF-8 payloads, sequence not landing in the buffer, writes at the 1 MiB limit and one byte over it,
# the '?' read query never answered, the settings toggle via a real settings-page
# click, and real mouse-driven web links. Only HTTP(S) reaches the stubbed
# external handler. Local preview clicks run in --e2e-files.
npx electron out/main/index.js --e2e-links --e2e-quit --no-sandbox
```

```bash
# Profile runtime-refresh regression (self-contained env: isolated userData + an empty
# "install dir" on PATH). Writing/removing a fake shell simulates install/uninstall;
# asserts profiles:list re-probes on every call, the renderer re-fetches when the +
# menu / command palette opens, newly installed built-in shells get merged in, and
# changes persist to profiles.json
npx electron out/main/index.js --e2e-profile-refresh --e2e-quit --no-sandbox
```

```bash
# Custom color-scheme regression (self-contained env: isolated userData with a themes/
# directory fixture — good dark/light files, broken JSON, bad color fields, a reserved
# builtin id, an illegal filename). Asserts loader drop paths, the settings-page dark/light
# scheme selects, inline CSS-variable overrides with cascade inheritance, the explicit
# partial-palette merge onto builtins (undeclared ANSI colors inherit instead of falling
# back to xterm defaults), independent dark/light switching, defensive fallback when a
# selected file is deleted (settings page rescan), and the anti-flash preapply cache
npx electron out/main/index.js --e2e-themes --e2e-quit --no-sandbox
```

```bash
# Declarative plugin regression (self-contained env: isolated userData with a plugins/
# fixture — a good plugin with profile/commands/theme-pack, broken JSON, an unknown
# action type, a duplicate id). Asserts manifest drop paths, plugin profiles in the +
# menu with real launch & echo, palette command execution (launch / open-settings),
# unknown-scheme graying, and plugin theme packs reaching the scheme selects
npx electron out/main/index.js --e2e-plugins --e2e-quit --no-sandbox
```

```bash
# Code-level plugin regression (self-contained env: a good plugin whose main.mjs covers
# the whole API surface, a syntax-error entry plugin, a declaration-only plugin).
# Asserts entry field delivery, real script execution over tmplug://, dynamic palette
# commands executing (tab created), event delivery, dynamic themes reaching the selects
# and applying, CSP blocking connections (connect-src 'none'), a broken script not
# taking down the app or sibling plugins, plus the management UI: settings-page plugin
# cards, disable toggle tearing down frame + contributions (and restoring), and
# permission re-ask tightening the frame CSP end-to-end
npx electron out/main/index.js --e2e-code-plugins --e2e-quit --no-sandbox
```

```bash
# GPU rendering regression (discriminator: the WebGL main canvas only enters the DOM
# after context creation succeeds). Normal mode asserts default-on, live settings
# toggling without recreating terminal instances, new terminals following the setting,
# and font-size/theme changes keeping the renderer; add --e2e-webgl-fallback to
# disable WebGL early in boot, deterministically triggering creation failure →
# automatic DOM fallback + leftover-layer cleanup + fully working terminals
npx electron out/main/index.js --e2e-webgl --e2e-quit --no-sandbox
npx electron out/main/index.js --e2e-webgl-fallback --e2e-quit --no-sandbox
```

### Historical measurements (20 hosted tabs, 2026-09-09, i5/integrated graphics)

These figures predate 1.0. For current measurements, compare the same workload, renderer and host using the stress commands above.

| Metric | Value |
|---|---|
| Echo latency (renderer → backend → zsh → renderer) | p50 ≈ 12 ms, p95 ≈ 60 ms |
| Idle CPU (all processes) | ≈ 0% |
| Memory (all processes, incl. 20×2000-line scrollback) | ≈ 540 MB (baseline 197 MB, ~17 MB/tab) |
| Stability | 20/20 tabs, 0 errors, no leftover processes on exit |

## RC1 coverage

The full `ci/regressions.sh` run uses OpenSSL and a temporary loopback HTTPS catalog to check explicit loading, tampered packages, signed preview and install. It also checks native X11 shortcuts in a focused plugin frame. Standalone ecosystem runs skip the TLS fixture by default. Recovery covers missing directories, project copies and removal of startup commands.

## 1.5 settings and recovery regression

Run `xvfb-run -a bash ci/regressions.sh`. The last four launches share a temporary profile and check export, rejected fields, failed write rollback, import undo, safe start, normal restart and damaged settings repair. Expect four `E2E_MAINTENANCE_RESULT` records.

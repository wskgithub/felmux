# Development and packaging

[Home](../README.md) · [简体中文](development.zh-CN.md)

Start with the [development setup](../CONTRIBUTING.md).

## Tech stack

- Electron 44 + TypeScript (main process owns backend/config, renderer owns UI)
- Vite (electron-vite) + React
- `@xterm/xterm` as the emulation component
- Backend: `tmux -C` control mode (private socket, one tmux window per tab; input via
  `send-keys`, output via the `%output` event stream)
- Profiles are stored as JSON (`~/.config/term-manager/profiles.json`, generated on first
  launch); app settings live in `settings.json` in the same directory

## Transport

TypeScript development works without a native build. Compiling the addon and packaging require Rust 1.75+, Cargo and a system linker. Run `npm run build:native` and restart the application after editing Rust. Packaging builds the addon automatically and places `term_transport.node` under `resources`.

`TERM_MANAGER_CORE` accepts `auto` (default), `rust` and `typescript`. Auto falls back if the module is missing or fails its startup probe. Forced Rust mode fails on load errors so CI can detect packaging mistakes. The plugin API stays unchanged.

`native/src/lib.rs` synchronously decodes a run of complete output frames from a pipe read. It unescapes octal bytes in place, coalesces adjacent output by pane and reports up to 128 offset records with mode hints. Short remainders below 512 bytes, split frames and command replies follow the TypeScript path. Both paths share UTF-8 streaming, terminal state, reconnect and replay. Supply exclusive, non-overlapping input and descriptor storage.

## Directory layout

```
src/
├── main/            # Electron main process
│   ├── index.ts     # entry, window, IPC
│   ├── testRunner.ts # isolated smoke and E2E entry point
│   ├── testSuites/  # fixtures, helpers and tests by feature
│   ├── pluginProtocol.ts # tmplug resources and plugin CSP
│   ├── terminalModes.ts  # fragmented CSI and OSC sequences
│   ├── tmux.ts      # tmux Control Mode backend (session hosting / input / output / resize / attach & replay)
│   ├── profiles.ts  # profile registry (JSON persistence)
│   ├── settings.ts  # app settings (font/size) + fc-list font enumeration
│   ├── themes.ts    # color-scheme directory loader (themes/*.json, read-only; validation shared in shared/themes.ts)
│   ├── plugins.ts   # plugin registry (plugins/*/manifest.json; incl. L3 entry validation)
│   └── session.ts   # session persistence (sessions.json: attach candidate + tab metadata)
├── shared/          # IPC types, shortcuts, validation, i18n.ts and locales/en.json
├── preload/         # contextBridge API
└── renderer/src/
    ├── App.tsx      # tab state machine + single-point data fan-out + hotkeys + settings state
    ├── useAutoSnapshot.ts # periodic layout snapshots
    ├── useTerminalReading.ts # reading controls and scroll anchors
    ├── styles/      # layered by index.css
    ├── panes.ts     # active pane selection and group input routing
    ├── TabBar.tsx   # rename / drag reorder / profile menu / settings entry
    ├── Sidebar.tsx  # group sidebar tree view (replaces the tab bar when enabled)
    ├── NewTabMenu.tsx # + split button / profile dropdown (shared by tab bar & sidebar)
    ├── palette.ts   # command palette registry (command building + fuzzy match scoring)
    ├── CommandPalette.tsx # command palette overlay (keyboard nav + two-step rename)
    ├── menus.tsx    # shared tab/group context-menu builders (data-key is the e2e selector)
    ├── segs.ts      # tab-list segmentation (consecutive same-group runs), shared view model
    ├── TermView.tsx # xterm instances (single-point output dispatch, adaptive sizing, font settings)
    ├── PaneLayout.tsx # per-tab pane layout: tmux-authoritative geometry → pixel rects, grip drag, window-size reporting
    ├── TermSearch.tsx # terminal find bar (Ctrl+Shift+F: decorations, counter, case/word/regex toggles)
    ├── SettingsPage.tsx # settings page (appearance → font/size + preview; terminal → defaults)
    ├── fonts.ts     # font stack resolution (auto mode / CJK fallback)
    ├── pluginHost.ts # code-level plugin host (sandboxed iframes + postMessage RPC server / registries / event fan-out)
    ├── PluginPermissionModal.tsx # network and file access prompt (Esc denies while focused)
    ├── PluginManager.tsx # settings "Plugins" section: cards with enable toggle + permission view/re-ask
    └── e2e.ts       # E2E driving hooks
```

## Common commands

```bash
npm run dev        # development mode (hot reload)
npm run build      # build to out/
npm run check      # types, lint, formatting, unit and core tests, docs
npm run audit:deps # full lockfile, including Electron and packaging tools
npm run smoke      # windowless smoke: real shell echo round-trip validates the backend path
npm run build:native # compile and probe the Rust transport
npm run dist       # build all three packages: deb + AppImage + rpm into dist/
npm run dist:dir   # produce dist/linux-unpacked/ only (no package, quick content check)
```

## Linux packaging (deb / AppImage / rpm)

```bash
npm run dist        # dist/felmux_<version>_amd64.deb, Felmux-<version>.AppImage,
                    # felmux-<version>.x86_64.rpm
```

### deb (Ubuntu / Debian)

```bash
sudo apt install ./dist/felmux_*.deb   # install (into /opt + /usr/bin link + desktop entry)
sudo dpkg -r term-manager              # uninstall
```

- Configuration lives in the `build` field of `package.json` (electron-builder 26).
- Layout: the app installs to `/opt/term-manager/`; postinst creates `/usr/bin/term-manager`
  (update-alternatives), handles chrome-sandbox permissions (SUID when no user namespaces),
  registers desktop databases; Ubuntu 24+ also installs an apparmor profile.
- The deb and rpm install `/usr/bin/felmux`. Both launch commands start the same executable and share `~/.config/term-manager/`.
- Desktop entry `/usr/share/applications/term-manager.desktop` (Name=Felmux,
  Categories=Utility;TerminalEmulator) with hicolor icons from 16×16 to 512×512.
  The [16 px mark](../build/mark-16.svg) aligns the strokes to the pixel grid. The 24 and 32 px icons and the settings header and navigation use the [small mark](../build/mark-small.svg) with extra padding.
  The [standard mark](../build/mark.svg) covers 48 px and larger icons, the About page and the README.
  After editing any SVG, run `npm run icons` with `gdk-pixbuf-thumbnailer` and the SVG loader installed.
  Commit `build/icon.png` and all sizes in `build/icons/` together. Normal builds use the checked-in icons.
- `Depends` always includes **tmux** besides the Electron runtime libraries.
- The Electron binary is taken directly from `node_modules/electron/dist` (`electronDist`)
  instead of being downloaded again; builder tools use the upstream source by default. Set
  `ELECTRON_BUILDER_BINARIES_MIRROR` to override it. The cache lives in `.cache/`.
- Window association verified: `desktopName` ships inside the asar and Electron derives the
  app_id from it; `xprop WM_CLASS` reports `"term-manager", "Term-manager"`, matching
  `StartupWMClass`.

### AppImage (portable, no install)

```bash
chmod +x dist/Felmux-*.AppImage
./dist/Felmux-*.AppImage            # needs FUSE (libfuse2) — or, without it:
./dist/Felmux-*.AppImage --appimage-extract-and-run
```

- Run the AppImage without installing a system package. Removing it leaves your settings in place.
- **tmux is not a packaged dependency** — install it yourself (`apt install tmux` /
  `dnf install tmux`); the app shows an error banner if it is missing.
- On systems that restrict unprivileged user namespaces (e.g. Ubuntu 24.04's AppArmor
  restrictions) the Chromium sandbox may fail inside a squashfs mount — use the deb/rpm which set up chrome-sandbox properly.
- The Nautilus context-menu extension is not included (AppImages never write into system
  directories); the deb/rpm carry it.

### rpm (Fedora / RHEL family)

```bash
sudo dnf install dist/felmux-*.rpm
sudo dnf remove term-manager
```

- `Requires` covers the Electron runtime libraries plus **tmux**, using Fedora-family
  package names (`gtk3`, `nss`, `libXScrnSaver`, …). Other rpm distros (e.g. openSUSE)
  name some libraries differently — best effort, not tested there.
- The Nautilus extension is installed to the same path, but rpm has no `Recommends` here —
  install `python3-nautilus` manually if you want the file-manager integration.

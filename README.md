<h1><img src="build/mark.svg" width="64" height="64" align="middle" alt=""> Felmux</h1>

[![CI](https://github.com/wskgithub/term-manager/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/wskgithub/term-manager/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/wskgithub/term-manager)](https://github.com/wskgithub/term-manager/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**English** · [简体中文](README.zh-CN.md)　|　[Latest release](https://github.com/wskgithub/term-manager/releases/latest) · [User guide](docs/guide.md) · [What’s new](CHANGELOG.md)

**Close the window. Keep the build running.**

Felmux is a Linux terminal workspace for developers who move between local shells,
SSH sessions and AI coding tools. Edit in one pane, run tests in another and keep a log
in view. When you leave, move the running tab to the background. Reopen Felmux
on the same machine to reconnect to the processes still running in tmux.

![Felmux running Vim, Python tests and a sample activity chart in three panes](docs/screenshots/workspace.png)

## A workspace for each project

- **Pick up where you left off.** Group tabs by project, name your panes and save the layout. Restore only the panes you need or reconnect to a live background tab.
- **Find the error you just saw.** Search across terminal buffers, commands and directories with `Ctrl+Shift+H`. Pause scrolling to read the trace while new output keeps arriving.
- **Work from the keyboard.** Zoom a pane, move it to a new tab or send shortcuts through to a terminal app. Use `Ctrl+Shift+P` to find an action.
- **Stay in the right directory.** Browse and preview files, paste a quoted path or launch an installed AI CLI in the active directory. SSH connections use your system OpenSSH configuration.

## 1.4.0 · Term Manager is now Felmux

This branch builds **1.4.0**. Try `Ctrl+Shift+P`, type `?idle` or `?休眠`, then press Enter. Felmux takes you to idle suspension without changing it. Press Tab to edit. Use `Ctrl+Shift+A` to find a tab by group or directory, even in a collapsed group.

In Settings, preview Nightfall and Daybreak, or [explore the new Plugin Center](docs/screenshots/felmux-plugins.png) and filter installed plugins by enabled state.

![Felmux settings with a live terminal preview](docs/screenshots/felmux-settings.png)

The deb and rpm built from this branch add the `felmux` command. Existing scripts can keep calling `term-manager`. Profile paths, plugins and tmux session identifiers stay the same. [Build from source](docs/development.md) or [explore Settings](docs/guide.md#settings).

Drag a divider to preview pane dimensions. Press Esc to cancel. Search a background job by command or directory and restore its live shell. Press F6 to review a plugin request without sending keys to the shell.

## 1.3.0 · Type while your builds run

Choose **Only under memory pressure** in **Settings → Terminal** to release idle display buffers while keeping processes alive. This option is off by default.

Interactive input uses a shorter batching window while logs stream in other panes. A bundled Rust module handles batches of tmux output. Hidden tabs skip redundant layout work and keep their live terminals. Existing sessions and plugins carry over. No Rust installation is required.

Check `transport` in diagnostics. To troubleshoot, fully quit and launch with `TERM_MANAGER_CORE=typescript term-manager` to use the alternative decoder. [Reproduce the performance tests](docs/testing.md).

## From changed lines to failing tests

**Keep your layout when you switch repositories.** Press `Ctrl+Shift+O`, enter a name and choose **Save current project**. Select the template and choose **Reuse in another project**. Splits and relative directories carry over. Startup commands are dropped. Existing templates and processes stay in place.

Try [Diff Viewer](examples/diff-viewer/) and [Project Tasks](examples/project-tasks/) in Discover. Compare two files with original and updated line numbers, or find a command in package.json or Makefile and click to select it for copying with `Ctrl+C`. Each tool asks only for the file picker.

Open **Settings → Plugins → Discover** and install [Test Explorer](examples/test-explorer/). Pick a JUnit XML file, or select a report directory to switch between XML files. Search for a failure and expand it to see its message. Both permissions are optional and independent.

Under **Permissions**, search by plugin or capability, filter session-only choices and revoke access. The preview highlights permission changes and shows the signing key fingerprint for signed packages. [Learn how to sign a package](docs/plugin-sdk.md).

Teams can [host an HTTPS plugin catalog](docs/plugin-sdk.md). Enter the URL in Discover and load it on demand. Downloaded previews are checked against the listing, signature and digest. You confirm each installation. Felmux ships without a default public online source.

## Plugin Center

Press `Ctrl+Shift+P` and type a plugin name. All eight bundled panels load on demand.

| Panel | Try it |
| --- | --- |
| Files | Click file links in terminal output to preview them, follow your working directory, zoom images, read static HTML and Markdown, format JSON and insert quoted paths |
| Command snippets | Pin and categorize one-line commands, then copy or insert without sending Enter |
| Log Lens | Highlight keywords and errors, freeze scrolling and step through matches. Leaving stops capture |
| JSON Lab | Explore a collapsible tree, copy paths and locate errors while preserving large integers and duplicate keys |
| Git workbench | Browse the last 12 commits, inspect colored diffs and preview changed files in Files |
| System monitor | Track CPU, memory and disk usage trends with high usage alerts. Hiding pauses sampling |
| Task alerts | Set a duration threshold and filter the last 30 OSC 133 results by success or failure |
| Text codec | Convert Base64 and URL text as you type, swap directions and copy results |

Browse the offline examples in **Settings → Plugins → Discover**. Review individual permissions, inspect startup times and subscriptions, or roll back a package update.
[Build and share your own panel](docs/plugin-sdk.md).

## Install v1.4.0 on Linux x86-64

[Latest public release](https://github.com/wskgithub/term-manager/releases/latest). The links below become available when v1.4.0 is published. Until then, build from this branch.

Download one package and [SHA256SUMS](https://github.com/wskgithub/term-manager/releases/download/v1.4.0/SHA256SUMS) into an empty directory.
Run `sha256sum --check --ignore-missing SHA256SUMS` there. Confirm that your package reports `OK`.

| Download | Install or run |
| --- | --- |
| [Debian / Ubuntu (.deb)](https://github.com/wskgithub/term-manager/releases/download/v1.4.0/felmux_1.4.0_amd64.deb) | `sudo apt install ./felmux_1.4.0_amd64.deb` |
| [Fedora (.rpm)](https://github.com/wskgithub/term-manager/releases/download/v1.4.0/felmux-1.4.0.x86_64.rpm) | `sudo dnf install ./felmux-1.4.0.x86_64.rpm` |
| [AppImage](https://github.com/wskgithub/term-manager/releases/download/v1.4.0/Felmux-1.4.0.AppImage) | Install `tmux` first, then run `chmod +x Felmux-1.4.0.AppImage && ./Felmux-1.4.0.AppImage` |

Launch **Felmux** from the desktop or run `felmux` after installing a deb or rpm.
Without FUSE, try `./Felmux-1.4.0.AppImage --appimage-extract-and-run`.
If the desktop blocks the Chromium sandbox, use the native package.

Press `Ctrl+,` and choose **Appearance → Language** to switch between English, 简体中文 and System.
The bundled Files panel asks for file access on first use. You can decline and still use the terminal.
Review access again in **Settings → Plugins**.

## Try session recovery

1. Open a shell in your project and press `Ctrl+Shift+D` to split it.
2. Run `sleep 120 && echo done` in one pane. Press `Ctrl+Alt+Left` to work in the other.
3. Close the window while the command runs. With the default session settings, choose **Move to background**.
4. Reopen the app and choose **Restore**. The same shell will print `done` when the timer finishes.

**Layouts and live jobs are separate.** A saved workspace opens new terminals.
Live jobs require the host and tmux session to stay up. Rebooting the host ends local jobs.
An SSH connection also depends on the network and remote host.

## Everyday controls

| Action | Default |
| --- | --- |
| New tab / close pane or tab | `Ctrl+Shift+T` / `Ctrl+Shift+W` |
| Split right / below | `Ctrl+Shift+D` / `Ctrl+Shift+E` |
| Zoom or restore a pane | `Ctrl+Shift+Enter` |
| Copy / paste | `Ctrl+Shift+C` / `Ctrl+Shift+V` |
| Search here / across tabs | `Ctrl+Shift+F` / `Ctrl+Shift+H` |
| Open Files / workspaces | `Ctrl+Shift+G` / `Ctrl+Shift+O` |
| Select text while a program captures the mouse | `Shift` + drag |

Cross-terminal command history is opt-in. Check logs and screenshots for private data before sharing them.
See the [user guide](docs/guide.md) for shortcuts, shell integration and clipboard controls.

## Build and contribute

From a checkout on Linux with Node.js 22.13+, npm and tmux installed, run

```sh
npm ci
npm run dev
```

- [Contributing](CONTRIBUTING.md) · [Architecture and packaging](docs/development.md) · [Tests](docs/testing.md)
- [Themes and plugins](docs/customization.md) · [Plugin API and examples](docs/plugins.md)
- [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Security reports](SECURITY.md)

If Felmux saves you time, give the project a star or [share a workflow or bug report](https://github.com/wskgithub/term-manager/issues/new/choose).
The application and bundled plugins use the [MIT license](LICENSE). Community plugins have their own licenses.

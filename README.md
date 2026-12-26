<h1><img src="build/mark.svg" width="56" height="56" align="center" alt=""> Term Manager</h1>

[![CI](https://github.com/wskgithub/term-manager/actions/workflows/ci.yml/badge.svg)](https://github.com/wskgithub/term-manager/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/wskgithub/term-manager)](https://github.com/wskgithub/term-manager/releases)

[简体中文](README.zh-CN.md) | **English**

Term Manager is a Linux desktop terminal for keeping project shells, SSH connections
and long-running jobs together. Split a tab to watch a build beside your editor.
Leave the build running in tmux and reconnect when you reopen the window.

![Term Manager with multiple shell profiles](docs/screenshots/main-dark.png)

Press `Ctrl+,` and open **Appearance → Language** to switch between English,
简体中文 and System. Your terminals and tasks keep running.

## Install on Linux x86-64

Download **one** package from [Releases](https://github.com/wskgithub/term-manager/releases)
into a clean directory. This branch describes the development version. Check the
release notes for features available in a specific download.

If the release includes a checksum file, download it alongside the package and run
`sha256sum --check --ignore-missing SHA256SUMS*`. Confirm that your file reports
`OK` before installing.

| System | Command in the download directory |
| --- | --- |
| Debian / Ubuntu | `sudo apt install ./term-manager_*_amd64.deb` |
| Fedora | `sudo dnf install ./term-manager-*.x86_64.rpm` |
| AppImage | Install `tmux` first, then run `chmod +x term-manager-*.AppImage && ./term-manager-*.AppImage` |

Launch **Term Manager** from your desktop or run `term-manager` after installing
a deb or rpm. For AppImage without FUSE, try `./term-manager-*.AppImage --appimage-extract-and-run`.
If the desktop blocks the Chromium sandbox, use the native package.

## First workspace

1. Open a shell, change into your project directory and press **Ctrl+Shift+D** to split it.
2. Run `sleep 120 && echo done` in one pane. Use **Ctrl+Alt+Arrow** to work in the other.
3. Close the window while the job runs. With session retention enabled, choose **Move to background**.
   Reopen the app and restore the session on the same host.
4. Use **Ctrl+Shift+O** for reusable workspace layouts. A layout saves how panes are arranged.
   Keeping a process alive requires its tmux session and the host to stay up.

## Everyday controls

| Action | Default |
| --- | --- |
| New tab / close active pane or tab | Ctrl+Shift+T / Ctrl+Shift+W |
| Copy selection / paste | Ctrl+Shift+C / Ctrl+Shift+V |
| Search this terminal / search across tabs | Ctrl+Shift+F / Ctrl+Shift+H |
| Open command palette | Ctrl+Shift+P |
| Select text while a program captures the mouse | Shift+drag |

Explore SSH profiles, tab groups, search, shell integration and clipboard controls
in the [user guide](docs/guide.md). Command history across terminals is opt-in.
Review plugin permissions and redact terminal contents before sharing diagnostics.

## Build and contribute

On Linux with Node.js 22.13+, npm and tmux installed, run the following in a checkout.

```sh
npm ci
npm run dev
```

- [Contributing](CONTRIBUTING.md) · [Architecture and packaging](docs/development.md) · [Tests](docs/testing.md)
- [Themes and plugins](docs/customization.md) · [Plugin API and examples](docs/plugins.md)
- [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Security reports](SECURITY.md)

[MIT](LICENSE) covers the application and bundled plugins. Community plugins have their own licenses.

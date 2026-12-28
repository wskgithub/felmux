# Contributing to Felmux

[简体中文](CONTRIBUTING.zh-CN.md)

For a bug, include reproducible steps, Linux distribution, display server, tmux
version and package version or Git commit. Redact shell output, hostnames and
personal details. Report security concerns [privately](SECURITY.md).

## Share a plugin

Follow the [author guide](docs/plugin-sdk.md) to create, validate and package a plugin. Use the [sharing template](.github/ISSUE_TEMPLATE/share_plugin.md) to describe the source, license, permissions and steps to try it. Test installation, upgrades, permission denial and removal in a clean profile before distributing your work.

## Development setup

Native builds and distribution packages require Rust 1.75+, Cargo and a system linker. Run `npm run test:native` to verify both decoders.

Use Linux x86-64, Python 3, Node.js 22.13+ with npm, and a desktop or Xvfb. Fork the repository
and create a topic branch from `master`. The following commands use Ubuntu.

```sh
sudo apt update
sudo apt install tmux fontconfig xvfb xauth xdotool weston vim htop zsh fish rpm cpio
git clone https://github.com/wskgithub/term-manager.git
cd term-manager
npm ci
npm run dev
```

For contributions, clone your fork or add it as a remote. Use your own Git
identity. A GitHub noreply address is fine. Set `ELECTRON_MIRROR` or
`ELECTRON_BUILDER_BINARIES_MIRROR` locally if a download mirror is required.

## Verification

Run from the repository root. The smoke command builds the test entry point
and prints `SMOKE_OK` after a real shell round trip.

```sh
npm run check
npm run audit:deps
xvfb-run -a npm run smoke
xvfb-run -a bash ci/wayland.sh
xvfb-run -a bash ci/real-cli.sh
xvfb-run -a bash ci/regressions.sh
xvfb-run -a bash ci/stress.sh 20
```

- `npm run check:architecture` checks type coverage, dependency direction, cycles and IPC request/handler pairs. See the [directory guide](docs/development.md).
- `npm run check` runs TypeScript, ESLint, incremental Prettier checks,
  the standalone `npm run test:unit` protocol and localization tests, core checks and
  documentation validation. See `format:check` for the current file list.
  Add new modules to the list in `format:check` as coverage grows.
- Audit the full lockfile, including Electron and packaging dependencies.
  CI blocks high and critical advisories. Revisit the build-tool overrides in
  `package.json` when upgrading electron-builder. Verify a clean install,
  `npm ls --all` and all three formats before changing those constraints.
- Run checks and smoke for TypeScript changes. Add the matching
  [E2E tests](docs/testing.md) for input, menus, sessions and other UI behavior.
- For distribution changes, run `npm run dist:dir` and
  `xvfb-run -a bash ci/check-release.sh`. For all formats use `npm run dist`
  followed by `bash ci/verify-packages.sh`. See [packaging](docs/development.md).
- CI checks PRs and pushes to the main branches and `validation/**`. The tag
  workflow reuses the checks and publishes the exact packages that passed.

## Interface translations

Use `tr('移入「{0}」', group.name)` for application messages. Add the English text
to [en.json](src/shared/locales/en.json). Keep placeholders intact and call
`tr` when rendering or handling an action so language changes take effect.
Keep IDs, command text and user data out of translation keys. The sandboxed Files
panel carries its own [catalog](plugins-builtin/files/en.js).
Run `npm run check`, then `npm run build` and
`xvfb-run -a node_modules/.bin/electron out/main/index.js --no-sandbox --e2e-language --e2e-quit`.

## Pull requests

Keep changes focused. Follow the TypeScript and React conventions nearby.
Use Chinese comments for non-obvious constraints, keep IPC types in
`src/shared/contracts/` and use argument arrays when spawning subprocesses.
Update both languages when changing documented behavior.

The commit convention is `area: 中文摘要 — 详细说明`. Include the reason for
the change and the checks performed. Open a PR from your fork and include
test results and any coverage gaps. Wait for review and CI.

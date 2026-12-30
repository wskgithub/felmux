# Changelog / 更新日志

All notable changes to Felmux (formerly Term Manager) are documented in this file.
本项目的所有重要变更都记录在此文件中。

## Unreleased / 未发布

## 1.5.0 — 2026-12-30

### 换电脑时带走设置，遇到问题时可以回退

按 `Ctrl+,` 打开 **关于 Felmux**，在同一页查看运行状态、备份偏好和恢复设置。

- **将配色、快捷键和终端偏好带到新电脑。** 还可以选择导出自定义 Agent 和本地工作区。导入前先预览差异。SSH 连接、命令历史和插件授权留在原机。备份为明文，分享前请检查路径和命令参数。
- **排查启动问题时，可查看终端连接、传输引擎、内存和插件状态。** 你可以从升级、导入或编辑前的恢复点还原设置。完全退出后运行 `felmux --safe-mode`，本次启动会跳过第三方插件并关闭 GPU 加速。
- **缩放窗口时，终端与 tmux 的行列数保持一致。** 取消固定的标签可以正常拖动。编辑自定义 Agent 时保留上次有效配置。
- **原有插件 SDK 和会话格式继续兼容。** 主进程、界面与共享契约按功能拆分。相同的 TypeScript 插件在不同目录打包时可生成一致的内容。

[Linux 安装指南](https://github.com/wskgithub/felmux/blob/v1.5.0/README.zh-CN.md#在-linux-x86-64-上安装-v150) · [备份与安全启动](https://github.com/wskgithub/felmux/blob/v1.5.0/docs/guide.zh-CN.md#运行健康备份与安全启动)

### Move your preferences and recover from a bad change

Press `Ctrl+,` and open **About Felmux** to check the health of your workspace, back up preferences or restore settings.

- **Export your colors, key bindings and terminal preferences.** Optionally include custom agents and local workspaces. Preview changes before applying them. SSH connections, command history and plugin permissions stay local. Check paths and command arguments before sharing a plain-text backup.
- **Check terminal connections, transport, memory and plugin status.** Restore settings from before an upgrade, import or edit. Fully quit and run `felmux --safe-mode` to skip third-party plugins and GPU acceleration for one launch.
- **Resizing the window now keeps the terminal grid aligned with tmux.** You can drag tabs again after unpinning them. Editing a custom agent preserves its last valid configuration.
- **Existing plugins and sessions remain compatible.** The main process, UI and shared contracts are organized by feature. TypeScript plugin builds now produce consistent output across build directories.

[Linux installation](https://github.com/wskgithub/felmux/blob/v1.5.0/README.md#install-v150-on-linux-x86-64) · [Backup and safe start](https://github.com/wskgithub/felmux/blob/v1.5.0/docs/guide.md#health-backup-and-safe-start) · [Full changelog](https://github.com/wskgithub/felmux/compare/v1.4.0...v1.5.0)

## 1.5.0-rc.4 — 2026-12-29

- 升级终端尺寸适配组件 `@xterm/addon-fit` 到 0.11.0（[#30](https://github.com/wskgithub/felmux/pull/30)）。修复窗口缩放后 tmux 与终端显示的行列数可能相差一格的问题。
- 同步 v1.4.0 的工作区焦点修复，鼠标保存当前项目后可直接按 Esc 关闭弹窗。更新应用和文档中的仓库链接。
- 更新 GitHub Actions 的代码检出、Node.js 环境与安装包传输步骤（#24–#27）。分支与 PR 构建会重新下载安装包，逐一核对 SHA-256。
- Update `@xterm/addon-fit` to 0.11.0 and fix an off-by-one difference between the visible terminal grid and tmux after resizing the window.
- Carry over the v1.4.0 focus fix so Esc closes the workspace dialog after saving a project with the mouse. Point the app and documentation to the renamed Felmux repository.
- Update checkout, Node.js setup and artifact transfer in GitHub Actions. Branch and pull request builds now download the uploaded packages and verify their SHA-256 checksums.

## 1.5.0-rc.3 — 2026-12-28

- 新增运行健康、一次性安全启动、配置备份迁移与恢复点，支持导入前预览和撤回。
- Add on-demand health checks, one-time safe start, portable preferences and local recovery points with import preview and undo.

## 1.5.0-rc.2 — 2026-12-28

- 保护自定义 Agent 的最后有效配置，忽略失效标签操作，检查反向 IPC 通知并消除插件打包目录差异。
- Keep the last valid agent configuration, ignore stale tab actions, check IPC notifications and make TypeScript plugin builds independent of the working directory.

## 1.5.0-rc.1 — 2026-12-28

- 按功能拆分主进程、界面和共享契约，独立测试、开发工具和插件目录。保留插件 SDK 与旧会话兼容性，修复取消固定标签后的拖拽和长路径链接测试。
- Separate the main process, UI and shared contracts by feature. Isolate tests, tools and the plugin catalog. Preserve the SDK and session formats, fix tab reordering after unpinning and exercise links across wrapped lines.

## 1.5.0-alpha.6 — 2026-12-28

- 分离 tmux 帧解析、输入队列和启动参数。统一拖拽规则，修复取消固定后的标签无法互换问题。
- Isolate tmux framing, input queues and shell arguments. Restore reordering between unpinned and new tabs.

## 1.5.0-alpha.5 — 2026-12-28

- 按功能组织渲染层，拆分设置分区并保留 Agent 编辑草稿。
- Group renderer code by feature and split settings sections while preserving agent drafts.

## 1.5.0-alpha.4 — 2026-12-28

- 分离主进程窗口、会话生命周期及九组 IPC 处理器，检查两端通道是否匹配。
- Separate window and session management from nine groups of IPC handlers. Verify preload requests against their handlers.

## 1.5.0-alpha.3 — 2026-12-28

- 按领域划分共享定义，统一 Agent 校验，保留插件接口。
- Split shared contracts by domain and reuse agent validation across processes.

## 1.5.0-alpha.2 — 2026-12-28

- 分离测试、插件工具和打包资源。构建时验证离线插件目录。
- Separate tests and author tools. Validate the offline plugin catalog during builds.

## 1.5.0-alpha.1 — 2026-12-28

- 全量检查测试代码的类型、跨进程引用和循环依赖。
- Check test types, process imports and dependency cycles.

## 1.4.0 — 2026-12-29

### Term Manager is now Felmux

Open a local file from terminal output and keep your shell in view. Felmux 1.4.0 brings a redesigned Settings page, eight updated panels and a new mint cat icon with extra space at small sizes.

- **Preview a report.** Click a local path or an OSC 8 file link to open Files. Zoom images, read Markdown, format JSON and preview static HTML with scripts and external resources disabled. Hold `Shift` while clicking if a terminal program captures the mouse.
- **Find a setting.** Press `Ctrl+Shift+P`, type `?idle` or `?休眠` and press Enter to locate idle suspension. Preview Nightfall, Daybreak and font changes. Retry or undo a failed save.
- **Navigate a busy workspace.** Use `Ctrl+Shift+A` to find tabs in collapsed groups. Preview pane dimensions as you drag, press Esc to cancel, and search background shells by command or directory.
- **Work with plugins.** Open changed files from Git workbench, pin snippets, pause log scrolling and explore JSON paths. Monitor resource trends, filter task results and convert text as you type. Press F6 to review a permission request with the keyboard.
- **Desktop fixes.** Fixed startup on small Wayland displays, focus after closing a background task and accidental renames while composing text with an IME.

**Upgrading from Term Manager** — The deb and rpm add the `felmux` command and keep `term-manager`. Your configuration, plugins and tmux session identifiers stay in place. Choose one Linux x86-64 package and verify it against `SHA256SUMS`. AppImage users need `tmux` installed.

[Installation](https://github.com/wskgithub/term-manager/blob/v1.4.0/README.md#install-v140-on-linux-x86-64) · [User guide](https://github.com/wskgithub/term-manager/blob/v1.4.0/docs/guide.md)

### Term Manager 更名为 Felmux

单击终端输出中的本地文件，就能在右侧查看内容，命令和结果依然留在眼前。Felmux 1.4.0 重新设计了设置页，更新了八个内置面板，并为新的薄荷绿猫耳图标单独优化了小尺寸留白。

- **预览文件。** 单击本地路径或 OSC 8 文件链接，在文件面板缩放图片、阅读 Markdown、格式化 JSON 或预览静态 HTML。HTML 预览禁用脚本和外部资源。终端程序接管鼠标时，按住 `Shift` 再单击。
- **查找设置。** 按 `Ctrl+Shift+P`，输入 `?休眠` 或 `?idle`，回车直达空闲标签休眠。设置页可以预览夜航、晨光和字体效果，保存失败时支持重试或撤销。
- **管理工作区。** 按 `Ctrl+Shift+A` 找回折叠组内的标签。拖动分隔线时预览行列数，按 Esc 取消。后台终端可按命令或目录搜索。
- **使用插件。** 从 Git 工作台打开改动文件，置顶常用命令，暂停日志滚动，查看 JSON 路径，跟踪资源趋势，筛选任务结果，实时转换文本。按 F6 可用键盘检查权限请求。
- **桌面修复。** 修复小尺寸 Wayland 屏幕上的启动问题、结束后台任务后的焦点丢失，以及输入法选词时误提交重命名的问题。

**从 Term Manager 升级** — deb 和 rpm 新增 `felmux` 命令，保留 `term-manager` 命令。原有配置、插件和 tmux 会话标识保持不变。请选择一个 Linux x86-64 安装包，使用 `SHA256SUMS` 校验。使用 AppImage 前请先安装 `tmux`。

[安装指南](https://github.com/wskgithub/term-manager/blob/v1.4.0/README.zh-CN.md#在-linux-x86-64-上安装-v140) · [使用指南](https://github.com/wskgithub/term-manager/blob/v1.4.0/docs/guide.zh-CN.md)

## 1.4.0-alpha.2 — 2026-12-27

- 命令面板输入 `?` 或 `？` 即可按中英文名称、别名或配置键定位设置。定位不会改变选项。标明默认终端、Shell 标记和 GPU 渲染的生效时间。
- 标签栏与侧栏新增标签搜索入口。支持查找已折叠的组和最近关闭的目录，重名标签显示序号和可用的目录名。
- 插件中心可筛选已启用和已停用的插件。长菜单可滚动，支持 Home 和 End。修复输入法选词时回车误提交改名的问题。
- Type `?` in the command palette to locate a setting by name, alias or key in English or Chinese. Navigation leaves values untouched. Look for timing labels on the default shell, shell markers and GPU rendering.
- Search from either tab layout, including collapsed groups and recently closed directories. Duplicate titles show a number and the folder when available.
- Filter installed plugins by enabled state. Scroll long context menus and use Home or End. Composing text no longer submits a rename.

## 1.4.0-alpha.1 — 2026-12-27

- Term Manager 更名为 Felmux。deb 和 rpm 增加 `felmux` 命令，保留 `term-manager`、原配置目录和 tmux 会话。
- 设置页增加双语搜索、终端预览和保存反馈，提供夜航与晨光两套可选配色。
- 修复小尺寸 Wayland 全屏环境下窗口装饰超出屏幕导致的启动崩溃。
- Fixed a startup crash on small fullscreen Wayland displays with client-side window decorations.
- Felmux keeps the existing package identity, settings and sessions. The deb and rpm also install the `felmux` launcher.
- Search Settings in English or Chinese, preview typography and colors, and try the optional Nightfall and Daybreak themes.

## 1.3.0 — 2026-12-28

### Keep typing while other panes stream logs

Term Manager 1.3.0 starts your first local shell while the window loads. Search, settings and graphics acceleration load when needed. Existing sessions, workspaces and plugins carry over.

- **Input and output.** Short keystrokes go to the shell sooner. A bundled Rust module decodes tmux output in batches, with automatic TypeScript fallback. You do not need to install Rust.
- **Large workspaces.** Hidden panes skip redundant redraws. To let idle tabs release their display buffers when memory runs low, select **Settings → Terminal → Only under memory pressure**. This option is off by default. Shells keep running.
- **Scrolling and focus.** Fixed the first wheel movement after leaving a full-screen app on fractional-scale displays. Keystrokes no longer reach the terminal while a dialog opens.

The release candidate completed a 24-hour test with 50 plugins installed and 10 active. See the [test guide](https://github.com/wskgithub/term-manager/blob/v1.3.0/docs/testing.md) for the workloads and measurement methods.

### 后台持续刷日志，前台照常输入

Term Manager 1.3.0 在窗口加载时就启动首个本地 Shell，按需加载搜索、设置和图形加速。升级后可继续使用已有会话、工作区和插件。

- **输入与输出。** 缩短按键等待时间，随包提供的 Rust 模块批量解码 tmux 输出。加载失败时自动切回 TypeScript，无需自行安装 Rust。
- **多标签工作区。** 隐藏窗格减少重复重绘。可在「设置 → 终端」中选择「仅在内存紧张时」，让闲置标签按需释放显示缓冲，后台进程继续运行。此选项默认关闭。
- **滚动与焦点。** 修复分数缩放下退出全屏程序后首次滚轮回看失效的问题，并避免打开对话框时按键误传到终端。

候选版已在安装 50 个插件、同时启用 10 个插件的环境下完成 24 小时连续测试。测试场景和测量方法见[测试指南](https://github.com/wskgithub/term-manager/blob/v1.3.0/docs/testing.zh-CN.md)。

## 1.3.0-rc.5 — 2026-12-27

- Avoid rebuilding software WebGL while switching tabs after reading history. Release background software contexts and resume acceleration on fresh output or full-screen use.
- 软件渲染环境中，回看后切换标签不再定时重建 WebGL。隐藏窗格释放软件图形缓冲，快速输出和全屏应用可重新触发加速。
- Paint the terminal before eager GPU initialization, load optional Unicode grapheme support when needed, and verify heartbeat coverage during long tests.
- 先绘制终端再初始化常驻加速，按需加载 Unicode 字素支持，长测增加心跳连续性检查。

## 1.3.0-rc.4 — 2026-12-27

- Fix a lost first wheel movement after leaving a full-screen program on fractional-scale displays.
- 修复分数缩放下退出全屏程序后第一次滚轮回看可能失效的问题。
- Protect terminal state across suspension, verify hardware and software graphics separately and prevent input leaking into the terminal while dialogs load.
- 补齐休眠状态保护，分别验证硬件和软件图形路径，避免对话框载入时输入传入终端。

## 1.3.0-rc.3 — 2026-12-27

- Avoid a redundant login shell, load optional dialogs on demand and compare startup latency and process memory across builds.
- 避免临时窗口重复执行登录脚本，按需加载工具对话框，新增启动耗时对照和分进程内存采样。

## 1.3.0-rc.2 — 2026-12-27

- Move scrollbar motion out of React rendering and skip redundant fits in hidden panes. Use DOM during scrollback on recognized software rasterizers.
- 滚动条移动时只更新位置，减少重绘并跳过隐藏窗格的无效尺寸计算。识别到软件渲染器时，回看历史使用 DOM。

## 1.3.0-rc.1 — 2026-12-27

- Add opt-in memory-aware suspension. Keep selections, command markers and reading positions on screen.
- 新增按内存压力休眠的选项。保留有选区、命令标记或正在回看历史的标签。

### 1.3.0 development / 开发阶段

- Open the first shell during session initialization and load search support on first use. Quiet prompts now use DOM rendering until scrollback, rapid output or a full-screen app calls for WebGL. Disable on-demand rendering under Terminal settings to keep the previous behavior.
- 启动时合并会话恢复与首个终端的创建，首次查找时再加载搜索插件。普通提示符使用轻量渲染，回看历史、快速输出或进入全屏应用时按需启用 WebGL。可在终端设置中关闭按需模式，沿用原来的加速方式。
- Fetch startup settings once and load Settings and WebGL on demand. Reuse module checks only for byte-identical built-in plugins. Large workspaces release hidden GPU buffers while retaining live shells and scrollback.
- 启动时合并读取配置，按需加载设置页与 WebGL。仅内容与构建时完全一致的内置插件复用模块检查结果。多标签工作区主动释放后台图形缓冲，保留终端进程与回滚记录。
- Batch tmux output in a bundled Rust module with automatic TypeScript fallback. Shorten interactive input batching, speed up large pastes and avoid redundant updates in hidden tabs and plugin diagnostics. Check the active transport in diagnostics.
- 随包提供 Rust 模块批量处理 tmux 输出，加载失败自动回退 TypeScript。缩短交互输入等待，加速大文本粘贴，减少隐藏标签和插件诊断的重复计算。诊断信息可查看当前传输实现。
- Route keyboard events without scanning hidden terminal cells. Send short input at the end of the current turn, skip redundant empty-selection redraws, and parse large background bursts in slices so the focused pane can respond sooner.
- 按键分发不再扫描隐藏终端的所有单元格，普通输入在当前事件结束时发出。跳过无选区时的重复重绘，后台大段输出分片解析，为当前窗格的按键回显留出时间。
- Add deterministic comparisons of both decoders and a repeatable 100-tab test with 1,000 foreground echo samples under concurrent output. Package builds now require Cargo. Installed users need no additional runtime.
- 增加双实现差异测试和可复现的百标签压测，后台并发输出时采集 1,000 次前台回显。源码打包新增 Cargo 依赖，安装包用户无需额外安装运行库。

## 1.2.0 — 2026-12-28

### Project workspaces and community plugins

Press `Ctrl+Shift+O` to save a project layout. Reuse it in another checkout with the same splits and relative directories. The copy leaves out startup commands and keeps your running shells intact.

- Try Test Explorer, Diff Viewer and Project Tasks in **Settings → Plugins → Discover**. Inspect JUnit failures, compare files or copy a task command from package.json or a Makefile.
- Review and revoke permissions by plugin or capability. Add an HTTPS catalog of your choice and load it on demand. Before installing, verify the signing key fingerprint with the publisher. Signed updates and rollbacks must use the same key.
- [Plugin authors](https://github.com/wskgithub/term-manager/blob/v1.2.0/docs/plugin-sdk.md) can test in an isolated profile, sign packages and prepare a reviewed catalog. Existing unsigned local packages remain supported.
- Global shortcuts for the palette, settings, plugins, workspaces and quitting work while a plugin input has focus.

### 项目工作区与社区插件

按 `Ctrl+Shift+O` 保存项目布局，换到另一个检出目录时可以复用分屏及相对路径。复制模板时会移除启动命令，原有终端进程继续运行。

- 在 **设置 → 插件 → 发现** 试用测试报告、差异查看器和项目任务。可以查看 JUnit 失败详情、对比文件，或从 package.json 和 Makefile 复制任务命令。
- 按插件或能力查找并撤销授权。可自行添加 HTTPS 插件目录，按需联网加载。首次安装签名包前，请向发布者核对密钥指纹。后续更新和回退均需使用同一密钥。
- [插件作者](https://github.com/wskgithub/term-manager/blob/v1.2.0/docs/plugin-sdk.zh-CN.md) 可以在独立配置中调试、签名打包并生成审核目录。原有未签名本地包仍可使用。
- 修复插件输入框获得焦点时命令面板、设置、插件、工作区和退出快捷键失效的问题。

## 1.2.0-rc.1 — 2026-12-27

- First release candidate for community plugins and project workspaces. Keep palette, settings, plugin panel, workspace and quit shortcuts active in plugin frames. Verify Linux packages one at a time to reduce temporary disk usage.
- 社区插件与项目工作区首个候选版。修复面板聚焦时命令面板、设置、插件、工作区和退出快捷键失效的问题。逐个验证 Linux 安装包，降低磁盘占用。

## 1.2.0-beta.2 — 2026-12-27

- Save whole local tabs under the active directory or copy a project template to another checkout without its startup command.
- 按当前目录保存完整的本地标签，或将项目模板复制到其他检出目录，自动移除启动命令。

## 1.2.0-beta.1 — 2026-12-27

- Add Diff Viewer and Project Tasks to the offline catalog. Both read only files selected by the user.
- 离线目录新增差异查看器和项目任务，只读取用户选择的文件。

## 1.2.0-alpha.3 — 2026-12-27

- Preview author projects in an isolated profile, inspect packages and generate review submissions and verified indexes.
- 支持临时配置调试、检查包内容、生成审核材料和校验社区索引。

## 1.2.0-alpha.2 — 2026-12-27

- Browse an HTTPS community catalog on request. Check the listing, package digest, author signature and permissions before installing.
- 按需浏览 HTTPS 社区目录，安装前核对条目、包摘要、作者签名和权限。

## 1.2.0-alpha.1 — 2026-12-27

### Review plugin access

- Search permissions in Settings → Plugins → Permissions and revoke an active grant. Session decisions stay in memory.
- Authors can sign API 2 packages. Compare the Ed25519 fingerprint with an independent source on first install. Updates and rollbacks of a signed ID require the same key. The binding survives uninstall alongside plugin data.
- Install Test Explorer from the offline Discover tab. Inspect a JUnit XML report or choose a folder and switch reports. Each picker has its own permission. Neither needs global file access.
- Existing unsigned packages remain supported. Signed packages and picker permissions require 1.2. See the [author guide](docs/plugin-sdk.md).

### 插件权限与来源

- 在「设置 → 插件 → 权限中心」搜索权限并撤销正在使用的授权。仅本次生效的决定保留在内存中。
- 作者可以为 API 2 包签名。首次安装请通过独立渠道核对 Ed25519 密钥指纹。已签名插件的更新和回退需要同一把密钥。卸载时密钥绑定随本地数据保留。
- 在「发现」离线安装测试报告插件，打开 JUnit XML 或选择目录切换报告。两项授权可单独勾选，无需全局文件读取权限。
- 原有未签名包仍可使用。签名包和文件选择接口需要 1.2，详见[开发指南](docs/plugin-sdk.zh-CN.md)。

## 1.1.0 — 2026-12-28

### Plugin Center

Press `Ctrl+Shift+P` to open any of eight built-in panels on demand. Explore Git changes, watch logs, save command snippets, inspect system resources and task results, browse files, format JSON or convert text. Try the two offline examples in **Settings → Plugins → Discover**.

- Preview a package and review its permissions. Grant selected capabilities for one session, check startup time and subscriptions, or restore the previous package while keeping local data.
- Build API 2 plugins with the [JavaScript and TypeScript guide](https://github.com/wskgithub/term-manager/blob/v1.1.0/docs/plugin-sdk.md). The app and CLI check syntax and local module references.
- **Upgrading from 1.0** requires a new permission review. Legacy scripts request full terminal access. Rename custom plugins that use a reserved built-in ID and update their `termManager.init` calls. To skip user plugins, quit the application and run `term-manager --safe-plugins`.

### 插件中心

按 `Ctrl+Shift+P` 搜索并打开八款按需加载的内置插件。可以查看 Git 改动、观察日志、保存命令片段、监控系统资源、接收任务通知、浏览文件、格式化 JSON 或转换编码。在 **设置 → 插件 → 发现** 还可试用两个离线示例。

- 安装前预览插件包，逐项检查权限，也可仅授权本次运行。查看启动耗时和订阅，更新后可恢复上一版插件包并保留本地数据。
- 参阅 [JavaScript 与 TypeScript 插件开发指南](https://github.com/wskgithub/term-manager/blob/v1.1.0/docs/plugin-sdk.zh-CN.md) 开发 API 2 插件。应用和命令行工具都会检查语法与包内模块引用。
- **从 1.0 升级**需重新确认授权。旧版脚本会请求完整终端权限。使用内置保留 ID 的自定义插件需改名并更新 `termManager.init` 参数。如需跳过用户插件，完全退出后运行 `term-manager --safe-plugins`。

## 1.1.0-rc.4 — 2026-12-27

### Plugin Center

- Eight on-demand panels include Files, Git workbench, System monitor, Task alerts, Log Lens, Command snippets, JSON Lab and Text codec. Discover two offline examples. The bundled catalog can identify updates to those examples.
- Preview packages before installing. Review permissions individually or for the current session, inspect activation time and subscriptions, and restore one previous package without reverting local data. Launch with `--safe-plugins` after quitting to skip user plugins.
- Keep the terminal usable when plugin settings are unreadable. Preserve the rollback package after failed updates and respect session-only denials made with Escape.
- Reduce stalls during highly fragmented output. Log Lens filters split control sequences, Git workbench handles rapid refreshes, JSON Lab can compact expanded results and Text codec preserves UTF-8 BOMs and new edits.
- The [API 2 author guide](docs/plugin-sdk.md) covers JavaScript and TypeScript tools. Both the application and CLI check syntax and package-local module references. Runtime errors still require testing.
- **Upgrading from 1.0** · Review permissions again. Legacy scripts request full terminal access. Keep declarative folders and rename forks using reserved built-in IDs. Update their `termManager.init` calls too.

### 插件中心

- 文件面板、Git 工作台、系统监控、任务通知、日志观察器、命令片段、JSON 工具箱、编码转换共八款官方插件按需启动。离线目录提供两个示例及版本比对。
- 安装前预览插件包，可逐项勾选权限或仅授权本次运行。查看启动耗时和订阅，更新失败时可恢复上一份包，保留本地数据。完全退出后用 `--safe-plugins` 跳过第三方插件。
- 插件配置无法读取时终端仍可使用。更新失败会保留回退包，勾选「仅本次」后按 Esc 拒绝授权也只在本次生效。
- 减少高频碎片输出引起的卡顿。日志观察器可过滤分段控制序列，Git 工作台支持连续刷新，JSON 工具箱可重新压缩格式化后的大文本，编码转换保留 UTF-8 BOM 并防止旧结果覆盖新输入。
- [API 2 开发指南](docs/plugin-sdk.zh-CN.md)涵盖 JavaScript 与 TypeScript 工具。应用和 CLI 共用脚本语法与包内模块检查。运行期行为仍需实测。
- **从 1.0 升级** · 需要重新确认授权。旧版脚本请求完整终端权限，声明式文件夹仍可使用。与内置 ID 冲突的自定义插件请改名并同步修改 `termManager.init` 参数。

## 1.0.0 — 2026-12-26

### Term Manager 1.0 for Linux

Run an editor, tests and logs side by side. Move a busy tab to the background, close the window and reconnect to the same processes on the same machine.

- **Organize projects.** Save workspaces with tab groups, pinned tabs, split panes and local directories. Restore a selection or repair missing paths before opening terminals.
- **Find output.** Search across terminals and parked tabs, pause scrolling, copy command output or export a text log. Command history is opt-in.
- **Keep your tools.** Use system OpenSSH, launch installed AI CLIs from a project directory and browse files in the bundled panel. Switch between English and Simplified Chinese without restarting.
- **Terminal behavior.** This release improves keyboard and mouse handling, large pastes, Unicode input, reconnects and output processing under load.

**Install or upgrade** · Choose one x86-64 asset below. Download `SHA256SUMS` to the same directory and run `sha256sum --check --ignore-missing SHA256SUMS`. Check for `OK` beside your file. Choose deb for Debian or Ubuntu, rpm for Fedora, or AppImage with tmux installed separately. [Installation commands](https://github.com/wskgithub/term-manager/blob/v1.0.0/README.md) · [User guide](https://github.com/wskgithub/term-manager/blob/v1.0.0/docs/guide.md)

Finish or move important jobs to the background and quit the old app before upgrading. A saved layout starts new shells. Live tasks require a running host and tmux session. On Wayland, primary selection paste depends on compositor support. Use `Ctrl+Shift+V` for the standard clipboard.

### Term Manager 1.0 正式版

在同一个窗口里写代码、跑测试、看日志。把忙碌的标签移到后台，关闭窗口，下次在同一台机器上接回原来的进程。

- **按项目组织终端。** 工作区保存标签分组、固定标签、分屏和本地目录。恢复时可以选择部分窗格，或先修正失效路径。
- **快速定位输出。** 跨标签和后台终端搜索，暂停滚动、复制命令输出或导出文本日志。跨终端命令历史需要手动开启。
- **沿用常用工具。** 使用系统 OpenSSH，从项目目录启动已安装的 AI 命令行工具，在内置面板浏览文件。简体中文和英文界面即时切换。
- **终端交互。** 改进组合键、鼠标操作、大段粘贴、中文输入、断线重连和高负载下的输出处理。

**安装与升级** · 从下方选择一个 x86-64 安装包，将 `SHA256SUMS` 放在同一目录，运行 `sha256sum --check --ignore-missing SHA256SUMS` 并确认对应文件校验通过。Debian 和 Ubuntu 选 deb，Fedora 选 rpm，AppImage 需要单独安装 tmux。[安装命令](https://github.com/wskgithub/term-manager/blob/v1.0.0/README.zh-CN.md) · [使用指南](https://github.com/wskgithub/term-manager/blob/v1.0.0/docs/guide.zh-CN.md)

升级前，请先完成重要任务或将其移到后台，再退出旧版应用。工作区布局会新建终端，保留进程需要主机和 tmux 会话持续运行。Wayland 主选区粘贴取决于合成器支持，可用 `Ctrl+Shift+V` 粘贴普通剪贴板内容。

## 1.0.0-rc.7 — 2026-12-26

- Switch between English, Simplified Chinese and the system language in Settings → Appearance. Terminal jobs, shell locales and the Files panel stay intact.
- Localize menus, task notifications, permission prompts, shortcuts, recovery and the About screen. Adapt settings to narrow windows.
- Plugins can use `tm.ui.language()` and subscribe to `language-changed`.

- 在设置 → 外观中选择简体中文、英文或跟随系统。切换时保留终端任务、Shell 语言环境和文件面板状态。
- 补齐菜单、任务通知、权限提示、快捷键、恢复中心和关于页翻译，优化窄窗口下的设置布局。
- 插件可以调用 `tm.ui.language()` 获取界面语言并订阅 `language-changed`。

## 1.0.0-rc.6 — 2026-12-26

- Show the main window on the first Wayland launch even when the compositor waits for the window to appear before drawing its first frame.
- Keep plugin switches in sync during saves. If a write fails, preserve the previous settings and allow a retry.
- Fix OSC 52 clipboard writes at exactly 1 MiB and reduce the time spent decoding large copies. Keep the byte limit and ignore clipboard read requests.
- Verify each background terminal's output count and row order under load. Stream the clipboard test data and wait for the terminal to process it.
- 修复部分 Wayland 环境下首次启动只创建终端、没有显示窗口的问题。
- 修复插件开关快速操作时状态不同步的问题。保存失败会保留原配置，并提示重试。
- 修复 OSC 52 恰好复制 1 MiB 时被误拒的问题，加快大段文本解码。超出上限的写入和读取请求仍会被忽略。
- 压力测试逐窗格核对后台输出的行数与顺序。剪贴板回归改用管道生成载荷，等终端处理完成后再检查结果。

## 1.0.0-rc.5 — 2026-12-26

- Give the launcher, app window and settings a shared cat-shaped terminal mark. Add a rooftop night scene and a small surprise under Settings → About Term Manager.
- Make settings navigation keyboard accessible. Check narrow windows, reduced motion, terminal focus and the icons shipped in each Linux package.
- 桌面启动器、应用窗口和设置页启用猫耳终端图标。「设置 → 关于 Term Manager」新增像素夜景和一个小彩蛋。
- 设置导航支持键盘操作。新增窄窗口、减少动态效果、终端焦点恢复和 Linux 安装包图标校验。

## 1.0.0-rc.4 — 2026-12-26

- Fix fragmented tmux titles, stale bytes after screen replay, and missing early output when many panes start. Cancel queued input on read-only and background transitions. Preserve negotiated key releases when a modifier is released first.
- Keep workspace groups together on retry and command history in execution order. Search wrapped lines up to the documented limit, including partially retained scrollback. Speed up command searches and fragmented reads. Send long pastes in escaped blocks to reduce tmux parsing time.
- 修复 tmux 标题分片、回放残留字节和多窗格启动时首段输出丢失的问题。切换只读或后台时撤销待发送输入，修复先松开修饰键时丢失的按键释放事件。
- 工作区重试保留原分组，命令历史按执行顺序去重。全局搜索覆盖窄窗格长行和回滚区顶部残行，加快命令定位、分片读取和大段粘贴的编码与传输。

## 1.0.0-rc.3 — 2026-12-26

- Isolate tmux mode tracking and test fragmented keyboard and shell sequences. Keep pane reading and workspace snapshots in separate hooks, and split plugin handling, styles and E2E suites by feature.
- Check React effects, types, formatting, terminal modes and dependencies in CI. Make tab menu failures fail the stress test. Update Electron to 44.13.3, Vite to 7.3.8 and electron-builder to 26.18.0.
- 独立解析 tmux 终端模式，补齐分片键盘协商和 Shell 标记回归。拆分窗格阅读、工作区快照、插件协议、样式和端到端测试。
- 持续集成增加 React 副作用检查、类型检查、增量格式检查、终端模式测试及依赖审计。标签菜单操作失败时压力测试会报告失败。升级 Electron、Vite 和 electron-builder。

## 1.0.0-rc.2 — 2026-12-26

- Separate quality, X11 terminal and packaging jobs. Check all three Linux packages after extraction and generate SHA-256 checksums. Validate tags and reuse the tested packages for releases.
- Add bilingual installation and contribution guides, move detailed references to docs and make build mirrors optional.
- 分开检查代码质量、X11 终端与打包流程。逐个解包验证三种 Linux 安装包，生成 SHA-256 校验文件。发布时核对标签并复用已验证的产物。
- 补齐双语安装、贡献指南与专题文档，支持按需指定构建镜像。

## 1.0.0-rc.1 — 2026-12-26

- Separate screen replay from tmux transport. Reset queued output on renderer loss. Extend regression coverage across session phases, OpenSSH, X11 input, snapshots and sustained load.
- 独立处理屏幕回放，界面进程退出时清理待发送数据。扩充多阶段会话、OpenSSH、X11 输入、快照和持续负载验证。

## Earlier development milestones / 早期开发里程碑

### English

- **0.12.0** Manage SSH hosts and aliases, configure keepalives, and reconnect manually in a new tab.
- **0.11.0** Preview and selectively restore layouts, retain multiple automatic snapshots, retry partial restores and recover live tasks after renderer failure.
- **0.10.0** Add idle tab sleep, per-pane resource monitoring, weighted scrollback and paced background output.
- **0.9.0** Add read-only panes, paused following, command output copy, text export, Ctrl+wheel font sizing, optional tab previews, layout undo and shortcut exchange.
- **0.8.1** Preserve negotiated keyboard modes and per-pane profiles on moves. Balance adjacent panes on separator double-click.
- **0.8.0** Coalesce hidden terminal output, share Git lookups, limit window scrollback and show background resource usage. Add session recovery, periodic workspace snapshots, JSON layout exchange and per-tab retries. Keep the final output of short-lived plugin commands.
- **0.7.0** Tab search and recent directories, live pane transfers, pane titles and layout controls, filtered history, opt-in retention and favorite templates.
- **0.6.0** Kitty keyboard negotiation, temporary shortcut passthrough, per-profile bindings, optional Unicode 15 graphemes, Zsh and Fish shell integration and real TUI checks.
- **0.5.1** Protect running shell builtins, allow history at a prompt with background jobs, reveal active tabs and cache idle Git queries.
- **0.5.0** adds opt-in command history across terminals, local favorites, project
  filtering and single-pane insertion without a newline. Swap panes by dragging or
  using shortcuts, choose a layout and configure directory, Git and task indicators.
  Process polling skips layouts and paths. WebGL now prioritizes up to six panes.
- **0.4.1** preserves live sessions across failed tmux reconnects and supports
  manual retry. Workspace restores check directories and profiles up front.
  Search results are paginated by pane, parked terminals track OSC 133 commands,
  and paste previews show the complete text and recipients.
- **0.4.0** adds busy pane and exit prompts, tmux client reconnection, guarded
  multiline and broadcast pastes, editable shortcuts and Unicode 11 cell widths.
- Global search, workspace templates, OSC 133 task status, command jumps and
  optional Bash integration are available. Diagnostics export omits terminal text.
- Consecutive tmux output events are coalesced. Split panes refit on layout changes under Wayland.

- **Files panel (bundled official plugin)**: a yazi-style file panel on the right side
  (Ctrl+Shift+G / tab-bar folder button / palette). Shipped as the first bundled official
  plugin — same plugin system, same permission gates, disableable like any plugin, and a
  same-id folder in the user plugins directory replaces it. Features: virtual-scrolling
  browse with vim keys and dotfile toggle, sort switching (`,n`/`,m`/`,s` by
  name/mtime/size, `,d` toggles directories-first — directories count as size 0 so the
  dirent block size never drowns small files), type-to-filter fuzzy matching, previews
  (text/images/directories/binary detection), terminal integration (yank quoted paths,
  cd, new-tab-here, optional follow-terminal), bulk selection (Space marks, `v`/`V`
  visual range, Ctrl+A select-all) with a file clipboard (`Y` copy / `X` cut / `p`
  paste skipping existing targets / `P` overwrite paste), bookmarks (`m`+char / `'`+char),
  navigation history (`H`/`L`), goto (`:`) and a recursive fuzzy find (`s`, depth-capped
  results view), plus reversible file operations (create, rename, trash-only delete with
  confirmation). Under the hood the plugin system gained three general capabilities: a
  visible panel host for `panel` plugins (the sandboxed iframe mounts into a resizable
  right-side panel instead of the headless container, CSS-only open/close keeps the
  plugin realm alive), a `fs` permission vocabulary with a main-process-gated RPC
  (list/stat/readText/readBase64/write/mkdir/rename/trash/copy/move/find; scope-based
  grants, absolute-path/size/concurrency defenses, deletion goes to the system trash
  only — `copy`/`move` refuse to overwrite unless asked, `move` only unlinks its source
  inside its own cross-device fallback, `find` is depth/count-capped), and
  `terminals.cwd` + `ui.colors` APIs. Covered by the new `--e2e-files` suite (25
  assertions: builtin loading, permission dialog + persistence, panel toggling,
  frame-internal navigation/filter/preview via WebFrameMain, real-pane yank/cd/new-tab
  including `c` falling back to the browsed directory when the cursor sits on a file
  or an empty directory, create/rename/trash verified on disk, bulk select/visual/ctrl-A,
  copy/paste and cut/move verified on disk, goto, sort toggles, bookmarks + history,
  recursive find, gate denial/guard/new-op defenses/disabled paths, and a
  layout-geometry check that keeps list rows truly spread). First real-usage feedback fixes folded in: list rows
  are actually positioned (they previously all stacked at the top of the viewport —
  invisible to state-snapshot assertions), the empty-directory overlay no longer shows
  unconditionally (`display:flex` was overriding the `hidden` attribute; filter
  misses now say 无匹配), the preview pane carries a visible 「预览」 label, caps its
  height, hides entirely when there is nothing to preview, and folds to a single
  title row on click (persisted), and the keybinding hint bar wraps instead of
  clipping on narrow panels.

- **UI polish pass**: three related refinements. (1) The command palette
  (Ctrl+Shift+P) no longer appears to slide in from the right: its centering used
  `left:50% + translateX(-50%)`, but the pop-in keyframes take over `transform`
  entirely, so the centering offset was dropped during the animation and the panel
  jumped back to center afterwards — it now centers via `margin-inline:auto` on a
  fixed-width box, leaving `transform` free for the animation. (2) The Settings
  page is restyled: grouped cards with accent-marked section titles, a two-column
  row grid (setting name + description on the left, control on the right, notes
  aligned under the control column), an iconed navigation rail, and modern
  controls — custom select chevrons, slide switches, a unified stepper. (3) Shared
  UI language across surfaces: one radius scale (floating panels/cards 10px,
  controls 8px, compact bar widgets 6px), an accent-derived focus ring for all
  inputs and buttons, and a single neutral/primary/danger button style shared by
  the AI-Agent, plugins, and permission-prompt areas. Switches keep the native
  checkbox underneath (`data-setting` unchanged), so keyboard behavior and e2e
  contracts are untouched.
- **Background terminals** let you move a busy tab and its splits to tmux when
  closing the tab or window. Idle tabs close immediately. Restore or end jobs from
  the new-tab menu. Moving jobs to the background on exit prompts once on the
  next launch. `Ctrl+Shift+Q` closes only foreground terminals.
- **Scrollback** is configurable from 100 to 1,000,000 lines (default 2,000).
  Rapid alternate-screen switches now preserve both bottom following and the
  position of readers browsing earlier output.
- **Codex CLI** now receives mouse wheel events for scrolling through replies,
  including after a tab returns from the background. The Up and Down keys still
  navigate prompt history. Mouse reports stay in the originating pane during
  group broadcast.
- **Terminal input** keeps Alt shortcuts in the terminal, preserves Ctrl+J and
  Ctrl+/ and avoids duplicate device replies. Shift+Insert pastes the Linux
  primary selection. Applications using mouse tracking now receive legacy mouse
  reports and can handle middle and right clicks without unintended paste or menus.
- **Display** defaults to 256 colors and advertises true color in new panes.
  Restoring a full-screen program also restores the underlying shell screen,
  cursor visibility and application cursor keys.
- **Fix**: launching from the file manager right-click menu (`--open-dir` / the agent
  submenu) while a kept session exists no longer hangs on a permanently blank tab.
  Two defects combined: the renderer skipped session restore whenever an external
  directory request existed, and the `new-window` for that request raced the attach
  flow — it landed in the throwaway session the attach cleanup then killed
  (`%unlinked-window-close` was ignored, so the renderer never learned its window
  died). Restore now happens first, and backend `create()` waits for the attach to
  finish; unlinked-window-close is handled like window-close as a safety net.
- **Fix**: with `TMUX_TMPDIR` set, the backend looked for sockets in
  `$TMUX_TMPDIR/<name>` while tmux actually uses `$TMUX_TMPDIR/tmux-<uid>/<name>`,
  so attach fell back to a fresh server. Both the sweeper and the attach check now
  use the correct directory.
- **AI Agent launching (auto-discovery)**: right-click any terminal pane and the new
  "Launch AI Agent" submenu lists AI Agent CLIs discovered on the machine (Claude Code,
  Codex, OpenCode, CodeBuddy, Gemini CLI, Qwen Code, Aider, Crush, iFlow CLI); clicking
  one opens a new tab running that agent in the pane's current working directory.
  Discovery probes `$PATH` plus common global bin dirs on every menu open and launches
  via the resolved absolute path, so entries are always actually launchable. The
  Nautilus "Open in Term Manager" entry becomes a parent item with the same agent
  submenu (launching via `--open-dir` + `--agent`); a new Settings → AI Agent page adds
  visibility toggles and custom agent entries (charset-whitelisted commands, no shell
  metacharacters). If an agent cannot be resolved at click time, the directory opens as
  a plain terminal tab with a desktop notification instead of silently doing nothing.
- **Fix**: pressing Enter in an inline rename box (tab title / group name in the tab
  bar or the sidebar tree, font-size stepper in settings) now commits directly
  instead of routing through `blur()`. The old path silently no-op'ed when the
  input had lost focus (autoFocus failure or focus stolen by the terminal), which
  could leave the editor stuck open and the rename never committed.
- **Clickable links**: URLs printed by programs are detected and become clickable
  (hover underline, click opens in the system browser), as are explicit OSC 8
  hyperlinks from modern CLIs. Opening goes through the main process with the same
  http/https-only whitelist as `window.open`; `file://` and other schemes are refused
  (non-http OSC 8 links are filtered out by the terminal core before activation).
- **OSC 52 clipboard**: terminal programs can write the system clipboard — the main
  path for copying from ssh remotes (remote `vim` / `tmux copy-mode` yanks land in the
  local clipboard, no X forwarding). Works with zero tmux configuration; payloads are
  decode-capped at 1 MB per write, the read direction (`?` query) is never answered,
  and a settings toggle (Terminal page, on by default) disables the pathway.
- **Fix: CJK punctuation from the input method** (，。、 etc.) was mangled or dropped —
  on Linux/fcitx it arrived in the terminal as its raw ASCII key (`.` `,` `\`).
  Root cause: xterm.js 5.5 sends printable characters straight from `keydown` and
  calls `preventDefault`, but an IME's committed character travels in the events
  *after* keydown (keypress with the converted charCode for single punctuation,
  keydown(Process/229)+input(insertText) for whole-word commits), so the early send
  emitted the raw key and cut off both delivery paths. The renderer now yields
  unmodified printable keydowns to xterm's later keypress / 229-diff channels;
  English typing, word commits, Ctrl/Alt combos, and named keys are unaffected, and
  a long-standing duplicate-send on synthesized keyDown+char input was fixed by the
  same change. Regression coverage lives in the new `--e2e-ime` suite (7 assertions:
  punctuation round-trip, no raw-key leak, insertText commit, single-send English,
  Ctrl combo passthrough).
- **Drag-and-drop file paths**: dropping files from the file manager onto a terminal
  inserts their absolute paths at the cursor as quoted arguments (GNOME Terminal
  behavior): each path is single-quoted POSIX-style with embedded quotes escaped
  (`'\''`), multiple files joined with spaces. The insert rides the terminal's paste
  path, so under bracketed paste it lands on the command line without executing and
  broadcast groups receive it like typed input; only file drops are claimed, the
  tab/sidebar drag reorder is untouched. Paths resolve via `webUtils.getPathForFile`
  in the preload (the only legal channel since Electron 32 removed `File.path`).
  Covered by the new `--e2e-drop` suite (7 assertions) — real OS drags cannot be
  synthesized (XTest stops at dragover, CDP has no drop gesture), so the suite
  dispatches DragEvents carrying synthetic Files with the File→path bridge
  pre-seeded, while drop handling, quoting, paste delivery and focus are the real
  chain.

### 中文

- **0.12.0** 管理 SSH 主机与别名，支持保活和在新标签中手动重连。
- **0.11.0** 新增布局预览、按窗格恢复、多版本自动快照、部分恢复重试和界面崩溃后的任务接管。
- **0.10.0** 新增空闲标签休眠、窗格资源监视器、按权重分配回滚行数和后台输出节流。
- **0.9.0** 支持窗格只读、暂停跟随、复制上条命令输出、导出日志、Ctrl 加滚轮调字号、可选标签预览、布局撤销和快捷键方案导入导出。
- **0.8.1** 修复移动窗格后键盘协议与终端配置丢失、混合 Shell 工作区恢复异常和双击分隔线影响其他区域的问题。
- **0.8.0** 合并隐藏终端输出，共享 Git 查询，支持窗口回滚总行数与后台资源查看。新增恢复中心、定时快照、JSON 布局导入导出和失败标签单独重试。修复部分插件短命令丢失末尾输出的问题。
- **0.7.0** 新增标签搜索和最近关闭目录、分屏拆出合并与布局调整、窗格命名、历史过滤与可选保留期限、分组收藏及命令模板。
- **0.6.0** 支持 Kitty 键盘协商、临时快捷键透传、按配置编辑快捷键、可选 Unicode 15 组合字符、Zsh 与 Fish 命令标记，增加真实 TUI 回归。
- **0.5.1** 保护运行中的 Shell 内建命令，区分后台作业和可输入提示符。标签栏自动跟随焦点并支持滚轮，减少空闲 Git 查询。
- **0.5.0** 新增跨终端命令历史，默认关闭。支持项目筛选和本机收藏，选中时只填入当前窗格，不附加回车。
  支持拖动或快捷键交换分屏、平铺和均分，可分别显示当前目录、Git 分支和任务状态。
  进程轮询省去布局与路径，WebGL 按窗格分配，最多启用六个。
- **0.4.1** 在 tmux 重连失败后保留原会话，支持手动和延迟重试。工作区恢复前检查目录及终端配置。
  全局搜索按窗格分页，后台终端继续跟踪 OSC 133 命令，长文本粘贴可预览全文及接收目标。
- **0.4.0** 增加忙碌分屏和退出确认、tmux 控制连接重连、多行与广播粘贴预览、可配置快捷键和 Unicode 11 字符宽度。
- 新增全局搜索、工作区模板、OSC 133 任务状态、命令跳转、可选 Bash 集成和不含终端正文的诊断导出。
- 合并相邻的 tmux 输出事件，Wayland 分屏布局变化后主动校准行列数。

- **文件面板（官方内置插件）**：窗口右侧的 yazi 式文件面板（Ctrl+Shift+G /
  标签栏文件夹按钮 / 命令面板三入口）。以第一个官方内置插件交付——与社区插件同一
  套系统与权限门控、可同样禁用，用户插件目录放同 id 文件夹即整体替换。功能：虚拟
  滚动浏览（vim 键位、隐藏文件切换）、排序切换（`,n`/`,m`/`,s` 名称/时间/大小、
  `,d` 目录优先开关——大小排序时目录按 0 计，dirent 块大小不会淹没小文件）、直接
  打字模糊过滤、预览（文本/图片/目录/二进制识别）、终端联动（贴引用路径、cd、此处
  开新标签、可选跟随终端）、批量选择（Space 勾选、`v`/`V` 可视区间、Ctrl+A 全选）
  与文件剪贴板（`Y` 复制 / `X` 剪切 / `p` 粘贴跳过已存在 / `P` 覆盖粘贴）、书签
  （`m`+字符 / `'`+字符）、导航历史（`H`/`L`）、`:` 直达路径、`s` 递归模糊找文件
  （限深结果视图），以及可逆文件操作（新建、改名、仅回收站的删除带确认）。底层
  插件系统新增三项通用能力：`panel` 插件的可见面板宿主（沙箱帧挂进可拖宽的右侧
  面板而非无头容器，开合纯 CSS 保 realm 不销毁）、`fs` 权限词汇与主进程门控 RPC
  （list/stat/readText/readBase64/write/mkdir/rename/trash/copy/move/find；按档位
  授权、绝对路径/大小/并发防御、删除只走系统回收站——copy/move 默认拒绝覆盖、
  move 仅在自身跨盘回退内部删源、find 有深度与数量上限）、`terminals.cwd` 与
  `ui.colors` API。新增 `--e2e-files` 套件 25 断言（内置加载、权限弹窗与落盘、面板
  开合、经 WebFrameMain 的帧内导航/过滤/预览、真实 pane 的贴路径/cd/新标签（含
  光标在文件或空目录上时 c 兜底 cd 到当前浏览目录）、新建/改名/删除落盘核验、批量
  选择/可视/全选、复制粘贴与剪切移动落盘核验、直达路径、排序切换、书签与历史、
  递归查找、gate 未授权/防御/新原语防御/禁用路径、行布局几何）。并入首批真实使用反馈修复：列表行此前从未写入定位（绝对定位无 top，全部
  叠在视口顶端——状态快照断言照不见的纯视觉缺陷）；「空目录」遮罩因
  `display:flex` 压过 `hidden` 属性而常显（过滤零命中现显示「无匹配」）；预览区
  增加可见的「预览」标签、限高、无内容时整块隐藏、点标题折叠（持久化）；底部
  键位提示栏窄面板改为换行不再截断。

- **UI 打磨**：三处关联优化。其一，命令面板（Ctrl+Shift+P）不再「从右侧飞到
  中间」：此前居中用 `left:50% + translateX(-50%)`，而 pop-in 动画的 keyframes
  会整体接管 `transform`，动画期间居中位移被丢弃、动画结束才跳回中间；改为
  定宽盒 `margin-inline:auto` 居中，transform 让给动画，弹出即在中位。其二，
  设置页重排：分组卡片 + 标题左侧 accent 短竖条、两栏行栅格（左列名称/说明、
  右列控件，补充说明与控件列对齐）、带图标的导航列，控件升级为自绘箭头下拉、
  滑块开关、统一形态步进器。其三，全应用统一视觉语言：圆角三级刻度（浮层/卡片
  10、控件 8、紧凑件 6）、随 accent 派生的输入/按钮焦点环、AI-Agent/插件/权限
  弹窗共用一套中性/primary/danger 按钮语言。开关底层仍是原生 checkbox
  （`data-setting` 不变），键盘行为与 e2e 契约不受影响。
- **后台终端**支持在关闭标签或窗口时，把运行中的任务连同分屏移到后台，空闲标签直接关闭。
  新建标签菜单可恢复或结束后台终端。退出时选择移到后台，下次启动会询问一次是否恢复。
  `Ctrl+Shift+Q` 只关闭前台终端。
- **回滚行数**可设为 100 到 1,000,000 行，默认 2,000 行。修复了快速切换备用屏幕时
  视口跳到顶部或被新输出拉回底部的问题。
- **Codex CLI** 全屏模式下可用滚轮上下浏览回复，从后台恢复标签后仍然有效。
  上下方向键照常切换提示词历史。开启组内广播时，鼠标事件只发给所在窗格。
- **终端输入**修复 Alt 组合键唤起菜单、Ctrl+J 被转成回车、Ctrl+/ 无法撤销和设备查询重复应答。
  Shift+Insert 粘贴 Linux 主选区。支持传统鼠标协议，程序接管鼠标时，中键不会误粘贴，
  右键不会弹出终端菜单。
- **终端显示**新窗格默认支持 256 色并声明真彩色。恢复全屏程序时一并还原普通屏幕、
  光标显隐和应用方向键模式。
- **修复**：存在在保会话时从文件管理器右键（`--open-dir` / agent 子菜单）冷启动，
  不再卡在永久空白的标签页。此前两个缺陷叠加：渲染层只要有外部目录请求就整体
  跳过会话恢复；且该请求触发的 `new-window` 与附着流程竞态——建进了附着清场时
  会连带杀掉的副产品 session（`%unlinked-window-close` 无人处理，渲染层永远
  不知道自己的窗口已死）。现在恢复先行、后端 `create()` 等附着完成后再执行，
  unlinked-window-close 也按 window-close 同语义兜底处理。
- **修复**：设置 `TMUX_TMPDIR` 时后端在 `$TMUX_TMPDIR/<name>` 找 socket，而 tmux
  实际落在 `$TMUX_TMPDIR/tmux-<uid>/<name>`，导致附着误判 socket 不存在而回落
  全新启动。sweep 与附着检查均已改为正确目录。
- **AI Agent 启动（自发现）**：任意终端 pane 右键新增「启动 AI Agent」子菜单，列出
  本机自动发现的 AI Agent CLI（Claude Code、Codex、OpenCode、CodeBuddy、Gemini CLI、
  Qwen Code、Aider、Crush、iFlow CLI），点击即在该 pane 的当前工作目录开新标签启动。
  探测在每次打开菜单时重跑（`$PATH` + 常见全局 bin 目录），启动用解析出的绝对路径，
  「看得到即起得来」。Nautilus 的「在 Term Manager 中打开」改为带同一 agent 子菜单的
  父项（经 `--open-dir` + `--agent` 拉起）；设置页新增「AI Agent」页：内置条目可见性
  勾选 + 自定义 agent（命令字符集白名单、禁 shell 元字符）。点击时命令已不可解析的，
  该目录改开普通终端标签并发系统通知，不会无声无效。
- **修复**：内联改名框（标签栏/侧栏树的标签标题与组名、设置页字号步进器）
  按 Enter 改为直接提交，不再借道 `blur()`。旧实现下输入框一旦失焦
  （autoFocus 失效或焦点被终端夺走），Enter 的 `blur()` 静默无事件，编辑态
  会卡住、改名永不提交。
- **可点击链接**：程序输出的 URL 自动检测为可点击链接（悬停下划线，点击交给
  系统浏览器打开），显式 OSC 8 超链接同样支持。打开走主进程、与 `window.open`
  同一条仅限 http/https 的白名单；`file://` 等其他协议拒绝（非 http 的 OSC 8
  链接在终端内核层即被过滤）。
- **OSC 52 剪贴板**：终端里的程序可写系统剪贴板——ssh 远程复制的主通路
  （远端 `vim` / `tmux copy-mode` 的复制直接落到本地剪贴板，无需 X 转发）。
  零 tmux 配置；单次写入解码上限 1MB，读方向（`?` 查询）一律不响应，设置页
  （终端页，默认开）可整体关闭。
- **修复：输入法的中文标点**（，。、等）打不进去——Linux/fcitx 下打出来的是
  原始英文键（`.` `,` `\`），或干脆丢失。根因：xterm.js 5.5 在 keydown 阶段
  就把可打印字符发给 PTY 并 `preventDefault`，而 IME 提交的字符走在 keydown
  之后的通路里（单字符标点=keypress 携带转换后的 charCode；整词提交=
  keydown(Process/229)+input(insertText)），抢发不但把原键发进 shell，还把
  这两条通路整个掐断。修复：渲染层让无修饰可打印键离开 keydown 通道，字符
  统一经 xterm 的 keypress / 229 差量通路发送；英文输入、词组提交、Ctrl/Alt
  组合、命名键（Enter/Tab/方向）不受影响，同一改动还顺带修掉了合成输入
  （keyDown+char）双份发送的老问题。回归落在新增 `--e2e-ime` 套件
  （7 断言：标点原样到达、原键不泄漏、insertText 提交、英文单份、Ctrl 组合
  透传）。
- **拖拽文件填路径**：从文件管理器把文件拖进终端，绝对路径以带引用的参数
  插入光标处（GNOME Terminal 同款行为）：每个路径按 POSIX 风格单引号包裹、
  内嵌单引号转义（`'\''`），多文件空格连接。插入走终端粘贴通路，bracketed
  paste 下落到命令行不执行、广播组像普通输入一样送达；仅认领文件拖放，标签/
  侧栏的拖拽重排不受影响。路径解析经 preload 的 `webUtils.getPathForFile`
  （Electron 32 移除 `File.path` 后的唯一合法通道）。回归落在新增
  `--e2e-drop` 套件（7 断言）——真实 OS 拖拽无法合成（XTest 只到 dragover、
  CDP 无 drop 手势），套件派发携带合成 File 的 DragEvent 并按序预置
  File→路径桥接结果，drop 处理、转义、粘贴送达与焦点全走真实链路。

## 0.3.0 — 2026-09-17

### English

- **Pane zoom** (`Ctrl+Shift+Enter`): temporarily maximize the active pane to fill its
  tab (tmux `resize-pane -Z`); the same shortcut restores the exact previous layout.
  Hidden panes stay alive with their buffers; zoom state lives in the tmux server, so
  it survives session keep-and-restore. Navigating away, splitting or closing the
  zoomed pane zooms out automatically (tmux semantics); a small corner badge reminds
  you that you are zoomed and how to leave (the focus outline would be hidden by the
  full-bleed terminal). Also in the terminal
  context menu and the command palette. Covered by the new `--e2e-zoom` suite
  (11 assertions: toggle paths, full-tab geometry, input delivery and focus
  retention, tab-switch round-trip, exact restore, auto-unzoom on navigation,
  close-while-zoomed, single-pane guard) plus a zoom step and restore assertion in
  the session two-phase suite.
- **Split panes**: `Ctrl+Shift+D` / `Ctrl+Shift+E` split the active pane side by side /
  stacked (iTerm convention, nests freely); the new pane runs the tab's profile,
  inherits the source pane's working directory and takes focus. `Ctrl+Alt+Arrow keys`
  (or a click) move focus between panes, the focused pane is outlined, separators are
  drag-resizable, and `Ctrl+Shift+W` degrades gracefully (close pane when several
  remain — even on pinned tabs — close the tab for the last one). The tmux server is
  the single source of truth for layout: the renderer only reports the window size,
  pane rectangles arrive via `%layout-change` reconciled through `list-panes`, which
  doubles as pane-death detection on tmux 3.2a (no pane-died notification there).
  Splits survive session keep-and-restore, layout included. Covered by the new
  `--e2e-splits` suite (22 assertions) and three new session-phase2 assertions.
- **Terminal buffer search** (`Ctrl+Shift+F`): a find bar for the active terminal's
  buffer, scrollback included. All matches are highlighted (decoration layer) with an
  `i/n` counter; `Enter` / `Shift+Enter` jump between matches, `Esc` closes and returns
  focus to the terminal. Case-sensitive, whole-word and regex toggles; re-runs on the
  new terminal when switching tabs while open; remembers the last query. The shortcut
  deliberately avoids `Ctrl+F` so the readline forward-char binding keeps reaching the
  shell. Covered end-to-end by the new `--e2e-search` suite (23 assertions, including
  both shortcut paths, scrollback jumps and the focus hand-back).
- **Plugin management UI** (Settings → *Plugins*): every installed plugin appears as a
  card (name, version, declarative / code-level type) with an **enable toggle** —
  disabling immediately removes all of its contributions (profiles, commands, themes)
  and destroys its sandbox frame; the state persists across restarts
  (`plugin-state.json`). Code-level plugins that declared network permissions list each
  origin with its granted state, plus a **re-ask** button that clears the stored
  decision and re-shows the approval dialog (the frame is torn down first, so the CSP
  of the rebuilt frame always matches the new decision). The plugins directory path is
  shown with an open-directory button. `--e2e-code-plugins` grew six management
  assertions (24 total) covering cards, disable/enable round-trips, declarative
  contribution removal and CSP tightening after re-ask.

### 中文

- **窗格放大**（`Ctrl+Shift+Enter`）：把活跃 pane 临时放大铺满整个标签（tmux
  `resize-pane -Z`），再按一次还原到放大前的精确布局。被遮住的 pane 保持存活、
  缓冲不丢；放大态存于 tmux server，随会话保持与恢复存活。导航离开、分屏、
  关闭被放大的 pane 都会自动退出放大（tmux 语义）；角落的轻量徽标提示「已
  放大」与退出方式（满铺终端会盖住 pane 边框，边框做不了提示）。终端右键菜
  单与命令面板同入口。新增 `--e2e-zoom` 套件覆盖（11 条断言：toggle 通路、满
  铺几何、输入落点
  与焦点保持、切标签往返、精确还原、导航自动退出放大、放大态关 pane、单 pane
  守卫），另会话双相套件加放大步骤与恢复断言。
- **分屏**：`Ctrl+Shift+D` / `Ctrl+Shift+E` 向右 / 向下分屏（iTerm 惯例，可任意
  嵌套）；新 pane 跑标签的 profile、继承源 pane 工作目录并获得焦点。`Ctrl+Alt+
  方向键`（或点击）在 pane 间移动焦点，焦点 pane 带描边，分隔条可拖拽调比例，
  `Ctrl+Shift+W` 优雅降级（多 pane 关 pane——固定标签也允许，最后一个恢复关
  标签）。布局唯一权威是 tmux server：渲染层只上报 window 尺寸，pane 矩形经
  `%layout-change` + `list-panes` 对账回推，这同时是 tmux 3.2a 上 pane 死亡的
  检测通路（该版本无 pane 死亡通知）。分屏随会话保持与恢复存活（含布局）。
  新增 `--e2e-splits` 套件（22 断言）与会话 phase2 三条新断言覆盖。
- **终端缓冲区搜索**（`Ctrl+Shift+F`）：针对当前终端缓冲区的查找框，**含滚动回溯**。
  全部匹配高亮（装饰层）并显示 `i/n` 计数；`Enter` / `Shift+Enter` 在匹配间跳转，
  `Esc` 关闭并归还终端焦点。支持区分大小写、全字与正则三个开关；开框状态下切标签
  即在新终端重跑；记住上次查询词。快捷键刻意避开 `Ctrl+F`，readline 的前移字符
  绑定原样直达 shell。新增 `--e2e-search` 套件端到端覆盖（23 条断言：双快捷键通路、
  回溯跳转与焦点归还等）。
- **插件管理 UI**（设置 → 插件）：每个已装插件一张卡片（名称、版本、声明式/代码级
  类型）带**启用开关**——禁用即时移除其全部贡献（profile、命令、主题）并销毁沙箱帧，
  状态跨重启保留（`plugin-state.json`）。声明了网络权限的代码级插件逐条列出 origin
  与授权状态，并有**重新询问**按钮：清除已存决策、先拆帧再重弹批准框（重建帧的 CSP
  恒与新决策一致）。插件目录路径旁有「打开目录」按钮。`--e2e-code-plugins` 新增六条
  管理断言（共 24 条），覆盖卡片、禁用/启用往返、声明式贡献移除与重问后的 CSP 收紧。

## 0.2.0 — 2026-09-17

### English

- **Code-level plugins upgraded to the Tier 2 isolated host**: every code plugin now
  runs in its own sandboxed iframe (a unique `tmplug://` origin per plugin). The browser
  sandbox keeps plugins away from the UI DOM and `window.api` — the `termManager` API
  (over a postMessage RPC bridge) becomes the entire capability surface.
- **Declared network permissions**: manifests may declare a `permissions.connect`
  origin allow-list; the first load shows an approval dialog (allow / deny, Esc = deny).
  Approved origins enter the plugin frame CSP's `connect-src`; changing the declared
  list re-prompts. The per-plugin CSP starts at zero network.
- **Plugins truly unload**: deleting the plugin folder destroys the sandbox frame and
  all registrations (previously resident JS required a restart).
- API semantic change: value-returning methods (`registerCommand` / `registerTheme` /
  `tabs.list` / `tabs.active`) resolve Promises under the isolated host; plugins get
  localStorage on their own origin (no longer shared with the app).
- **New package formats**: one `npm run dist` now produces **AppImage** (portable,
  no install; bring your own tmux) and **rpm** (Fedora / RHEL family, Requires includes
  tmux) alongside the deb; CI builds all three and attaches them as artifacts.

### 中文

- **代码级插件升级为 Tier 2 隔离宿主**：每个代码插件运行在独立的沙箱 iframe 里
  （`tmplug://` 每插件独立 origin），浏览器沙箱保证插件碰不到界面 DOM 与
  `window.api`——`termManager` API（postMessage RPC 桥）成为全部能力面。
- **声明式网络权限**：manifest `permissions.connect` 声明 origin 白名单，首次加载
  弹批准框（允许/拒绝，Esc=拒绝）；批准后进插件帧 CSP 的 `connect-src`，改声明
  列表会重新询问。默认逐插件 CSP 零网络。
- **插件真正可卸载**：删除插件文件夹即销毁沙箱帧与全部注册物（此前驻留 JS 须重启）。
- API 语义变化：带返回值的方法（`registerCommand` / `registerTheme` /
  `tabs.list` / `tabs.active`）在隔离宿主下返回 Promise；插件获得自己 origin 的
  localStorage（不再与应用共享）。
- **新增打包格式**：一次 `npm run dist` 产出 **AppImage**（免安装便携版，tmux 自备）与
  **rpm**（Fedora / RHEL 系，Requires 含 tmux），与 deb 并列；CI 构建三格式并作为
  artifact 附带。

## 0.1.0 — 2026-09-17

First public release. / 首个公开发布的版本。

### English

**Terminals & tabs**

- Multiple tabs: click to switch, drag-and-drop reordering, double-click rename
  (title-override semantics), close with grayed-out process tracking.
- Pinned tabs and colored tab groups (rename, per-group color, collapse/expand);
  a group-sidebar tree view as a vertical alternative to the tab bar.
- Per-group broadcast input: type into every terminal of a group at once
  (settings toggle, works at tab granularity).
- Session persistence built on a tmux Control Mode backend: closing the window
  keeps sessions alive; relaunching re-attaches and restores tabs.
- Profile system: the `+` menu lists locally available shells (bash / zsh /
  fish / pwsh / Docker shell), extensible with any command via `profiles.json`.

**Appearance**

- Dark / light / follow-system themes, with the native titlebar following in
  real time.
- Custom themes as data files: UI colors and 22 terminal colors, partial
  declarations inherit from the built-in theme of the same side.
- Settings page: font picker (monospace fonts enumerated via fontconfig), font
  size, theme controls.
- GPU rendering via xterm addon-webgl by default, automatic DOM-renderer
  fallback on failure.

**Extensibility**

- Command palette (`Ctrl+Shift+P`): fuzzy search over tabs, profiles and
  commands.
- Declarative plugins: drop a `manifest.json` into the plugins directory to
  contribute profiles, palette commands and theme packs — no code required.
- Code-level plugin API (Tier 1): a plugin `entry` module loaded via the
  `tmplug://` protocol with the `termManager` API (commands, dynamic themes,
  events, tabs, terminal read/write, status-bar items). A strict CSP
  (`connect-src 'none'` in production) technically enforces the zero-network
  principle for both the app and plugins.

**Packaging & desktop integration**

- deb packaging: desktop entry, icons and dependency metadata included.
- Nautilus context-menu integration: "Open in Term Manager" plus single-instance
  window reuse.

**Engineering**

- CI (typecheck + smoke) on every push and PR; E2E suites covering input
  focus, tabs, settings, themes, plugins and code-level plugins; deep security
  audits with all dependency advisories resolved.

### 中文

**终端与标签**

- 多标签：点击切换、拖拽排序、双击重命名（标题覆盖语义）、关闭时进程灰显跟踪。
- 固定标签与彩色标签分组（重命名、组色、折叠/展开）；分组侧栏树视图作为标签栏的
  纵向替代。
- 分组广播输入：一次输入同时打进组内所有终端（设置页开关，标签粒度）。
- 基于 tmux Control Mode 后端的会话持久化：关窗不杀会话，重新启动自动附着并恢复
  标签。
- Profile 体系：`+` 菜单列出本机可用的 shell（bash / zsh / fish / pwsh /
  Docker shell），经 `profiles.json` 可扩展为任意命令。

**外观**

- 深色 / 浅色 / 跟随系统三态主题，原生标题栏实时跟随。
- 自定义主题即数据文件：UI 颜色 + 22 个终端配色，部分声明自动继承同侧内建主题。
- 设置页：字体选择（fontconfig 枚举等宽字体）、字号、主题控制。
- 默认启用 xterm addon-webgl 的 GPU 渲染，失败时自动回退 DOM 渲染器。

**扩展性**

- 命令面板（`Ctrl+Shift+P`）：标签、profile 与命令的模糊搜索执行。
- 声明式插件：向插件目录放入 `manifest.json` 即可贡献 profile、面板命令与主题包，
  无需写代码。
- 代码级插件 API（Tier 1）：插件 `entry` 模块经 `tmplug://` 协议加载，获得
  `termManager` API（命令、动态主题、事件、标签、终端读写、状态栏项）；生产环境
  严格 CSP（`connect-src 'none'`）把零网络原则升级为对应用与插件的技术强制。

**打包与桌面集成**

- deb 打包：含 desktop entry、图标与依赖元数据。
- Nautilus 右键菜单集成：「在 Term Manager 中打开」+ 单实例窗口复用。

**工程**

- 每次 push / PR 跑 CI（typecheck + smoke）；E2E 套件覆盖输入焦点、标签、设置、
  主题、插件与代码级插件；深度安全审计，依赖通告全部清零。

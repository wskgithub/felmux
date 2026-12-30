# Roadmap / 路线图

## 1.5.0 · Project structure and compatibility / 代码结构与兼容性

[Release notes and packages / 更新说明与安装包](https://github.com/wskgithub/felmux/releases/tag/v1.5.0) · [Health, backup and safe start](docs/guide.md#health-backup-and-safe-start) · [运行健康、备份与安全启动](docs/guide.zh-CN.md#运行健康备份与安全启动)

| Stage / 阶段 | Scope / 范围 |
| --- | --- |
| Alpha 1 | Type coverage for tests, dependency checks and baseline measurements / 测试类型覆盖、依赖检查与性能基线 |
| Alpha 2 | Separate tests, tools, examples and the offline catalog / 分离测试、工具、示例与离线目录 |
| Alpha 3 | Shared contracts, defaults, validators and SDK compatibility / 拆分共享契约、默认值和校验，保持 SDK 兼容 |
| Alpha 4 | Main lifecycle and IPC handlers by domain / 主进程生命周期与分领域 IPC |
| Alpha 5 | Renderer features and settings sections / 界面功能模块与设置分区 |
| Alpha 6 | Tab and pane state, tmux input and output / 标签和窗格状态、tmux 输入与输出 |
| RC 1 | Desktop regression, upgrade, package, performance and soak checks / 桌面回归、升级、打包、性能与长测 |
| RC 2 | Agent draft protection, stale tabs, event pairing and reproducible plugin builds / 编辑保护、失效标签、事件配对和可复现插件构建 |
| RC 3 | System health, portable preferences, recovery points and one-time safe start / 运行健康、配置迁移、恢复点和一次性安全启动 |
| RC 4 | Terminal resize checks, workspace focus and package transfer verification / 终端缩放回归、工作区焦点与安装包传输校验 |

## 1.4.0 · Felmux user experience / Felmux 用户体验专项

[Release notes and packages / 更新说明与安装包](https://github.com/wskgithub/felmux/releases/tag/v1.4.0) · [Design brief and acceptance criteria / 设计与验收](docs/ux-1.4.md) · [Offline settings prototype / 离线设置原型](docs/prototypes/settings-1.4.html)

Term Manager is now Felmux. Preview local files from terminal output, search settings in two languages and try all eight updated panels. Existing profiles, plugins and tmux sessions carry over.

Term Manager 更名为 Felmux。点击终端输出中的本地文件即可预览，设置支持双语搜索，八个内置面板都已更新。原有配置、插件和 tmux 会话继续可用。

| Stage / 阶段 | Outcome / 用户能完成的事 |
| --- | --- |
| Alpha 1 | Preview themes and typography with a consistent set of controls / 在统一的控件中调整并预览配色与字体 |
| Alpha 2 | Jump to settings, find grouped tabs and filter plugins by state / 快速定位设置、查找分组标签、按启用状态筛选插件 |
| Beta | Refine split panes, long paths, background tasks and plugin permissions / 完善分屏、长路径、后台任务与插件授权交互 |
| RC | Verify accessibility, localization, upgrade paths and performance / 验证无障碍、中英文、旧配置升级和性能 |

## 1.3.0 · Terminal performance / 终端性能

[Release notes and packages / 更新说明与安装包](https://github.com/wskgithub/felmux/releases/tag/v1.3.0)

| Candidate | Scope / 范围 |
| --- | --- |
| RC1 | Memory-aware suspension, selection and marker protection / 按内存压力休眠，保护选区和命令标记 |
| RC2 | Scrollbar and software rendering improvements / 滚动条和软件渲染优化 |
| RC3 | Login script isolation, deferred dialogs and performance comparisons / 避免重复执行登录脚本，延迟加载对话框，增加性能对照 |
| RC4 | Hardware rendering checks, input and recovery regressions / 硬件渲染验证、输入与恢复回归 |
| RC5 | Tab switching after scrollback, memory, first input and 24-hour soak checks / 回看后标签切换、内存、首次输入与 24 小时长测验证 |

- Native output batches with a TypeScript fallback, shorter input waits and fewer hidden layout updates.
- Rust 批量处理输出，保留 TypeScript 回退，缩短按键等待并减少隐藏布局更新。
- [Reproduce the measurements](docs/testing.md) · [性能对照方法](docs/testing.zh-CN.md)

## 1.2.0 · Community plugins and project workflows / 社区插件与项目工作流

[Release notes and packages / 更新说明与安装包](https://github.com/wskgithub/felmux/releases/tag/v1.2.0)

| Stage / 阶段 | Scope / 范围 |
| --- | --- |
| Alpha 1 | Signed local packages, permission review, read-only pickers and Test Explorer / 本地签名包、权限中心、只读文件与目录选择、测试报告插件 |
| Alpha 2 | Reviewed community index, opt-in browsing and verified downloads / 社区索引审核、按需联网浏览与下载校验 |
| Alpha 3 | Author tooling, local debugging and publishing templates / 开发工具、调试与发布模板 |
| Beta 1 | Diff Viewer and Project Tasks / 差异查看器与项目任务 |
| Beta 2 | Project workspaces / 项目工作区 |
| RC1 | Plugin keyboard focus, terminal regression and package verification / 插件快捷键、终端回归与安装包验证 |

Alpha 1 works offline. A signature shows continuity of the signing key. Check its fingerprint with the publisher before trusting a new plugin. Alpha 2 adds user-selected HTTPS catalogs. Key rotation is future work.

Alpha 1 离线运行。签名用于核对密钥是否一致，首次信任前请向发布者确认指纹。Alpha 2 支持手动指定 HTTPS 目录。密钥轮换仍在规划中。

## 1.1.0 · Plugin Center / 插件中心

[Release notes and packages / 更新说明与安装包](https://github.com/wskgithub/felmux/releases/tag/v1.1.0)

| Milestone | Scope / 范围 |
| --- | --- |
| RC1 | Module checks, previous package restore, permissions and safe mode / 模块校验、回退、权限与安全模式 |
| RC2 | TypeScript tooling and plugin APIs / TypeScript 工具与插件接口 |
| RC3 | Eight panels, offline catalog, runtime diagnostics / 八个面板、离线目录与运行诊断 |
| RC4 | Upgrade recovery, multi-plugin tests and soak harness / 升级恢复、多插件测试与长时间运行验证 |

- Offline distribution and review, on-demand official panels, terminal capabilities and lifecycle diagnostics.
- 支持离线分发和安装预览、按需加载的官方面板、终端权限与运行状态诊断。
- [Author guide](docs/plugin-sdk.md) · [作者指南](docs/plugin-sdk.zh-CN.md)

## 1.0.0

[Release notes and packages](https://github.com/wskgithub/felmux/releases/tag/v1.0.0) · [使用指南](docs/guide.zh-CN.md) · [User guide](docs/guide.md)

## Maintenance priorities / 维护重点

- Investigate reproducible reports of lost input, session recovery failures, crashes and incorrect plugin permissions first.
- Expand desktop coverage for X11 and Wayland, especially the primary selection, IMEs, font fallback and display scaling.
- Keep the English and Simplified Chinese interface, keyboard reference and installation guides in sync.

优先处理可复现的输入丢失、会话恢复失败、崩溃及插件权限问题。继续扩大 X11 和 Wayland 的实机验证范围，重点关注主选区、输入法、字体回退和缩放。同步维护中英文界面、快捷键和安装指南。

## 1.0 release history / 候选版本回顾

| Milestone | Scope / 范围 | Verification / 验证 |
| --- | --- | --- |
| RC1 | Session reliability / 会话可靠性 | Replay, reconnect, SSH, snapshots and X11 input / 回放、重连、SSH、快照及 X11 输入 |
| RC2 | Distribution and onboarding / 分发与新用户指引 | Ubuntu CI, checksums and extracted deb, rpm and AppImage tests / Ubuntu 持续集成、校验和及三种格式解包验证 |
| RC3 | Maintainability / 可维护性 | Focused modules, unit tests, static checks and dependency review / 模块拆分、单元测试、静态检查与依赖审查 |
| RC4 | Bug fixes and performance / 缺陷修复与性能 | Fragmented I/O, raw PTY input, workspace retries, scrollback search and load tests / 分片收发、原始终端输入、工作区重试、回滚搜索与压力测试 |
| RC5 | Visual identity / 品牌设计 | Launcher icons, About screen, keyboard access and reduced motion / 桌面图标、关于页、键盘操作与减少动态效果 |
| RC6 | Final regression and performance / 发布前回归与性能 | Clipboard limits, output integrity under load and active session upgrades / 剪贴板边界、负载下的输出完整性与跨版本会话恢复 |
| RC7 | Localization / 界面多语言 | English and Simplified Chinese, live switching, plugin state and narrow windows / 中英文切换、插件状态和窄窗布局 |

See [changes](CHANGELOG.md) and [test instructions](docs/testing.md). 已完成的工作见[更新日志](CHANGELOG.md)，验证方法见[测试指南](docs/testing.zh-CN.md)。

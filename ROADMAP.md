# Roadmap / 路线图

## 1.1.0 · Plugin Center / 插件中心

[Release notes and packages / 更新说明与安装包](https://github.com/wskgithub/term-manager/releases/tag/v1.1.0)

| Milestone | Scope / 范围 |
| --- | --- |
| RC1 | Module checks, previous package restore, permissions and safe mode / 模块校验、回退、权限与安全模式 |
| RC2 | TypeScript tooling and plugin APIs / TypeScript 工具与插件接口 |
| RC3 | Eight panels, offline catalog, runtime diagnostics / 八个面板、离线目录与运行诊断 |
| RC4 | Upgrade recovery, multi-plugin tests and soak harness / 升级恢复、多插件测试与长时间运行验证 |

The offline catalog tracks bundled examples. Publisher signatures, remote update delivery and directory-scoped file permissions remain future work.

离线索引跟踪随应用分发的示例。发布者签名、远程更新分发、按目录限制文件授权仍待后续开发。


- Offline distribution and review, on-demand official panels, terminal capabilities and lifecycle diagnostics.
- 支持离线分发和安装预览、按需加载的官方面板、终端权限与运行状态诊断。
- [Author guide](docs/plugin-sdk.md) · [作者指南](docs/plugin-sdk.zh-CN.md)

## 1.0.0

[Release notes and packages](https://github.com/wskgithub/term-manager/releases/tag/v1.0.0) · [使用指南](docs/guide.zh-CN.md) · [User guide](docs/guide.md)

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

# Roadmap / 路线图

## 1.0 release candidates / 候选版本

| Milestone | Scope / 范围 | Verification / 验证 |
| --- | --- | --- |
| RC1 | Session reliability / 会话可靠性 | Replay, reconnect, SSH, snapshots and X11 input / 回放、重连、SSH、快照及 X11 输入 |
| RC2 | Distribution and onboarding / 分发与新用户指引 | Ubuntu CI, checksums and extracted deb, rpm and AppImage tests / Ubuntu 持续集成、校验和及三种格式解包验证 |
| RC3 | Maintainability / 可维护性 | Focused modules, unit tests, static checks and dependency review / 模块拆分、单元测试、静态检查与依赖审查 |
| RC4 | Bug fixes and performance / 缺陷修复与性能 | Fragmented I/O, raw PTY input, workspace retries, scrollback search and load tests / 分片收发、原始终端输入、工作区重试、回滚搜索与压力测试 |
| RC5 | Visual identity / 品牌设计 | Launcher icons, About screen, keyboard access and reduced motion / 桌面图标、关于页、键盘操作与减少动态效果 |
| RC6 | Final regression and performance / 发布前回归与性能 | Clipboard limits, output integrity under load and active session upgrades / 剪贴板边界、负载下的输出完整性与跨版本会话恢复 |
| RC7 | Localization / 界面多语言 | English and Simplified Chinese, live switching, plugin state and narrow windows / 中英文切换、插件状态和窄窗布局 |

## Before 1.0 / 正式版前

- Verify upgrades with active sessions on real desktop installations. Test both X11 and Wayland, including clipboard, fonts, IME and scaling.
- Review outstanding reports of lost input, session loss, crashes and plugin permission issues. Document remaining limitations before tagging.

在真实桌面安装环境中验证保留会话的升级流程，覆盖 X11 和 Wayland 下的剪贴板、字体、输入法和缩放。
发布前复核输入丢失、会话丢失、崩溃及插件权限问题，并记录已知限制。

See [changes](CHANGELOG.md) and [test instructions](docs/testing.md). 已完成的工作见[更新日志](CHANGELOG.md)，验证方法见[测试指南](docs/testing.zh-CN.md)。

<h1><img src="build/mark.svg" width="56" height="56" align="center" alt=""> Term Manager</h1>

[![CI](https://github.com/wskgithub/term-manager/actions/workflows/ci.yml/badge.svg)](https://github.com/wskgithub/term-manager/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/wskgithub/term-manager)](https://github.com/wskgithub/term-manager/releases)

**简体中文** | [English](README.md)

Term Manager 是面向 Linux 桌面的终端管理器。你可以把项目 Shell、SSH 连接和长时间运行的任务放在同一个窗口里，分屏查看编辑器和编译输出。关窗后，编译任务可以留在 tmux 中继续运行，下次打开时再接回。

![多标签与不同 Shell 配置](docs/screenshots/main-dark.png)

按 `Ctrl+,` 打开**设置 → 外观 → 界面语言**，可以选择简体中文、English 或跟随系统。切换时终端和任务继续运行。

## 在 Linux x86-64 上安装

从 [Releases](https://github.com/wskgithub/term-manager/releases) 选择一种格式，下载到空目录。本文介绍当前分支的功能，已发布安装包的功能以对应版本说明为准。

如果该版本提供校验文件，把它下载到同一目录，运行 `sha256sum --check --ignore-missing SHA256SUMS*`。确认所选安装包显示 `OK` 后再安装。

| 系统 | 在下载目录执行 |
| --- | --- |
| Debian / Ubuntu | `sudo apt install ./term-manager_*_amd64.deb` |
| Fedora | `sudo dnf install ./term-manager-*.x86_64.rpm` |
| AppImage | 先安装 `tmux`，再运行 `chmod +x term-manager-*.AppImage && ./term-manager-*.AppImage` |

安装 deb 或 rpm 后，从应用菜单打开 **Term Manager**，也可以运行 `term-manager`。系统没有 FUSE 时可尝试 `./term-manager-*.AppImage --appimage-extract-and-run`。如果系统限制 Chromium 沙箱启动，建议使用 deb 或 rpm。

## 第一次使用

1. 在终端进入项目目录，按 **Ctrl+Shift+D** 向右分屏。
2. 在一个窗格运行 `sleep 120 && echo done`，按 **Ctrl+Alt+方向键** 切到另一个窗格继续工作。
3. 任务运行时关闭窗口。保持默认的会话保留设置，选择将任务转到后台。在同一台机器上重新打开应用，按提示恢复会话。
4. 按 **Ctrl+Shift+O** 保存并复用工作区布局。布局记录窗格的排列方式。进程能继续运行的前提是主机和对应的 tmux 会话仍在运行。

## 常用操作

| 操作 | 默认快捷键 |
| --- | --- |
| 新建标签 / 关闭当前窗格或标签 | Ctrl+Shift+T / Ctrl+Shift+W |
| 复制选区 / 粘贴 | Ctrl+Shift+C / Ctrl+Shift+V |
| 当前终端搜索 / 全局搜索 | Ctrl+Shift+F / Ctrl+Shift+H |
| 打开命令面板 | Ctrl+Shift+P |
| 程序接管鼠标时选择文本 | 按住 Shift 拖动 |

[使用指南](docs/guide.zh-CN.md) 介绍了 SSH 配置、标签分组、搜索、Shell 集成和剪贴板控制。跨终端命令历史需要手动开启。请留意插件申请的权限，分享诊断信息前先检查终端内容并脱敏。

## 源码运行与参与开发

在 Linux 上准备好 Node.js 22.13+、npm 和 tmux 后，在仓库目录执行以下命令。

```sh
npm ci
npm run dev
```

- [贡献指南](CONTRIBUTING.zh-CN.md) · [架构与打包](docs/development.zh-CN.md) · [回归测试](docs/testing.zh-CN.md)
- [主题与插件](docs/customization.zh-CN.md) · [插件 API 与示例](docs/plugins.zh-CN.md)
- [更新日志](CHANGELOG.md) · [路线图](ROADMAP.md) · [安全报告](SECURITY.md)

应用和内置插件采用 [MIT 许可](LICENSE)，社区插件保留各自的许可证。

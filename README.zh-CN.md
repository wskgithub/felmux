<h1><img src="build/mark.svg" width="64" height="64" align="middle" alt=""> Felmux</h1>

[![CI](https://github.com/wskgithub/felmux/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/wskgithub/felmux/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/wskgithub/felmux)](https://github.com/wskgithub/felmux/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[English](README.md) · **简体中文**　|　[下载公开版](https://github.com/wskgithub/felmux/releases/latest) · [使用指南](docs/guide.zh-CN.md) · [更新日志](CHANGELOG.md)

**关掉窗口，编译继续。**

Felmux 是为 Linux 开发者打造的终端工作区。左边写代码，右上角跑测试，右下角看日志。
本地 Shell、SSH 连接和 AI 编程工具都可以放在同一个窗口里。临时离开时，把正在运行的标签移到后台，
回到同一台机器上重新打开应用，就能接回 tmux 中仍在运行的进程。

![Felmux 三窗格实拍，左侧 Vim 编辑代码，右上运行 Python 测试，右下查看示例项目的提交统计](docs/screenshots/workspace.zh-CN.png)

## 一个项目，一个工作区

- **下次打开，少做重复操作。** 按项目分组标签、命名窗格并保存布局。下次可以只恢复需要的窗格，或直接接回后台任务。
- **忘了报错出现在哪个标签？** 按 `Ctrl+Shift+H` 搜索多个终端的输出、命令和目录。暂停自动滚动后，可以慢慢读错误堆栈，程序仍在运行。
- **双手留在键盘上。** 放大窗格、拆成独立标签，或把快捷键交给终端程序处理。记不住快捷键时，按 `Ctrl+Shift+P` 搜索操作。
- **从当前目录继续。** 浏览和预览文件、粘贴带引号的路径，或就地启动已安装的 AI 命令行工具。SSH 连接沿用系统 OpenSSH 配置。

## 1.5.0 · 换电脑时带走熟悉的设置

按 `Ctrl+,` 打开 **关于 Felmux**，导出配色、快捷键和终端偏好。在新电脑上先预览差异，再确认导入。SSH 连接、历史命令和插件授权留在原机。

遇到问题时，可以查看终端连接和插件状态，恢复导入前的设置，或让下次启动暂时跳过第三方插件和 GPU 加速。[了解备份与安全启动](docs/guide.zh-CN.md#运行健康备份与安全启动) · [查看全部更新](https://github.com/wskgithub/felmux/releases/tag/v1.5.0)

## 1.4.0 · Term Manager 更名为 Felmux

点击终端输出中的本地文件路径，右侧**文件面板**就会打开预览。你可以边看命令输出，边查看图表、阅读 Markdown、格式化 JSON 或预览静态 HTML 报告。如果终端程序接管了鼠标，按住 `Shift` 再单击。

按 `Ctrl+Shift+P`，输入 `?休眠` 或 `?idle`，回车定位到空闲标签休眠，按 `Tab` 再修改。按 `Ctrl+Shift+A` 可按组名或目录找回标签，即使组已折叠也能找到。

在设置里试试夜航和晨光两套配色，或打开[新版插件中心](docs/screenshots/felmux-plugins.zh-CN.png)，体验更新后的八个内置面板。

![Felmux 的夜航配色与实时终端预览](docs/screenshots/felmux-nightfall.zh-CN.png)

**从 Term Manager 升级？** deb 和 rpm 同时提供 `felmux` 和 `term-manager` 两个命令。原有配置、插件和 tmux 会话标识保持不变。详见[版本说明](https://github.com/wskgithub/felmux/releases/tag/v1.4.0)和[设置指南](docs/guide.zh-CN.md#设置)。

## 1.3.0 · 多个终端一起忙，前台照常输入

在「设置 → 终端」里选择「仅在内存紧张时」，让闲置标签释放显示缓冲，保留正在运行的进程。默认关闭。

后台跑测试、刷日志时，前台按键使用更短的合并窗口。大批量 tmux 输出由随包提供的 Rust 模块处理，隐藏标签减少界面更新，切回时沿用现有终端。无需安装 Rust，也无需迁移会话和插件。

在诊断信息中查看实际使用的 `transport`。遇到兼容性问题时，完全退出应用后用 `TERM_MANAGER_CORE=typescript term-manager` 启动即可切换实现。[复现性能对照测试](docs/testing.zh-CN.md)。

## 从代码差异到失败用例

**换一个仓库，沿用熟悉的终端布局。** 按 `Ctrl+Shift+O`，填入名称后点「仅保存当前项目」。选中模板后使用「复制到其他项目」，保留分屏和相对子目录，启动命令会被移除。原有工作区和进程保持不变。

在「发现」里试试[差异查看器](examples/diff-viewer/)和[项目任务](examples/project-tasks/)。前者并排标注两个文本的行号，后者能从 package.json 或 Makefile 找到常用命令，点击选中后按 `Ctrl+C` 复制。两个面板都只请求单文件选择权限。

在 **设置 → 插件 → 发现** 安装[测试报告](examples/test-explorer/)。打开单份 JUnit XML，或选择报告目录后切换文件。筛选失败用例，点开查看错误详情。单文件和目录权限可以分别勾选。

**权限中心** 支持按插件或权限搜索、筛选本次授权、直接撤销访问。更新预览会列出权限变化，已签名包还会显示密钥指纹。[了解如何签名](docs/plugin-sdk.zh-CN.md)。

团队可以[搭建自己的 HTTPS 插件目录](docs/plugin-sdk.zh-CN.md)，把地址填入「发现」页。目录按需加载，下载预览时校验签名与摘要，安装仍需本人确认。默认不配置公共在线源。

## 插件中心

按 `Ctrl+Shift+P` 搜索插件名称，即可打开对应面板。八个官方插件按需加载。

| 插件 | 可以试试 |
| --- | --- |
| 文件面板 | 点击终端文件链接直达预览，跟随当前目录，缩放图片，预览静态 HTML 和 Markdown，格式化 JSON，将带引号的路径插入命令行 |
| 命令片段 | 把常用命令分类、置顶，搜索后一键复制或插入，由你决定何时回车 |
| 日志观察器 | 高亮错误与关键词，暂停滚动并逐行定位，离开面板自动停止 |
| JSON 工具箱 | 展开树形视图、复制键路径、定位语法错误，保留大整数和重复键 |
| Git 工作台 | 查看分支与最近 12 次提交，阅读彩色差异，从改动清单直达文件预览 |
| 系统监控 | 查看 CPU、内存和根分区使用趋势及高占用提示，隐藏时暂停采样 |
| 任务通知 | 按耗时提醒，在时间线上筛选最近 30 个成功或失败的任务，需要 OSC 133 |
| 编码转换 | 输入即转换，在两栏间交换 UTF-8 Base64 或 URL 编解码结果 |

在 **设置 → 插件 → 发现** 离线试装专注计时器或文本统计。按需勾选权限，用运行诊断查看耗时和订阅。更新出问题时可以预览并恢复上一版。
想分享自己的工具？从[插件开发快速入门](docs/plugin-sdk.zh-CN.md)开始。

## 在 Linux x86-64 上安装 v1.5.0

在空目录中下载一个安装包和 [SHA256SUMS](https://github.com/wskgithub/felmux/releases/download/v1.5.0/SHA256SUMS)，运行
`sha256sum --check --ignore-missing SHA256SUMS`，确认对应安装包显示 `OK` 或「成功」。

| 下载 | 安装或运行 |
| --- | --- |
| [Debian / Ubuntu（deb）](https://github.com/wskgithub/felmux/releases/download/v1.5.0/felmux_1.5.0_amd64.deb) | `sudo apt install ./felmux_1.5.0_amd64.deb` |
| [Fedora（rpm）](https://github.com/wskgithub/felmux/releases/download/v1.5.0/felmux-1.5.0.x86_64.rpm) | `sudo dnf install ./felmux-1.5.0.x86_64.rpm` |
| [AppImage](https://github.com/wskgithub/felmux/releases/download/v1.5.0/Felmux-1.5.0.AppImage) | 先安装 `tmux`，再运行 `chmod +x Felmux-1.5.0.AppImage && ./Felmux-1.5.0.AppImage` |

安装 v1.5.0 的 deb 或 rpm 后，从应用菜单打开 **Felmux**，也可以运行 `felmux`。
系统没有 FUSE 时可尝试 `./Felmux-1.5.0.AppImage --appimage-extract-and-run`。
如果系统限制 Chromium 沙箱启动，建议使用 deb 或 rpm。

按 `Ctrl+,` 打开**设置 → 外观 → 界面语言**，可选择简体中文、English 或跟随系统。
内置文件面板首次加载时会申请文件访问权限。拒绝授权后仍可使用终端，之后可在**设置 → 插件**中重新选择。

## 试试关窗后接回任务

1. 在 Shell 中进入项目目录，按 `Ctrl+Shift+D` 向右分屏。
2. 在一个窗格运行 `sleep 120 && echo done`，按 `Ctrl+Alt+Left` 切回左侧窗格继续工作。
3. 趁命令还在运行时关闭窗口。保持默认的会话设置，选择**移到后台**。
4. 重新打开应用，选择**恢复**。计时结束时，原来的 Shell 会输出 `done`。

**保存布局和保留进程是两件事。** 工作区布局用来新建终端。接回原进程需要主机和对应的 tmux 会话持续运行。
重启主机会结束本地任务，SSH 连接还取决于网络和远端主机状态。

## 常用操作

| 操作 | 默认快捷键 |
| --- | --- |
| 新建标签 / 关闭窗格或标签 | `Ctrl+Shift+T` / `Ctrl+Shift+W` |
| 向右 / 向下分屏 | `Ctrl+Shift+D` / `Ctrl+Shift+E` |
| 放大或还原窗格 | `Ctrl+Shift+Enter` |
| 复制 / 粘贴 | `Ctrl+Shift+C` / `Ctrl+Shift+V` |
| 当前终端搜索 / 全局搜索 | `Ctrl+Shift+F` / `Ctrl+Shift+H` |
| 文件面板 / 工作区 | `Ctrl+Shift+G` / `Ctrl+Shift+O` |
| 程序接管鼠标时选择文本 | 按住 `Shift` 拖动 |

跨终端命令历史需要手动开启。分享日志和截图前，请先检查并移除敏感信息。
更多快捷键、Shell 集成和剪贴板设置见[使用指南](docs/guide.zh-CN.md)。

## 源码运行与参与开发

在 Linux 上准备好 Node.js 22.13+、npm 和 tmux 后，在仓库目录执行以下命令。

```sh
npm ci
npm run dev
```

- [贡献指南](CONTRIBUTING.zh-CN.md) · [架构与打包](docs/development.zh-CN.md) · [回归测试](docs/testing.zh-CN.md)
- [主题与插件](docs/customization.zh-CN.md) · [插件 API 与示例](docs/plugins.zh-CN.md)
- [更新日志](CHANGELOG.md) · [路线图](ROADMAP.md) · [安全报告](SECURITY.md)

如果 Felmux 帮你省下了时间，欢迎点个 Star，或[分享使用场景、反馈问题](https://github.com/wskgithub/felmux/issues/new/choose)。
应用和内置插件采用 [MIT 许可](LICENSE)，社区插件保留各自的许可证。

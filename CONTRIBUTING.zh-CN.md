# 贡献指南

[English](CONTRIBUTING.md) · 欢迎通过 Issue 和 Pull Request 参与开发。

## 分享插件

先按[开发指南](docs/plugin-sdk.zh-CN.md)创建、校验和打包插件。独立维护的插件可以使用[分享模板](.github/ISSUE_TEMPLATE/share_plugin.md)介绍源码、许可、权限和试用方式。请在发布前用干净的用户目录验证安装、升级、拒绝授权和卸载。

## 开发环境

| 依赖 | 说明 |
|---|---|
| Linux（X11 桌面） | GUI 开发与 e2e 可使用真实桌面或 Xvfb |
| Node.js 22.13+ | 与 CI 一致 |
| Python 3 | 启动与内存对照测试 |
| Rust 1.75+、Cargo 和系统链接器 | 编译原生模块及打包时需要。使用 `npm run test:native` 检查双实现 |
| tmux | 后端为 tmux Control Mode，必需 |
| fontconfig | 设置页用 `fc-list` 枚举等宽字体 |

```bash
git clone https://github.com/wskgithub/term-manager.git
cd term-manager
npm ci
```

> 国内网络如遇 Electron 二进制下载失败，可设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`；
> 打包工具默认从上游下载，也可在运行 `npm run dist` 前自行设置 `ELECTRON_BUILDER_BINARIES_MIRROR`。

## 常用命令

```bash
npm run dev        # 开发模式（热更新）
npm run check      # 类型、ESLint、增量格式检查、单元与核心测试、文档检查
npm run test:unit  # 独立运行终端协议及多语言测试
npm run audit:deps # 审计完整依赖树，遇到高危及以上级别报错
npm run build      # 构建到 out/
npm run smoke      # 无窗口冒烟：真实 shell 回显往返验证后端链路
npm run dist       # 构建 deb / AppImage / rpm 三格式安装包
npm run dist:dir   # 只产出 dist/linux-unpacked/（快速检查分发物内容）
```

E2E（需要显示环境，详见[回归测试](docs/testing.zh-CN.md)）：

```bash
npx electron out/main/index.js --e2e-input  --e2e-quit --no-sandbox   # 输入焦点回归
npx electron out/main/index.js --e2e-tabs=20 --e2e-quit --no-sandbox  # 标签/性能/截图
```

## 验证门槛

改动类型决定最低验证集，全部通过才算完成：

| 改动类型 | 必须通过 |
|---|---|
| 任何 TS/TSX 改动 | `npm run check` 全部通过；`npm run smoke` 出现 `SMOKE_OK` |
| 输入/焦点/快捷键相关 | 追加 `--e2e-input` 全部断言通过 |
| 标签栏/菜单/分组相关 | 追加 `--e2e-tabs`（含 `--e2e-settings` / `--e2e-tab-menu`）通过 |
| 打包/分发路径 | `npm run dist:dir` 后检查产物：e2e 代码必须被剔除（`TERM_MGR_E2E=0` 前置，产物内 grep 不到 e2e 痕迹） |

CI 在 PR、主分支和 `validation/**` 分支上执行静态检查、两套 Ubuntu 终端回归与安装包验证。另可手动触发。详细命令和依赖见[英文指南](CONTRIBUTING.md)。

## 提交规范

提交信息格式：`<区域>: 中文摘要 — 详细说明`。

- **前缀**用改动领域或类型：`tabs:` / `theme:` / `settings:` / `fix:` / `security:` / `docs:` / `ci:` 等，单一 token。
- **摘要**一句话说清做了什么。
- **详细说明**（跟在 `—` 后）记录动机、关键实现取舍、踩过的坑与验证结果。本仓库的惯例是写透：
  下一个人（包括几个月后的你自己）应该能靠提交信息理解"为什么这么做"而不用重新考古。

示例（真实提交节选）：

```
theme: 深色/浅色/跟随系统三态主题 + 原生标题栏实时跟随 — ……关键坑：Electron 只在建窗时
写 GTK 装饰主题，运行中切主题原生标题栏不跟随——实测 mutter 对客户窗口 _GTK_THEME_VARIANT
X 属性热生效……
```

## 代码风格

- TypeScript 和 React 函数组件遵循 ESLint 与 Hooks 规则。Prettier 增量检查测试、脚本和部分应用模块，新增模块时同步扩充 `format:check`。
- 更新 electron-builder 时复核 `package.json` 中的构建依赖覆盖项，并运行 `npm ci`、`npm ls --all`、依赖审计和三种格式的安装包验证。
- 注释用中文，且只写代码本身表达不了的约束（为什么这么做、边界条件、坑），不复述代码逻辑。
- 跨进程共享的类型只写在 `src/shared/contracts/`（单源），不要在主/渲染两侧手抄。
- 涉及进程/命令执行面的改动，保持既有安全约定：列表形参数、不经 shell、不字符串拼接。

## 身份与隐私

- 请使用自己的 Git 身份。希望隐藏邮箱时，可使用 GitHub 为自己提供的 noreply 地址。
- 提交前检查截图、日志和示例，移除密钥、私有主机名、真实会话及个人信息。
- 保持中英文文档同步，安全问题按 [SECURITY.md](SECURITY.md) 私下报告。

## 界面翻译

应用文案使用 `tr('移入「{0}」', group.name)`，英文译文写入
[en.json](src/shared/locales/en.json)。保持占位符一致，在渲染或处理操作时调用
`tr`，以便即时切换语言。不要把标识符、命令内容或用户数据用作翻译键。
沙箱内的文件面板有独立的[词表](plugins-builtin/files/en.js)。
依次运行 `npm run check`、`npm run build` 和
`xvfb-run -a node_modules/.bin/electron out/main/index.js --no-sandbox --e2e-language --e2e-quit`。

## 提交 PR

1. Fork 后从 `master` 创建特性分支开发；
2. 按上文验证门槛自测通过；
3. 推分支并开 PR，描述里列出验证命令与输出摘要；
4. CI 绿灯后等待 review。

# Term Manager

[![CI](https://github.com/wskgithub/term-manager/actions/workflows/ci.yml/badge.svg)](https://github.com/wskgithub/term-manager/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/wskgithub/term-manager)](https://github.com/wskgithub/term-manager/releases)

**简体中文** | [English](README.md)

Linux 桌面终端管理器：多标签 + 重命名 + 拖拽排序 + 多 profile（定位类似 Windows Terminal）。
管理器负责标签/profile/进程生命周期；终端仿真复用 [xterm.js](https://github.com/xtermjs/xterm.js)（VS Code 同款组件）；
PTY 由 **tmux Control Mode 后端**托管（WindTerm/iTerm2 同款架构，会话保持是天然红利）。

## 界面

![主视图：多标签 + 重命名 + profile 混用](docs/screenshots/main-dark.png)

![标签分组与固定](docs/screenshots/tab-groups.png) ![＋ 下拉菜单：shell profile 选择](docs/screenshots/newtab-menu.png)

![命令面板（Ctrl+Shift+P 模糊搜索）](docs/screenshots/palette.png)

![分组侧栏树视图](docs/screenshots/sidebar-tree.png) ![设置页（浅色主题）](docs/screenshots/settings-light.png)

截图由 E2E 基础设施真实驱动 UI 生成（CDP 点击菜单/重命名/粘贴命令，非摆拍拼图）。

## 技术栈

- Electron 44 + TypeScript（主进程管后端/配置，渲染进程管 UI）
- Vite（electron-vite）+ React
- `@xterm/xterm` 仿真组件
- 后端：`tmux -C` 控制模式（私有 socket，每标签一个 tmux 窗口，输入走 `send-keys`，输出走 `%output` 事件流）
- profile 存储为 JSON（首次启动生成于 `~/.config/term-manager/profiles.json`），应用设置存于同目录 `settings.json`

## profile 模型

`+` 下拉菜单模仿 Windows Terminal：列出的是** shell 类型**（bash、zsh、fish、pwsh、Docker Shell），
而不是机器分类。首次启动时主进程按 `PATH` 探测候选 shell（用户登录 shell `$SHELL` 排最前），
未安装的 shell 自动剔除；菜单里不可用项置灰。`profiles.json`（`{ "version": 2, "profiles": [...] }`）
可自由新增任意 profile，例如 ssh 远程机器：

```json
{
  "version": 2,
  "profiles": [
    { "id": "gpu-27", "name": "GPU 机器", "command": "ssh", "args": ["user@192.168.1.100"], "color": "#aed581" }
  ]
}
```

旧版（v1，无 `version` 字段）配置会被识别并重新生成 shell 默认值。

## 设置

`＋` 下拉菜单底部的设置项或 `Ctrl+,` 打开设置页（结构仿 Windows Terminal，左侧分类导航，含"外观/终端"两类）：

- **主题**：深色 / 浅色 / 跟随系统三态，实时切换（含原生标题栏跟随，X11 下经 `_GTK_THEME_VARIANT` 热生效）；
  另有「深色配色」「浅色配色」两个选择器独立挑选两侧的配色方案（见下节[自定义主题](#自定义主题)）。
- **字体**：下拉列出本机等宽字体（主进程 `fc-list :mono` 枚举）。默认"自动"= Nerd Font 优先栈
  （`JetBrainsMono Nerd Font` → `FiraCode Nerd Font` → … → CJK 等宽回退），显式选择纯拉丁字体时自动追加中文等宽回退。
- **字号**：8–48 像素，步进器或直接输入。
- **分组侧栏**（外观页）：左侧显示「组 → 标签」树形面板并取代顶部标签栏
  （**默认关闭**，随时 `Ctrl+Shift+B` 切换，见下文[分组侧栏](#分组侧栏)）。
- **会话**（终端页）：「退出时保留会话」开关（默认开，见下节[会话保持](#会话保持)）。
- **回滚行数**（终端页）可设为 100 到 1,000,000 行，默认 2,000 行。显示缓冲立即更新。
  tmux 在创建窗格时确定历史容量，因此新上限只对新建的标签和分屏完整生效。
- **组内广播**（终端页）：「广播输入到全组」开关（**默认关**，开启后见[组内广播](#组内广播)）。
- **OSC 52 剪贴板**（终端页）：「终端程序写剪贴板」开关（默认开，见
  [可点击链接与 OSC 52 剪贴板](#可点击链接与-osc-52-剪贴板)）。
- **AI Agent**（AI Agent 页）：内置 agent 的检测状态与可见性勾选、自定义 agent
  增删（见下文 [AI Agent 启动](#ai-agent-启动自发现)）。
- 改动即时应用到所有已开终端并写入 `settings.json`，重启保持。

## 自定义主题

内建深/浅两套（Catppuccin Mocha/Latte）之外，配色方案就是纯数据文件：往
`~/.config/term-manager/themes/` 放一个 JSON 即出现在设置页（目录首次启动自动创建）。
主题三态（深/浅/跟随系统）语义不变，**「深色配色」「浅色配色」各自独立选择**——
跟随系统时系统深用前者、系统浅用后者。

```json
{
  "name": "Gruvbox Dark",
  "type": "dark",
  "ui": { "bg": "#282828", "accent": "#b8bb26" },
  "terminal": { "background": "#282828", "foreground": "#ebdbb2", "green": "#98971a" }
}
```

- `type` 声明归属深/浅侧（决定出现在哪个选择器里）。
- `ui` 覆盖白名单内的 CSS 变量（17 个键，应用界面观感），取值仅接受 `#hex` 或
  `rgba()`；`terminal` 覆盖 xterm 调色板（前后景/光标/选区 + ANSI 16 色）。
- **未声明的字段继承该侧内建**：终端调色板在解析时与内建显式合并——没写的
  ANSI 色保持 Catppuccin 值，而不是退回 xterm 默认。
- 文件名（去 `.json`）即方案 id，`mocha`/`latte` 为保留字。坏 JSON 整文件跳过、
  坏颜色值逐字段丢弃（均有日志），不拖垮应用；选中的方案文件后来被删则自动
  回退该侧内建。
- 设置页/命令面板打开时重扫目录——运行中编辑、新增主题无需重启。纯本地
  数据：不执行代码、不联网。

## 声明式插件

插件是**数据不是代码**：`~/.config/term-manager/plugins/` 下一个带 `manifest.json`
的文件夹即可贡献 profile、命令面板条目和主题包。零代码执行、零网络——安装插件
即信任其声明的内容（`launch` 动作只在你亲手按名触发时执行）。文件夹在即生效、
删除即停用。

```
plugins/docker-tools/
├─ manifest.json
└─ themes/night.json        # 可选主题包（与全局主题同格式）
```

```json
{
  "id": "docker-tools",
  "name": "Docker 工具",
  "version": "1.0.0",
  "profiles": [
    { "id": "shell", "name": "Docker Shell", "command": "docker",
      "args": ["run", "--rm", "-it", "alpine", "/bin/sh"], "color": "#ffcc80" }
  ],
  "commands": [
    { "id": "prune", "label": "Docker：清理", "keywords": "docker prune",
      "action": { "type": "launch", "profile": "shell" } },
    { "id": "open-set", "label": "打开设置", "action": { "type": "open-settings" } }
  ]
}
```

- **profiles**：进 ＋ 菜单 / 侧栏 / 命令面板（也可设为默认终端）。id 命名空间化为
  `插件id:局部id`，可用性与普通 profile 同口径按 PATH 探测。渲染层永远不向 IPC
  传命令体——`term:create` 只收 id，由主进程侧解析。
- **commands**：面板条目，动作词汇封闭：`launch(profile)` / `open-settings` /
  `toggle-sidebar` / `set-theme(mode)` / `set-scheme(id)`。launch 引用不存在的自家
  profile 则整条丢弃；set-scheme 的 id 不存在则置灰。
- **主题包**：插件目录 `themes/*.json` 与全局主题同格式，id 命名空间化
  （`docker-tools/night`）进配色选择器。
- 校验沿用 profiles.json 的文化：坏 manifest 跳过、坏条目逐个丢弃（均有日志），
  重复插件 id 取先（按目录名排序）。面板/＋菜单/设置页打开时重扫目录。
- 刻意**不做市场、不做更新检查、不做遥测**：应用本身永不联网（渲染层 CSP 机制
  强制）。分发就是 git clone 或下载文件夹。若未来需要插件市场，预期由生态*以插件
  形式*自建——该路线图阶段会带隔离的、声明式权限的插件宿主，不属于本声明式阶段。

想自己写插件？完整开发指南——manifest 字段、校验规则、主题格式、代码级 API、
上限与调试——见 **[docs/plugins.zh-CN.md](docs/plugins.zh-CN.md)**，配套可拷贝示例在
[docs/examples/declarative-plugin/](docs/examples/declarative-plugin/) 与
[docs/examples/code-plugin/](docs/examples/code-plugin/)。

## 代码级插件（隔离宿主）

声明式插件覆盖「数据」类扩展；需要**行为**时（监听输出、自动化动作、状态栏展示），
在 manifest 里加一个 `"entry"`，插件就能带代码运行：

```
plugins/my-tools/
├─ manifest.json      { "id": "my-tools", "name": "My Tools", "entry": "main.mjs" }
└─ main.mjs           入口脚本（ES module，可相对 import 插件目录内其他文件）
```

每个代码插件运行在**独立的沙箱 iframe** 里（`tmplug://<插件id>/` 每插件独立
origin）：浏览器沙箱保证它碰不到界面 DOM 与 `window.api`，唯一通道是应用主动
架设的 postMessage 桥——桥上暴露的 `termManager` API 就是全部能力面：

```js
// main.mjs（在插件自己的沙箱帧内执行）
const tm = termManager.init('my-tools')

tm.registerCommand({
  id: 'ping',
  label: 'My Tools: Ping',
  run: () => tm.statusbar.setItem('ping', { text: 'pong' })
})
tm.registerTheme({ id: 'midnight', name: 'Midnight', type: 'dark', terminal: { background: '#0b0d12' } })
tm.on('tab-created', async (e) => console.log('new tab', e.id))
tm.statusbar.setItem('clock', { text: '⏳', onClick: () => tm.tabs.create() })
```

API 面（v1；完整类型见 `src/shared/types.ts` 的 `TmScopedApi`）。隔离宿主下 API
经 RPC 落地，带返回值的方法（`registerCommand` / `registerTheme` /
`tabs.list` / `tabs.active`）返回 **Promise**，其余方法语义不变：

| 分组 | 能力 |
| --- | --- |
| 命令 | `registerCommand` / `unregisterCommand`（进命令面板，key 为 `code:插件id:命令id`） |
| 主题 | `registerTheme` / `unregisterTheme`（动态配色，id 命名空间化 `插件id/局部id`，格式校验与主题文件同源） |
| 事件 | `on('tab-created' / 'tab-closed' / 'tab-activated' / 'tab-renamed' / 'theme-changed' / 'scheme-changed', cb)`，返回取消函数 |
| 标签 | `tabs.list() / active() / activate(id) / create(profileId?, cwd?)` |
| 界面 | `ui.setTheme(mode) / setScheme(id) / toggleSidebar() / openSettings()`（与 manifest 动作词汇同效） |
| 终端 | `terminals.subscribe(id, cb)`（实时输出流，不含历史回放）、`terminals.write(id, data)`（注入输入，直达 tmux 不走广播扇出） |
| 状态栏 | `statusbar.setItem(itemId, { text, color?, tooltip?, onClick? } | null)`——底部状态栏仅当有插件项时才出现 |

**声明式网络权限**：默认逐插件 CSP 零网络。manifest 里声明、用户批准后，该
插件帧的 `connect-src` 才放行对应 origin：

```json
{ "id": "my-tools", "entry": "main.mjs",
  "permissions": { "connect": ["https://api.github.com"] } }
```

- origin 规则：`https://任意主机` 或 `http://localhost / 127.0.0.1`（scheme://host[:port]，
  不含路径），单插件至多 8 条；声明后首次加载弹批准框（允许/拒绝，Esc 视为拒绝）。
- 决策持久化在 `userData/plugin-permissions.json`；插件**改动声明的地址列表后
  会重新弹框**——旧批准不覆盖新地址。
- 拒绝不影响插件加载：代码照常运行，只是连不了网。

- **刷新/卸载语义**：启动时加载；面板/＋菜单/设置页打开触发重扫——新插件即时
  挂载，被删插件的注册物（命令/主题/状态栏项/事件与数据订阅）与沙箱帧**一并
  销毁**（隔离宿主下插件真正可卸载）；改版本号后重新放回会重建帧重新执行。
- 入口在主进程校验：相对路径、`.js`/`.mjs`、≤1MB。`tmplug://` 只服务插件目录内
  白名单类型文件（js/mjs/css/json/png/svg）与两个合成资源（帧宿主页/帧桥），
  路径穿越双重拒绝（`..` 段检查 + resolve 后目录前缀校验）。

**安全模型（安装前请读）**——Tier 2 隔离宿主：

- **沙箱隔离**：插件帧 `sandbox="allow-scripts allow-same-origin"` 且与应用页面
  跨源（每插件独立 `tmplug://` origin）——DOM、`window.api`、应用 localStorage
  一概不可达，跨桥的只有数据与回调 token，`termManager` 是唯一能力面。
- **零网络默认 + 声明放行**：逐插件 CSP `default-src 'none'`，`connect-src` 仅含
  用户批准的 origin；应用本体 CSP 仍是 `connect-src 'none'` 技术强制。
- **写终端 = 可注入 shell 命令**：`terminals.write` 能向已存在的终端静默注入
  输入，而 shell 自身可以联网。批准网络权限与放行写终端是叠加的两份信任，
  不要安装你不信任的代码插件。
- 插件有自己的 origin 存储（localStorage 随插件隔离，卸载重装即清空）；
  插件帧内异常会回传宿主控制台（`--remote-debugging-port` 可达）。

完整可拷贝示例见 [`docs/examples/code-plugin/`](docs/examples/code-plugin/)；
API 逐组讲解、权限与 CSP 说明、上限总表与调试方法见[插件开发指南](docs/plugins.zh-CN.md)。

**管理已安装的插件**——设置 → 插件：每个已装插件一张卡片（名称、版本、
声明式/代码级类型）带**启用开关**——禁用即时移除其全部贡献（profile、命令、
主题）并销毁沙箱帧，状态跨重启保留（`plugin-state.json`）。声明了网络权限的
代码级插件逐条列出 origin 与授权状态，并有一个**重新询问**按钮：清除已存
决策、重新弹批准框（拒绝即保持零网络）。插件目录路径旁有「打开目录」按钮；
文件夹增删仍是安装/卸载的语义。

## AI Agent 启动（自发现）

在任意终端 pane 上右键，「启动 AI Agent」子菜单列出本机自动发现的 AI Agent CLI
（Claude Code、Codex、OpenCode、CodeBuddy、Gemini CLI、Qwen Code、Aider、Crush、
iFlow CLI），点击即在**该 pane 的当前工作目录**开新标签启动所选 agent——agent
退出即关标签，与普通标签生命周期一致。

- **自发现**：探测 `$PATH` 与常见全局 bin 目录（`~/.local/bin`、`~/.npm-global/bin`、
  `~/.bun/bin`、`~/.volta/bin`），每次打开菜单实时重探（新装 agent 无需重启）；
  启动用探测到的绝对路径，桌面会话 PATH 盲区下「看得到即起得来」。内置注册表
  （`src/shared/agents.json`）同时是 Nautilus 扩展的数据源。
- **设置页「AI Agent」**：内置清单逐项显示检测状态并可勾选隐藏；下方可添加自定义
  agent（名称 + 命令及参数，命令字符集白名单校验、禁 shell 元字符），自定义条目
  同时进入应用内子菜单与 Nautilus 右键子菜单。
- **解析失败回退**：点击时命令已不可解析（刚卸载 / PATH 变化）→ 该目录改开普通
  终端标签并发系统通知说明原因，点击不会无声无效。

## Nautilus 右键集成

文件管理器右键（目录上或目录空白处）的「在 Term Manager 中打开」是带子菜单的父项
（形态类似「新建文档」）：首子项「打开终端标签页」在该目录开一个标签，其后列出自动
发现的 AI Agent CLI，点击在该目录直接启动所选 agent。应用已在运行时复用现有窗口并
聚焦（单实例）；命令行同样支持 `term-manager --open-dir=<dir>`（或 `term-manager <dir>`），
配对 `--agent=<id>` 可指名启动 agent（Nautilus 子菜单即走此通路）。

- deb 将扩展装到 `/usr/share/nautilus-python/extensions/term_manager_nautilus.py`，
  并把 agent 注册表 `term-manager-agents.json`（与主进程 `src/shared/agents.json`
  同一份字节）装到同目录，Recommends `python3-nautilus`：`apt install ./*.deb` 会自动装上，
  `dpkg -i` 需手动 `sudo apt install python3-nautilus`。
  rpm 携带同一文件（手动装 `python3-nautilus`——rpm 侧没有 Recommends）；AppImage 不含该扩展。
  缺该依赖时扩展静默不生效（应用功能不受影响）。
- 装完执行 `nautilus -q`（或注销重登）让文件管理器重新加载扩展。
- 调试时可用环境变量 `TERM_MANAGER_BIN` 指向本地构建产物。

## 目录结构

```
src/
├── main/            # Electron 主进程
│   ├── index.ts     # 入口、窗口、IPC
│   ├── testRunner.ts # 隔离运行冒烟和 E2E 测试
│   ├── tmux.ts      # tmux Control Mode 后端（会话托管/输入/输出/尺寸/附着恢复/屏幕回放）
│   ├── profiles.ts  # profile 注册表（JSON 持久化）
│   ├── settings.ts  # 应用设置（字体/字号）+ fc-list 字体枚举
│   ├── themes.ts    # 配色方案目录加载器（themes/*.json，只读；校验在 shared/themes.ts 单源）
│   ├── plugins.ts   # 插件注册表（plugins/*/manifest.json；含 L3 entry 校验）
│   └── session.ts   # 会话持久化（sessions.json：附着候选判定 + 标签元数据落盘）
├── preload/         # contextBridge API
└── renderer/src/
    ├── App.tsx      # 标签状态机 + 单点数据分发 + 快捷键 + 设置状态
    ├── panes.ts     # 活动窗格解析和组内广播路由
    ├── TabBar.tsx   # 重命名/拖拽排序/profile 菜单/设置入口
    ├── Sidebar.tsx  # 分组侧栏树视图（开启时取代标签栏）
    ├── NewTabMenu.tsx # ＋分体按钮/profile 下拉（标签栏与侧栏共用）
    ├── menus.tsx    # 标签/组右键菜单条目构建（data-key 即 e2e 选择器）
    ├── segs.ts      # 标签列表分段（连续同组合并），两视图共用模型
    ├── palette.ts   # 命令面板注册表（命令构建 + 模糊匹配打分）
    ├── CommandPalette.tsx # 命令面板浮层（键盘导航 + 二段改名）
    ├── TermView.tsx # xterm 实例（输出单点分发、自适应尺寸、字体设置）
    ├── PaneLayout.tsx # 标签内分屏布局：tmux 权威几何换算像素矩形、把手拖拽、window 尺寸上报
    ├── TermSearch.tsx # 终端查找框（Ctrl+Shift+F：高亮装饰 + 计数 + 大小写/全字/正则开关）
    ├── SettingsPage.tsx # 设置页（外观 → 字体/字号 + 预览；终端 → 默认终端等）
    ├── fonts.ts     # 字体栈解析（自动模式 / CJK 回退）
    ├── pluginHost.ts # 代码级插件宿主（沙箱 iframe + postMessage RPC 服务端/注册表/事件扇出）
    ├── PluginPermissionModal.tsx # 网络权限批准弹窗（允许/拒绝，Esc=拒绝）
    ├── PluginManager.tsx # 设置页「插件」节：卡片（启用开关 + 权限查看/重新询问）
    └── e2e.ts       # E2E 驱动钩子
```

## 常用命令

```bash
npm run dev        # 开发模式（热更新）
npm run build      # 构建到 out/
npm run typecheck  # TS 检查（node + web 两个工程）
npm run smoke      # 无窗口冒烟：真实 shell 回显往返验证后端链路
npm run rebuild    # 重编译原生模块（当前无原生依赖，空操作）
npm run dist       # 构建全部三格式安装包：deb + AppImage + rpm，落 dist/
npm run dist:dir   # 只产出 dist/linux-unpacked/（不打包，快速检查内容）
```

## Linux 打包（deb / AppImage / rpm）

```bash
npm run dist        # dist/term-manager_<version>_amd64.deb、term-manager-<version>.AppImage、
                    # term-manager-<version>.x86_64.rpm
```

### deb（Ubuntu / Debian）

```bash
sudo dpkg -i dist/term-manager_*.deb   # 安装（自动装 /opt + /usr/bin 链接 + 桌面入口）
sudo dpkg -r term-manager              # 卸载
```

- 配置在 `package.json` 的 `build` 字段（electron-builder 26）。
- 布局：应用装到 `/opt/term-manager/`；postinst 建 `/usr/bin/term-manager`（update-alternatives）、
  处理 chrome-sandbox 权限（无 user namespace 时置 SUID）、注册桌面数据库，Ubuntu 24+ 会装 apparmor profile。
- 桌面入口 `/usr/share/applications/term-manager.desktop`（Name=Term Manager，
  Categories=Utility;TerminalEmulator），hicolor 图标集 24x24…512x512（源：`build/icons/`，脚本一次性生成）。
- `Depends` 除 Electron 运行库外固定含 **tmux**（后端为 tmux Control Mode）。
- Electron 二进制直接取 `node_modules/electron/dist`（`electronDist`），不重复下载；fpm 等构建工具经
  `ELECTRON_BUILDER_BINARIES_MIRROR`（npmmirror）拉取，缓存落 `.cache/`（已 gitignore）。
- 窗口关联已验证：`desktopName` 随 asar 进包，Electron 以其推导 app_id，
  实测 `xprop WM_CLASS` = `"term-manager", "Term-manager"`，与 `StartupWMClass` 一致。

### AppImage（免安装便携版）

```bash
chmod +x dist/term-manager-*.AppImage
./dist/term-manager-*.AppImage            # 需要 FUSE（libfuse2）——没有的话：
./dist/term-manager-*.AppImage --appimage-extract-and-run
```

- 单文件自包含：无需 root、无需安装，放哪都能跑，删除即卸载。
- **tmux 不随包携带**（AppImage 不声明系统依赖）——请自行安装（`apt install tmux` /
  `dnf install tmux`）；缺失时应用会显示错误条。
- 在限制非特权 user namespace 的系统上（如 Ubuntu 24.04 的 AppArmor 限制），squashfs 内的
  Chromium sandbox 可能起不来——此时 AppImage 需要加 `--no-sandbox`，或改装部署了
  chrome-sandbox 权限的 deb/rpm。
- 不含 Nautilus 右键菜单扩展（AppImage 从不写系统目录）；该扩展随 deb/rpm 分发。

### rpm（Fedora / RHEL 系）

```bash
sudo dnf install dist/term-manager-*.rpm
sudo dnf remove term-manager
```

- `Requires` 覆盖 Electron 运行库并固定含 **tmux**，包名按 Fedora 系写法
  （`gtk3`、`nss`、`libXScrnSaver`……）。其他 rpm 发行版（如 openSUSE）部分库名不同——
  属尽力而为，未在那些发行版实测。
- Nautilus 扩展装到同路径，但此处没有 `Recommends` 机制——想要文件管理器集成请手动
  安装 `python3-nautilus`。

## E2E 测试

先运行 `npm run build`。冒烟和 E2E 运行器会自动隔离 `HOME`、应用配置和
`TMUX_TMPDIR`。只有文件和代码插件套件启用文件面板的授权弹窗。跨启动测试
为每组阶段创建独立的 `mktemp -d` 目录，同一组通过 `--e2e-user-data` 共享
其中的 `.tm-test` 子目录。发布构建不包含这些测试入口。

```bash
npx electron out/main/index.js --e2e-files --e2e-quit --no-sandbox
```

```bash
# 20 标签端到端：批量创建 → 逐标签回显测延迟 → 截图 → 键盘注入 → 性能汇总 → 自动退出
npx electron out/main/index.js --e2e-tabs=20 --e2e-out="$(mktemp -d)" --e2e-quit --no-sandbox
```

结果看 `E2E_RESULT` 日志行；截图落在 `--e2e-out` 目录（boot/tabs5/all-tabs/after-typing 四张）。
加 `--e2e-settings` 会额外打开设置页并截 `05-settings.png`。

构建测试版后可在独立显示环境执行以下检查。压力测试需要 xdotool，会创建 20、50 和 100 个标签，
每档向两个隐藏终端各写 10 万行，同时向当前终端注入 X11 按键。`E2E_STRESS` 记录数据块和 IPC 消息数，
并独立采样 32 次从 xterm 输入到回显解析的耗时。
`E2E_RESULT` 记录新建标签阶段的回显延迟与输出结束后 Electron 进程的内存采样。

```bash
npm run test:core
npm run build
xvfb-run -a bash ci/regressions.sh
xvfb-run -a bash ci/real-cli.sh
xvfb-run -a bash ci/stress.sh
# 本地 SSH 端到端验证，需安装 OpenSSH 客户端与 /usr/sbin/sshd，不监听端口
xvfb-run -a bash ci/ssh-local.sh
# 可选的 24 小时测试。每五秒在后台写 1000 行并检查前台回显
TM_SOAK_SECONDS=86400 xvfb-run -a bash ci/stress.sh 20
# 跨版接管验证，两个参数依次是新包、旧包的解包目录
xvfb-run -a bash ci/check-release.sh dist/local-1.0.0-rc.1/linux-unpacked dist/local-0.8.0/linux-unpacked
```

```bash
# AI Agent 启动回归：CLI 冷启动排队（--open-dir + --agent）→ 子菜单可见性与键盘导航
#（→ 展开、Esc 先收子菜单）→ 点击启动（cwd 取右键 pane 实际目录）→ 设置页隐藏开关/
# 自定义 agent 全链路 → 热投递与解析失败回退。夹具是 PATH 前插的假 agent（fake-claude），
# 断言不依赖本机真实装了哪些 agent
npx electron out/main/index.js --e2e-agents --e2e-quit --no-sandbox
```

```bash
# 真实输入链路回归：sendInputEvent 可信事件驱动——
# 点击标签后焦点落在终端、Ctrl+Tab 切换且不向 shell 注入 \t、大流量中文不乱码、
# 组内广播（设置门控 UI、组内双 pane 同达、组外不收、关广播恢复独立）
npx electron out/main/index.js --e2e-input --e2e-quit --no-sandbox

# 对照 PTY 实收字节验证组合键、查询应答、鼠标协议及两种粘贴来源。
# 测试会写入剪贴板和主选区，请在独立显示环境中运行。
xvfb-run -a npx electron out/main/index.js --e2e-cli --e2e-quit --no-sandbox
# 主动断开测试用 tmux 控制连接，检查恢复、工作区和 5 万行日志输出。
xvfb-run -a npx electron out/main/index.js --e2e-workflow --e2e-quit --no-sandbox
# 连续重连失败、后台任务、失效目录、长粘贴及跨窗格搜索
xvfb-run -a npx electron out/main/index.js --e2e-resilience --e2e-quit --no-sandbox
```

```bash
# 交替切换屏幕时保持阅读位置，验证普通终端回滚、全屏应用的滚轮输入和后台恢复
npx electron out/main/index.js --e2e-scroll --e2e-quit --no-sandbox

# 后台终端的菜单、分屏、退出选择，以及重启后暂不恢复、再次启动从列表恢复
npx electron out/main/index.js --e2e-park=ui --e2e-user-data="$(mktemp -d)" --no-sandbox
U=$(mktemp -d)
for phase in seed no again; do
  npx electron out/main/index.js --e2e-park="$phase" --e2e-user-data="$U" --no-sandbox || break
done
```

```bash
# 会话保持两段回归（隔离 userData，两个进程模拟"重启应用"）：
# phase1 建标签+固定+建组+改名+打标记串 → 保留退出（detach）；
# phase2 附着恢复 → 断言标签/固定/分组/改名/屏幕回放/可继续交互 → 终结清场
U=$(mktemp -d)
M=$(npx electron out/main/index.js --e2e-session=phase1 --e2e-user-data="$U" --no-sandbox 2>&1 \
  | grep -oE 'E2E_SESS1_MARKER [A-Za-z0-9_]+' | cut -d' ' -f2)
npx electron out/main/index.js --e2e-session=phase2 --e2e-user-data="$U" --e2e-sess-marker=$M --no-sandbox
```

```bash
# 在保会话 × 外部目录冷启动回归（隔离 userData 两段）：
# seed 建标签打标记 → 保留退出；open 以 --open-dir=<dir> 冷启动模拟 Nautilus
# 右键 → 断言恢复标签与目录标签并存、两个标签都可交互（历史 bug：new-window
# 抢在附着前执行落进副产品 session 被连带销毁，标签永久空白）
U=$(mktemp -d)
mkdir "$U/open"
npx electron out/main/index.js --e2e-keep=seed --e2e-user-data="$U" --no-sandbox
npx electron out/main/index.js --e2e-keep=open --e2e-user-data="$U" --open-dir="$U/open" --no-sandbox

# 退出裁剪回归：3 空闲标签 + 1 前台 sleep 的忙碌标签 → pruneIdleWindows
# 只留忙碌窗口；被裁标签渲染层呈现「会话已退出」态、忙碌标签可交互、
# 落盘只剩忙碌标签
U=$(mktemp -d)
npx electron out/main/index.js --e2e-keep=prune --e2e-user-data="$U" --no-sandbox
```

```bash
# 分组侧栏回归：三条开关通路（标签栏按钮/侧栏✕/真实输入管线的 Ctrl+Shift+B）、
# 树结构与标签数组一致性、菜单建组+改名、合成拖拽入组/出组/同父重排、折叠、
# 点选激活焦点归属、侧栏开合的终端实时重排
npx electron out/main/index.js --e2e-sidebar --e2e-quit --no-sandbox
```

```bash
# 命令面板回归：真实输入管线的 Ctrl+Shift+P（含终端聚焦态穿透 xterm）、模糊过滤、
# ↑↓/Enter/鼠标执行、二段改名、上下文命令随状态出现（固定置灰关闭、广播随设置
# 门控、主题当前项置灰）、Esc 关闭与焦点归还终端
npx electron out/main/index.js --e2e-palette --e2e-quit --no-sandbox
```

```bash
# 终端搜索回归：真实输入管线的 Ctrl+Shift+F（终端聚焦、焦点在别处、开框再按收
# 回焦点三通路）、匹配计数与 Enter/Shift+Enter 跳转、匹配点埋进滚动回溯的视口
# 定位、大小写/正则开关、无匹配文案、Esc 关闭归还焦点（打字回到 shell）、重开
# 预填上次查询词、开框期间 Ctrl+Tab 切标签即重跑、键盘不泄漏进 shell
npx electron out/main/index.js --e2e-search --e2e-quit --no-sandbox
```

```bash
# 分屏回归：真实输入管线的 Ctrl+Shift+D/E（含嵌套）、tmux 权威几何与 xterm 实测
# cols 一致性、新 pane 获焦、Ctrl+Alt+方向导航与点击聚焦（方向键经 CDP debugger
# 派发——sendInputEvent 发出的方向键 key/code 为空）、打字只落聚焦 pane、
# Ctrl+Shift+W 分级语义（关 pane/塌缩补位/固定守卫）、分隔条拖拽（行数守恒）、
# 关标签对全部 pane 级联清理
npx electron out/main/index.js --e2e-splits --e2e-quit --no-sandbox
```

```bash
# 窗格放大回归：Ctrl+Shift+Enter 的 toggle 通路（TermView 拦截）、满铺几何与
# 输入落点、焦点保持、切标签往返保持放大态、退出还原原布局、Ctrl+Alt+方向
# 导航自动退出放大（tmux select-pane 语义）、放大态关 pane 降级、单 pane 守卫
npx electron out/main/index.js --e2e-zoom --e2e-quit --no-sandbox
```

```bash
# 链接与 OSC 52 回归：OSC 52 真实全链路写入（printf → pane 输出 → %output →
# xterm 解析器 → 剪贴板 IPC，主进程侧读剪贴板断言）、UTF-8 载荷、序列不落
# buffer、1MB 上限、'?' 读查询不响应、设置页开关真实点击；链接为真实鼠标点击
# （URL 检测 + OSC 8，非 http 双向拒绝；openExternal 处理器在主进程换桩，
# 不会真拉起浏览器）
npx electron out/main/index.js --e2e-links --e2e-quit --no-sandbox
```

```bash
# profile 可用性运行中刷新回归（环境自备：隔离 userData + PATH 里的空"安装目录"）：
# 运行中写入/删除假 shell 模拟安装/卸载，断言 profiles:list 每次重探、＋菜单与
# 命令面板打开时渲染层重拉、新装内建 shell 补齐、变化落盘 profiles.json
npx electron out/main/index.js --e2e-profile-refresh --e2e-quit --no-sandbox
```

```bash
# 自定义配色回归（环境自备：隔离 userData 预写 themes/ 夹具——好深/浅各一、坏 JSON、
# 坏颜色字段、保留字 id、非法文件名）：断言加载器丢弃路径、设置页深浅双选择器、
# 内联 CSS 变量覆盖与级联继承、xterm 调色板与内建的显式合并（未声明 ANSI 色继承
# 而非退回 xterm 默认）、深浅两端独立切换、选中文件被删的防御回退（设置页重扫）、
# 防首帧闪色的 preapply 缓存
npx electron out/main/index.js --e2e-themes --e2e-quit --no-sandbox
```

```bash
# 声明式插件回归（环境自备：隔离 userData 预写 plugins/ 夹具——好插件含
# profile/命令/主题包、坏 JSON、未知动作类型、重复 id）：断言 manifest 丢弃路径、
# 插件 profile 进 ＋ 菜单并可真实启动回显、面板命令执行（launch/open-settings）、
# 坏配色引用置灰、插件主题包进配色选择器
npx electron out/main/index.js --e2e-plugins --e2e-quit --no-sandbox
```

```bash
# 代码级插件回归（环境自备：好插件 main.mjs 覆盖 API 全能力面 + 语法错误
# entry 插件 + 纯声明插件）：断言 entry 下发、脚本经 tmplug:// 真实执行、
# 动态命令进面板并可执行（建标签）、事件送达、动态主题进下拉并生效、
# CSP 拦连接（connect-src 'none'）、坏脚本不拖累应用与兄弟插件；另有管理 UI
# 断言：设置页插件卡片、禁用开关拆帧拆贡献并可恢复、重新询问权限后帧 CSP
# 端到端收紧
npx electron out/main/index.js --e2e-code-plugins --e2e-quit --no-sandbox
```

```bash
# GPU 渲染回归（判据：WebGL 主 canvas 在上下文创建成功后才入 DOM）：
# 常规模式断言默认启用、设置开关即时切换且终端实例不重建、新建终端跟随、
# 字号/主题变化的重绘路径不丢渲染器；加 --e2e-webgl-fallback 则在启动早期
# 禁用 WebGL，确定性触发创建失败 → 自动回退 DOM 渲染 + 层残留清扫 + 功能完好
npx electron out/main/index.js --e2e-webgl --e2e-quit --no-sandbox
npx electron out/main/index.js --e2e-webgl-fallback --e2e-quit --no-sandbox
```

### 实测性能（20 标签托管，2026-09-09，i5/集成显卡）

| 指标 | 数值 |
|---|---|
| 回显延迟（渲染层→后端→zsh→渲染层） | p50 ≈ 12ms，p95 ≈ 60ms |
| 空闲 CPU（全进程） | ≈ 0% |
| 内存（全进程，含 20×2000 行回滚缓冲） | ≈ 540MB（基线 197MB，约 17MB/标签） |
| 稳定性 | 20/20 标签 0 错误，退出无残留进程 |

## 快捷键

- `Alt+B` / `Alt+F` 在 Bash 中按词移动，`Ctrl+/` 撤销编辑，`Ctrl+C` 仍可中断命令。
- `Ctrl+Shift+C` 或 `Ctrl+Insert` 复制选中文字，`Ctrl+Shift+V` 粘贴剪贴板。
  `Shift+Insert` 和鼠标中键粘贴 Linux 主选区，即最近用鼠标选中的文字。
- Vim 等程序启用鼠标时，点击和滚轮由程序接收。按住 `Shift` 拖动可选取文本，
  `Shift+右键` 可打开终端菜单。
- `Ctrl++` / `Ctrl+-` 缩放界面，`Ctrl+0` 还原。
- `Ctrl+Shift+T` 新建标签（默认 profile）
- `Ctrl+Shift+W` 关闭当前标签（固定标签上不生效，防误关；标签内有多个 pane 时
  降级为先关闭当前 pane）
- `Ctrl+Tab` / `Ctrl+Shift+Tab` 切换标签
- `Ctrl+Shift+Q` 请求退出，有前台任务时先询问，已在后台的终端继续运行
- `Ctrl+Shift+H` 全局搜索，`Ctrl+Shift+O` 工作区
- `Ctrl+Shift+A` 按标题、目录或进程搜索标签。最近关闭的目录会新建 Shell，不重跑原命令
- 在设置的快捷键页启用 `Ctrl+1…9` 后按位置切换，默认由终端处理，`Ctrl+Alt+Y` 切到最近使用的标签
- 拖动窗格右上把手到标签栏拆出，用未固定的单窗格标签拖到另一终端合并。两种操作都保留原进程
- `Alt+Shift+方向键` 调整分屏尺寸，双击分隔线均分。在命令面板可命名窗格或选主从布局
- `Ctrl+Shift+R` 命令历史与收藏
- `Ctrl+Alt+Shift+方向键` 与相邻窗格交换，`Ctrl+Alt+Shift+T` 平铺
- `Ctrl+Shift+B` 开关分组侧栏（终端聚焦与否都生效）
- `Ctrl+Shift+P` 命令面板（再按关闭；终端聚焦与否都生效，见[命令面板](#命令面板)）
- `Ctrl+Shift+F` 终端缓冲区搜索，含滚动回溯（见[终端搜索](#终端搜索)）
- `Ctrl+Shift+D` / `Ctrl+Shift+E` 向右 / 向下分屏（iTerm 惯例，可嵌套，见[分屏](#分屏)）
- `Ctrl+Alt+方向键` 在当前标签的 pane 间移动焦点
- `Ctrl+Shift+Enter` 放大当前 pane 铺满标签，再按还原（见[分屏](#分屏)）
- `Ctrl+,` 打开/关闭设置页（`Esc` 或点击标签关闭）
- 双击标签重命名（手动重命名后 shell 上报的标题不再覆盖）
- 标签右键菜单：固定/取消固定（常驻左端、窄化、无关闭钮）、添加到新组/移入既有组/移出组、关闭

新建标签和分屏默认声明 `COLORTERM=truecolor`。当 tmux 使用默认的 8 色
`screen` 时，应用会在自己的会话中改用 `screen-256color`。可用 `tput colors`
检查色数。profile 中显式设置的 `TERM` 和 `COLORTERM` 优先，已运行的进程保留原环境。

## 输入与任务状态

- 以上是默认键位。在「设置 → 快捷键」中可重新录入、禁用或重置应用快捷键。冲突时会提示，禁用后交给 xterm 处理。
- 含换行或超过 4096 字符的粘贴默认显示完整的可滚动预览，末尾换行会单独提示。
  可在「设置 → 终端 → 输入与任务」关闭。
  多终端广播粘贴始终列出目标，可仅发当前分屏、全部确认或用 `Esc` 取消。
  右上角徽标可暂停和恢复广播。每个接收端按自身状态使用括号粘贴，除了换行和制表符，控制字符会被过滤。
- 双击选词，三击选行，按住 `Alt` 拖动可列选。`Shift+End` 或浮动按钮可回到底部。
  字符宽度按 Unicode 11 计算。Powerline 图标需要本机有相应字形的 Nerd Font。
- 针对识别 `ESC [ 13 ; 2 u` 的 CLI，可开启「Shift+Enter 发送 CSI u」。未启用扩展时保留传统编码。支持 Kitty 键盘协议的程序可在主屏与备用屏分别查询、设置、压栈和恢复模式。
- `Ctrl+Alt+P` 临时透传当前窗格的应用快捷键，再按一次、点击角标或切换窗格即可退出。桌面环境保留键和窗口缩放不受此开关影响。设置页可为每个终端配置复制并独立编辑快捷键。
- 「设置 → 终端 → 渲染」可启用实验性 Unicode 15 字素簇，改善组合 Emoji 的宽度。
- 非活动标签有新输出时会显示圆点，前台进程名可提示运行状态。
  支持 OSC 133 的 Shell 可显示退出码、耗时，用 `Ctrl+Shift+↑/↓` 跳转命令。
  打开「Shell 命令标记」后，新建 Bash 会话会获得 `PS0` 和 `PROMPT_COMMAND` 默认值，Shell 启动脚本可能覆盖它们。
  应用运行期间，移入「后台终端」的命令也会继续计时，列表自动更新完成状态。
  开启任务完成通知后，窗口失焦、标签未激活或移入后台时，运行至少 10 秒的命令结束后会发出桌面通知。
  断线期间错过的命令标记无法补录，应用不会推测退出码。
- 「设置 → 终端 → 版本与诊断」可查看版本、源码版本和构建时间，导出的 JSON 包含显示缩放、运行环境版本和窗格数量，不包含命令、目录或终端内容。

<details>
<summary>可选的 Zsh 命令标记</summary>

无额外参数的 Zsh 和 Fish 配置可直接开启 Shell 命令标记。Zsh 使用应用目录中的启动脚本加载原有配置，Fish 使用 -C 安装钩子。若自行配置标记，请避免重复安装。以下是手动示例。
应用不会修改 `.zshrc`。

```zsh
autoload -Uz add-zsh-hook
term_manager_preexec() {
  printf '\033]133;C\007'
}
term_manager_precmd() {
  local tm_code=$?
  printf '\033]133;D;%d\007\033]133;A\007' "$tm_code"
}
add-zsh-hook preexec term_manager_preexec
add-zsh-hook precmd term_manager_precmd
PROMPT+=$'%{\e]133;B\a%}'
```

</details>

## 命令历史、分屏与状态栏

`Ctrl+Shift+R` 打开命令历史。记录默认关闭。开启后新建 Bash、Zsh 或 Fish 终端，运行几条命令即可跨标签检索。
用 ↑ ↓ 选择，Enter 只把命令填入当前空闲窗格，不发送回车，也不参与组内广播。
「当前项目」按当前 Git 仓库根目录筛选，无法识别仓库时按当前目录及其子目录筛选。

近期记录最多 500 条，默认仅存内存。可在终端设置选择明文保留 1、7 或 30 天，关闭记录即清空。
支持模糊匹配、失败筛选、耗时和退出码。点击编辑可为收藏分组。模板如 `git log -- {{路径}}`，占位符请作为独立参数使用。填入时按 POSIX Shell 规则添加单引号。
会跳过常见密钥参数和用户指定的逗号分隔关键词，无法识别所有敏感信息。
「☆」会将命令和路径明文保存到本机，最多 200 条，点击「★」取消收藏。
命令可能含有密钥，请谨慎开启和收藏。只读取普通屏幕上 OSC 133 A、B、C 标出的单行回显，
跳过以空白开头、包含控制字符或超过 4096 字符的命令。自定义提示符、窗口缩放和重绘可能影响识别，请先核对再执行。
应用不会导入 Shell 历史文件。Shell 自身的历史记录策略不受此开关影响。

将鼠标移到分屏，拖动右上角把手到同一标签的其他窗格来交换位置。按 Esc 取消。
拖动分隔线可调整大小，命令面板提供平铺、左右均分、上下均分。点击「退出放大」可恢复布局。

在「设置 → 终端 → 终端状态栏」可分别开关工作目录、Git 分支、任务状态。
点击路径可复制。目录和 Git 信息来自当前窗格的本地环境，SSH 远端路径不会同步。
Git 不可用时自动略过分支。退出码和耗时需要 Shell 命令标记。

## 阅读终端输出

按住 `Ctrl` 滚动鼠标滚轮可调整终端字号。右键打开「阅读与日志」，也可以按
`Ctrl+Shift+P` 搜索以下操作。

- **窗格只读** 会阻止写入当前窗格，包括组内广播。该状态只在当前应用进程内有效。
- **暂停跟随输出** 固定普通屏幕中的阅读位置。任务仍会运行，旧行可能被回滚上限裁掉。
- **复制上一条命令输出** 需要 Shell 提供 OSC 133 命令标记，且输出仍在缓冲中。
- **导出当前缓冲区日志** 将现有文本保存到自选文件。导出或分享前请检查敏感内容。

双击窗格标题可以放大或还原。双击分隔线会均分相邻区域，命令面板可撤销上次布局调整。
「设置 → 终端」可开启标签悬停预览，默认关闭。「设置 → 快捷键」支持导入、导出当前方案。

## SSH 连接

在「设置 → SSH 连接」保存主机或 `~/.ssh/config` 中的别名，用户名和端口留空时由 OpenSSH 决定。
连接会显示在新建标签菜单与命令面板。保活默认每 30 秒一次，最多连续 3 次无响应，可按连接关闭。
应用把连接名称、主机、用户名、端口和保活选项存入本机 `settings.json`。密码和密钥由系统 SSH 处理。
提示条显示本地客户端状态，不能判断远程服务是否可用。会话结束后可手动在新标签中重连，原输出保留。

## 全局搜索与工作区

两项功能都可从 `+` 菜单或命令面板打开。

`Ctrl+Shift+H` 查找标签、前台进程、目录、带标记的命令、错误和屏幕文本。
可按大小写、全词或正则表达式匹配。结果按标签和分屏分组，每组先显示 5 项，点「显示更多」继续查看。
每行最多检索前 4096 个字符。后台窗格搜索最近 500 行，选择结果会恢复标签，并在回放后定位仍可找到的原文。
正则表达式在独立线程匹配，超时会停止本次查询。全局搜索无需开启命令历史。

`Ctrl+Shift+O` 保存命名工作区。恢复时追加新标签，应用窗口大小、字体和字号，按原分组、
固定状态、终端配置、分屏布局和本地目录重新创建。SSH 连接使用本机已保存的终端配置。
要接着运行原有任务，请使用「后台终端」。模板保存在应用本地存储中。
恢复前会检查终端配置和所有本地目录。遇到失效路径时，填写替代目录的绝对路径再重试，
也可以跳过受影响的整个标签。替代路径只在本次恢复生效，跳过、修正目录或部分失败时不会执行启动命令。
可选启动命令以明文保存，请勿填写密钥。每次恢复都需手动勾选才会在首个本地 Shell 执行。

### 恢复中心与自动快照

如果上次会话中断，启动时会尝试连接仍存活的 tmux 窗口。点击提示条或按
`Ctrl+Shift+O` 查看已连接的标签数量和无法连接的标签名。连接后台进程能继续
原来的工作。界面进程意外退出时尝试重新接管 tmux 中的任务，一分钟内最多自动重载 3 次。
「最近关闭」保留本次运行中最近 20 个手动关闭的标签。可以在原目录打开本地 Shell，
也可以预览捕获到的布局，按标签或窗格恢复。只恢复部分窗格会平铺该标签并跳过启动命令。

在「设置 → 终端」启用定时保存后，应用会在首次延迟约 2.5 秒后保存布局，随后每分钟更新，
保留最近 2、5 或 10 份快照，相邻相同的内容只保留一份。快照含本机路径、标签和窗格名称，明文存储，关闭选项即删除。
恢复快照会新建终端。恢复失败或跳过时可以逐个重试，已打开的部分结果会保留。

JSON 导入导出支持本地 Bash、Zsh、Fish 和 PowerShell 布局，最大 2 MiB，导入时剔除启动命令。
只导入可信来源的文件，并在恢复前核对目录。导出文件包含明文路径，请留意分享范围。

终端设置中的「窗口回滚总行数」可限制所有挂载窗格的显示缓冲。默认不限，启用后按窗格均分，
可选择给当前标签的窗格双倍权重。新增或切换窗格可能裁剪旧行。tmux 仍按创建时的单窗格容量保留历史。
空闲标签休眠默认关闭。开启后，未选中且未固定、未分组、未运行前台任务、未暂停跟随的标签可释放显示缓冲，
选中或全局搜索时从 tmux 重建。选区和命令标记会丢失，休眠时退出的进程无法再取回屏幕内容。
在命令面板搜索「资源监视器」可查看各窗格的内存、CPU 和输出速率。后台列表按需采样进程树，
显示运行时间、各进程 RSS 之和与各进程生命周期平均 CPU 之和，共享内存可能重复计算。

## 会话保持

默认开启「退出时保留会话」。空闲标签直接关闭。如果标签里还有任务在运行，
关闭时可以选择**移到后台**、直接关闭或取消。一个标签内的分屏一起移到后台。

- 关闭窗口时，选择「移到后台」会关闭空闲标签，保留运行中的标签并退出。
  下次启动只询问一次是否恢复。选「暂不恢复」后，任务继续在后台运行。
- 选择「仅关闭未在运行的标签」会让窗口保持打开。`Ctrl+Shift+Q` 有前台任务时先询问。
  关闭忙碌分屏时可取消、只结束此分屏，或将整个标签移到后台。已经移到后台的任务不受影响。
- tmux 控制连接意外中断时会保留画面、暂停输入和新建标签。三次快速重试失败后，
  若原会话仍在或无法确认状态，应用保留恢复记录，从 10 秒起逐步延长重试间隔，最长 60 秒。
  可点「立即重连」。断线期间退出也会保留原存档。重连后会核对分屏、回放画面，
  将同一会话内未登记的窗口加入后台列表。未发出的按键不会重发。
- 打开新建标签菜单里的**后台终端**，可以查看命令和工作目录、逐个恢复或结束，也可以全部恢复。
  恢复时会重建分屏、分组、固定状态和手动标题，回放屏幕内容，并可继续输入。

应用以原子替换方式保存 `sessions.json`。标题在存档中最多保留 200 个 UTF-16 代码单元。
退出时若无法保存后台任务，窗口会保持打开并提示重试。崩溃后，应用按存档重新连接
仍存活的 tmux 窗口，不主动清理无法确认归属的服务。
从文件管理器用 `--open-dir` 或 Agent 子菜单启动时，会先处理会话恢复，再打开目标目录。

在 Agent 标签中分屏会按当前配置再次启动同一 Agent，沿用来源窗格的工作目录。

## 组内广播

对多台机器做同样操作（如集群批量执行命令）时，可让一个分组内的所有终端**同步接收同一段
键盘输入**（含粘贴）：在组头点亮广播开关（或组右键菜单「广播输入到全组」），之后组内任一
标签的输入会同时发往全组。每个标签只接收一份，目标是各自的活动窗格。分组是用户自定义的逻辑集合，不受窗口布局约束——比 Terminator
绑定分屏布局的 broadcast group 更灵活。

误广播代价高（密码/删除类命令同时进多台机器），安全设计三重：

- 设置页「终端 → 组内广播」总开关，**默认关闭**，未开启时无任何广播 UI
- 广播态**不跨退出保留**——重启应用一律复位为关，不会"忘了广播还开着"
- 广播中持续可见：组头开关点亮警示色、组容器加深、终端区右上角常驻
  「广播输入中 · 本组 N 个终端」徽标（活跃标签在广播组内时）

## 分组侧栏

标签一多，横向标签栏就不够用。**分组侧栏**（设置 → 外观，默认关；`Ctrl+Shift+B`
或标签栏左缘按钮随时切换）用左侧纵向树面板取代标签栏：固定标签在顶部、分组为
可折叠树节点（色点 + 组名 + 成员数）、未分组标签散布根级——顺序与标签栏一致，
只是竖了过来。

- 与标签栏管理能力对等：点击切换、双击改名、右键菜单（固定/建组/移入/关闭、
  重命名/换色/解散/广播），侧栏头部有 ＋ 新建下拉与设置入口
- **树内拖拽**：同父重排、拖到组节点入组、拖成员到未分组行出组（固定块/同组
  连续等排序不变量由应用状态单点维护）
- 侧栏开合时终端区实时重排（tmux 面板随之 resize）；组折叠态与标签栏共享、
  随会话跨重启保留

## 命令面板

`Ctrl+Shift+P` 呼出 VS Code 风格的顶部居中面板（终端聚焦与否都生效），模糊搜索
（子序列匹配 + 命中高亮，中文命令也支持英文关键词命中）后 ↑↓ 选择、Enter 执行，
Esc 关闭并把焦点还给终端。覆盖四类命令：

- **标签操作**：新建标签（默认 + 各 profile，带色点）、重命名当前标签（面板内
  二段输入，Enter 提交）、固定/取消固定、关闭（固定标签置灰，防误关语义与
  快捷键一致）
- **标签快速切换**：「切换到标签：<标题>」每标签一条（附固定/组名标记）——
  面板兼作标签切换器，标签多时比 Ctrl+Tab 循环快
- **分组与广播**：添加到新组、移出组、广播输入开关（随设置总开关门控，开启
  动作以警示色标出）
- **应用层**：分组侧栏开关、设置页、主题切换（当前主题置灰标注）、关闭全部前台终端并退出（警示色）

命令动作全部映射到应用现有回调（无新增 IPC/数据流），上下文相关项随状态
出现与翻转（如在组内才出现移出、固定后关闭变置灰）。

## 终端搜索

`Ctrl+Shift+F` 打开当前终端的查找框——搜的是整个缓冲区，**含滚动回溯**，
不只是可见屏幕。输入即搜：全部匹配高亮、当前项更强，附 `i/n` 计数；
`Enter` / `Shift+Enter` 跳到下一个 / 上一个匹配（视口自动滚进回溯区），`Esc`
关闭并把焦点还给终端。三个开关覆盖区分大小写、全字匹配与正则。查找框
开着时始终作用于**当前标签**：`Ctrl+Tab` 切标签即在新终端上重跑搜索；
之后重新打开会预填上次的查询词。

快捷键刻意取 `Ctrl+Shift+F`（GNOME Terminal、Konsole 等终端模拟器惯例）
而非 `Ctrl+F`——裸 `Ctrl+F` 是 readline 的前移一个字符绑定，保留原样直达
shell 不被劫持。

## 可点击链接与 OSC 52 剪贴板

程序打印出的 URL（构建日志、报错信息、`git` 输出……）会被检测为可点击链接：
悬停出现下划线，点击经主进程交给系统浏览器打开——走与 `window.open` 同一条
仅限 http/https 的白名单（`file://` 等其他协议拒绝；非 http 的 OSC 8 链接在
终端内核层就被过滤）。显式 OSC 8 超链接（现代 CLI 工具输出的那种）同样支持。

OSC 52 让**终端里的程序**直接写系统剪贴板——ssh 远程复制的主通路：在远端
跑 `vim` / `tmux copy-mode` / 各类 copy 工具，文本直接落到本地剪贴板，无需
X 转发。实现上零 tmux 配置：tmux 控制模式的 `%output` 流是 pane 原始字节的
解析前抽头，序列原样到达本应用的 xterm 解析器，与远端和 tmux 服务器各自的
处理无关。限制：单次写入解码上限 1MB；读方向（`?` 查询）一律不响应——
剪贴板内容不会外流给任何程序。设置页（终端页，默认开）可整体关闭。

## 文件面板（官方内置插件）

窗口右侧有一个 yazi 式文件面板——`Ctrl+Shift+G`、标签栏文件夹按钮或命令面板入口打开。
它以第一个**官方内置插件**的形态交付（仓库 `plugins-builtin/files/`，安装包只读落在
`resources/plugins/`）：与社区插件同一套插件系统、同一套权限门控，设置 → 插件里可像
任何插件一样禁用；往用户插件目录放同 id 文件夹即可整体替换。

首次使用会请求声明的权限——文件系统 `read` + `write`（write 档位被收敛为可逆操作：
删除只进系统回收站、改名拒绝覆盖）。批准后：

- **浏览**：虚拟滚动列表（万级目录不卡）、目录优先，vim 键位（`j/k` 移动、`Enter`/`l`
  进入、`h`/`Backspace` 返回、`gg`/`G`/`Home`/`End` 跳转、`r` 刷新、`.` 切换隐藏文件）；
  `,n`/`,m`/`,s` 切换名称/时间/大小排序，`,d` 开关目录优先分组；
- **过滤**：直接打字即过滤——模糊子序列匹配 + 命中高亮（`Esc` 清除；被动作占用的
  字母用 `/` 显式进入）；
- **预览**：文本（截断）、图片、目录概览、二进制识别；
- **终端联动**：`y` 把选中路径（有勾选时贴全部）以 shell 引用形式贴进活动终端、`c`
  发送 `cd`、`t` 在该目录开新标签；可选「跟随终端」——切标签自动导航过去；
- **批量选择与文件剪贴板**：`Space` 勾选、`v`/`V` 可视区间选择、`Ctrl+A` 全选/清空；
  `Y` 复制、`X` 剪切、`p` 粘贴到当前目录（已存在的跳过——`P` 覆盖粘贴）；勾选集就是
  `x` 删除（回收站 + 确认步）与 `y` 的作用对象；
- **更多导航**：`m`+字符 设书签、`'`+字符 跳回，`H`/`L` 走导航历史，`:` 直达绝对
  路径，`s` 递归模糊找文件（有深度上限，`Esc` 退出结果视图）；
- **文件操作**：`a` 新建（末尾 `/` = 目录）、`F2` 改名。

面板背后的插件系统地基——`panel` 插件的可见宿主、`fs` 权限词汇与 RPC、
`terminals.cwd` 与 `ui.colors`——都是通用插件能力，完整参考见[插件指南](docs/plugins.zh-CN.md)。

## 拖拽文件填路径

把文件（或多选文件）从文件管理器拖进终端，其绝对路径会以带引用的参数形式
插入到光标处——GNOME Terminal 同款体验。每个路径按 POSIX 风格用单引号包裹
（`'/home/user/my file.txt'`；内嵌单引号转义为 `'\''`），空格、通配符、命令
替换全部保持字面语义；多个文件以空格连接。插入走终端的粘贴通路：bracketed
paste 模式下以纯文本落到命令行不执行，广播组中也会像普通输入一样送达全组。
仅认领文件拖放——标签/侧栏的拖拽重排不受影响。

## 分屏

`Ctrl+Shift+D` 在活跃 pane 右侧分屏、`Ctrl+Shift+E` 上下分屏（iTerm 惯例，
可任意嵌套）。新 pane 跑所在标签的同一 profile、继承源 pane 的工作目录，
并获得焦点。`Ctrl+Alt+方向键` 在 pane 间移动焦点（点击亦可），焦点 pane 带
描边指示。`Ctrl+Shift+W` 优雅降级：多 pane 时关闭当前 pane（幸存者拉伸补位，
固定标签也允许——固定保护的是标签不是 pane），单 pane 时恢复原关标签语义。
拖动分隔条调整比例，布局由 tmux 重算后回推到每个 pane。

pane 几何的唯一权威是 tmux server——渲染层扮演它的 client：只上报 window
整体尺寸，pane 矩形经控制模式 `%layout-change` 通知到达（以 `list-panes`
对账，这同时也是 tmux 3.2a 上 pane 死亡的检测通路——该版本没有 pane 死亡
通知）。分屏因此随会话保持与恢复存活：附着时布局从 tmux 状态原样重建，
pane 一个不少。

`Ctrl+Shift+Enter` 把活跃 pane 放大铺满整个标签（tmux `resize-pane -Z`），
再按一次还原到放大前的精确布局。被遮住的 pane 保持存活、缓冲不丢；放大态
存于 tmux server，同样随会话保持与恢复存活。导航离开（`Ctrl+Alt+方向键`）、
分屏、关闭被放大的 pane 都会自动退出放大（tmux 语义）；角落的轻量徽标
提示「已放大」与退出方式。

## GPU 渲染

终端默认用 WebGL 渲染器（`@xterm/addon-webgl`）加速绘制——快速输出、大回滚
滚动的流畅度显著好于 DOM 渲染器，字形以纹理图集驻留 GPU，无需逐帧排布 DOM。
开箱即用、无配置：

- **自动回退**：WebGL 上下文创建失败（驱动不支持/被环境禁用）或运行中丢失
  （图形驱动重置、浏览器对上下文数量设限）时自动回退 DOM 渲染器，功能不受
  影响；标签多到超出上下文上限时最旧的终端逐个降级，自愈不崩溃
- **设置页开关**（终端 → 渲染）：关闭则一律 DOM 渲染，切换即时生效、不重建
  已开终端（切换后新建的终端跟随新设置）
- 最多为六个窗格启用 WebGL，优先当前焦点、同屏和最近使用的窗格。其余窗格用 DOM 渲染并保留回滚内容。

## 已实现 / 路线图

- [x] 多标签、点击切换、关闭、退出置灰提示
- [x] 双击重命名（标题覆盖语义）
- [x] 标签拖拽排序
- [x] profile 系统：`+` 菜单列出本机 shell 类型（bash / zsh / fish / pwsh / Docker Shell，按 PATH 探测、未安装置灰），默认 profile 为用户登录 shell；ssh 等远程连接由用户在 profiles.json 自定义 profile 实现。可用性支持运行中刷新：打开 `+` 菜单或命令面板时重探 PATH 并补齐新装的内建 shell，无需重启
- [x] tmux Control Mode 后端支持 UTF-8 跨块解码、自适应尺寸、输入合批（5 ms，按 2 KiB 分包）
      和进程异常处理。每次新建服务器使用独立的随机 socket 名。
- [x] 设置页（外观：字体选择/字号，fc-list 枚举本机等宽字体，即时生效 + 持久化）
- [x] E2E 测试设施（冒烟 + 20 标签基准 + 截图 + 键盘注入 + 输入回归[含广播路由] + 会话保持两段回归 + 在保会话×外部目录冷启动/退出裁剪回归）
- [x] 固定标签页 + 标签分组（标签栏内颜色组：组头单击折叠、右键重命名/换色/解散；固定与分组互斥）
- [x] 会话保持与后台终端，支持关闭空闲标签、后台运行、重启恢复和屏幕回放（`--e2e-session`、`--e2e-keep` 和 `--e2e-park`）
- [x] 组内广播输入（按标签粒度，超越 Terminator；设置开关默认关，广播态不跨重启，`--e2e-input` 覆盖）
- [x] electron-builder deb 打包（桌面入口/图标/依赖元数据齐全）
- [x] Nautilus 右键菜单集成（在目录中打开 + 单实例复用窗口，随 deb/rpm 分发）
- [x] 标签分组侧栏树视图（纵向「组 → 标签」面板取代标签栏；树内拖拽重排/入组/出组，`--e2e-sidebar` 覆盖）
- [x] 命令面板（`Ctrl+Shift+P` 模糊搜索执行：标签/profile/切换/分组/广播/主题/侧栏/设置/退出，面板内二段改名，`--e2e-palette` 覆盖）
- [x] GPU 渲染（addon-webgl 默认启用，创建失败/上下文丢失自动回退 DOM 渲染器，设置页可关，`--e2e-webgl` 双模式覆盖）
- [x] 自定义主题（themes 目录数据化配色方案：UI CSS 变量 + xterm 调色板，未声明字段逐项继承内建，深/浅双选择器独立，`--e2e-themes` 覆盖）
- [x] 声明式插件（manifest 注入 profile/面板命令/主题包——零代码执行零网络，`--e2e-plugins` 覆盖）
- [x] 代码级插件 API（manifest `entry`：沙箱 iframe 隔离宿主 + `tmplug://` 每插件独立 origin +
      postMessage RPC 桥上的 `termManager` API——命令/动态主题/事件/标签控制/终端读写/状态栏；
      逐插件 CSP 默认零网络，manifest 声明 + 用户批准的 origin 才放行；应用本体 CSP `connect-src
      'none'` 技术强制，`--e2e-code-plugins` 覆盖隔离/权限/CSP/卸载全链路）
- [x] 插件管理 UI（设置页：每插件一张卡片，启用开关即时拆除贡献与沙箱帧且跨重启保留，
      网络权限查看 + 重新询问按钮，打开插件目录）
- [x] 终端缓冲区搜索（`Ctrl+Shift+F`：含滚动回溯、全匹配高亮装饰 + `i/n` 计数、
      Enter/Shift+Enter 跳转、大小写/全字/正则开关、开框切标签即重跑，`--e2e-search`
      覆盖快捷键通路端到端）
- [x] 分屏（`Ctrl+Shift+D`/`E` 可任意嵌套；新 pane 跑标签的 profile 并继承源 pane
      的工作目录；`Ctrl+Alt+方向` 导航、分隔条拖拽调比例、`Ctrl+Shift+W` 优雅降级；
      tmux 是布局唯一权威——几何经 `%layout-change` + `list-panes` 对账回推，也是
      tmux 3.2a 上 pane 死亡的检测通路；分屏随会话保持与恢复存活，`--e2e-splits`
      与会话两段回归覆盖）
- [x] 窗格放大（`Ctrl+Shift+Enter` toggle：tmux `resize-pane -Z`，放大态随会话恢复
      存活；导航/分屏/关闭自动退出放大，`--e2e-zoom` 覆盖）
- [x] 可点击链接（检测出的 URL 与 OSC 8 超链接经主进程 http/https 白名单交给
      系统浏览器打开，`--e2e-links` 覆盖）
- [x] OSC 52 剪贴板（终端程序——含 ssh 远端经转发到达的序列——写本地剪贴板；
      1MB 上限、读方向不响应、设置开关、零 tmux 配置，`--e2e-links` 覆盖）
- [x] AppImage 与 rpm 打包格式（一次 `npm run dist` 产出 deb / AppImage / rpm 三格式）

## 备注

- 原计划的 node-pty 直连后端因环境安全钩子（对 execvp 式 spawn 误报"命令注入"）无法落盘，
  改为 tmux 后端反而获得会话保持能力；接口层（TmuxBackend 与原 PtyManager 同构）未来可并存。
- powerline/Nerd 字形依赖字体覆盖：默认字体栈优先 Nerd Font，也可在设置页手动选择；
  被选字体缺字形时 Chromium 会逐字形回退，缺 Nerd 字形的字体仍可能显示占位框。

## 许可

以 [MIT License](LICENSE) 开源——Copyright (c) 2026 wskgithub。`plugins-builtin/` 下的
官方内置插件属于本仓库、同一许可覆盖；社区插件保留各自的许可证。

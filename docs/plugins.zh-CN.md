# Felmux 插件开发指南

**开发新插件请先读 [API 2 与单文件包](plugin-sdk.zh-CN.md)**。下文保留 1.0 文件夹清单与共用桥接方法的参考。1.1 运行旧脚本前需要确认完整终端权限，API 2 按声明授权。

主题与插件指南 的[「声明式插件」](customization.zh-CN.md#声明式插件)与[「代码级插件」](customization.zh-CN.md#代码级插件隔离宿主)
两节是功能概览，本文是完整参考。

## 目录

1. [插件模型一览](#插件模型一览)
2. [快速开始：五分钟写一个插件](#快速开始五分钟写一个插件)
3. [安装、刷新与卸载](#安装刷新与卸载)
4. [manifest.json 字段参考](#manifestjson-字段参考)
5. [profile 字段参考](#profile-字段参考)
6. [面板命令与动作词汇](#面板命令与动作词汇)
7. [主题格式参考](#主题格式参考)
8. [代码级插件：入口与运行模型](#代码级插件入口与运行模型)
9. [termManager API 参考](#termmanager-api-参考)
10. [注册上限与校验规则总表](#注册上限与校验规则总表)
11. [调试指南](#调试指南)
12. [安全模型（安装前必读）](#安全模型安装前必读)
13. [已知限制与路线图](#已知限制与路线图)
14. [内置官方插件](#内置官方插件)
15. [示例索引](#示例索引)

## 插件模型一览

以下介绍 1.0 文件夹格式。每个插件目录包含一份 `manifest.json`。

| | 声明式（数据） | 代码级（行为） |
| --- | --- | --- |
| 组成 | manifest.json + 可选 themes/ | 同左 + `entry` 入口脚本 |
| 能贡献 | profile、面板命令、主题包 | 声明式全部 + 运行时命令/主题、事件订阅、标签操作、终端读写、状态栏项 |
| 有代码吗 | 无——纯数据 | 有——ES module，在独立沙箱帧内运行 |
| 适合 | 新终端类型、快捷动作、配色方案 | 监听输出做提示、自动化动作、状态展示 |

使用声明式插件时也要检查 profile 启动的程序和参数。需要监听事件或响应操作时，可以在旧版文件夹中同时使用声明式贡献与脚本。新版单文件包仅支持 API 2 脚本。

## 快速开始：五分钟写一个插件

```bash
mkdir -p ~/.config/term-manager/plugins/hello
cat > ~/.config/term-manager/plugins/hello/manifest.json <<'EOF'
{
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0",
  "profiles": [
    { "id": "py", "name": "Python REPL", "command": "python3", "color": "#f9e2af" }
  ],
  "commands": [
    { "id": "greet", "label": "Hello：打开设置", "keywords": "hello settings",
      "action": { "type": "open-settings" } }
  ]
}
EOF
```

然后在应用里按 `Ctrl+Shift+P` 打开命令面板（或点 `＋` 菜单、打开设置页）——**目录在此时
重扫**，新插件即时生效，无需重启：

- `＋` 菜单里出现「Python REPL」（前提：PATH 上有 `python3`，否则置灰）；
- 面板里能搜到「Hello：打个招呼」。

这就完成了一个声明式插件。要带代码，见[代码级插件](#代码级插件入口与运行模型)。

## 安装、刷新与卸载

如果设置页提示无法读取 `plugin-state.json`，所有插件会暂停启动。如果只有 `plugin-permissions.json` 无法读取，申请权限的插件会暂停。终端仍可使用，应用会保留异常文件。请退出应用，先备份开发者目录上一级的相应文件，再从已知可用的备份恢复或修复访问权限，然后重新启动。

在设置 → 插件中导入 `.tmplugin` 包，或使用开发者目录 `~/.config/term-manager/plugins/<文件夹>/`。开发时以设置显示的实际路径为准。源码目录必须是真实目录。点「重新扫描」检测内容更改，或点「重新加载」重建插件帧。禁用插件会撤下贡献项并保留配置，移除托管包会清除授权。手工安装的目录请自行移出。插件的浏览器存储会保留。

## manifest.json 字段参考

| 字段 | 必填 | 类型 | 校验规则 | 违规后果 |
| --- | --- | --- | --- | --- |
| `id` | ✅ | string | `[a-z0-9-]{1,64}`（全小写） | 整插件跳过 |
| `name` | ✅ | string | 非空，超 80 字符截断 | 整插件跳过 |
| `version` | — | string | 非空，≤32 字符 | 忽略该字段 |
| `entry` | — | string | 见下方「entry 校验」 | 只丢字段，退化为纯声明式插件 |
| `panel` | — | object | 见下方「panel 校验」 | 只丢字段，代码帧保持无头形态 |
| `permissions` | — | object | 见下方「permissions 校验」 | 坏条目逐个丢弃，全坏丢字段 |
| `profiles` | — | array | 每条按 [profile 字段](#profile-字段参考)，上限 50 条 | 坏条目逐个丢弃 |
| `commands` | — | array | 每条按[动作词汇](#面板命令与动作词汇)，上限 100 条 | 坏条目逐个丢弃 |
| （子目录）`themes/` | — | 目录 | `themes/*.json`，每个文件一份主题，上限 50 个 | 坏文件整份丢弃 |

`id` 是命名空间根，以下全局标识都从它派生（社区分发时请起一个不易撞车的名字）：

- profile 全局 id：`插件id:局部id`（如 `hello:py`）
- 主题 id：`插件id/文件名stem`（如 `hello/night`）
- 代码命令面板 key：`code:插件id:命令id`

**entry 校验**（全部通过才生效，否则丢字段 + 主进程日志）：

- 相对路径，字符集 `^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`，不得含 `..` 段；
- 以 `.js` 或 `.mjs` 结尾；
- 文件真实存在且 ≤ 1MB。

**panel 校验**（`{ "title": "文件", "icon": "icon.svg" }`——代码插件的可见形态；无
`entry` 时无意义，字段丢弃）：

- `title` 必填非空，超 40 字符截断——展示在面板 header；
- `icon` 可选：插件目录内相对路径（字符集与 entry 同规则）、`.svg`/`.png`、真实
  存在且 ≤ 256KB，经 `tmplug://` 服务渲染在面板标签上；icon 非法只丢 icon，面板保留。

声明了 `panel` 的代码插件，其沙箱 iframe 不再挂 0 尺寸隐藏容器，而是**可见地**挂进
应用右侧可开合面板（`Ctrl+Shift+G` / 标签栏文件夹按钮 / 面板命令「文件面板」三入口）。
帧常驻——面板开合纯 CSS 切换，插件 realm 不销毁。键盘随焦点直达帧内；`Esc` 关面板由
插件自行调 `tm.panel.close()`（应用随后把焦点还给终端）。

**permissions 校验**（词汇：`connect` 网络白名单 + `fs` 文件系统档位）：

```json
"permissions": {
  "connect": ["https://api.github.com", "http://127.0.0.1:8080"],
  "fs": ["read", "write"]
}
```

`connect`：

- 每条 origin 形如 `scheme://host[:port]`（不含路径）：`https://` 任意主机；`http://`
  仅放行 `localhost` / `127.0.0.1`；
- 每条 ≤200 字符，去重保序，上限 8 条；
- 批准的 origin 进插件帧 CSP 的 `connect-src`。

`fs`（档位：`read` 涵盖 `fs.list` / `fs.stat` / `fs.readText` / `fs.readBase64` /
`fs.find`；`write` 涵盖 `fs.create` / `fs.write` / `fs.mkdir` / `fs.rename` / `fs.trash` /
`fs.copy` / `fs.move`）：

- API 2 面板可申请 `pick` 或 `folder`，只读[用户选择的文件或目录](plugin-sdk.zh-CN.md#12-文件选择接口)。在「设置 → 插件 → 权限中心」可查看和撤销授权。
- 全局 `read` 和 `write` 权限适用于当前用户可访问的路径。`fs.write` 可以覆盖文件。删除走系统回收站，`rename` 拒绝覆盖，`copy` 和 `move` 的覆盖需要显式指定 `overwrite: true`。
- API 2 支持逐项取消勾选，还可选择仅本次运行有效。拒绝终端权限后脚本不会运行。API 2 插件若只请求文件或网络权限，拒绝后仍能在受限模式运行。
- 决策绑定弹窗显示的插件、来源目录、入口和声明集合。任一项变化时旧点击失效，
  需要重新确认。升级前的记录缺少来源，首次加载会再询问一次。
  同 ID 的用户插件不会继承内置插件的授权。

Linux 下不能覆盖目标的移动和改名依赖 GNU coreutils 的 `mv -nT`。
`fs.create` 与 `fs.write` 都要求父目录已经存在。

两个维度都只对带 `entry` 的插件有意义（纯声明式插件没有代码，无从调用）。

**校验文化**（沿袭 profiles.json，写插件时按此预期行为）：

- manifest 坏 JSON、缺 id/name、id 非法 → **整插件跳过**，主进程记日志；
- profiles / commands / themes 里的**坏条目逐个丢弃**，不拖累同插件好条目；
- 重复插件 id → 按目录名排序**取先**，后者跳过并记日志（本地调试撞 id 时换个目录名排前面即可）。

## profile 字段参考

| 字段 | 必填 | 类型 | 说明 |
| --- | --- | --- | --- |
| `id` | ✅ | string | 局部 id，`[A-Za-z0-9_-]{1,64}`；对外变 `插件id:局部id` |
| `name` | ✅ | string | 显示名（`＋` 菜单 / 面板 / 侧栏） |
| `command` | — | string | 可执行文件名，按 PATH 探测；找不到则菜单置灰。缺省视为恒可用 |
| `args` | — | string[] | 传给 command 的参数（列表形，不经 shell 拼接） |
| `env` | — | object | 附加环境变量（值全为 string） |
| `cwd` | — | string | 启动目录（绝对路径） |
| `color` | — | string | 标签色点（`#rrggbb`） |

profile 进 `＋` 菜单 / 侧栏 / 面板 / 默认终端选择，与内置 shell 同权。渲染层**永远不传
命令体**——`term:create` 只收 id，命令在主进程注册表里解析，插件 profile 与用户
profiles.json 同享这条安全边界。

## 面板命令与动作词汇

manifest `commands` 每条：`{ id, label, keywords?, hint?, action }`（`id`/`label`/`action`
必填，`label` ≤120、`keywords` ≤200、`hint` ≤80 字符）。动作是**封闭词汇**，五种：

| action | 字段 | 效果 |
| --- | --- | --- |
| `{ "type": "launch", "profile": "py" }` | profile = **本插件**局部 profile id | 用该 profile 开新标签。引用不存在的自家 profile → 整条命令丢弃 |
| `{ "type": "open-settings" }` | — | 打开设置页 |
| `{ "type": "toggle-sidebar" }` | — | 切换分组侧栏 |
| `{ "type": "set-theme", "mode": "dark" }` | mode = `dark` / `light` / `system` | 切界面主题三态 |
| `{ "type": "set-scheme", "id": "hello/night" }` | id 符合 `[A-Za-z0-9/_-]{1,80}` | 切配色方案（可引用任意主题：内建 `mocha`/`latte`、全局主题、`插件id/stem`）。引用的 id 运行时不存在 → 面板里置灰，不丢弃 |

面板搜索匹配 `label` 与 `keywords`（模糊子序列，大小写不敏感）；`hint` 只作展示。
面板一次最多显示 60 条匹配——大量标签时请用更具体的搜索词。

## 主题格式参考

主题既可以是插件 `themes/` 目录下的 JSON 文件（主题包，随声明式生效），也可以由代码插件
`registerTheme` 动态注册（见 API 参考）。**两者数据格式相同**：

```json
{
  "name": "Night（示例）",
  "type": "dark",
  "ui": { "bg": "#0b0d12", "accent": "#7aa2f7" },
  "terminal": { "background": "#0b0d12", "foreground": "#a9b1d6" }
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `name` | ✅ | 显示名（设置页下拉），非空，≤80 字符 |
| `type` | ✅ | `dark` 或 `light`——归属深色端还是浅色端的下拉（「跟随系统」在两端各自生效） |
| `ui` | — | 界面 CSS 变量覆盖，键见下表 |
| `terminal` | — | 终端 xterm 颜色覆盖，键见下表 |

`name` 或 `type` 非法 → 整份主题丢弃；`ui`/`terminal` 内**坏键逐个丢弃**（拼错一个颜色
不会废掉整份方案），全部丢弃时该段视同缺省。

**颜色值格式**（两种形态之外一律丢弃）：

- `#hex`：3 / 4 / 6 / 8 位（`#abc`、`#abcd`、`#aabbcc`、`#aabbccdd`）
- `rgba(R, G, B, A)`：分量 0–255，α 为 0–1 小数

**继承语义**：`ui` / `terminal` 都可整体缺省或部分声明——未声明的字段**继承同侧内建**
（UI 走 CSS 级联回退，终端在解析时显式合并内建调色板）。所以只改背景色的最小主题是合法的。

### ui 可用键（17 个）

| 键 | 影响面 |
| --- | --- |
| `bg` | 全局背景（标签栏、内容区） |
| `bg-deep` | 更深一层背景（终端容器、侧栏、设置导航列） |
| `bg-inset` | 内嵌面板背景（预览框等） |
| `surface` | 控件表面（设置行、输入框、按钮底） |
| `surface-hover` | 控件悬停表面 |
| `text` | 常规文本 |
| `text-bright` | 高亮文本（悬停、标题） |
| `accent` | 强调色（选中态、焦点、开关激活） |
| `warn` | 警示色（错误条、广播高危态） |
| `hairline` | 细分隔线 |
| `hover-wash` | 交互项悬停淡染 |
| `menu-bg` | 弹出菜单背景 |
| `kbd` | 面板快捷键角标文字 |
| `kbd-strong` | 角标悬停强调 |
| `thumb` | 滚动条滑块 |
| `thumb-hover` | 滑块悬停 |
| `thumb-active` | 滑块按下 |

### terminal 可用键（22 个）

`background`、`foreground`、`cursor`、`cursorAccent`、`selectionBackground`、
`selectionForeground`，以及 ANSI 16 色：`black` `red` `green` `yellow` `blue` `magenta`
`cyan` `white` `brightBlack` `brightRed` `brightGreen` `brightYellow` `brightBlue`
`brightMagenta` `brightCyan` `brightWhite`。

> 键名与 xterm 的 ITheme 对齐；内建参考配色（Catppuccin Mocha / Latte）见
> `src/shared/themes.ts`，可直接抄一份改。

### 主题包与全局主题目录

- 插件主题包：`<插件目录>/themes/<stem>.json`，stem 须符合 `[A-Za-z0-9_-]{1,64}`，
  注册 id 为 `插件id/stem`；
- 全局主题目录：`~/.config/term-manager/themes/<stem>.json`（不带命名空间，stem 即 id），
  `mocha` / `latte` 为保留字；
- 两者都进设置页「深色配色 / 浅色配色」下拉，按 `type` 分端。

## 代码级插件：入口与运行模型

manifest 加 `"entry": "main.mjs"` 即升级为代码级插件：

```
plugins/my-tools/
├─ manifest.json      { "id": "my-tools", "name": "My Tools", "version": "1.0.0", "entry": "main.mjs" }
├─ main.mjs           入口（ES module）
└─ lib/…              可选：被 main.mjs 相对 import 的其他文件
```

运行模型要点：

1. **加载方式（隔离宿主）**：应用为每个代码插件创建一个**沙箱 iframe**，加载主进程
   合成的宿主页 `tmplug://<插件id>/__tmplug_host__?entry=main.mjs`（每插件独立 origin），
   宿主页里再以 `<script type="module">` 加载你的入口。插件帧与界面**跨源隔离**——碰不到
   界面 DOM 与 `window.api`，唯一通道是帧内桥暴露的 `termManager` API（postMessage RPC：
   带返回值的方法是异步的，见下）。沙箱属性为 `allow-scripts allow-same-origin`，帧有自己
   origin 的 localStorage。
2. **样板**：第一行拿到命名空间化 API——`init` 的参数必须与 manifest 的 `id` 完全一致：

   ```js
   const tm = termManager.init('my-tools')
   ```

   `init` 幂等（同 id 重复调用返回同一对象）；id 拼错或 entry 被校验丢弃时抛错
   （查主进程日志，见[调试指南](#调试指南)）。
3. **多文件**：`main.mjs` 可相对 import 插件目录内其他文件（`import './lib/util.js'`），
   也支持动态 `import()`。`tmplug://` 只服务插件目录内的白名单类型：
   `.js` `.mjs` `.css` `.json` `.png` `.svg`——引用其他类型（如 `.txt`）会 403 导致模块
   加载失败。
4. **运行环境是渲染层，不是 Node**：没有 `require` / `fs` / `process`，也没有 npm 的
   包名解析——`import 'lodash'` 这种裸说明符无法解析。需要第三方库时，用 esbuild 之类
   打包成单文件再当 entry。本地文件访问以**权限门控的 RPC** 形式提供（`tm.fs.*`，见
   API 参考）——每次调用都在主进程校验并执行，帧自身永远不碰文件系统。
5. **持久化**：v1 没有插件专用存储 API。`localStorage` 可用且**天然隔离**——插件帧的
   origin 是 `tmplug://<插件id>/`，与界面、与其他插件都不同源（键名无需再加前缀）。同 ID 重装时可能读到此前保存的数据。
6. **错误隔离**：你的命令执行、事件监听器、数据订阅、状态栏点击回调抛错时，应用会捕获
   并记 console 错误，不会崩溃或拖累其他插件。但**加载失败不重试**（见刷新语义）。

## termManager API 参考

完整类型定义在 [`src/shared/contracts/plugins.ts`](../src/shared/contracts/plugins.ts) 的 `TmScopedApi`（IDE 补全可
直接引用该文件）。以下按分组展开。

### 通用

```ts
tm.version            // '1'
tm.info               // { id, name, version? } —— 来自 manifest
```

> **隔离宿主的异步语义**：API 经 postMessage RPC 落地，带返回值的方法——`registerCommand`、
> `registerTheme`、`tabs.list`、`tabs.active`——返回 **Promise**（如 `const ok = await
> tm.registerCommand(…)`、`const tabs = await tm.tabs.list()`）。不关心返回值时可以不
> await，语义不变；事件/数据订阅返回的取消函数仍是同步函数。

### 命令：进命令面板

```ts
const ok = tm.registerCommand({
  id: 'build',                       // 局部 id：[A-Za-z0-9_-]{1,64}
  label: 'My Tools：跑构建',          // 必填非空，≤120 字符
  keywords: 'build make',            // 可选，参与面板模糊搜索，≤200 字符
  hint: '在当前标签执行',             // 可选，面板内展示，≤80 字符
  run: () => { /* 同步或 async */ }  // 必填函数
})
tm.unregisterCommand('build')
```

- 返回 `boolean`：参数不合法或超上限时 `false`（静默，不打断脚本）；
- 面板 key 为 `code:my-tools:build`，用户搜索 `label` 与 `keywords`；
- **同 id 重复注册 = 覆盖**旧定义（可用于更新文案/回调）。

### 主题：动态注册配色

```ts
tm.registerTheme({
  id: 'midnight',        // 局部 id，注册后全局 id 为 my-tools/midnight
  name: 'Midnight',
  type: 'dark',
  ui: { bg: '#0b0d12' },
  terminal: { background: '#0b0d12', foreground: '#a9b1d6' }
})
tm.unregisterTheme('midnight')   // 参数是局部 id
```

数据格式与[主题文件](#主题格式参考)完全相同（共用同一套校验），注册后即时出现在设置页
对应端的下拉里。返回 `boolean`，`name`/`type` 非法整份拒绝、坏颜色字段逐个丢弃。

### 事件：订阅应用变化

```ts
const off = tm.on('tab-created', (e) => console.log(e.id, e.profileId))
off()   // 取消订阅（也可以不存，插件卸载时统一摘除）
```

| 事件 | 负载 | 时机 |
| --- | --- | --- |
| `tab-created` | `{ id, profileId? }` | 新标签创建 |
| `tab-closed` | `{ id }` | 标签关闭 |
| `tab-activated` | `{ id }` | 活跃标签切换（含 Ctrl+Tab） |
| `tab-renamed` | `{ id, title }` | 标签改名（含双击重命名） |
| `language-changed` | `{ language }`，实际语言为 `en` 或 `zh-CN` | 界面语言变化。原地更新文案可保留面板状态。 |
| `theme-changed` | `{ theme }`，`theme` 为 `dark`/`light`/`system` | 界面主题三态切换 |
| `scheme-changed` | `{ schemeId }` | 生效配色方案变化（深/浅任一端） |

监听器抛错被捕获，不影响应用与其他监听器。

### 标签：查询与操作

```ts
tm.tabs.list()      // TermInfo[]：{ id, profileId, title, color?, pinned?, groupId? }（副本，可随意改）
tm.tabs.active()    // 当前活跃标签 id（无标签时 undefined）
tm.tabs.activate(id)     // 切换（id 不存在时静默忽略）
const info = await tm.tabs.create()            // 新标签：默认终端（默认 profile → 首个可用）
const info2 = await tm.tabs.create('my-tools:sh', '/tmp')  // 指定 profile（全局 id）与目录
```

`create` 返回 `Promise<TermInfo | undefined>`——后端不可用（如 tmux 缺失）时 `undefined`。
注意 `profileId` 用**全局 id**：插件自己的 profile 是 `插件id:局部id`，内置/用户 profile
用其原 id。

### 界面：与 manifest 动作词汇同效

```ts
tm.ui.setTheme('dark')      // 'dark' | 'light' | 'system'
tm.ui.setScheme('my-tools/midnight')  // 只接受当前主题列表里存在的 id（内建/全局/插件包/动态注册）
tm.ui.toggleSidebar()
tm.ui.openSettings()
const language = await tm.ui.language() // 'en' 或 'zh-CN'，跟随系统时也返回实际语言
const colors = await tm.ui.colors()   // 当前方案的 ui 配色令牌（见下）
```

`setScheme` 按目标主题的 `type` 自动落到深色端或浅色端的设置；id 不存在时静默忽略。
`colors()` 返回**当前生效方案的 17 个 ui 键**（`bg`、`surface`、`accent`……与主题文件
同键名）到当前 CSS 值的映射——面板类插件自绘 UI 的主题适配数据源，`scheme-changed`
事件后重拉即可跟随切换。

### 终端：读输出流与写输入

```ts
// 读：订阅某标签的实时输出（从订阅时刻起，不含历史回放；data 为已解码文本，多字节字符保证完整）
const off = tm.terminals.subscribe(tabId, (data) => {
  if (data.includes('DONE')) tm.statusbar.setItem('done', { text: '✓ DONE' })
})

// 写：向指定标签注入输入（直达 tmux，不经广播扇出）
tm.terminals.write(tabId, 'make -j4\n')

// 那个标签此刻在哪个目录？活动 pane 的当前工作目录
const cwd = await tm.terminals.cwd(tabId)   // '/home/me/project' | undefined
```

`write` 的约束（不满足时**静默无效**）：`tabId` 必须是 `tabs.list()` 里存在的标签；
单次数据 ≤ 16384 字符；空串无效。`cwd` 对不存在的标签或后端未就绪时 resolve
`undefined`——按尽力而为对待（文件面板的「跟随终端」靠它）。

> ⚠️ `write` 能向终端注入任意 shell 命令——这是 v1 的能力边界现状，见
> [安全模型](#安全模型安装前必读)。请在插件 README 里向你的用户声明你会写什么。

### 文件：权限门控的文件系统访问

经 `permissions.fs` 声明（见 manifest 参考）。所有调用都到主进程执行——档位检查、
路径防御、大小上限全部在主进程收口，帧自身不碰文件系统。方法在拒绝/出错时**抛异常**
（帧桥把主进程的 `{ok:false,error}` 归一成异常——`try/catch` 是唯一要写的模式）：

```ts
const { entries, truncated } = await tm.fs.list('/home/me/project')
// entries: { name, kind: 'dir'|'file'|'symlink'|'other', size, mtime }[]（原始 stat
// 数据，排序是插件自己的事）；单目录上限 20000 条（截断时 truncated=true）
const st = await tm.fs.stat('/path/to/file')       // 符号链接附 target
const text = await tm.fs.readText('/path/to/file') // { text, size, truncated }：≤2MB；
//                                                   行数上限由插件自己控制；前 8KB 含
//                                                   NUL 判二进制拒绝
const blob = await tm.fs.readBase64('/img.png')    // { data, size, truncated }：≤8MB（图片预览）
await tm.fs.create('/path/new.txt')                // 排他创建空文件，已有同名项则失败
await tm.fs.write('/path/new.txt', '内容')          // 新建或覆盖，最多 1 MB
await tm.fs.mkdir('/path/new-dir')                 // 递归
await tm.fs.rename('/from', '/to')                 // 目标已存在即拒绝
await tm.fs.trash('/path')                         // 唯一的删除通路——系统回收站
await tm.fs.copy('/from', '/to')                   // 文件或目录树；目标已存在即拒绝（显式
//                                                   { overwrite: true } 才覆盖）；单次 ≤2GiB /
//                                                   ≤20000 项；目标不得位于源内部
await tm.fs.move('/from', '/to')                   // 同盘 rename；跨盘复制后删源（删源只发生
//                                                   在移动语义内部，对外无真删通路）；防御同 copy
const { items } = await tm.fs.find('/home/me', 'notes')
// items: { rel, kind, size, mtime }[]——按 basename 大小写不敏感子序列匹配；
// 深度 ≤6、遍历 ≤50000、结果 ≤200（超限 truncated 标记）
```

防御（全部在主进程 `src/main/plugins/pluginFs.ts` 收口）：路径必须绝对、无 NUL、≤4096 字符；
单插件在飞并发 ≤8（病态插件打不满主进程 IO——调用请自行串行）。未授权插件的
write 档操作与读同样失败——gate 是对称的。

### 面板：可见宿主

```ts
tm.panel.close()   // 请求应用收起面板并把焦点还给终端
```

只对声明了 `panel` 的插件有意义（否则为空操作）。这是「Esc 关面板」约定的帧内侧
一半：应用不拦截你帧内的按键。

### 状态栏：底部展示位

```ts
tm.statusbar.setItem('clock', { text: '⏳', color: '#a6e3a1', tooltip: '当前任务', onClick: () => {} })
tm.statusbar.setItem('clock', null)   // 删除该项
```

- `itemId`：`[A-Za-z0-9_-]{1,64}`；同 id 重复设置 = 更新（是插件刷新自己状态位的正道，
  不会累计上限）；
- `text` 必填非空 ≤200；`color`/`tooltip` 可选（格式同[主题颜色](#主题格式参考)）；
  `onClick` 存在时该项呈可点击样式，点击后应用自动把键盘焦点归还终端；
- 底部状态栏**仅当存在至少一个插件项时才渲染**——没有插件项的应用视觉与 v1 之前完全一致；
- tooltip 展示时会自动前缀插件名，用户永远看得出哪项来自哪个插件。

## 注册上限与校验规则总表

防病态插件的单插件上限（超限时注册调用静默返回 `false` / 无操作）：

| 注册物 | 上限 | 其他约束 |
| --- | --- | --- |
| manifest profiles | 50 条 | — |
| manifest commands | 100 条 | — |
| manifest 主题包文件 | 50 个 | — |
| `registerCommand` | 50 条 | label≤120 / keywords≤200 / hint≤80 |
| `registerTheme` | 20 份 | — |
| `statusbar.setItem` | 8 项 | text≤200 / tooltip≤200 |
| 事件监听器（`on`，全部事件合计） | 64 个 | — |
| 终端数据订阅（`subscribe`，全部标签合计） | 32 个 | — |
| `terminals.write` 单次 | ≤ 16384 字符 | 目标标签须存在 |
| `fs.list` 单目录 | ≤ 20000 条 | 截断时 `truncated: true` |
| `fs.readText` | ≤ 2MB | 二进制（前 8KB 含 NUL）拒绝 |
| `fs.readBase64` | ≤ 8MB | 截断负载有标记 |
| `fs.write` 内容 | ≤ 1MB | 父目录必须已存在 |
| `fs.copy` / `fs.move` 单次 | ≤ 2GiB、≤ 20000 项 | 目标已存在即拒（或 `overwrite`）；目标不得位于源内部 |
| `fs.find` | 深度 ≤ 6、遍历 ≤ 50000、结果 ≤ 200 | 关键词非空；超限 `truncated` 标记 |
| `fs.*` 单插件在飞 | 8 个 | 超出直接拒绝，不排队 |
| 面板 icon 文件 | ≤ 256KB | `.svg` / `.png` |
| entry 文件 | ≤ 1MB | `.js` / `.mjs` |

字符集规则集中处：

| 标识 | 规则 |
| --- | --- |
| 插件 id（manifest） | `[a-z0-9-]{1,64}` |
| 局部 id（命令/主题/状态栏/profile/主题文件名） | `[A-Za-z0-9_-]{1,64}` |
| entry 相对路径 | `^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$` 且无 `..` 段 |
| `set-scheme` 引用 id | `[A-Za-z0-9/_-]{1,80}` |

## 调试指南

**日志分两处**：

| 日志 | 去处 | 怎么看 |
| --- | --- | --- |
| manifest 校验（`[plugins] …` / `[themes] …`）、profile 探测 | 主进程 console | 从终端启动应用即可看到：源码 `npx electron .`，安装版 `term-manager` |
| 插件脚本运行时（console.error、未捕获 Promise、脚本加载失败 `[plugin-host] …`） | 渲染层 console | 用 Chromium 调试通道：`term-manager --remote-debugging-port=9222`（源码跑则是 `npx electron . --remote-debugging-port=9222`）启动，再用任意 Chromium 系浏览器开 `http://127.0.0.1:9222` 选页面进 DevTools（CDP 是独立调试通道，不受生产 CSP 影响）。源码开发时 `npm run dev` 亦可 |

> 注意 userData 路径：源码直跑（`npx electron .` 或 `npm run dev`）的 userData 是
> `~/.config/term-manager`；`npx electron out/main/index.js` 则是 `~/.config/Electron`
> （plugins 目录跟着走）。调试插件时用前者，与安装版路径一致。

**常见症状速查**：

| 症状 | 排查 |
| --- | --- |
| `termManager.init: 未知插件 id` | init 参数与 manifest `id` 不一致；或 entry 校验失败被丢弃（看主进程 `[plugins]` 日志：路径非法/文件缺失/超 1MB） |
| 脚本没执行、也没报错 | 确认 entry 有效，打开按需加载的面板。在插件中心查看状态、重新授权或重载。 |
| `[plugin-host] 脚本加载失败 / 帧内错误: tmplug://…` | 路径拼错；import 了白名单外类型（`.txt` 等）；import 的文件超目录边界；`帧内错误` 前缀是插件运行期异常的回传（含 stack） |
| `registerCommand` 返回 false | id 字符集 / label 空 / 超单插件上限（见总表） |
| 命令在面板搜不到 | 先输更具体的关键词（面板最多显示 60 条匹配）；确认注册时返回了 true |
| `terminals.write` 没反应 | 标签 id 不在 `tabs.list()`；数据超 16KB；空串 |
| 主题没进下拉 | `name`/`type` 缺失或非法整份被弃（主进程 `[themes]` 日志）；`type` 与你看的下拉端不对应 |
| profile 置灰 | `command` 按 PATH 探测不到——换绝对可用性更高的命令名，或接受置灰语义 |

**参考实现**：e2e 套件 `--e2e-plugins` / `--e2e-code-plugins`（用法见[回归测试](testing.zh-CN.md)）
内置了好/坏插件夹具，断言覆盖本文提到的绝大多数行为，可当可执行规范读。

## 安全模型（安装前必读）

1. **运行环境**。每个脚本插件运行在独立来源的沙箱帧中。它通过 `termManager` 访问宿主。相同 ID 共享 `tmplug://` 来源和本地数据，更新前请核对作者与发布来源。
2. **网络请求**。每个插件的 CSP 只将用户批准的来源加入 `connect-src`。例如，需要请求 GitHub API 的插件可声明 `https://api.github.com`。声明发生变化时需要重新授权。
3. **终端访问**。输出可能包含凭证，写入终端可以执行 Shell 命令，启动标签能运行已配置的程序。Shell 和这些程序拥有自己的网络和文件访问能力。审批前请考虑这些影响。
4. **文件访问**。主进程在 `src/main/plugins/pluginFs.ts` 校验权限、路径与大小。写权限包括覆盖文件的能力，范围可达当前用户可写的路径。
5. **持久权限决策** 保存在 `plugin-permissions.json`。拒绝终端权限后不运行脚本。仅请求文件或网络的 API 2 插件仍可在受限模式下运行。

## 已知限制与路线图

API 2 支持逐项取消勾选，还可选择仅本次运行有效。同时显示一个插件面板，切换后默认保留已打开的帧。需要长期保存的数据请自行持久化。

## 内置官方插件

安装包的 `resources/plugins/` 来自仓库 `plugins-builtin/`。内置插件优先于同名用户目录和包。所有插件共用桥接方法、权限门控与禁用开关。

## 示例索引

| 示例 | 内容 |
| --- | --- |
| [`docs/examples/declarative-plugin/`](examples/declarative-plugin/) | 声明式插件：profile + 面板命令（launch/open-settings）+ 主题包，零代码 |
| [`docs/examples/code-plugin/`](examples/code-plugin/) | 代码级插件：命令 / 动态主题 / 事件 / 状态栏（含可点击项）全 API 分组演示 |
| [`plugins-builtin/files/`](../plugins-builtin/files/) | 官方内置插件：一个完整的面板插件——可见宿主 + `fs` 读写 + 终端联动 + 主题适配，自带键位表与虚拟滚动列表 |
| [命令片段](../plugins-builtin/snippets/) · [日志观察器](../plugins-builtin/log-lens/) · [JSON 工具箱](../plugins-builtin/json-lab/) | API 2 按需加载面板 |
| [专注计时器](../examples/focus-timer/) | 单文件分发示例 |
| 主题与插件指南「声明式插件」「代码级插件」节 | 功能概览与安全模型 |

附加示例见 [Git 工作台](../plugins-builtin/git-workbench/)、[系统监控](../plugins-builtin/system-monitor/)、[任务通知](../plugins-builtin/task-notes/)、[编码转换](../plugins-builtin/codec/)与[文本统计](../examples/text-stats/)。

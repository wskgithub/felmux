# 主题与插件

[首页](../README.zh-CN.md) · [English](customization.md)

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
上限与调试——见 **[docs/plugins.zh-CN.md](plugins.zh-CN.md)**，配套可拷贝示例在
[docs/examples/declarative-plugin/](examples/declarative-plugin/) 与
[docs/examples/code-plugin/](examples/code-plugin/)。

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
| 事件 | `on('tab-created' / 'tab-closed' / 'tab-activated' / 'tab-renamed' / 'theme-changed' / 'scheme-changed' / 'language-changed', cb)`，返回取消函数 |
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

完整可拷贝示例见 [`docs/examples/code-plugin/`](examples/code-plugin/)；
API 逐组讲解、权限与 CSP 说明、上限总表与调试方法见[插件开发指南](plugins.zh-CN.md)。

**管理已安装的插件**——设置 → 插件：每个已装插件一张卡片（名称、版本、
声明式/代码级类型）带**启用开关**——禁用即时移除其全部贡献（profile、命令、
主题）并销毁沙箱帧，状态跨重启保留（`plugin-state.json`）。声明了网络权限的
代码级插件逐条列出 origin 与授权状态，并有一个**重新询问**按钮：清除已存
决策、重新弹批准框（拒绝即保持零网络）。插件目录路径旁有「打开目录」按钮；
文件夹增删仍是安装/卸载的语义。

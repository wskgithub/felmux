# 主题与插件

[首页](../README.zh-CN.md) · [English](customization.md)

## 自定义主题

1.4 开发版在 Catppuccin Mocha 和 Latte 之外新增了夜航和晨光。要添加自定义配色，往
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

声明式插件使用清单提供数据。`~/.config/term-manager/plugins/` 下一个带 `manifest.json`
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
- 声明式插件仍以文件夹分发。请先核对启动命令和参数。内置插件优先于同名托管包和开发者目录中的插件。

想自己写插件？完整开发指南——manifest 字段、校验规则、主题格式、代码级 API、
上限与调试——见 **[docs/plugins.zh-CN.md](plugins.zh-CN.md)**，配套可拷贝示例在
[docs/examples/declarative-plugin/](examples/declarative-plugin/) 与
[docs/examples/code-plugin/](examples/code-plugin/)。

## 代码级插件（隔离宿主）

新插件请使用 [API 2 脚手架与打包工具](plugin-sdk.zh-CN.md)。下列示例使用旧版文件夹格式，运行前需确认完整终端权限。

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

API 面（v1；完整类型见 `src/shared/contracts/plugins.ts` 的 `TmScopedApi`）。隔离宿主下 API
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

### 授权与维护

在 **设置 → 插件** 查看来源、权限与运行状态。API 2 面板默认首次打开时加载。API 2 支持逐项取消勾选，还可选择仅本次运行有效。拒绝终端权限后脚本不会启动，只有网络或文件请求的脚本被拒绝后仍能以受限模式运行。来源或内容改变后需要重新确认。

- 网络请求受插件的 CSP 限制。声明并获批的来源才会加入 `connect-src`。终端写入能执行 Shell 命令，文件授权的范围是当前用户可以访问的文件，请仅安装可信插件。
- 禁用或重新加载会销毁旧帧并清理注册项。移除单文件包会清除其授权，开发者目录中的插件请手动移走。同 ID 的插件可读到此前保留的浏览器本地数据。

查看[单文件包与授权示例](plugin-sdk.zh-CN.md)、[接口参考](plugins.zh-CN.md)和[旧版脚本示例](examples/code-plugin/)。

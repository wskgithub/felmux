# 使用 API 2 为 Felmux 编写插件

[English](plugin-sdk.md) · [完整接口参考](plugins.zh-CN.md) · [计时器源码](../examples/focus-timer/main.js)

## 从空目录到可安装的面板

在仓库根目录准备好 Node.js 22 和 npm 依赖（首次运行 `npm ci`）。在一个新的临时目录中创建示例。

```bash
work=$(mktemp -d)
npm run plugin -- create "$work/my-panel"
npm run plugin -- check "$work/my-panel"
npm run plugin -- pack "$work/my-panel" "$work/my-panel.tmplugin"
npm run plugin -- check "$work/my-panel.tmplugin"
echo "$work"
```

最后两次校验打印相同的 SHA-256。进入 **设置 → 插件 → 安装插件包**，选择输出文件，检查作者、版本、加载方式、权限与摘要。确认安装，再点「打开面板」。
切换应用语言，问候语会即时更新。打包工具拒绝覆盖已有文件。迭代时请换一个输出文件名，更新版本后再次导入。同 ID 新包会显示旧版和新版，支持手动回到以前保存的包。

日常开发也可以把源码目录放进「开发者目录」。修改后点「重新扫描」。重载会移除旧帧、计时器、运行期命令和订阅，面板中未保存的输入可能丢失。不要同时用两种方式安装同一插件。

## 本地签名

完成上面的示例后，可以用一次性测试密钥练习签名。

```bash
npm run plugin -- keygen "$work/publisher.pem"
npm run plugin -- sign "$work/my-panel.tmplugin" "$work/publisher.pem" "$work/my-panel-signed.tmplugin"
npm run plugin -- check "$work/my-panel-signed.tmplugin"
```

三条命令输出的 `Ed25519` 密钥指纹应相同。签名后 `OK` 行里的包摘要会变化。格式 2 包含原始格式 1 文本、公钥和签名，外层文件仍须小于等于 2 MiB。私钥为未加密 PEM 文件，创建权限为 0600，命令不会覆盖已有文件。正式使用时将私钥放在仓库和插件目录之外，安全备份并在后续版本中复用。

首次安装前，请通过独立渠道向发布者核对指纹。签名本身不能确认密钥持有人的真实身份。更新和回退须使用同一密钥，卸载后密钥绑定与本地数据一起保留。暂不支持密钥轮换。签名包与未签名包不能直接互相覆盖。其他发布者或开发分支请使用新的插件 ID。

## TypeScript 与调试

```bash
work=$(mktemp -d)
npm run plugin -- create-ts "$work/my-panel"
npm run plugin -- build "$work/my-panel" "$work/my-panel.tmplugin"
npm run plugin -- check "$work/my-panel.tmplugin"
```

脚手架从共享接口生成 `term-manager.d.ts`，包含插件能用的类型。编辑 `main.ts`，清单的 `entry` 保持 `main.js`。`build` 先运行严格类型检查，再打包浏览器模块。保留 `main.js` 给编译产物。只对信任的源码运行构建工具。

应用和 CLI 会解析 JavaScript 语法，检查包内相对导入、再导出和字符串字面量动态导入。使用 `./helper.js` 这样的路径。变量路径、裸模块名、外部 URL 和缺失文件无法通过校验。静态检查无法保证命名导出存在或脚本初始化成功。调试时先在「运行诊断」检查启动耗时、订阅、错误信息，再选择重新加载。托管包更新后保留一份旧包，回退前核对版本、作者、权限与摘要。回退不恢复本地数据。移除会连同备份一起删除。

## 声明行为

```json
{
  "apiVersion": 2,
  "id": "my-panel",
  "name": "我的面板",
  "version": "1.0.0",
  "author": "Example",
  "description": "显示问候语",
  "locale": { "name": "My panel", "description": "Shows a greeting", "title": "Hello" },
  "entry": "main.js",
  "panel": { "title": "问候" },
  "activation": "panel"
}
```

- `id` 必须以小写字母开头，随后可用小写字母、数字和连字符，最多 64 个字符。内置 ID 优先，其次是已安装包和开发目录。ID 同时决定本地存储的来源，发布后请保持稳定。
- `entry` 是相对路径，指向一个非空 JS 模块。面板默认首次打开时加载。需要从启动时就注册命令或状态栏的插件可使用 `activation: "startup"`。无面板插件默认使用该模式。
- `termManager.init('my-panel')` 返回 [TmScopedApi](../src/shared/contracts/plugins.ts)。在入口调用 `tm.panel.useTheme()` 可使用宿主提供的表单样式和主题变量。通过 `tm.ui.language()` 获取初始语言，并订阅 `language-changed`。用户在插件中心看到的英文名来自可选的 `locale` 字段。
- 一个包是 UTF-8 JSON，外层为 `{ "format": 1, "files": { "manifest.json": "...", "main.js": "..." } }`。最多 2 MiB、64 个文本文件、单文件 1,000,000 字节，清单最多 64 KiB。只打包 .js、.mjs、.css、.json、.svg 资源。使用以字母或数字开头的 ASCII 文件名。隐藏文件和 node_modules 会被忽略，拒绝符号链接。请在干净的发布目录打包，检查文件列表，避免带入私有配置。

## 1.4 面板控件

从 1.4.0 起，`create` 和 `create-ts` 生成的示例直接使用 `tm.panel.useKit(render)`。每个面板初始化一次。首次取得语言或切换语言时会调用 `render`，主题变量随宿主更新。若要兼容旧版，可继续使用 `useTheme()` 和原来的语言事件。

```js
const tm = termManager.init('my-panel')
const ui = tm.panel.useKit(render)
const title = ui.el('h2')
const copy = ui.el('button', 'primary')
const header = ui.el('header')
header.append(title, copy)
document.body.append(header)
function render() {
  title.textContent = ui.t('本地工具', 'Local tools')
  copy.textContent = ui.t('复制', 'Copy')
}
copy.onclick = () => ui.copy(title.textContent)
```

- `ui.el(tag, className, text)` 用纯文本创建节点。用 `.tools` 放置工具栏，`.segments` 配合按钮的 `aria-pressed` 表示选择。用 `.badge`、`.empty`、`.timeline`、`.event` 和 `.editor` 显示状态、空白提示、时间线及文本区。主题变量包括 `--ink`、`--amber`、`--muted` 和 `--line`。
- `ui.feedback(text)` 短暂显示状态。复制要由当前面板的用户操作触发。自定义布局可用 `tm.panel.copyText(text)` 获取成功与否，自行给出反馈。两者均无剪贴板读取接口。
- Ctrl+F 定位第一个搜索框，Esc 先清空搜索，再收起面板。重绘时保留用户输入，隐藏时停掉采样和输出订阅。用 260 像素宽度检查双语控件和长路径。
- `tm.terminals.has(scope)` 报告这个帧启动时已获准的终端权限。可用它禁用对应控件并提示用户，宿主仍逐次校验请求。
- `await tm.terminals.writeChecked(id, data)` 返回宿主是否接受输入，缺少 `terminal.input` 权限时会拒绝请求。返回成功不表示命令已经执行。

## 权限与生命周期

按需声明 `permissions`。例如日志观察器声明 `{"terminal":["tabs","output"]}`。API 2 支持逐项取消勾选，还可选择仅本次运行有效。来源或内容改变时需要重新确认。带终端权限的插件被拒绝后不会运行。仅请求网络或文件的脚本被拒绝后仍可运行，但没有相应访问能力。

| 声明 | 允许调用 |
| --- | --- |
| terminal.tabs | 标签列表、当前标签、切换、工作目录和 tab 事件 |
| terminal.output | `tm.terminals.subscribe(id, (data, dropped) => ...)`，新输出可能包含密钥等信息 |
| terminal.input | `tm.terminals.write`，拥有执行 Shell 命令的能力 |
| terminal.create | `tm.tabs.create`，可以启动已配置的程序 |
| terminal.selection | `tm.editor.selection()`，至多 65,536 个 UTF-16 码元 |
| terminal.tasks | `tm.on('task-completed', cb)` 提供标签 ID、退出码和耗时，需要 OSC 133 |
| terminal.git | `tm.insights.git()` 读取当前仓库状态、最近 12 条提交和代码差异 |
| terminal.system | `tm.insights.system()` 读取 CPU、内存、根分区和负载 |
| fs | 数组。可选 `pick` 单文件、`folder` 所选目录，或 `read` 和 `write` 全局文件权限 |
| connect | 最多 8 个 HTTPS 来源，HTTP 仅支持 localhost 和 127.0.0.1 |

订阅返回取消函数。API 2 按插件和标签合并约 40 ms 内的输出，每批保留最后 65,536 个 UTF-16 码元，第二个参数表示本批丢弃的码元数。适用于实时观察，不适合无损存档。关闭面板会保留帧，使用 `panel-visibility` 在隐藏时停止耗时工作。[日志观察器](../plugins-builtin/log-lens/main.js)展示订阅方法和停止逻辑。

1.0 的声明式 profile、命令或主题继续使用[文件夹格式](plugins.zh-CN.md)。旧脚本运行前要确认完整终端权限。旧版授权记录不能自动沿用。点「移除」会删除托管包并清除授权，保留该 ID 的浏览器本地数据。移除手动安装的插件时请自行移走目录。

### 开发约定

- `tm.workspace.active()` 需要 `terminal.tabs`，返回活动标签 ID 与当前工作目录。读取 Git 和系统信息的调用间隔至少 500 ms。请处理拒绝、无仓库和超时。
- `tm.storage` 与 `tm.settings` 各有自己的键空间，均提供同步 `get`、`set` 和 `remove`。键名最多 96 个字符，序列化后单值最多 65,536 个 UTF-16 码元。数据保存在当前插件来源的 localStorage，请勿保存凭据。
- `await tm.i18n.text('中文','English')` 根据应用语言选文案。`tm.commands.execute(id)` 执行本插件注册的命令。`tm.notifications.show(text)` 显示应用内提示，每个插件至少间隔三秒。
- 面板清单可设置整数 `suspendAfter`（1 到 86400 秒）。隐藏超时后销毁沙箱帧，重新打开时重新加载。默认保留。界面也支持手动休眠。请先持久化需要恢复的输入。
- 使用「拒绝」将阻止请求终端权限的脚本启动。选择部分权限时脚本仍会运行，未授权的调用会失败或被忽略。全局 `read` 和 `write` 权限覆盖当前用户可访问的路径。

## 1.2 文件选择接口

[测试报告源码](../examples/test-explorer/main.js)使用 `"permissions": {"fs":["pick","folder"]}`。只申请实际需要的权限。请在可见面板的点击事件里调用选择器，处理取消（返回 `null`）和拒绝授权等错误。

- `await tm.fs.pickText()` 返回 `{name, text}`，不提供完整路径。
- `await tm.fs.pickFolder()` 返回 `{name, files, token, truncated}`。只检查目录第一层的前 2,000 项，列出其中的普通文件。该授权可以读取所列的全部文本文件，包括隐藏文件。
- `await tm.fs.readFolderText(token, name)` 读取列表中的文件。跳过符号链接和子目录。重新选择目录、撤销授权、禁用插件或退出应用后令牌失效。请勿保存令牌。
- 两种方式只读取不超过 2,000,000 字节的 UTF-8 文本，均不授予写权限。旧版 API 2 宿主不支持这两个档位和签名包。

## 与社区分享

可以在自己的仓库发布包、源码和许可证，独立公布 SHA-256，再通过 [GitHub 议题](https://github.com/wskgithub/term-manager/issues)介绍用途、支持版本、所需权限、数据保存位置和复现步骤。贡献示例时请附中英文说明，并验证拒绝权限、重复启停和窄窗口。示例包的作者名称和摘要都不能证明发布者身份，只安装可信来源的代码。当前没有在线商店或自动更新。
## 调试与社区目录

运行 `npm run plugin:dev -- "$work/my-panel"`。JS 目录、TypeScript 项目和包都可以在单独的临时配置中预览。通过命令面板打开插件，在设置的运行页查看错误。修改后退出并重新运行。日志和配置保留在终端显示的临时目录。请仅调试信任的项目，隔离配置无法限制已授权的主机操作。

用前面签好的包生成审核材料。这里的 MIT 仅适用于采用该许可的示例。

```bash
npm run plugin -- inspect "$work/my-panel-signed.tmplugin"
npm run plugin -- submit "$work/my-panel-signed.tmplugin" "$work/review" MIT
npm run plugin -- index "$work/review" "$work/review/index.json"
```

作者补全 REVIEW.md 中的源码版本、授权说明和复测步骤。审核者独立核对指纹，检查代码、资源、许可证、升级与回退。将通过审核的各对 `<id>.tmplugin` 和 `<id>.tmplugin.json` 放入一个目录，再运行 index。它复核签名与元数据并生成新文件，不会替代人工审核。仅将 index.json 和对应的包放到同一 HTTPS 目录，私钥永远不要上传。

在「设置 → 插件 → 发现」填写 index.json 的完整地址，手动加载。可按作者或名称搜索，更新页仅显示同一密钥的更高版本。下载预览会核验摘要、签名和元数据，请核对权限后再安装。应用只记住上次成功的地址，不自动连接。点击「清除地址」删除记录。禁止重定向、查询参数和凭据。索引最多 200 条、256 KiB，单包最多 2 MiB，单次请求上限 12 秒。

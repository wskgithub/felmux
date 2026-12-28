# Felmux 1.4.0 · 用户体验专项 / User experience

**品牌名已确定为 Felmux。** 名字取自英文 *feline*（猫科的）和 *multiplexer*（复用器）。中英文界面都写作 **Felmux**，沿用夜班猫标志。设置原型以 `~/felmux` 为示例目录，deb 和 rpm 提供 `felmux` 与兼容命令 `term-manager`。

**The project name is Felmux.** The name combines *feline* and *multiplexer*. Use **Felmux** and the night-shift cat in both languages. The settings prototype shows `~/felmux` as a sample directory. The deb and rpm accept both `felmux` and `term-manager`.

**1.4.0 发布验证。** 命令面板输入 `?` 可直接[浏览设置](screenshots/felmux-palette.zh-CN.png)。标签栏和侧栏共用搜索入口，[插件中心](screenshots/felmux-plugins.zh-CN.png)可按启用状态筛选。查看[夜航](screenshots/felmux-nightfall.zh-CN.png)和[晨光](screenshots/felmux-daybreak.zh-CN.png)实拍。下文保留了 1.3.0-rc.5 的设计对照与验收标准。

**1.4.0 release validation.** Type `?` in the palette to [browse settings](screenshots/felmux-palette.png). Both tab layouts include search. [Plugin Center](screenshots/felmux-plugins.png) filters installed plugins by enabled state. See [Settings in the running app](screenshots/felmux-settings.png). The proposal below records the original 1.3.0-rc.5 baseline and acceptance criteria.

## 官方插件体验检查 / Bundled panel checks

插件中心和插件内部界面分别验收。侧栏使用默认 380 px 和最小 260 px 两档。所有面板都要检查键盘焦点、切换语言和配色后的可见内容，以及长文本和操作按钮的布局。截图方法见[测试说明](testing.zh-CN.md)，可复用控件见[插件 SDK](plugin-sdk.zh-CN.md)。

Review Plugin Center and each panel separately. Check keyboard focus, language and color changes, long text and reachable actions at 380 and 260 px. See [test instructions](testing.md) and [shared controls](plugin-sdk.md).

| 面板 / Panel | 用户任务 / User task |
| --- | --- |
| Git 工作台 / Git workbench | 区分暂存状态，看提交和差异，授权后预览文件。 / Distinguish staged and unstaged changes, inspect history and diffs, then authorize a preview in Files. |
| 文件面板 / Files | 前进、后退、过滤、输入路径、切换源码并复制。 / Navigate history, filter files, enter a path and copy source text. |
| 系统监控 / System monitor | 对照资源趋势与高占用提示，确认隐藏后暂停。 / Read trends and high usage alerts, then check sampling pauses when hidden. |
| 命令片段 / Snippets | 在列表顶部新建，检查分类、置顶、查找和取消编辑后的焦点。拒绝输入权限后仍可复制。 / Create above the list, categorize, pin, search and check focus after cancelling an edit. Copy remains available without input permission. |
| 日志观察器 / Log Lens | 在持续输出中暂停滚动，定位错误并回到最新行。 / Freeze live logs, find errors and return to the latest output. |
| JSON 工具箱 / JSON Lab | 定位错误、折叠树、复制路径，核对重复键和大整数。 / Locate errors, collapse nodes, copy paths and check duplicate keys and large integers. |
| 编码转换 / Text codec | 输入多语言文本、交换方向、复制，验证无效输入不会复用旧结果。 / Convert multilingual text, swap directions, copy and check invalid input clears stale results. |
| 任务通知 / Task alerts | 核对提醒阈值、退出码和耗时。筛选清除时检查取消操作及新到记录。 / Check the threshold, exit code and duration. Filter results, cancel a clear, then confirm another while new results arrive. |

## 先试两个任务 / Try two tasks

在本地仓库用浏览器打开[设置原型](prototypes/settings-1.4.html)。也可从仓库根目录执行 `xdg-open docs/prototypes/settings-1.4.html`。底部箭头或输入框外的 `←` / `→` 切换方案，切换时保留试调值。原型使用中文示例，仅演示外观与部分终端设置。其他分类只读。示例终端不执行命令，刷新即恢复初始设置。

Open the [prototype](prototypes/settings-1.4.html) locally from the checkout. Try the bottom arrows or the left and right keys outside form controls. The Chinese demo uses in-memory samples for Appearance and selected Terminal options. Other sections are read-only. No commands run. Reload to reset.

1. 把字号从 14 改到 16，切换深浅模式，观察中文、数字和提示符。换方案后继续比较。<br>
   Change the font size from 14 to 16 and switch modes. Compare text, numbers and the prompt across layouts.
2. 按 `/`，输入 `idle` 或“休眠”，回车定位到空闲标签休眠。按 `Tab` 修改，按 `Esc` 回到示例终端。<br>
   Press `/`, type `idle`, then press Enter to jump to suspension. Tab into the control. Escape returns to the sample terminal.

| 方案 / Layout | 优点 / Strength | 取舍 / Cost |
| --- | --- | --- |
| **A · 侧栏预览 / Sidebar** | 分类始终可见，字体和配色共用预览。 / Stable navigation and one shared preview. | 矮窗要压缩示例。 / Short windows need a compact sample. |
| **B · 双栏对照 / Inspector** | 宽屏可以边调边对照字形。 / Compare glyphs while editing. | 窄窗要改为上下排列。 / Columns stack in narrow windows. |
| **C · 快速面板 / Quick panel** | 适合调整一个已知选项。 / Useful for a single known setting. | 空间难以容纳授权详情和长表单。 / Limited room for permission reviews and long forms. |

采用 A。保留 B 的字形对照作为可展开内容，把 C 的快速查找整合到现有命令面板。产品只维护一套设置导航。

A is the primary layout. Offer B’s type sample on demand. Route quick lookup through the existing command palette so every entry lands on the same setting.

## 从现状到设计 / From observation to design

| 1.3.0-rc.5 观察 / Observation | 1.4 提案 / Proposal |
| --- | --- |
| 终端、快捷键、SSH 共用图标。终端页有九组设置，窄窗首屏只能看到前两组的一部分。 / Three identical icons and nine groups on the Terminal page. | 图标按用途区分。保留现有入口，支持中文、英文和常用术语搜索。按任务分组，合并版本诊断与关于入口。 / Distinct icons, bilingual search and task groups. Move diagnostics to About with a link from Terminal. |
| 默认终端、窗口回滚总行数和休眠的下拉框外观不一致。长说明散落在两栏。 / Mixed select styles and split instructions. | 统一控件、焦点环、禁用态、行距与对齐。标题说明结果，补充文字解释生效范围。删除历史、广播和插件权限风险保持常显。 / Consistent fields and focus states. Keep the effects of destructive actions and permissions visible. |
| 字体样例位于表单末尾，无法同时观察终端配色和文字层级。 / The last row shows font samples without ANSI context. | 放入只读示例，使用命令、目录和混排文字。保留组合字符和 Nerd Font 检查入口。 / Use a colored command sample with optional grapheme and icon checks. |
| 外观等设置先在界面应用，写入失败时可能与磁盘值不一致。 / Optimistic updates can outlive a failed write. | 区分即时预览、写入成功、新建窗格生效和写入失败。失败时可以重试或回到最后确认值，旧响应不能覆盖较新操作。 / Distinguish preview, save, next-pane effects and failure. Support retry and rollback, including rapid edits. |

## 视觉约定 / Visual direction

- 复用[猫形标志](../build/mark.svg)和[关于页夜景](../src/renderer/src/brand/night.svg)。薄荷色表示当前选择，琥珀色短线呼应提示符。装饰限于设置预览和关于页。终端正文、选区、光标与 ANSI 色仍服从用户主题。<br>
  Reuse the existing mark and skyline. Mint highlights the active choice, with a short amber cursor. Keep artwork out of live terminal output. Honor the user's ANSI palette, selection and cursor colors.
- “夜航”和“晨光”是可选配色。升级保留 Mocha、Latte、自定义主题和插件主题，深浅两侧独立。布局用 4 像素间距刻度，保留现有 6、8、10 像素圆角和主题变量。区分悬停、选中、键盘焦点和不可用状态，状态同时配文字或形状。<br>
  Treat the new palettes as opt-in themes. Keep both saved schemes and custom themes. Reuse the existing theme variables and radii, use four-pixel spacing increments and pair state colors with text or shape.

## 开发顺序与验收 / Delivery and checks

1. **Alpha 1 · 设置基础**。先统一控件、标签关联和键盘焦点，再完成外观页。预览使用固定文本，避免创建额外的 shell 或 WebGL 上下文。延续 SettingsPage 懒加载。把主题测试从第一个下拉框改为稳定的设置键，保留原有导航和深链。<br>
   Standardize controls and accessible labels, then build Appearance. Keep lazy loading. Use inert sample text. Address the theme control by stable key in tests.
2. **Alpha 2 · 设置查找与反馈**。按设置键索引本地化名称、别名和目标分类。搜索只定位，不改变主题、启用 GPU 或申请授权。输入法合成期间不截获回车。先清空搜索，再关闭设置，焦点回到原窗格。模拟只读配置目录、快速连续修改和重启，核对界面值与实际文件。<br>
   Search by localized label and alias. Navigation must leave settings untouched. Verify IME composition, Escape behavior, pane focus, write failures, rapid edits and restart.
3. **Beta · 工作区**。从设置扩展到标签、侧栏、分屏、右键菜单、命令面板和插件中心。用长路径、重名标签、后台任务、广播输入和权限变更验证状态辨识。保持原有快捷键和确认流程。<br>
   Extend the same interaction patterns to the workspace and plugins. Check long paths, repeated tab names, background tasks, broadcast and changes in permissions without losing existing shortcuts.
4. **RC · 回归**。对照同一组任务截图与键盘操作。覆盖中英文、深浅主题、720×480、常规和宽屏、100% 至 200% 含分数缩放、X11 和 Wayland。内置主题普通文本目标对比度至少 4.5:1。无页面级横向溢出，完整键盘流程不向 shell 泄漏按键。验证旧配置、运行中会话和三个安装包。<br>
   Compare screenshots and keyboard flows in both languages and themes on X11 and Wayland. Include minimum size, wide windows and fractional scaling. Target 4.5:1 for normal text in built-in themes. Verify upgrade, live sessions and all three packages.

**性能提案**。按[现有方法](testing.zh-CN.md)在同机交替对照 1.3 与候选安装包。常规启动至少七对，空字体缓存单列，100 标签至少三对。首次可输入时间、单标签与百标签 PSS 中位数增加超过 5% 时复测并定位。另记首次打开设置和再次打开耗时，重复开关 50 次观察残留监听器、进程与内存。高输出时对照标签切换和按键回显 P95，核对输出完整性。保留样本与异常值，原型数据不计入发行版性能结果。

**Proposed performance checks.** Follow the [existing procedure](testing.md). Alternate builds on the same host with at least seven startup pairs and three 100-tab pairs. Separate empty font caches. Investigate repeatable increases over 5% in median input readiness or PSS. Measure first and repeat Settings opens, check retained resources after 50 cycles, and compare tab switching and echo P95 under output load. Keep raw samples. Only packaged builds count toward release figures.

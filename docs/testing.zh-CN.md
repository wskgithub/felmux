# 回归测试

[首页](../README.zh-CN.md) · [English](testing.md)

## Felmux 工作区验收

执行 `npm run build` 后运行以下命令。脚本使用独立的用户目录和 tmux 套接字目录。

```sh
xvfb-run -a bash ci/regressions.sh
xvfb-run -a bash ci/wayland.sh settings
```

品牌测试覆盖四套内置主题，检查正文、次要文字、选中、警告和错误色在三种背景下的对比度，最低为 4.5 比 1。自定义主题与终端 ANSI 色由用户控制。分屏、语言和会话用例验证真实键盘、拖动松手与取消、焦点和终端输入计数。可为 `--e2e-language` 和 `--e2e-brand` 增加 `--force-device-scale-factor` 参数，复测 150% 和 200% 缩放。

## 传输与性能对照

在 Linux x86-64 上准备 Python 3、Rust、Cargo、Node.js、tmux、Xvfb、xauth、xdotool 和 Bash，先执行 `npm ci`。

```sh
npm run test:native
TERM_MANAGER_CORE=typescript npm run bench:transport
TERM_MANAGER_CORE=rust npm run bench:transport
TERM_MANAGER_CORE=rust npm run bench:terminal
TERM_MANAGER_CORE=typescript npm run bench:terminal
```

双实现测试用固定种子回放 1,000 轮分片，对比文本、顺序、模式和回执。微基准包含纯文本、彩色日志和交错窗格。百标签测试安装 50 个样例插件，激活 10 个，两个后台窗格各输出 60 万行，校验每一行的序号和归属。真实 X11 输入独立检查。性能对比应在同一机器交替重复执行。

- `E2E_STRESS.echo` 记录 1,000 次 xterm 输入到回显解析的延迟（毫秒）。`nativeBytes` 是原生解码器消费的协议字节数。
- `E2E_PERF` 的新标签耗时从请求创建到收到 Shell 拼接出的唯一标记。首次切换和后续 40 次切换分别计时，终点是焦点到达后的下一动画帧。滚动统计 60 次程序滚动的帧间隔。以上均不代表物理显示器延迟。
- `keydownMs` 是连续分发 200 个合成 `keydown` 事件的总耗时，只测同步事件处理，不含 Shell 回显。`mainCpuMs` 和 `rendererCpuMs` 分别统计后台负载期间主进程和窗口渲染进程的 CPU 时间。无法取得渲染进程数据时记为 `null`。`electronPssMiB` 是 Electron 进程分摊共享内存后的总占用，不含 tmux 和 Shell。两路输出有固定间隔，整轮耗时不能当作峰值吞吐量。

在同一台机器交替运行两个版本，保持计时探针和负载一致，每个日志只保留一次百标签测试。每一对文件按旧版、新版的顺序传入。脚本先检查插件、按键、行数、顺序和目标窗格，再分别计算各轮分位数的算术平均值。可选参数 `--min-p95 50` 要求前台回显 P95 的平均值至少降低 50%。它不约束其他指标。

```sh
node tests/performance/compare-terminal.mjs --min-p95 50 old-1.log new-1.log old-2.log new-2.log old-3.log new-3.log
```

压测还检查每个 xterm 缓冲区末尾连续 100 行。升级 xterm 时，复查 `selectionRefresh.ts` 对 5.5 内部渲染服务的适配。缺少预期字段时保留原有处理。用 `--e2e-scroll` 检查选区的移动和清除，再用百标签压测检查空选区重绘是否复现。

另用 `--force-device-scale-factor=1.5 --e2e-scroll` 检查退出全屏程序后首次滚轮回看。升级 xterm 时也需复查 `viewportScroll.ts` 里的 5.5 视口字段。

用 `npm run build:native && npm run build` 构建测试版，执行 `TM_SOAK_TRANSPORT=1 TERM_MANAGER_CORE=rust bash ci/plugin-soak.sh 86400` 开始 24 小时隔离长测。每轮检查插件心跳、终端回显以及新增的原生解码字节。只有状态为 `PASSED` 且 `report.json` 的耗时不低于 86,400,000 毫秒才算完成。

RC5 还校验采样顺序、末次心跳覆盖时长、安装和活跃数量。要求原生传输时，检查 Rust 路径和每一轮新增字节。采样间隔超过预定周期加 15 秒时验证失败。运行中的测试需查看 `console.log` 里的样本号和耗时是否持续增长。

启动回归执行两次，其中 `--e2e-startup --saved-graphemes` 读取已启用字素支持的配置，核对首行组合 emoji 和中文的列宽，再验证 6,000 行编号输出。空字体缓存测试隔离用户字体缓存。系统字体缓存格式与 Electron 不匹配时，应用代码加载前仍会扫描字体。

## 冷启动与空闲内存

将路径替换为两个可信的 Linux 构建。脚本使用 Python 3、独立 Xvfb、xdotool 和测试专用的 `--no-sandbox`，交替启动两个版本。每轮使用新的进程、配置、HOME 与 tmux 目录。

```sh
old=dist/baseline/linux-unpacked/term-manager
new=dist/candidate/linux-unpacked/term-manager
python3 tests/performance/bench-startup.py --runs 7 "$old" "$new"
python3 tests/performance/bench-startup.py --runs 5 --empty-font-cache "$old" "$new"
python3 tests/performance/bench-startup.py --runs 3 --tabs 100 --swiftshader --burst "$old" "$new"
python3 tests/performance/bench-startup.py --runs 3 --swiftshader --eager-gpu "$old" "$new"
```

从创建进程计时。`shownMs` 记录窗口可见时间，`readyMs` 等到 Bash 的 Ctrl+G 绑定写出标记，包含按键轮询开销。默认预先填充独立的用户字体缓存，`--empty-font-cache` 每轮重新生成。两种模式都保留系统磁盘缓存，结果分开比较。

`electronPssMiB` 在首次响应一秒后读取 Linux `smaps_rollup`，汇总 Electron 进程，排除 tmux 和 Shell。指定 `--tabs` 时，每次用 Ctrl+Shift+T 新建标签，验证不同 Bash 进程的按键响应，最后静置两秒再采样 `workspacePssMiB`。不强制垃圾回收。`--swiftshader` 提供软件 WebGL，默认按需启用。仅测试提示符时可能仍使用 DOM。`--burst` 在空闲采样后让前台 Bash 输出 1,024 行，等两秒再采样 `afterOutputPssMiB`。`--eager-gpu` 通过临时设置关闭按需模式，用于单独比较主动加速。超过六个标签时，未缓存的标签停留 250 毫秒后才有资格启用加速。优先保留可见分屏，后台最多额外保留一个窗格，总上限六个。用 `--e2e-webgl` 和 `--e2e-webgl-fallback` 检查回退与重新激活。

每次测量按进程角色记录 `initialByProcessMiB`、`workspaceByProcessMiB` 和 `afterOutputByProcessMiB`，未测阶段省略。比较脚本核对交替顺序并重算中位数。可选的阈值指定允许增加的百分比，至少需要三组对照，超出时返回非零退出码。建议在同一台空闲设备上重复测量后设置阈值。

```sh
python3 tests/performance/bench-startup.py --runs 6 --tabs 100 --burst "$old" "$new" > startup.jsonl
python3 tests/performance/compare-startup.py startup.jsonl --max-ready-regression 10 --max-memory-regression 5
```

CI 的打包任务在摘要中记录五次新进程启动的中位数，原始采样单独保存在 `linux-startup`。共享运行器的读数仅供参考。有 Vulkan 驱动时，在独立测试环境执行 `TM_GPU_VENDOR=Intel xvfb-run -a bash ci/stress.sh 100`，按设备替换厂商。脚本会核对可见终端画布的渲染器，未使用指定硬件则失败。默认压力测试仍使用 SwiftShader。

## 本地检查

无需显示环境即可运行 `npm run check`。`npm run test:unit` 验证 CSI、OSC、UTF-8 和 tmux 分片、窗格隔离、回放和待发送输入。
`npm run test:core` 覆盖后台分片、选区重绘、设备响应、工作区、命令历史、窄窗格折行和百万行回滚区的命令定位。
`npm run audit:deps` 同时检查开发依赖和打包工具。

`npm run bench:transport` 在主进程代码中测量分片重组和 512 KiB 输入编码。每项预热 3 次，取 11 次测量的中位数。
比较版本时请使用相同设备和 Node.js 版本。该基准不计 tmux、PTY 和界面绘制耗时。实际回显延迟请看压力测试的 `E2E_STRESS`。
`ci/regressions.sh` 还通过原始 PTY 逐字节核对大段粘贴、只读切换和修饰键释放顺序，检查工作区跳过失效目录后重试时的标签分组。

## 插件回归

运行 `TM_BENCH_PLUGINS=1 npm run test:unit` 可分别测量 24 个开发目录、24 个未签名包和 24 个签名包的重复扫描，并验证 1,000 轮签名包安装、升级、回退和移除。每个脚本约 64 KB，预热一次后记录 30 轮，查看 `PLUGIN_REFRESH_MS`。该指标仅包含注册表刷新与列表生成。

完整 `ci/regressions.sh` 会在本地生成临时 HTTPS 证书并启动回环目录，测试主动加载、拒绝被改动的包、签名预览和安装。它也通过 X11 原生按键测试插件帧的焦点行为。单独运行 ecosystem 默认跳过 TLS 夹具。项目恢复测试覆盖目录缺失、迁移副本和启动命令移除。

`npm run test:plugins` 创建和打包临时插件，验证内置插件及示例，检查脚本语法错误和示例包与源码的一致性。
构建后运行 `xvfb-run -a node_modules/.bin/electron out/main/index.js --no-sandbox --e2e-ecosystem --e2e-quit`。
套件会用临时用户目录验证安装预览、窄屏按钮、卸载清理、拒绝权限、重复启停、真实命令输入以及 30,000 行输出。
加上 `--e2e-out="$PWD/dist/panel-review"` 可通过真实设置页在中英文和深浅模式间切换，并保存八个官方面板在默认和最窄宽度下的截图。测试会核对复制结果、分隔条键盘操作、Git 文件授权与 Markdown 预览、日志暂停恢复、JSON 树、任务筛选和隐藏后停止采样。

验证成功会打印 `E2E_ECOSYSTEM_RESULT ok`。发行包不包含这些测试入口。

### 多插件与长时间运行

运行 `TM_STRESS_PLUGINS=1 xvfb-run -a bash ci/stress.sh`，在安装 50 个测试包的环境下重复 20、50 和 100 个标签的压力测试。在后台大量输出前后分别检查 10 个活动帧和各自的状态栏心跳。结果见 `E2E_STRESS` 中的 `plugins` 字段。

`npm run test:unit` 实测 100 次安装、授权、升级、禁用、回退与移除。使用默认的 `npm run build` 后运行 `bash ci/plugin-soak.sh 60` 快速验证或 `bash ci/plugin-soak.sh 28800` 连续验证八小时。脚本为 50 个本地测试包建立独立配置，启动 10 个脚本并保留 40 个按需面板。定期核对心跳和真实终端回显。运行 600 秒及以内时每轮间隔 3 秒，更长测试间隔 60 秒。用 `TM_SOAK_TRANSPORT=1` 在每次采样前额外写入约 8 KiB 输出。结果在 `dist/plugin-soak-*/`。仅 `status` 为 `PASSED` 且存在 `report.json` 时算完成。PSS 需要可读的 Linux smaps_rollup。启动时间包含测试框架等待时间。

## 安装包与升级检查

执行 `npm run dist` 后运行 `bash ci/verify-packages.sh`。脚本逐个解包启动三种格式，检查图标与八个内置插件的全部资源，生成 `dist/SHA256SUMS`。
跨版本验证使用旧包启动任务，检查新包能否接回原有 tmux 服务器和窗格进程。命令见下方测试清单。

## E2E 测试

安装 Weston 和 xdotool 后，在构建完成的目录执行 `xvfb-run -a bash ci/wayland.sh`。追加 `settings` 参数可检查 720 × 480 全屏输出下的窗口装饰和设置页。
脚本在 Xvfb 中启动 Weston，清除应用的 `DISPLAY`，通过原生 Wayland 验证首次显示、剪贴板、截图和链接点击。

构建后可单独运行 `xvfb-run -a node_modules/.bin/electron out/main/index.js --no-sandbox --e2e-brand --e2e-quit`，
检查配色和字号预览、设置搜索、输入法合成、保存失败回退与重试、关于页、窄窗口和减少动态效果。测试在独立配置目录阻止一次临时文件写入，日志里会看到预期的 `EISDIR`。追加 `--e2e-out=/tmp/felmux-brand` 可保存截图。追加 `--e2e-settings-cycles` 可重复打开并关闭设置 50 次，检查终端焦点、输入和垃圾回收后保留的文档、节点及监听器。

先运行 `npm run build`。要单独检查双语界面，运行
`xvfb-run -a node_modules/.bin/electron out/main/index.js --no-sandbox --e2e-language --e2e-quit`。
该套件验证语言即时切换、偏好保存、终端输入标签、运行中的 Shell 和后台任务、文件插件及 720 × 480 窗口中的七个设置页。

冒烟和 E2E 运行器会自动隔离 `HOME`、应用配置和
`TMUX_TMPDIR`。文件和多语言套件主动打开文件面板后才出现授权弹窗。跨启动测试
为每组阶段创建独立的 `mktemp -d` 目录，同一组通过 `--e2e-user-data` 共享
其中的 `.tm-test` 子目录。发布构建不包含这些测试入口。

```bash
# 点击 OSC 8 本地链接和普通路径，验证首次授权、文件选中和预览内容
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
并独立采样 32 次从 xterm 输入到回显解析的耗时。渲染层按窗格核对行号，`streams` 中每个窗格应收到 100,000 行且 `errors` 为 0。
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
xvfb-run -a bash ci/check-release.sh dist/linux-unpacked /path/to/old/linux-unpacked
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
# 查找折叠组后取消、长菜单 Home 和 End、点选激活焦点归属、侧栏开合的终端实时重排
npx electron out/main/index.js --e2e-sidebar --e2e-quit --no-sandbox
```

```bash
# 命令面板回归：真实输入管线的 Ctrl+Shift+P（含终端聚焦态穿透 xterm）、模糊过滤、
# ↑↓/Enter/鼠标执行、二段改名、上下文命令随状态出现（固定置灰关闭、广播随设置
# 门控、主题当前项置灰）、Esc 关闭与焦点归还终端。
# 检查鼠标切换到键盘后只保留一个高亮、输入法合成、? 与 ？ 直达设置、定位前后磁盘配置一致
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
# buffer、恰好 1 MiB 和多一个字节时的行为、'?' 读查询不响应、设置页开关真实点击；链接为真实鼠标点击
# 仅 HTTP(S) 交给主进程的 openExternal 测试桩，不启动浏览器。本地路径点击见 --e2e-files。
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

### 历史数据（20 标签托管，2026-09-09，i5/集成显卡）

以下数据来自 1.0 之前的构建。验证当前版本时，请用上文的压力测试命令，在相同主机、渲染方式和负载下比较。

| 指标 | 数值 |
|---|---|
| 回显延迟（渲染层→后端→zsh→渲染层） | p50 ≈ 12ms，p95 ≈ 60ms |
| 空闲 CPU（全进程） | ≈ 0% |
| 内存（全进程，含 20×2000 行回滚缓冲） | ≈ 540MB（基线 197MB，约 17MB/标签） |
| 稳定性 | 20/20 标签 0 错误，退出无残留进程 |

## 1.5 配置与恢复回归

运行 `xvfb-run -a bash ci/regressions.sh`。最后四次启动共享临时配置，依次检查导出、拒绝非法字段、写入失败回滚、导入撤销、安全模式、正常重启和损坏配置修复。核对四条 `E2E_MAINTENANCE_RESULT`。

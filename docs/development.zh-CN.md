# 开发与打包

[首页](../README.zh-CN.md) · [English](development.md)

先按[贡献指南](../CONTRIBUTING.zh-CN.md)准备开发环境。

## 技术栈

- Electron 44 + TypeScript（主进程管后端/配置，渲染进程管 UI）
- Vite（electron-vite）+ React
- `@xterm/xterm` 仿真组件
- 后端：`tmux -C` 控制模式（私有 socket，每标签一个 tmux 窗口，输入走 `send-keys`，输出走 `%output` 事件流）
- profile 存储为 JSON（首次启动生成于 `~/.config/term-manager/profiles.json`），应用设置存于同目录 `settings.json`

## 传输模块

源码开发可以只用 TypeScript。编译原生模块和打包需要 Rust 1.75+、Cargo 和系统链接器。运行 `npm run build:native`，然后重新启动应用。更改 Rust 代码后重新执行这一步。打包命令自动执行它，并将 `term_transport.node` 放在安装目录的 `resources` 下。

`TERM_MANAGER_CORE` 支持 `auto`（默认）、`rust`、`typescript`。自动模式在模块缺失或自检失败时回退。强制 Rust 模式在加载失败时终止，便于 CI 识别打包错误。插件 API 保持不变。

`native/src/lib.rs` 每次同步处理一次管道读取中的连续完整输出帧，原地还原八进制转义，按窗格合并，返回最多 128 组偏移和模式提示。小于 512 字节的剩余输入、跨块帧和命令回执继续走 TypeScript。跨块 UTF-8、控制状态、重连和回放只有一份实现。传给原生模块的可写字节和描述符必须独占且互不重叠。

## 目录结构

```
src/
├── main/            # Electron 主进程
│   ├── index.ts     # 入口、窗口、IPC
│   ├── testRunner.ts # 隔离运行冒烟和 E2E 测试
│   ├── testSuites/  # 公共夹具、辅助方法及分功能回归
│   ├── pluginProtocol.ts # tmplug 资源与插件 CSP
│   ├── terminalModes.ts  # 处理分片 CSI、OSC 控制序列
│   ├── tmux.ts      # tmux Control Mode 后端（会话托管/输入/输出/尺寸/附着恢复/屏幕回放）
│   ├── profiles.ts  # profile 注册表（JSON 持久化）
│   ├── settings.ts  # 应用设置（字体/字号）+ fc-list 字体枚举
│   ├── themes.ts    # 配色方案目录加载器（themes/*.json，只读；校验在 shared/themes.ts 单源）
│   ├── plugins.ts   # 插件注册表（plugins/*/manifest.json；含 L3 entry 校验）
│   └── session.ts   # 会话持久化（sessions.json：附着候选判定 + 标签元数据落盘）
├── shared/          # IPC 类型、快捷键、校验、i18n.ts 和 locales/en.json
├── preload/         # contextBridge API
└── renderer/src/
    ├── App.tsx      # 标签状态机 + 单点数据分发 + 快捷键 + 设置状态
    ├── useAutoSnapshot.ts # 定时工作区快照
    ├── useTerminalReading.ts # 阅读操作与滚动锚点
    ├── styles/      # 由 index.css 按顺序加载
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
    ├── PluginPermissionModal.tsx # 网络和文件权限弹窗（焦点在弹窗内时可按 Esc 拒绝）
    ├── PluginManager.tsx # 设置页「插件」节：卡片（启用开关 + 权限查看/重新询问）
    └── e2e.ts       # E2E 驱动钩子
```

## 常用命令

```bash
npm run dev        # 开发模式（热更新）
npm run build      # 构建到 out/
npm run check      # 类型、静态与格式检查、单元和核心测试、文档
npm run audit:deps # 审计含 Electron 及打包工具的完整依赖树
npm run smoke      # 无窗口冒烟：真实 shell 回显往返验证后端链路
npm run build:native # 编译并检查 Rust 传输模块
npm run dist       # 构建全部三格式安装包：deb + AppImage + rpm，落 dist/
npm run dist:dir   # 只产出 dist/linux-unpacked/（不打包，快速检查内容）
```

## Linux 打包（deb / AppImage / rpm）

```bash
npm run dist        # dist/felmux_<version>_amd64.deb、Felmux-<version>.AppImage、
                    # felmux-<version>.x86_64.rpm
```

### deb（Ubuntu / Debian）

```bash
sudo apt install ./dist/felmux_*.deb   # 安装（自动装 /opt + /usr/bin 链接 + 桌面入口）
sudo dpkg -r term-manager              # 卸载
```

- 配置在 `package.json` 的 `build` 字段（electron-builder 26）。
- 布局：应用装到 `/opt/term-manager/`；postinst 建 `/usr/bin/term-manager`（update-alternatives）、
  处理 chrome-sandbox 权限（无 user namespace 时置 SUID）、注册桌面数据库，Ubuntu 24+ 会装 apparmor profile。
- deb 和 rpm 同时提供 `/usr/bin/felmux`。新旧命令都启动同一程序，沿用 `~/.config/term-manager/`。
- 桌面入口 `/usr/share/applications/term-manager.desktop`（Name=Felmux，
  Categories=Utility;TerminalEmulator），hicolor 图标集覆盖 16×16 至 512×512。
  [16 像素版](../build/mark-16.svg)单独对齐像素网格。24、32 像素图标和设置页顶部、侧栏使用留白更大的[小尺寸版](../build/mark-small.svg)。
  48 像素及以上图标、关于页和 README 使用[标准版](../build/mark.svg)。
  修改任一 SVG 后，使用带 SVG 加载器的 `gdk-pixbuf-thumbnailer` 运行 `npm run icons`，
  一并提交 `build/icon.png` 和 `build/icons/` 下的各尺寸图标。常规构建直接使用已提交的图标。
- `Depends` 除 Electron 运行库外固定含 **tmux**（后端为 tmux Control Mode）。
- Electron 二进制直接取 `node_modules/electron/dist`（`electronDist`），不重复下载；fpm 等工具默认从上游下载，
  可用 `ELECTRON_BUILDER_BINARIES_MIRROR` 指定镜像，缓存位于 `.cache/`。
- 窗口关联已验证：`desktopName` 随 asar 进包，Electron 以其推导 app_id，
  实测 `xprop WM_CLASS` = `"term-manager", "Term-manager"`，与 `StartupWMClass` 一致。

### AppImage（免安装便携版）

```bash
chmod +x dist/Felmux-*.AppImage
./dist/Felmux-*.AppImage            # 需要 FUSE（libfuse2）——没有的话：
./dist/Felmux-*.AppImage --appimage-extract-and-run
```

- AppImage 可直接运行，无需安装系统软件包。删除 AppImage 后仍保留用户配置。
- **tmux 不随包携带**（AppImage 不声明系统依赖）——请自行安装（`apt install tmux` /
  `dnf install tmux`）；缺失时应用会显示错误条。
- 在限制非特权 user namespace 的系统上（如 Ubuntu 24.04 的 AppArmor 限制），squashfs 内的
  Chromium sandbox 可能起不来——建议安装部署了
  chrome-sandbox 权限的 deb/rpm。
- 不含 Nautilus 右键菜单扩展（AppImage 从不写系统目录）；该扩展随 deb/rpm 分发。

### rpm（Fedora / RHEL 系）

```bash
sudo dnf install dist/felmux-*.rpm
sudo dnf remove term-manager
```

- `Requires` 覆盖 Electron 运行库并固定含 **tmux**，包名按 Fedora 系写法
  （`gtk3`、`nss`、`libXScrnSaver`……）。其他 rpm 发行版（如 openSUSE）部分库名不同——
  属尽力而为，未在那些发行版实测。
- Nautilus 扩展装到同路径，但此处没有 `Recommends` 机制——想要文件管理器集成请手动
  安装 `python3-nautilus`。

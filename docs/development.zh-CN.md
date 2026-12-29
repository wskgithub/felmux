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
  main/
    index.ts
    app/  ipc/  terminal/  session/  settings/  plugins/
  preload/
  shared/
    contracts/  defaults/  validation/  locales/  types.ts
  renderer/src/
    app/  tabs/  panes/  workspaces/  session/  terminal/  search/
    commands/  settings/  plugins/  ui/  brand/  styles/
native/
plugins-builtin/
examples/
catalog/
tools/
  build/  plugin-cli/  plugin-sdk/
tests/
  unit/  integration/  e2e/  helpers/  performance/  soak/
ci/
```

### 如何扩展功能

1. 跨进程数据结构放进 `src/shared/contracts/` 的对应领域。保留 `shared/types.ts` 导出入口。默认值和输入校验分别放在 `defaults/` 和 `validation/`。
2. 在 `main/ipc/` 注册处理器，通过 `preload/` 暴露最小接口。将 tmux 操作、会话持久化和插件权限放在各自模块，入口负责组装。渲染层和共享层不能直接访问 Electron 或 Node 内置模块。
3. 界面状态靠近相关功能。比如调整标签顺序时修改 `tabs/tabModel.ts`，同时验证标签栏与侧栏。设置分区位于 `settings/sections/`。
4. 内置插件放在 `plugins-builtin/`。示例源码在 `examples/`，离线分发包和清单在 `catalog/`。修改插件接口后用 `npm run test:plugins` 验证生成的 SDK 与示例包。
5. 在 `tests/` 补上相应层次的回归。用 `npm run check:architecture` 检查类型覆盖、依赖方向、循环引用及 IPC 请求配对。仅测试构建加载端到端驱动。运行打包验证前请先完成桌面回归，详见[测试指南](testing.zh-CN.md)。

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

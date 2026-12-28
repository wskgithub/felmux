import { app } from 'electron'
import { chmodSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'

export function prepareFixtures(root: string, suite: string) {
  if (suite === 'startup') {
    const graphemes = process.argv.includes('--saved-graphemes')
    writeFileSync(join(root, 'home', '.bash_profile'), 'echo login >> "$HOME/extra-login"\n')
    const first = graphemes ? "printf '\\033[2J\\033[H👩‍💻A中B\\n'\n" : ''
    writeFileSync(join(root, 'home', '.bashrc'), first + "printf 'BOOT_%050d\\n' {1..6000}\necho BOOT_DONE\n")
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ version: 1, scrollbackLines: 8000, graphemes })
    )
  }

  // --e2e-profile-refresh 的自备环境，须在 whenReady 的 registry.load() 之前就绪：
  // 隔离 userData 预写 profiles.json（PATH 上不存在的假 shell 条目 + bash），PATH
  // 前插空的「安装目录」——套件运行中写入/删除该目录里的 e2e-fake-sh 即模拟
  // 安装/卸载（findOnPath 只看 existsSync，不需要可执行位）
  const PROF_UD = join(root, 'e2e-prof-ud')
  const PROF_BIN = join(root, 'e2e-prof-bin')
  if (suite === 'profile-refresh') {
    mkdirSync(PROF_UD, { recursive: true })
    mkdirSync(PROF_BIN, { recursive: true })
    writeFileSync(
      join(PROF_UD, 'profiles.json'),
      JSON.stringify(
        {
          version: 2,
          profiles: [
            { id: 'e2e-sh', name: 'E2E Shell', command: 'e2e-fake-sh', color: '#888888' },
            { id: 'bash', name: 'bash', command: 'bash', color: '#4fc3f7' }
          ]
        },
        null,
        2
      )
    )
    process.env.PATH = `${PROF_BIN}:${process.env.PATH ?? ''}`
    app.setPath('userData', PROF_UD)
  }

  // --e2e-files 的自备环境：隔离 userData（权限决策从零开始）+ 内容确定的
  // fixture 目录树（导航/过滤/预览/文件操作的断言基准）。最小合法 PNG 的
  // base64（1x1 透明像素）避免引入图像库依赖
  const FILES_E2E_UD = join(root, 'e2e-files-ud')
  const FILES_E2E_FIXTURE = join(root, 'e2e-files-fixture')
  const MINIMAL_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
  )

  // fixture 落盘（须在 whenReady 的 plugins.load()/pluginPerms.load() 之前）。
  if (suite === 'files') {
    app.setPath('userData', FILES_E2E_UD)
    mkdirSync(join(FILES_E2E_FIXTURE, 'a-dir'), { recursive: true })
    mkdirSync(join(FILES_E2E_FIXTURE, 'z-dir'), { recursive: true })
    writeFileSync(join(FILES_E2E_FIXTURE, 'a-dir', 'inner.txt'), 'inner content\n')
    writeFileSync(join(FILES_E2E_FIXTURE, '.hidden'), 'dot\n')
    writeFileSync(join(FILES_E2E_FIXTURE, 'a.txt'), 'alpha file\nwith two lines\n')
    writeFileSync(join(FILES_E2E_FIXTURE, 'b.txt'), 'beta\n')
    // 前 16 字节即含 NUL：宿主 readText 的二进制嗅探拒绝（binary 预览路径）
    writeFileSync(
      join(FILES_E2E_FIXTURE, 'bin.dat'),
      Buffer.from([0x7f, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 1, 2, 3])
    )
    writeFileSync(join(FILES_E2E_FIXTURE, 'img.png'), MINIMAL_PNG)
  }

  // --e2e-agents 的自备环境，须在 whenReady 的 settingsStore.load() 与首次探测
  // 之前就绪：隔离 userData 预写 settings.json（可用/不可用各自定义 agent + 隐藏
  // 内置 gemini），PATH 前插假 agent bin（fake-claude 打标记后驻留 60s）。
  // 机器上真装了哪些 agent 不可控，断言全部落在 fake 与设置项上。启动时自动传入测试目录和 agent。
  const AGENTS_UD = join(root, 'e2e-agents-ud')
  const AGENTS_BIN = join(root, 'e2e-agents-bin')
  if (suite === 'agents') {
    mkdirSync(AGENTS_UD, { recursive: true })
    mkdirSync(AGENTS_BIN, { recursive: true })
    writeFileSync(join(AGENTS_BIN, 'fake-claude'), '#!/bin/sh\nprintf "AGENT_FAKE_READY\\n"\nsleep 60\n')
    chmodSync(join(AGENTS_BIN, 'fake-claude'), 0o755)
    // 即使测试机没装 CLI，也能验证隐藏的可用条目和超长路径的布局。
    const longBin = join(AGENTS_BIN, 'node-versions-'.repeat(8), 'bin')
    mkdirSync(longBin, { recursive: true })
    writeFileSync(join(longBin, 'gemini'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    writeFileSync(
      join(AGENTS_UD, 'settings.json'),
      JSON.stringify(
        {
          version: 1,
          customAgents: [
            { id: 'c-fake', name: 'FakeAgent', argv: ['fake-claude'] },
            { id: 'c-bad', name: 'BadCmd', argv: ['e2e-no-such-cmd-xyz'] }
          ],
          hiddenAgents: ['gemini']
        },
        null,
        2
      )
    )
    process.env.PATH = `${AGENTS_BIN}:${longBin}:${process.env.PATH ?? ''}`
    app.setPath('userData', AGENTS_UD)
  }

  // --e2e-themes 的自备环境，须在 whenReady 的 themes.load() 之前就绪：隔离
  // userData 预写 themes 目录夹具，覆盖加载器各条丢弃路径（坏 JSON / 坏颜色字段 /
  // 保留字 id / 非法文件名）与两条正常路径（深色/浅色自定义各一）
  const THEMES_UD = join(root, 'e2e-themes-ud')
  if (suite === 'themes') {
    const themesDir = join(THEMES_UD, 'themes')
    mkdirSync(themesDir, { recursive: true })
    // 好的深色方案：只声明部分 ui/terminal 字段——继承语义是断言点之一
    writeFileSync(
      join(themesDir, 'e2e-dusk.json'),
      JSON.stringify({
        name: 'E2E 黄昏',
        type: 'dark',
        ui: { bg: '#26251f', accent: '#d8a657' },
        terminal: { background: '#26251f', foreground: '#d4be98', green: '#a9b665' }
      })
    )
    // 好的浅色方案：字段全一点的另一套
    writeFileSync(
      join(themesDir, 'e2e-paper.json'),
      JSON.stringify({
        name: 'E2E 纸白',
        type: 'light',
        ui: { bg: '#f5f0e8', accent: '#8f5e15' },
        terminal: { background: '#f5f0e8', foreground: '#4f4538' }
      })
    )
    // 坏 JSON：整文件丢弃
    writeFileSync(join(themesDir, 'e2e-broken.json'), '{ not json')
    // 好结构 + 坏颜色值：字段级丢弃，主题本身保留（断言 ui 里只剩好字段）
    writeFileSync(
      join(themesDir, 'e2e-badcolor.json'),
      JSON.stringify({
        name: 'E2E 坏色',
        type: 'dark',
        ui: { bg: 'notacolor', accent: '#89b4fa' },
        terminal: { background: 'javascript:' }
      })
    )
    // 保留字 id：文件被跳过，内建 mocha 不受影响
    writeFileSync(
      join(themesDir, 'mocha.json'),
      JSON.stringify({ name: '假 Mocha', type: 'dark', ui: { bg: '#ff0000' } })
    )
    // 非法文件名（含空格）：跳过
    writeFileSync(join(themesDir, 'e2e bad name.json'), JSON.stringify({ name: '坏名', type: 'dark' }))
    app.setPath('userData', THEMES_UD)
  }

  // --e2e-plugins 的自备环境，须在 whenReady 的 plugins.load() 之前就绪：隔离
  // userData 预写 plugins 目录夹具。好插件 e2e-tools（1 个 bash 回显 profile +
  // launch/open-settings/坏引用三命令 + 1 个主题文件）、坏 JSON 插件、命令动作
  // 类型非法的插件（插件保留、坏命令丢弃）、目录名排在后的重复 id 插件（后者弃）。
  // 注意重复 id 夹具目录名以 zz 开头：目录按名排序取先，必须让真插件排在前面
  const PLUG_UD = join(root, 'e2e-plugins-ud')
  if (suite === 'plugins') {
    const mkPlugin = (name: string, manifest: string) => {
      const dir = join(PLUG_UD, 'plugins', name)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'manifest.json'), manifest)
      return dir
    }
    const toolsDir = mkPlugin(
      'e2e-tools',
      JSON.stringify({
        id: 'e2e-tools',
        name: 'E2E 工具箱',
        version: '1.0.0',
        profiles: [
          {
            id: 'hello',
            name: 'E2E Hello',
            command: 'echo',
            args: ['PLUGIN_READY'],
            color: '#66c2a5'
          }
        ],
        commands: [
          {
            id: 'run-hello',
            label: 'E2E 插件：跑 Hello',
            keywords: 'plugin hello',
            action: { type: 'launch', profile: 'hello' }
          },
          { id: 'open-set', label: 'E2E 插件：打开设置', action: { type: 'open-settings' } },
          { id: 'bad-ref', label: '坏引用命令', action: { type: 'launch', profile: 'ghost' } },
          { id: 'bad-scheme', label: 'E2E 插件：坏配色', action: { type: 'set-scheme', id: 'ghost/scheme' } }
        ]
      })
    )
    mkdirSync(join(toolsDir, 'themes'), { recursive: true })
    writeFileSync(
      join(toolsDir, 'themes', 'e2e-night.json'),
      JSON.stringify({
        name: 'E2E 夜蓝',
        type: 'dark',
        ui: { bg: '#0f172a' },
        terminal: { background: '#0f172a', foreground: '#cdd6f4' }
      })
    )
    mkPlugin('e2e-broken', '{ not json')
    mkPlugin(
      'e2e-bad',
      JSON.stringify({
        id: 'e2e-bad',
        name: 'E2E 坏动作',
        commands: [{ id: 'evil', label: '未知动作', action: { type: 'rm-rf' } }]
      })
    )
    mkPlugin('zz-e2e-dup', JSON.stringify({ id: 'e2e-tools', name: '重复 id 冒名' }))
    app.setPath('userData', PLUG_UD)
  }

  // --e2e-code-plugins 的自备环境，须在 whenReady 的 plugins.load() 之前就绪：
  // 好的代码级插件（entry + 覆盖 API 全部能力面）、entry 语法错误的插件（脚本
  // 加载失败不得拖累应用与兄弟插件）、无 entry 纯声明式插件（字段缺省语义）、
  // 声明网络权限的两个插件（codenet 允许路径 / codenet2 拒绝路径——权限批准
  // 弹窗与逐插件 CSP 的验证对象）。
  // 本地 HTTP 测试端口固定（见序列内注释）：夹具落盘在模块初始化期，端口必须
  // 此刻定死，渲染层启动时的 plugins:list 快照（弹窗声明列表来源）才能对上
  const CODE_UD = join(root, 'e2e-code-ud')
  const E2E_NET_OK_PORT = 28123
  const E2E_NET_BAD_PORT = 28124
  const CODE_MAIN = [
    "const tm = termManager.init('e2e-codegood')",
    'window.__e2eCodeEvents = []',
    "tm.on('tab-created', (e) => window.__e2eCodeEvents.push('new:' + e.id))",
    "tm.on('tab-activated', (e) => window.__e2eCodeEvents.push('act:' + e.id))",
    'tm.registerCommand({',
    "  id: 'ping',",
    "  label: 'E2E Code Ping',",
    "  keywords: 'code ping',",
    '  run: () => {',
    '    window.__e2eCodeRan = true',
    '    void tm.tabs.create()',
    '  }',
    '})',
    'tm.registerTheme({',
    "  id: 'dyn',",
    "  name: 'E2E Dyn',",
    "  type: 'dark',",
    "  ui: { bg: '#1a2b3c' },",
    "  terminal: { background: '#1a2b3c', green: '#00ff66' }",
    '})',
    "tm.statusbar.setItem('s1', { text: 'CODE_SB', tooltip: 'from code plugin' })",
    ''
  ].join('\n')

  // 卸载断言删目录后原样放回（目录名与内容一致，重扫即恢复）
  function writeCodeGoodFixture(): void {
    const good = join(CODE_UD, 'plugins', 'e2e-codegood')
    mkdirSync(good, { recursive: true })
    writeFileSync(
      join(good, 'manifest.json'),
      JSON.stringify({ id: 'e2e-codegood', name: 'E2E 代码插件', version: '1.0.0', entry: 'main.mjs' })
    )
    writeFileSync(join(good, 'main.mjs'), CODE_MAIN)
  }

  if (suite === 'code-plugins') {
    const base = join(CODE_UD, 'plugins')
    writeCodeGoodFixture()
    const bad = join(base, 'e2e-codebad')
    mkdirSync(bad, { recursive: true })
    writeFileSync(
      join(bad, 'manifest.json'),
      JSON.stringify({
        apiVersion: 2,
        version: '1.0.0',
        id: 'e2e-codebad',
        name: 'E2E 坏脚本',
        entry: 'main.mjs'
      })
    )
    writeFileSync(join(bad, 'main.mjs'), 'throw new Error("Activation failed in fixture")')
    const invalid = join(base, 'e2e-syntax')
    mkdirSync(invalid, { recursive: true })
    writeFileSync(
      join(invalid, 'manifest.json'),
      JSON.stringify({ apiVersion: 2, id: 'e2e-syntax', name: 'invalid', version: '1.0.0', entry: 'main.js' })
    )
    writeFileSync(join(invalid, 'main.js'), 'const const = broken')
    const plain = join(base, 'e2e-plain')
    mkdirSync(plain, { recursive: true })
    writeFileSync(
      join(plain, 'manifest.json'),
      JSON.stringify({
        id: 'e2e-plain',
        name: 'E2E 纯声明',
        profiles: [{ id: 'sh', name: 'E2E Plain Shell', command: 'bash', color: '#999999' }]
      })
    )
    const codenet = join(base, 'e2e-codenet')
    mkdirSync(codenet, { recursive: true })
    writeFileSync(
      join(codenet, 'manifest.json'),
      JSON.stringify({
        apiVersion: 2,
        id: 'e2e-codenet',
        name: 'E2E 网络允许',
        version: '1.0.0',
        entry: 'main.mjs',
        permissions: { connect: [`http://127.0.0.1:${E2E_NET_OK_PORT}`] }
      })
    )
    writeFileSync(join(codenet, 'main.mjs'), "termManager.init('e2e-codenet')\n")
    const codenet2 = join(base, 'e2e-codenet2')
    mkdirSync(codenet2, { recursive: true })
    writeFileSync(
      join(codenet2, 'manifest.json'),
      JSON.stringify({
        apiVersion: 2,
        id: 'e2e-codenet2',
        name: 'E2E 网络拒绝',
        version: '1.0.0',
        entry: 'main.mjs',
        permissions: { connect: [`http://127.0.0.1:${E2E_NET_BAD_PORT}`] }
      })
    )
    writeFileSync(join(codenet2, 'main.mjs'), "termManager.init('e2e-codenet2')\n")
    app.setPath('userData', CODE_UD)
  }

  const data = app.getPath('userData')
  mkdirSync(data, { recursive: true })
  if (suite !== 'ecosystem' && suite !== 'files' && suite !== 'code-plugins' && suite !== 'language') {
    writeFileSync(join(data, 'plugin-state.json'), JSON.stringify({ version: 1, disabled: ['files'] }))
  }
  return {
    PROF_UD,
    PROF_BIN,
    THEMES_UD,
    AGENTS_UD,
    E2E_NET_OK_PORT,
    E2E_NET_BAD_PORT,
    CODE_UD,
    writeCodeGoodFixture,
    FILES_E2E_FIXTURE,
    FILES_E2E_UD
  }
}

import type { Message } from './i18n'
import english from './locales/en.json'
import type { AppSettings } from './types'
export type SectionKey = 'terminal' | 'appearance' | 'shortcuts' | 'ssh' | 'agents' | 'plugins' | 'about'

export interface SettingHit {
  page: SectionKey
  label: Message
  target?: keyof AppSettings | 'preview' | 'build' | 'diagnostics' | 'health' | 'backup' | 'safeStart'
  aliases?: string
}

const entries: SettingHit[] = [
  {
    page: 'appearance',
    target: 'theme',
    label: '主题',
    aliases: 'appearance mode system dark light 外观 跟随系统 深色 浅色'
  },
  {
    page: 'appearance',
    target: 'language',
    label: '界面语言',
    aliases: 'chinese english 中文 英文 en zh-CN'
  },
  { page: 'appearance', target: 'darkTheme', label: '深色配色', aliases: 'nightfall 夜航 mocha 颜色' },
  { page: 'appearance', target: 'lightTheme', label: '浅色配色', aliases: 'daybreak 晨光 latte 颜色' },
  { page: 'appearance', target: 'fontFamily', label: '字体' },
  { page: 'appearance', target: 'fontSize', label: '字号', aliases: '字号 size' },
  { page: 'appearance', target: 'preview', label: '预览', aliases: 'Nerd Font 字形 unicode' },
  { page: 'appearance', target: 'sidebarVisible', label: '分组侧栏' },
  { page: 'terminal', target: 'defaultProfileId', label: '默认终端', aliases: 'shell bash zsh' },
  { page: 'terminal', target: 'scrollbackLines', label: '回滚行数', aliases: 'history buffer 缓冲 历史' },
  { page: 'terminal', target: 'scrollbackBudget', label: '窗口回滚总行数' },
  { page: 'terminal', target: 'preferActive', label: '优先保留当前标签的回滚' },
  { page: 'terminal', target: 'idleMinutes', label: '空闲标签休眠', aliases: 'idle memory suspend 内存' },
  { page: 'terminal', target: 'confirmMultiline', label: '粘贴多行或长文本前预览', aliases: 'paste 粘贴' },
  { page: 'terminal', target: 'shiftEnterCsi', label: 'Shift+Enter 发送 CSI u' },
  { page: 'terminal', target: 'shellIntegration', label: 'Shell 命令标记' },
  { page: 'terminal', target: 'commandHistory', label: '跨终端命令历史' },
  { page: 'terminal', target: 'historyDays', label: '近期命令保留' },
  { page: 'terminal', target: 'historyExclusions', label: '排除命令' },
  { page: 'terminal', target: 'autoWorkspace', label: '定时保存工作区', aliases: 'snapshot 快照 自动保存' },
  { page: 'terminal', target: 'snapshotCount', label: '自动快照数量' },
  { page: 'terminal', target: 'tabPreview', label: '标签悬停预览' },
  { page: 'terminal', target: 'taskNotifications', label: '任务完成通知' },
  { page: 'terminal', target: 'statusBar', label: '显示终端状态栏' },
  { page: 'terminal', target: 'statusDirectory', label: '工作目录' },
  { page: 'terminal', target: 'statusGit', label: 'Git 分支' },
  { page: 'terminal', target: 'statusTask', label: '任务状态' },
  { page: 'terminal', target: 'groupBroadcast', label: '广播输入到全组', aliases: 'broadcast' },
  { page: 'terminal', target: 'graphemes', label: 'Unicode 15 组合字符（实验性）' },
  { page: 'terminal', target: 'gpuRendering', label: 'GPU 渲染（WebGL）' },
  { page: 'terminal', target: 'gpuOnDemand', label: '按需启用 GPU', aliases: 'webgl on demand 按需' },
  { page: 'terminal', target: 'osc52Copy', label: '终端程序写剪贴板（OSC 52）', aliases: 'clipboard osc52' },
  { page: 'about', target: 'build', label: '版本 · 源码版本 · 构建时间', aliases: 'version 版本' },
  { page: 'about', target: 'health', label:'运行健康',aliases:'health 内存 tmux pss' },
  { page: 'about', target: 'safeStart', label:'下次安全启动',aliases:'safe mode 安全模式' },
  { page: 'about', target: 'backup', label:'备份与迁移',aliases:'backup restore import export 备份 迁移 恢复 导入 导出' },
  { page: 'about', target: 'diagnostics', label: '导出诊断信息', aliases: 'debug json 日志' },
  {
    page: 'terminal',
    target: 'keepSessionOnExit',
    label: '退出时保留会话',
    aliases: 'detach tmux session 关闭 后台'
  },
  { page: 'shortcuts', label: '快捷键', aliases: 'keyboard hotkeys bindings' },
  { page: 'ssh', label: 'SSH 连接', aliases: 'remote 远程 服务器' },
  {
    page: 'agents',
    label: '内置 AI Agent',
    aliases:
      '已识别的 AI Agent detected AI agents codex claude gemini opencode codebuddy qwen aider crush iflow 自定义 agent'
  },
  { page: 'plugins', label: '插件', aliases: 'market permissions extensions 安装 权限 扩展' },
  { page: 'about', label: '关于 Felmux', aliases: 'night cat 夜班猫' }
]

// Shared by the lazy settings and palette chunks. Searches stay bilingual after a language switch.
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
const index = entries.map((entry) => ({
  entry,
  tokens: [entry.label, english[entry.label], entry.target ?? '', entry.aliases ?? ''].map(normalize)
}))

export function findSettings(query: string, browse = false): SettingHit[] {
  const needle = normalize(query)
  if (!needle) return browse ? entries.slice() : []
  return index
    .filter(({ tokens }) => tokens.some((t) => t.includes(needle)))
    .sort((a, b) => Number(b.tokens.includes(needle)) - Number(a.tokens.includes(needle)))
    .map(({ entry }) => entry)
}

export const bindings = {
  newTab: ['新建标签', 'Ctrl+Shift+T'],
  close: ['关闭分屏或标签', 'Ctrl+Shift+W'],
  tabs: ['搜索标签', 'Ctrl+Shift+A'],
  recentTab: ['切回最近标签', 'Ctrl+Alt+Y'],
  reopen: ['重新打开已关闭目录', 'Ctrl+Alt+Shift+R'],
  detach: ['拆出为新标签', 'Ctrl+Alt+Shift+D'],
  merge: ['并入上一个标签', 'Ctrl+Alt+Shift+M'],
  renamePane: ['命名分屏', 'Ctrl+Alt+Shift+N'],
  narrower: ['缩小分屏宽度', 'Alt+Shift+ArrowLeft'],
  wider: ['增大分屏宽度', 'Alt+Shift+ArrowRight'],
  shorter: ['减小分屏高度', 'Alt+Shift+ArrowUp'],
  taller: ['增大分屏高度', 'Alt+Shift+ArrowDown'],
  tab1: ['切到第 1 个标签', ''],
  tab2: ['切到第 2 个标签', ''],
  tab3: ['切到第 3 个标签', ''],
  tab4: ['切到第 4 个标签', ''],
  tab5: ['切到第 5 个标签', ''],
  tab6: ['切到第 6 个标签', ''],
  tab7: ['切到第 7 个标签', ''],
  tab8: ['切到第 8 个标签', ''],
  tab9: ['切到第 9 个标签', ''],
  next: ['下一标签', 'Ctrl+Tab'],
  prev: ['上一标签', 'Ctrl+Shift+Tab'],
  splitH: ['左右分屏', 'Ctrl+Shift+D'],
  splitV: ['上下分屏', 'Ctrl+Shift+E'],
  zoom: ['放大或还原分屏', 'Ctrl+Shift+Enter'],
  left: ['移到左侧分屏', 'Ctrl+Alt+ArrowLeft'],
  right: ['移到右侧分屏', 'Ctrl+Alt+ArrowRight'],
  up: ['移到上方分屏', 'Ctrl+Alt+ArrowUp'],
  down: ['移到下方分屏', 'Ctrl+Alt+ArrowDown'],
  swapLeft: ['与左侧分屏交换', 'Ctrl+Alt+Shift+ArrowLeft'],
  swapRight: ['与右侧分屏交换', 'Ctrl+Alt+Shift+ArrowRight'],
  swapUp: ['与上方分屏交换', 'Ctrl+Alt+Shift+ArrowUp'],
  swapDown: ['与下方分屏交换', 'Ctrl+Alt+Shift+ArrowDown'],
  tile: ['均匀平铺分屏', 'Ctrl+Alt+Shift+T'],
  passthrough: ['终端快捷键透传', 'Ctrl+Alt+P'],
  copy: ['复制选区', 'Ctrl+Shift+C'],
  paste: ['粘贴剪贴板', 'Ctrl+Shift+V'],
  copyAlt: ['复制选区（备用）', 'Ctrl+Insert'],
  primary: ['粘贴主选区', 'Shift+Insert'],
  sidebar: ['分组侧栏', 'Ctrl+Shift+B'],
  plugins: ['插件面板', 'Ctrl+Shift+G'],
  palette: ['命令面板', 'Ctrl+Shift+P'],
  search: ['当前终端查找', 'Ctrl+Shift+F'],
  global: ['全局搜索', 'Ctrl+Shift+H'],
  history: ['命令历史', 'Ctrl+Shift+R'],
  workspaces: ['工作区', 'Ctrl+Shift+O'],
  earlier: ['上一条命令', 'Ctrl+Shift+ArrowUp'],
  later: ['下一条命令', 'Ctrl+Shift+ArrowDown'],
  bottom: ['回到底部', 'Shift+End'],
  settings: ['设置', 'Ctrl+,'],
  quit: ['退出程序', 'Ctrl+Shift+Q']
} as const
export type Action = keyof typeof bindings
export const actions = Object.keys(bindings) as Action[]
export type Overrides = Record<string, string>
export const combo = (keys: Overrides, action: Action) => keys[action] ?? bindings[action][1]

export function sanitizeKeys(raw: unknown): Overrides {
  const keys: Overrides = {}
  if (!raw || typeof raw !== 'object') return keys
  for (const action of actions) {
    const key = (raw as Overrides)[action]
    if (typeof key === 'string' && (!key || /^(?:(?:Ctrl|Alt|Shift)\+){1,3}(?:[A-Z0-9,./;'-]|Tab|Enter|Insert|Delete|Home|End|Backspace|PageUp|PageDown|Arrow(?:Left|Right|Up|Down)|F(?:[1-9]|1[0-2]))$/.test(key))) {
      keys[action] = key
    }
  }
  // 旧配置可能已经占用了新版本引入的默认键。优先保留用户录制的组合。
  for (const a of actions) {
    if (bindings[a][1] && !(a in keys) && Object.values(keys).includes(bindings[a][1])) keys[a] = ''
  }
  const enabled = actions.map((a) => combo(keys, a)).filter(Boolean)
  return new Set(enabled).size === enabled.length ? keys : {}
}

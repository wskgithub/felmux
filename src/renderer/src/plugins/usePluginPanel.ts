import { useRef, useState, useEffect, type MutableRefObject } from 'react'
import { api, type AppSettings, type PaneGeom, type TermInfo } from '../app/api'
import { usePaneEvent } from '../app/usePaneEvent'
import { tr } from '../../../shared/i18n'
import {
  focusPanelFrame,
  revealInFiles,
  showPanel,
  setActivePanel,
  type HostSnapshot,
  type PluginPermPrompt
} from './pluginHost'

interface PanelContext {
  hostSnap: HostSnapshot
  settingsOpen: boolean
  settingsOpenRef: MutableRefObject<boolean>
  settings: AppSettings
  paneGeoms: Record<string, PaneGeom[]>
  tabs: TermInfo[]
  tabOfPane(id: string): string | undefined
  activeRef: MutableRefObject<string>
  showNotice(text: string): void
  focusActiveTerm(): void
  setPermPrompts(prompts: PluginPermPrompt[]): void
}
export function usePluginPanel({
  hostSnap,
  settingsOpen,
  settingsOpenRef,
  settings,
  paneGeoms,
  tabs,
  tabOfPane,
  activeRef,
  showNotice,
  focusActiveTerm,
  setPermPrompts
}: PanelContext) {
  // 插件面板（panel 型代码插件的可见宿主）：开关与激活项是纯运行时态（同
  // paletteOpen，不持久化）；body 容器 ref 交给 pluginHost 命令式挂帧
  const [pluginPanelOpen, setPluginPanelOpen] = useState(false)
  const [activePanel, setActivePanel_] = useState<string | null>(null)
  const [pendingFile, setPendingFile] = useState<{ path: string } | null>(null)
  const fileRequest = useRef(0)
  const pluginPanelOpenRef = useRef(false)
  pluginPanelOpenRef.current = pluginPanelOpen
  // 插件面板开关（Ctrl+Shift+G / palette / 标签栏按钮三入口）：打开时把焦点
  // 交给面板帧（键鼠直达插件 UI），关闭归还活跃终端。无面板插件时打开只是
  // 空壳（header 关闭钮可退）——面板插件的加载走 plugins:list 常规链路
  const togglePluginPanel = () => {
    const next = !pluginPanelOpenRef.current
    setPluginPanelOpen(next)
    if (!next) focusActiveTerm()
  }
  // 全局快捷键只在初次渲染时绑定，等面板可见且帧已加载再交接焦点。
  const focusSelectedPanel = usePaneEvent((id: string) => {
    // Opening a preview from output should leave the user free to keep typing in the CLI.
    if (!pendingFile) focusPanelFrame(id)
  })
  const panelId =
    hostSnap.panels.find((p) => p.pluginId === activePanel)?.pluginId ??
    hostSnap.panels.find((p) => p.builtin && p.pluginId === 'files')?.pluginId ??
    hostSnap.panels[0]?.pluginId
  useEffect(() => {
    setPermPrompts(showPanel(pluginPanelOpen && !settingsOpen && panelId ? panelId : null))
    if (!panelId) return
    setActivePanel_(panelId)
    setActivePanel(panelId)
    if (pluginPanelOpen && !settingsOpen) focusSelectedPanel(panelId)
  }, [pluginPanelOpen, panelId, settingsOpen, focusSelectedPanel, setPermPrompts])

  const openFileLink = async (id: string, raw: string, gitPath = false) => {
    const request = ++fileRequest.current
    const tab = tabOfPane(id)
    const profileId =
      (tab && paneGeoms[tab]?.find((p) => p.id === id)?.profileId) ??
      tabs.find((t) => t.id === tab)?.profileId
    if (settings.connections.some((c) => c.id === profileId)) {
      showNotice(tr('SSH 会话中的路径无法在本机预览'))
      return
    }
    if (!hostSnap.panels.some((p) => p.builtin && p.pluginId === 'files')) {
      showNotice(tr('请在设置中启用内置文件面板'))
      return
    }
    const path = gitPath ? raw : await api.resolveFileLink(id, raw).catch(() => undefined)
    if (request !== fileRequest.current || activeRef.current !== tab || settingsOpenRef.current) return
    if (!path) {
      showNotice(tr('无法解析本机文件路径'))
      return
    }
    setPendingFile({ path })
    setActivePanel_('files')
    setPluginPanelOpen(true)
  }

  // The first click may have to wait for a permission decision and a lazy iframe.
  // Discard it if the user closes the panel or chooses another plugin.
  const filesState = hostSnap.runtime.files?.state
  useEffect(() => {
    if (!pendingFile) return
    if (pluginPanelOpen && !settingsOpen && panelId === 'files') {
      if (filesState === 'prompt' || filesState === 'idle' || filesState === 'loading') return
      if (filesState !== 'running' || !revealInFiles(pendingFile.path)) {
        showNotice(tr('无法预览，请检查内置文件面板及其读取权限'))
      }
    }
    setPendingFile(null)
  }, [pendingFile, pluginPanelOpen, settingsOpen, panelId, filesState, showNotice])

  return {
    pluginPanelOpen,
    setPluginPanelOpen,
    activePanel,
    selectPluginPanel: setActivePanel_,
    togglePluginPanel,
    openFileLink
  }
}

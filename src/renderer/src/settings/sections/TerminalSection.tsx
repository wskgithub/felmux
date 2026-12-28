import { tr } from '../../../../shared/i18n'
import { type SectionKey } from '../../../../shared/settingIndex'
import { useEffect, useState } from 'react'
import { type AppSettings, type Profile } from '../../app/api'
import { SCROLLBACK_MAX, SCROLLBACK_MIN } from '../../../../shared/types'

import { Group, Row, ToggleRow, Note, toggleInput } from '../SettingsControls'

interface SectionProps {
  settings: AppSettings
  onChange(patch: Partial<AppSettings>): void
}

export function TerminalSection({
  settings,
  onChange,
  profiles,
  navigate
}: SectionProps & { profiles: Profile[]; navigate: (name: SectionKey) => void }) {
  const [sbDraft, setSbDraft] = useState(String(settings.scrollbackLines))
  useEffect(() => {
    setSbDraft(String(settings.scrollbackLines))
  }, [settings.scrollbackLines])

  // 回滚行数提交（同 commitSize 手感：Enter/blur 提交、非法回退、钳制到取值域）
  const commitScrollback = () => {
    if (!sbDraft.trim()) {
      setSbDraft(String(settings.scrollbackLines))
      return
    }
    const n = Math.round(Number(sbDraft))
    const next = Number.isFinite(n)
      ? Math.min(SCROLLBACK_MAX, Math.max(SCROLLBACK_MIN, n))
      : settings.scrollbackLines
    setSbDraft(String(next))
    if (next !== settings.scrollbackLines) onChange({ scrollbackLines: next })
  }

  const stepScrollback = (delta: number) => {
    const next = Math.min(SCROLLBACK_MAX, Math.max(SCROLLBACK_MIN, settings.scrollbackLines + delta))
    if (next !== settings.scrollbackLines) onChange({ scrollbackLines: next })
  }

  // 未安装的 shell 不能选为默认（选了 + 也只会回退开菜单），置灰防误选；
  // 手改 settings.json 指向已删除的 profile 时，补一个同名项保证已存值可见
  const profileOptions =
    settings.defaultProfileId && !profiles.some((p) => p.id === settings.defaultProfileId)
      ? [
          { id: settings.defaultProfileId, name: settings.defaultProfileId, available: false } as Profile,
          ...profiles
        ]
      : profiles

  return (
    <div className="settings-panel">
      <div className="settings-content">
        <h2>{tr('终端')}</h2>
        <Group title={tr('会话与默认终端')}>
          <Row name={tr('默认终端')} scope={tr('新建标签生效')}>
            <select
              className="settings-select"
              data-setting="defaultProfileId"
              aria-label={tr('默认终端')}
              value={settings.defaultProfileId}
              onChange={(e) => onChange({ defaultProfileId: e.target.value })}
            >
              <option value="">{tr('未设置')}</option>
              {profileOptions.map((p) => (
                <option key={p.id} value={p.id} disabled={p.available === false}>
                  {p.name}
                  {p.available === false ? tr('（未安装）') : ''}
                </option>
              ))}
            </select>
          </Row>
          <Note>
            {tr('设置后点击 + 直接以此新建标签页，+ 旁的箭头仍可选择其他 shell；未设置时 + 打开菜单')}
          </Note>
          <ToggleRow
            name={tr('退出时保留会话')}
            desc={tr(
              '关闭正在运行的终端前先询问：移到后台继续跑，或直接结束。空闲终端关闭时直接退出。从新建菜单的「后台终端」可以恢复或结束'
            )}
            input={toggleInput('keepSessionOnExit', settings.keepSessionOnExit, (v) =>
              onChange({ keepSessionOnExit: v })
            )}
          />
          <Note>
            {tr('关闭此选项后，关标签和关窗口不再询问。关闭分屏和使用退出快捷键时仍会检查运行中的任务。')}
          </Note>
        </Group>
        <Group title={tr('回滚历史')}>
          <Row name={tr('回滚行数')} desc={tr('行（{0}–{1}，默认 2000）', SCROLLBACK_MIN, SCROLLBACK_MAX)}>
            <div className="stepper">
              <button
                onClick={() => stepScrollback(-100)}
                disabled={settings.scrollbackLines <= SCROLLBACK_MIN}
                title={tr('减小')}
              >
                −
              </button>
              <input
                type="number"
                min={SCROLLBACK_MIN}
                max={SCROLLBACK_MAX}
                step={100}
                data-setting="scrollbackLines"
                aria-label={tr('回滚行数')}
                value={sbDraft}
                onChange={(e) => setSbDraft(e.target.value)}
                onBlur={commitScrollback}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.currentTarget.blur()
                  }
                }}
              />
              <button
                onClick={() => stepScrollback(100)}
                disabled={settings.scrollbackLines >= SCROLLBACK_MAX}
                title={tr('增大')}
              >
                +
              </button>
            </div>
          </Row>
          <Note>
            {tr(
              '单个终端可向上翻看的最大行数，默认 2000。修改对新标签完整生效；已开标签的 tmux 侧历史容量在创建时即固定（tmux 语义），仅当前显示缓冲即时跟随新值。上限越大内存占用越高（历史驻留在 tmux 服务端进程），100 万为刻意设防的上界'
            )}
          </Note>
          <Row
            name={tr('窗口回滚总行数')}
            desc={tr('仅限制前台所有 xterm 缓冲，按窗格均分。新增窗格可能裁掉旧行。tmux 仍使用单窗格上限。')}
          >
            <select
              className="settings-select"
              data-setting="scrollbackBudget"
              aria-label={tr('窗口回滚总行数')}
              value={settings.scrollbackBudget}
              onChange={(e) => onChange({ scrollbackBudget: Number(e.target.value) })}
            >
              {[0, 20000, 50000, 100000, 200000].map((n) => (
                <option key={n} value={n}>
                  {n || tr('不限')}
                </option>
              ))}
            </select>
          </Row>
          <ToggleRow
            name={tr('优先保留当前标签的回滚')}
            desc={tr('设置总行数上限后，活跃窗格权重加倍。切换标签可能裁掉旧行。')}
            input={toggleInput('preferActive', settings.preferActive, (v) => onChange({ preferActive: v }))}
          />
        </Group>
        <Group title={tr('内存与休眠')}>
          <Row
            name={tr('空闲标签休眠')}
            desc={tr(
              '保留进程。固定、分组、运行任务、有选区或命令标记、回看历史的标签保持唤醒。内存紧张模式仅在可用内存低于 10% 时休眠已空闲一分钟的标签。'
            )}
          >
            <select
              className="settings-select"
              data-setting="idleMinutes"
              aria-label={tr('空闲标签休眠')}
              value={settings.idleMinutes}
              onChange={(e) => onChange({ idleMinutes: Number(e.target.value) })}
            >
              <option value={-1}>{tr('仅在内存紧张时')}</option>
              {[0, 1, 5, 15, 30].map((m) => (
                <option key={m} value={m}>
                  {m ? tr('{0} 分钟', m) : tr('从不休眠')}
                </option>
              ))}
            </select>
          </Row>
        </Group>
        <Group title={tr('输入与粘贴')}>
          <ToggleRow
            name={tr('粘贴多行或长文本前预览')}
            desc={tr('包含换行或超过 4096 字符时确认。广播到多个终端时始终确认。')}
            input={toggleInput('confirmMultiline', settings.confirmMultiline, (v) =>
              onChange({ confirmMultiline: v })
            )}
          />
          <ToggleRow
            name={tr('Shift+Enter 发送 CSI u')}
            desc={tr('给支持该编码的命令行工具发送独立换行键。普通 Shell 建议关闭。')}
            input={toggleInput('shiftEnterCsi', settings.shiftEnterCsi, (v) =>
              onChange({ shiftEnterCsi: v })
            )}
          />
        </Group>
        <Group title={tr('命令与历史')}>
          <ToggleRow
            name={tr('Shell 命令标记')}
            scope={tr('新建 Shell 生效')}
            desc={tr('为新建的 Bash、Zsh 和 Fish 提供耗时、退出码和命令跳转。已有 Shell 配置可能覆盖标记。')}
            input={toggleInput('shellIntegration', settings.shellIntegration, (v) =>
              onChange({ shellIntegration: v })
            )}
          />
          <ToggleRow
            name={tr('跨终端命令历史')}
            desc={tr(
              '为新建 Bash、Zsh 和 Fish 启用标记。近期命令默认仅存内存，关闭即清空。手动收藏以明文保存在本机。'
            )}
            input={toggleInput('commandHistory', settings.commandHistory, (v) =>
              onChange({ commandHistory: v })
            )}
          />
          <Row
            name={tr('近期命令保留')}
            desc={tr('落盘为本机明文。清空或改回仅内存会删除本机保存的近期命令。')}
          >
            <select
              className="settings-select"
              data-setting="historyDays"
              aria-label={tr('近期命令保留')}
              disabled={!settings.commandHistory}
              value={settings.historyDays}
              onChange={(e) => onChange({ historyDays: Number(e.target.value) })}
            >
              {[0, 1, 7, 30].map((n) => (
                <option key={n} value={n}>
                  {n ? tr('{0} 天', n) : tr('仅内存')}
                </option>
              ))}
            </select>
          </Row>
          <Row
            name={tr('排除命令')}
            desc={tr('用逗号分隔关键词。也会跳过前导空格和常见密钥参数，仍请避免输入敏感信息。')}
          >
            <input
              className="settings-text"
              data-setting="historyExclusions"
              aria-label={tr('排除命令')}
              maxLength={512}
              value={settings.historyExclusions}
              onChange={(e) => onChange({ historyExclusions: e.target.value })}
            />
          </Row>
        </Group>
        <Group title={tr('工作区与任务')}>
          <ToggleRow
            name={tr('定时保存工作区')}
            desc={tr(
              '每分钟将路径和布局以明文保存在本机，仅在布局或路径变化时增加版本。关闭即删除自动快照。不会记录启动命令。'
            )}
            input={toggleInput('autoWorkspace', settings.autoWorkspace, (v) =>
              onChange({ autoWorkspace: v })
            )}
          />
          {settings.autoWorkspace && (
            <Row name={tr('自动快照数量')} desc={tr('达到上限时移除最早的版本。')}>
              <select
                className="settings-select"
                data-setting="snapshotCount"
                aria-label={tr('自动快照数量')}
                value={settings.snapshotCount}
                onChange={(e) => onChange({ snapshotCount: Number(e.target.value) })}
              >
                {[2, 5, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}
                    {tr(' 份')}
                  </option>
                ))}
              </select>
            </Row>
          )}
          <ToggleRow
            name={tr('标签悬停预览')}
            desc={tr('悬停后显示当前分屏末尾的文本，可能包含敏感内容。')}
            input={toggleInput('tabPreview', settings.tabPreview, (v) => onChange({ tabPreview: v }))}
          />
          <ToggleRow
            name={tr('任务完成通知')}
            desc={tr('窗口失焦、标签未激活或移入后台时，为运行至少 10 秒的 OSC 133 命令发送完成通知。')}
            input={toggleInput('taskNotifications', settings.taskNotifications, (v) =>
              onChange({ taskNotifications: v })
            )}
          />
        </Group>
        <Group title={tr('终端状态栏')}>
          <ToggleRow
            name={tr('显示终端状态栏')}
            desc={tr('显示当前窗格的信息。插件提供的状态项独立显示。')}
            input={toggleInput('statusBar', settings.statusBar, (v) => onChange({ statusBar: v }))}
          />
          <ToggleRow
            name={tr('工作目录')}
            desc={tr('点击目录可复制完整路径。')}
            input={toggleInput('statusDirectory', settings.statusDirectory, (v) =>
              onChange({ statusDirectory: v })
            )}
          />
          <ToggleRow
            name={tr('Git 分支')}
            desc={tr('在本地仓库中显示当前分支或提交短哈希。')}
            input={toggleInput('statusGit', settings.statusGit, (v) => onChange({ statusGit: v }))}
          />
          <ToggleRow
            name={tr('任务状态')}
            desc={tr('显示前台进程。开启 Shell 命令标记后可查看退出码和耗时。')}
            input={toggleInput('statusTask', settings.statusTask, (v) => onChange({ statusTask: v }))}
          />
        </Group>
        <Group title={tr('组内广播')}>
          <ToggleRow
            name={tr('广播输入到全组')}
            desc={tr(
              '开启后组头出现广播开关：广播中的组，任一标签的键盘输入会同时发往组内全部终端，粘贴需确认'
            )}
            input={toggleInput('groupBroadcast', settings.groupBroadcast, (v) =>
              onChange({ groupBroadcast: v })
            )}
          />
          <Note>
            {tr('广播态不跨退出保留（重启即复位）。多终端同步输入密码或删除类命令前请先确认键盘落点')}
          </Note>
        </Group>
        <Group title={tr('渲染')}>
          <ToggleRow
            name={tr('Unicode 15 组合字符（实验性）')}
            desc={tr('合并组合 Emoji。若远端程序光标错位，可切回 Unicode 11。切换仅影响新输出。')}
            input={toggleInput('graphemes', settings.graphemes, (v) => onChange({ graphemes: v }))}
          />
          <ToggleRow
            name={tr('GPU 渲染（WebGL）')}
            scope={tr('即时生效')}
            desc={tr('终端用 WebGL 加速绘制，滚动与高频输出的流畅度更好；即时生效，无需重开标签')}
            input={toggleInput('gpuRendering', settings.gpuRendering, (v) => onChange({ gpuRendering: v }))}
          />
          {settings.gpuRendering && (
            <ToggleRow
              name={tr('按需启用 GPU')}
              desc={tr(
                '普通提示符使用轻量渲染。滚动回看、快速输出或进入全屏终端时启用 WebGL。关闭此项可在打开标签时启用加速。'
              )}
              input={toggleInput('gpuOnDemand', settings.gpuOnDemand, (v) => onChange({ gpuOnDemand: v }))}
            />
          )}
          <Note>
            {tr(
              '不可用（驱动不支持/被禁用）或运行中图形上下文丢失时自动回退常规 DOM 渲染，功能不受影响；关闭则一律 DOM 渲染'
            )}
          </Note>
        </Group>
        <Group title={tr('剪贴板')}>
          <ToggleRow
            name={tr('终端程序写剪贴板（OSC 52）')}
            desc={tr(
              '允许终端内程序（含 ssh 远端经转发到达的序列）把文本写入系统剪贴板——ssh 远程复制的主通路；即时生效'
            )}
            input={toggleInput('osc52Copy', settings.osc52Copy, (v) => onChange({ osc52Copy: v }))}
          />
          <Note>{tr('单次上限 1 MiB；读取剪贴板（OSC 52 查询）一律不响应，剪贴板内容不外流')}</Note>
        </Group>
        <button className="perm-btn" onClick={() => navigate('about')}>
          {tr('版本与诊断')} →
        </button>
      </div>
    </div>
  )
}

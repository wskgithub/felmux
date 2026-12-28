import { tr } from '../../../../shared/i18n'
import { About, buildLabel } from '../About'
import { api } from '../../app/api'

import { Group, Row } from '../SettingsControls'

export function AboutSection() {
  return (
    <About>
      <Group title={tr('版本与诊断')}>
        <Row name={tr('版本 · 源码版本 · 构建时间')}>
          <small data-setting="build">{buildLabel()}</small>
        </Row>
        <Row
          name={tr('导出诊断信息')}
          desc={tr('含构建版本、运行环境与窗格统计，不包含命令、目录、终端内容或环境变量列表。')}
        >
          <button
            data-setting="diagnostics"
            className="perm-btn"
            onClick={async () => {
              const data = await api.diagnostics()
              const a = document.createElement('a')
              a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
              a.download = 'felmux-diagnostics.json'
              a.click()
              setTimeout(() => URL.revokeObjectURL(a.href), 5000)
            }}
          >
            {tr('导出 JSON')}
          </button>
        </Row>
      </Group>
    </About>
  )
}

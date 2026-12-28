import { tr } from '../../../../shared/i18n'
import { About, buildLabel } from '../About'
import { api } from '../../app/api'

import { Group, Row } from '../SettingsControls'

import { Health } from './Health'
import { TransferPanel, download, type TransferProps } from './TransferPanel'
import '../maintenance.css'
export function AboutSection(props: TransferProps) {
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
              download(data, 'felmux-diagnostics.json')
            }}
          >
            {tr('导出 JSON')}
          </button>
        </Row>
      </Group>
      <Health plugins={props.plugins} />
      <TransferPanel {...props} />
    </About>
  )
}

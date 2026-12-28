import { app, type BrowserWindow } from 'electron'
import { readFileSync, writeFileSync, mkdirSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import type { SuiteContext } from './context'
import { waitUntil, delay, argvFlag } from './helpers'
import type { HealthSnapshot } from '../../../src/shared/contracts/settings'

export async function runMaintenance(win: BrowserWindow, ctx: SuiteContext) {
  const phase = argvFlag('--e2e-maintenance')
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const check = async (name: string, expr: string) => {
    if (!(await waitUntil(() => js<boolean>(expr), 4500, 60))) throw Error(name)
    console.log('E2E_MAINTENANCE', name, 'ok')
  }
  const click = (key: string) => js('document.querySelector(' + JSON.stringify(key) + ').click()')
  await check('shell', 'window.__e2eTabIds().length===1')
  const health = await js<HealthSnapshot>('window.api.health()')
  assert.ok(health.panes > 0)
  assert.equal(health.connection, 'ready')
  assert.equal(health.safePlugins, phase === 'safe')
  assert.equal(health.gpuOff, phase === 'safe')
  assert.equal(health.queued, false)
  const file = join(app.getPath('userData'), 'settings.json')
  if (phase === 'safe' || phase === 'normal') {
    assert.equal(
      ctx.plugins.list().some((p) => p.id === 'sample-0'),
      phase === 'normal'
    )
    assert.equal(ctx.settingsStore.get().gpuRendering, true)
  } else {
    await js('window.__e2eSettings(true)')
    await check('settings', "!!document.querySelector('[data-key=nav-about]')")
    await click('[data-key=nav-about]')
    await check('connected', "!!document.querySelector('[data-health=ready]')")
    if (phase === 'broken') {
      await check('bad-config', "!!document.querySelector('.health-warning[role=alert]')")
      assert.equal(readFileSync(file, 'utf8'), '{')
      await click('[data-recover=previous]')
      await click('[data-apply-settings]')
      await check(
        'repair',
        "!document.querySelector('[data-transfer-preview]') && !document.querySelector('.health-warning[role=alert]')"
      )
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 1)
    } else {
      const download = join(app.getPath('userData'), 'transfer.json')
      let done = false
      win.webContents.session.once('will-download', (_e, item) => {
        item.setSavePath(download)
        item.once('done', (_e, status) => {
          done = status === 'completed'
        })
      })
      await click('[data-setting=backup]')
      if (!(await waitUntil(async () => done, 4000, 50))) throw Error('backup download')
      const raw = readFileSync(download, 'utf8')
      assert.doesNotMatch(raw, /commandHistory|connections|customAgents|permissions|historyExclusions/)
      const doc = JSON.parse(raw)
      const before = ctx.settingsStore.get().fontSize
      doc.settings.fontSize = before === 18 ? 17 : 18
      doc.workspaces = [
        {
          name: 'RC test',
          groups: [],
          fontFamily: '',
          fontSize: 14,
          width: 1000,
          height: 800,
          command: 'DO_NOT_RUN',
          active: 'id',
          tabs: [
            {
              tab: { title: 'Local', id: 'id', profileId: 'bash' },
              active: 0,
              directories: ['/tmp'],
              layout: '0000,80x24,0,0,1'
            }
          ]
        }
      ]
      const select = async (value: unknown) => {
        await js(`(()=>{
       const dt=new DataTransfer()
       dt.items.add(new File([${JSON.stringify(JSON.stringify(value))}],'import.json',{type:'application/json'}))
       const input=document.querySelector('[data-import-settings]')
       input.files=dt.files
       input.dispatchEvent(new Event('change',{bubbles:true}))
      })()`)
      }
      await select({ ...doc, settings: { ...doc.settings, connections: [] } })
      await check('reject', "document.querySelector('[data-transfer-status]').textContent.includes('2 MiB')")
      await select(doc)
      await check('preview', "!!document.querySelector('[data-transfer-preview]')")
      assert.equal(ctx.settingsStore.get().fontSize, before)
      const path = argvFlag('--e2e-out')
      if (path) {
        mkdirSync(path, { recursive: true })
        for (const name of ['health', 'transfer-preview']) {
          await js(
            "document.querySelector('." +
              (name === 'health' ? 'health-grid' : name) +
              "').scrollIntoView({block:'center'})"
          )
          await delay(350)
          writeFileSync(join(path, name + '.png'), (await win.webContents.capturePage()).toPNG())
        }
      }
      const temp = file + '.' + process.pid + '.tmp'
      mkdirSync(temp)
      try {
        await click('[data-apply-settings]')
        await check('write-failure', "!!document.querySelector('[data-transfer-status]').textContent")
        assert.equal(ctx.settingsStore.get().fontSize, before)
        assert.equal(await js("localStorage.getItem('term-manager.workspaces.v1')"), null)
      } finally {
        rmdirSync(temp)
      }
      await click('[data-apply-settings]')
      await check(
        'apply',
        "!document.querySelector('[data-transfer-preview]') && !!document.querySelector('[data-recover=import]')"
      )
      assert.equal(ctx.settingsStore.get().fontSize, doc.settings.fontSize)
      const templates = await js<string>("localStorage.getItem('term-manager.workspaces.v1')")
      assert.equal(JSON.parse(templates).length, 1)
      assert.doesNotMatch(templates, /DO_NOT_RUN/)
      await click('[data-recover=import]')
      await check('undo-preview', "!!document.querySelector('[data-transfer-preview]')")
      await click('[data-apply-settings]')
      await check('undo', "!document.querySelector('[data-transfer-preview]')")
      assert.equal(ctx.settingsStore.get().fontSize, before)
      assert.equal(await js("localStorage.getItem('term-manager.workspaces.v1')"), '[]')
      await click('[data-setting=safeStart]')
      await check('queued', "document.querySelector('[data-setting=safeStart]').ariaPressed==='true'")
    }
  }
  await ctx.backend.dispose()
  console.log('E2E_MAINTENANCE_RESULT', phase, 'ok')
  app.exit(0)
}

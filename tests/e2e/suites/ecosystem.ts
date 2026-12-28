import { app, clipboard, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:https'
import { listing } from '../../../src/main/plugins/pluginMarket'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateKeyPairSync, sign } from 'node:crypto'
import { signingBytes } from '../../../src/main/plugins/pluginSignature'
import type { SuiteContext } from './context'
import { argvFlag, delay, waitUntil, pressKey } from './helpers'

export async function runEcosystem(win: BrowserWindow, ctx: SuiteContext) {
  const js = <T = boolean>(s: string): Promise<T> => win.webContents.executeJavaScript(s, true)
  const click = (s: string) => js('document.querySelector(' + JSON.stringify(s) + ').click()')
  const frame = (id: string) =>
    win.webContents.mainFrame.frames.find((f) => f.url.startsWith('tmplug://' + id + '/'))
  const inside = async (id: string, s: string) => !!(await frame(id)?.executeJavaScript(s, true))
  const check = async (name: string, test: string | (() => Promise<boolean>)) => {
    if (
      !(await waitUntil(
        typeof test === 'string' ? () => js(test) : test,
        name === 'monitor-trend' ? 8000 : 4500,
        70
      ))
    )
      throw Error('ecosystem: ' + name)
    console.log('E2E_ECOSYSTEM', name, 'ok')
  }
  const snap = async (name: string) => {
    const dir = argvFlag('--e2e-out')
    if (!dir) return
    mkdirSync(dir, { recursive: true })
    await delay(300)
    writeFileSync(join(dir, name + '.png'), (await win.webContents.capturePage()).toPNG())
  }
  const inspectPanel = async (id: string) => {
    const resize = (key: string) =>
      js(
        `document.querySelector('.plugin-panel-handle').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}))`
      )
    const fits =
      "document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('button,select,input')].every(e=>e.getBoundingClientRect().right <= innerWidth+1)"
    await check(id + '-layout', () => inside(id, 'innerWidth>300 && ' + fits))
    await snap(id)
    await resize('Home')
    await check(id + '-narrow', () => inside(id, 'innerWidth>0 && innerWidth<=260 && ' + fits))
    if (argvFlag('--e2e-out')) {
      // Exercise the real settings UI, including updates to already-mounted frames.
      for (const [theme, lang] of [
        ['light', 'en'],
        ['dark', 'zh-CN']
      ]) {
        await js('window.__e2eSettings(true)')
        await check('appearance-' + id, "!!document.querySelector('[data-setting=language]')")
        await js(
          `{const el=document.querySelector('[data-setting=language]');el.value='${lang}';el.dispatchEvent(new Event('change',{bubbles:true}))}`
        )
        await js(`window.__e2eTheme('${theme}')`)
        await check(
          id + '-' + theme,
          `document.documentElement.lang==='${lang}' && document.documentElement.dataset.theme==='${theme}'`
        )
        await js('window.__e2eSettings(false)')
        const ink = await js<string>(
          "getComputedStyle(document.documentElement).getPropertyValue('--key').trim()"
        )
        await check(id + '-' + lang, () =>
          inside(
            id,
            `document.documentElement.lang==='${lang}' && innerWidth>0 && innerWidth<=260 && document.documentElement.style.getPropertyValue('--key').trim()===${JSON.stringify(ink)} && ` +
              fits
          )
        )
        if (lang === 'en') {
          await check(id + '-feedback-language', () =>
            inside(id, "!document.querySelector('.toast:not([hidden])')")
          )
          await snap(id + '-light-en')
        }
      }
    }
    await resize('Enter')
    await check(id + '-restore', () => inside(id, 'innerWidth>300'))
  }
  const settings = async () => {
    await js('window.__e2eSettings(true)')
    await check('settings', "!!document.querySelector('[data-key=nav-plugins]')")
    await click('[data-key=nav-plugins]')
    await check('center', "!!document.querySelector('.plugin-filter')")
  }
  const select = async (id: string) => {
    await click('.plugin-card[data-plugin=' + id + '] [data-key=plugin-show]')
    await check('open-' + id, "!!document.querySelector('.plugin-panel.open')")
  }
  await check('terminal', 'window.__e2eIds().length===1')
  await check(
    'no-hidden-panel-icons',
    `document.querySelectorAll('.plugin-panel-header option').length >= 8 &&
      !document.querySelector('.plugin-panel-header img') &&
      !performance.getEntriesByType('resource').some(e => e.name.startsWith('tmplug:'))`
  )
  await settings()
  await check('lazy', "!document.querySelector('.plugin-panel-frame,.perm-overlay')")
  await js(`const q=document.querySelector('.plugin-filter')
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(q,'json-lab');q.dispatchEvent(new Event('input',{bubbles:true}))`)
  await check(
    'search',
    "document.querySelectorAll('.plugin-card').length===1&&!!document.querySelector('[data-plugin-enable=json-lab]')"
  )
  await js(
    `{const el=document.querySelector('.plugin-filter');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'');el.dispatchEvent(new Event('input',{bubbles:true}))}`
  )
  await check('builtins', "document.querySelectorAll('.plugin-card').length===8")
  await snap('center')
  await click('[data-key=filter-enabled]')
  await check(
    'enabled-only',
    "!!document.querySelector('.plugin-card') && !document.querySelector('[data-plugin-enable]:not(:checked)')"
  )
  await js(`{const el=document.querySelector('.plugin-query input'); el.focus()
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'noxxmatch');el.dispatchEvent(new Event('input',{bubbles:true}))}`)
  await check('empty-reset', "!!document.querySelector('[data-key=reset-filter]')")
  await pressKey(win, 'Escape')
  await check(
    'plugin-escape',
    "document.querySelector('.plugin-query input')?.value === '' && !!document.querySelector('.plugin-card')"
  )
  await click('[data-key=filter-community]')
  await check('no-community-yet', "!!document.querySelector('[data-key=reset-filter]')")
  await click('[data-key=reset-filter]')
  await check(
    'reset-restores-all',
    "document.querySelectorAll('.plugin-card').length===8 && document.activeElement.matches('.plugin-query input')"
  )
  const pair = generateKeyPairSync('ed25519')
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  let signedSample = ''
  for (const version of ['1.0.0', '1.1.0']) {
    const manifest = {
      id: 'signed-test',
      name: 'Signed test',
      apiVersion: 2,
      version,
      entry: 'main.js',
      panel: { title: 'Test' },
      permissions: { terminal: version === '1.0.0' ? ['input'] : [], fs: version === '1.0.0' ? [] : ['read'] }
    }
    const payload = JSON.stringify({
      format: 1,
      files: { 'manifest.json': JSON.stringify(manifest), 'main.js': "termManager.init('signed-test')" }
    })
    const raw = JSON.stringify({
      format: 2,
      publicKey,
      payload,
      signature: sign(null, signingBytes(payload), pair.privateKey).toString('base64')
    })
    signedSample = raw
    const p = ctx.plugins.packages.preview(raw)
    ctx.plugins.packages.install(p.digest)
  }
  await click('[data-key=plugin-rescan]')
  const fingerprint = ctx.plugins.packages.list().find((p) => p.id === 'signed-test')!.signer!
  await check(
    'signed-card',
    `document.querySelector('[data-plugin=signed-test] [data-key=plugin-signer]')?.textContent.includes('${fingerprint}')`
  )
  await click('[data-plugin=signed-test] [data-key=plugin-rollback]')
  await check(
    'signed-review',
    `document.querySelector('.plugin-preview [data-key=plugin-signer]')?.textContent.includes('${fingerprint}')`
  )
  await check(
    'compare-permissions',
    "!!document.querySelector('.plugin-preview [data-key=added-permissions]') && !!document.querySelector('.plugin-preview [data-key=removed-permissions]')"
  )
  await snap('signature')
  await click('[data-key=plugin-install]')
  await check(
    'signed-downgrade',
    "document.querySelector('[data-plugin=signed-test] .plugin-version')?.textContent==='v1.0.0'"
  )
  await click('[data-plugin=signed-test] [data-key=plugin-remove]')
  await click('[data-key=plugin-remove-confirm]')
  await check('signed-remove', "!document.querySelector('[data-plugin=signed-test]')")
  await click('[data-key=plugin-discover]')
  await check(
    'discover',
    "!!document.querySelector('[data-key=sample-test-explorer]') && document.querySelectorAll('.sample-tile').length===5"
  )
  await snap('discover')
  const certDir = process.env.TM_TEST_HTTPS
  if (certDir) {
    let requests = 0
    const server = createServer(
      { key: readFileSync(join(certDir, 'https.key')), cert: readFileSync(join(certDir, 'https.crt')) },
      (req, res) => {
        requests++
        if (req.url === '/index.json') res.end(JSON.stringify([listing(signedSample, 'MIT')]))
        else if (req.url === '/signed-test.tmplugin')
          res.end(requests === 2 ? signedSample + ' ' : signedSample)
        else res.writeHead(404).end()
      }
    )
    await new Promise<void>((ok, fail) => {
      server.once('error', fail)
      server.listen(0, '127.0.0.1', ok)
    })
    try {
      const addr = server.address()
      if (!addr || typeof addr === 'string') throw Error('market fixture')
      await js(
        `{const el=document.querySelector('[data-key=market-url]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'https://127.0.0.1:${addr.port}/index.json');el.dispatchEvent(new Event('input',{bubbles:true}))}`
      )
      await check(
        'market-manual',
        async () => requests === 0 && js("!!document.querySelector('[data-key=market-load]:enabled')")
      )
      await click('[data-key=market-load]')
      await check('market-index', "!!document.querySelector('[data-key=remote-signed-test]')")
      await click('[data-key=remote-signed-test]')
      await check(
        'market-reject',
        "!!document.querySelector('.plugin-center [role=alert]')&&!document.querySelector('[data-key=plugin-preview]')"
      )
      await click('[data-key=remote-signed-test]')
      await check(
        'market-fingerprint',
        `document.querySelector('.plugin-preview [data-key=plugin-signer]')?.textContent.includes('${fingerprint}')`
      )
      if (requests !== 3) throw Error('unexpected market request')
      await click('[data-key=plugin-install]')
      await check('market-install', "!!document.querySelector('[data-plugin=signed-test]')")
      await click('[data-plugin=signed-test] [data-key=plugin-remove]')
      await click('[data-key=plugin-remove-confirm]')
      await check('market-remove', "!document.querySelector('[data-plugin=signed-test]')")
      await click('[data-key=plugin-discover]')
    } finally {
      server.close()
    }
  }
  await click('[data-key=sample-text-stats]')
  await check(
    'second-preview',
    "document.querySelector('[data-key=plugin-preview]')?.textContent.includes('text-stats')"
  )
  await check('unsigned-review', "!!document.querySelector('.plugin-preview [data-key=unsigned]')")
  await click('[data-key=plugin-installed]')
  win.setContentSize(720, 480)
  await check('narrow', 'window.innerWidth<=720')
  await click('[data-key=plugin-example]')
  await check(
    'preview',
    "document.querySelector('[data-key=plugin-preview]')?.textContent.includes('focus-timer')"
  )
  await check(
    'preview-visible',
    `(()=>{const p=document.querySelector('[data-key=plugin-preview]');return p.scrollHeight<=p.clientHeight+1&&p.scrollWidth<=p.clientWidth+1&&p.querySelector('[data-key=plugin-install]').getBoundingClientRect().bottom<=p.getBoundingClientRect().bottom})()`
  )
  await check(
    'preview-action-in-view',
    `(()=>{const b=document.querySelector('[data-key=plugin-install]').getBoundingClientRect();return document.elementFromPoint(b.x+5,b.y+5)?.dataset.key==='plugin-install'})()`
  )
  await snap('preview')
  win.setContentSize(1280, 820)
  await check('not-installed', async () => !ctx.plugins.getDir('focus-timer'))
  await click('[data-key=plugin-install]')
  await check('installed', "!!document.querySelector('[data-plugin-enable=focus-timer]')")
  await select('focus-timer')
  await check('timer', () => inside('focus-timer', "!!document.querySelector('#start')"))
  await inside(
    'focus-timer',
    "window.recolors=0;termManager.init('focus-timer').on('scheme-changed',()=>window.recolors++)"
  )
  await delay(250)
  await inside('focus-timer', "window.recolors=0;document.querySelector('#start').click()")
  await check('status', "!!document.querySelector('.statusbar-item')")
  await inside(
    'focus-timer',
    `{
    const bar=termManager.init('focus-timer').statusbar
    for(let i=0;i<32;i++) bar.setItem('progress',{text:'step-'+i})
  }`
  )
  await check(
    'status-latest',
    "document.querySelector('[data-key=\"focus-timer:progress\"]')?.textContent==='step-31'"
  )
  await inside('focus-timer', "termManager.init('focus-timer').statusbar.setItem('progress',null)")
  await check('status-remove', '!document.querySelector(\'[data-key="focus-timer:progress"]\')')
  await delay(150)
  await check('status-keeps-theme', () => inside('focus-timer', 'window.recolors===0'))
  await settings()
  const faulty = ctx.plugins.packages.preview(
    JSON.stringify({
      format: 1,
      files: {
        'manifest.json': JSON.stringify({
          apiVersion: 2,
          id: 'focus-timer',
          version: '1.0.1',
          name: 'Test',
          entry: 'main.js',
          panel: { title: 'Test' }
        }),
        'main.js': "throw new Error('Simulated activation error')"
      }
    })
  )
  await js('window.api.installPlugin(' + JSON.stringify(faulty.digest) + ')')
  await click('[data-key=plugin-rescan]')
  await check(
    'failed-upgrade',
    "!!document.querySelector('[data-plugin=focus-timer][data-state=failed] [data-key=plugin-rollback]:enabled')"
  )
  await click('[data-key=plugin-rollback]')
  await check(
    'review-rollback',
    "document.querySelector('[data-key=plugin-preview]')?.textContent.includes('1.0.1 → 1.0.0')"
  )
  await snap('restore')
  await click('[data-key=plugin-install]')
  await check('previous-active', () => inside('focus-timer', "!!document.querySelector('#start')"))
  await check(
    'previous-version',
    "document.querySelector('[data-plugin=focus-timer] .plugin-version')?.textContent==='v1.0.0'"
  )
  await click('.plugin-card[data-plugin=focus-timer] [data-key=plugin-remove]')
  await click('[data-key=plugin-remove-confirm]')
  await check(
    'unload',
    async () =>
      !frame('focus-timer') &&
      !ctx.plugins.getDir('focus-timer') &&
      (await js("!document.querySelector('.statusbar-item')"))
  )
  await check('restore-list', "!!document.querySelector('[data-plugin-enable=json-lab]')")
  await select('json-lab')
  await check('json-load', () => inside('json-lab', "!!document.querySelector('#format')"))
  await inside(
    'json-lab',
    `document.querySelector('textarea').value='{"id":1,"ok":true}';document.querySelector('#format').click()`
  )
  await check('sdk-storage', () =>
    inside(
      'json-lab',
      `(()=>{
   const tm=termManager.init('json-lab')
   tm.storage.set('choice',{kind:'test'})
   const stored=tm.storage.get('choice')
   tm.storage.remove('choice')
   return stored.kind==='test' && tm.storage.get('choice')===undefined
  })()`
    )
  )
  await check('sdk-deny', () =>
    inside('json-lab', `termManager.init('json-lab').workspace.active().then(()=>false,()=>true)`)
  )
  await check('sdk-settings', () =>
    inside(
      'json-lab',
      `(async()=>{
    const tm=termManager.init('json-lab')
    tm.settings.set('mode','compact')
    const notified=await tm.notifications.show('Ready')
    return tm.settings.get('mode')==='compact' && tm.storage.get('mode')===undefined && notified
  })()`
    )
  )
  await check('sdk-notice', "document.querySelector('.plugin-notice')?.textContent==='json-lab · Ready'")
  await check('format', () =>
    inside('json-lab', `document.querySelector('textarea').value.includes('  "ok": true')`)
  )
  await inside(
    'json-lab',
    `document.querySelector('textarea').value='{oops';document.querySelector('#format').click()`
  )
  await check('invalid-json', () =>
    inside(
      'json-lab',
      "document.querySelector('textarea').value==='{oops'&&document.querySelector('output').textContent.length>0"
    )
  )
  await check('json-error-location', () =>
    inside(
      'json-lab',
      "document.querySelector('textarea').selectionStart===1 && document.querySelector('output').textContent.includes('列')"
    )
  )
  await inside(
    'json-lab',
    `document.querySelector('textarea').value='{"ok":true,\\n"value":oops}';document.querySelector('#validate').click()`
  )
  await check('json-second-line', () =>
    inside('json-lab', "document.querySelector('output').textContent.includes('行 2')")
  )
  await check('no-terminal-access', () =>
    inside('json-lab', "termManager.init('json-lab').tabs.list().then(()=>false,()=>true)")
  )
  await inside(
    'json-lab',
    `document.querySelector('textarea').value='{"n":12345678901234567890,"n":0}';document.querySelector('#compact').click()`
  )
  await check('large-numbers', () =>
    inside('json-lab', `document.querySelector('textarea').value==='{"n":12345678901234567890,"n":0}'`)
  )
  await inside(
    'json-lab',
    `{
    const box=document.querySelector('textarea')
    box.value='['+'1,'.repeat(60000)+'0]'
    document.querySelector('#format').click()
  }`
  )
  await check('json-expanded', () =>
    inside('json-lab', "document.querySelector('textarea').value.length>262144")
  )
  await inside('json-lab', "document.querySelector('#compact').click()")
  await check('json-recompact', () =>
    inside('json-lab', "document.querySelector('textarea').value==='['+'1,'.repeat(60000)+'0]'")
  )
  await inside(
    'json-lab',
    `{
    const box=document.querySelector('textarea')
    box.value='{"release":"1.4.0","data":{"id":12345678901234567890,"id":0},"ready":true,"tags":["linux","terminal"]}'
    box.dispatchEvent(new Event('input'))
    document.querySelector('#tree').click()
  }`
  )
  await check('tree-raw-numbers', () =>
    inside(
      'json-lab',
      `document.querySelector('#outline').textContent.includes('12345678901234567890') && document.querySelectorAll('.path[title*=id]').length===2`
    )
  )
  await inside('json-lab', "document.querySelector('details details summary').click()")
  await check('tree-fold', () => inside('json-lab', "!document.querySelector('details details').open"))
  await inside('json-lab', "document.querySelector('details details summary').click()")
  await check('tree-no-editor', () =>
    inside(
      'json-lab',
      "!!document.querySelector('#outline').offsetHeight && !document.querySelector('textarea').offsetHeight"
    )
  )
  await inside(
    'json-lab',
    `{const path=document.querySelectorAll('.path[title*=id]')[0];path.focus();path.click()}`
  )
  await check('json-copy-path', async () => (await clipboard.readText()) === '$["data"]["id"]')
  await inspectPanel('json-lab')
  await settings()
  await snap('installed')
  await select('snippets')
  await check('input-approval', "!!document.querySelector('.perm-card')")
  await click('[data-key=session-only]')
  await js("document.querySelector('[data-key=session-only]').focus()")
  await ctx.pressKey(win, 'Escape')
  await check(
    'denied-no-script',
    async () => !frame('snippets') && (await js("!!document.querySelector('.plugin-problem')"))
  )
  await check('session-escape', () =>
    js(
      "window.api.listPlugins().then(ps=>{const d=ps.find(x=>x.id==='snippets').permDecision;return d.denied && d.session})"
    )
  )
  await settings()
  await click('.plugin-card[data-plugin=snippets] [data-key=plugin-reset-perm]')
  await check('ask-again', "!!document.querySelector('.perm-card')")
  await click('[data-scope=input]')
  await click('[data-key=session-only]')
  await click('[data-key=perm-allow]')
  await check('partial-grant', () =>
    js(
      "window.api.listPlugins().then(ps=>{const p=ps.find(x=>x.id==='snippets');return p.permDecision.session && p.permDecision.omit.includes('input')})"
    )
  )
  await check('partial-load', () => inside('snippets', "!!document.querySelector('#save')"))
  await check('partial-permission-hint', () =>
    inside('snippets', "document.querySelector('p')?.textContent.includes('已禁用插入')")
  )
  await check('partial-input-denied', () =>
    inside(
      'snippets',
      `(async()=>{
    const api=termManager.init('snippets')
    return api.terminals.writeChecked(await api.tabs.active(),'echo blocked').then(()=>false,()=>true)
  })()`
    )
  )
  await click('.plugin-card[data-plugin=snippets] [data-key=plugin-reset-perm]')
  await check('second-ask', "!!document.querySelector('.perm-card')")
  await click('[data-key=perm-allow]')
  await check('snippet-load', () => inside('snippets', "!!document.querySelector('#save')"))
  await select('snippets')
  await check('sdk-workspace', () =>
    inside('snippets', `termManager.init('snippets').workspace.active().then(w=>!!w?.id&&!!w?.cwd)`)
  )
  await inside(
    'snippets',
    `document.querySelector('#name').value='Demo';document.querySelector('#tag').value='QA';document.querySelector('#code').value='echo SAFE-""SNIPPET';document.querySelector('#save').click()`
  )
  await check('snippet-saved', () =>
    inside('snippets', "document.querySelector('section strong')?.textContent==='Demo'")
  )
  await check(
    'active-panel-icon',
    'document.querySelector(\'.plugin-panel-header img[src^="tmplug://snippets/"]\')?.naturalWidth > 0'
  )
  await check('snippet-create-visible', () =>
    inside(
      'snippets',
      `(() => {
        const button = document.querySelector('#new')
        if (!button || document.querySelector('#edit').getClientRects().length) return false
        const r = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      })()`
    )
  )
  await inside('snippets', "document.querySelector('#new').click()")
  await check('snippet-create-before-list', () =>
    inside(
      'snippets',
      "document.activeElement.id==='name' && document.querySelector('#edit').getBoundingClientRect().bottom<=document.querySelector('#items').getBoundingClientRect().top"
    )
  )
  await inside('snippets', "document.querySelector('#cancel').click()")
  await check('snippet-cancel-focus', () => inside('snippets', "document.activeElement.id==='new'"))
  await inside('snippets', "document.querySelector('section [aria-pressed]').click()")
  await check('snippet-pin', () =>
    inside(
      'snippets',
      "JSON.parse(localStorage.getItem('snippets-v1'))[0].pinned && document.querySelector('section .badge').textContent==='QA'"
    )
  )
  await inside(
    'snippets',
    `{const el=document.querySelector('#filter');el.value='missing';el.dispatchEvent(new Event('input'))}`
  )
  await check('snippet-empty', () => inside('snippets', "!!document.querySelector('.empty')"))
  await inside(
    'snippets',
    "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))"
  )
  await check('snippet-clear-search', () =>
    inside('snippets', "document.querySelector('#filter').value==='' && document.activeElement.id==='filter'")
  )
  await inside('snippets', "document.querySelector('section .tools').children[3].click()")
  await check('snippet-inline-edit', () =>
    inside(
      'snippets',
      "!!document.querySelector('#items #edit') && document.querySelector('#tag').value==='QA'"
    )
  )
  await inside('snippets', "document.querySelector('#save').click()")
  await inspectPanel('snippets')
  await inside('snippets', "document.querySelector('section button').click()")
  await check('snippet-insert', "window.__e2ePaneHas(0,'SAFE-')&&!window.__e2ePaneHas(0,'SAFE-SNIPPET')")
  const pane = await js<string>('window.__e2eIds()[0]')
  ctx.backend.write(pane, '\r')
  await check('snippet-run', "window.__e2ePaneHas(0,'SAFE-SNIPPET')")
  await settings()
  await select('log-lens')
  await check('observe-approval', "!!document.querySelector('.perm-card')")
  await click('[data-key=perm-allow]')
  await check('log-load', () => inside('log-lens', "!!document.querySelector('#watch')"))
  await inside('log-lens', "document.querySelector('#watch').click()")
  await check('watching', () =>
    inside('log-lens', "document.querySelector('#watch').getAttribute('aria-pressed')==='true'")
  )
  ctx.backend.write(pane, 'echo LOG-""MARKER\r')
  await check('log-live', () =>
    inside('log-lens', "document.querySelector('pre').textContent.includes('LOG-MARKER')")
  )
  // Escape sequences can span multiple batches. Metadata must not enter search results.
  ctx.backend.write(
    pane,
    "printf '\\033]0;META-%s' TITLE; sleep .15; printf '\\007\\033[3'; sleep .15; printf '1mRED-%s\\033[0m\\n' READY\r"
  )
  await check('visible-log-text', () =>
    inside('log-lens', "document.querySelector('pre').textContent.includes('RED-READY')")
  )
  await check('clean-log-text', () =>
    inside('log-lens', "!/META-TITLE|1mRED-READY/.test(document.querySelector('pre').textContent)")
  )
  ctx.backend.write(pane, 'echo ERROR request failed && echo WARN retrying && echo SUCCESS ready\r')
  await check('log-level', () =>
    inside('log-lens', "!!document.querySelector('pre .negative') && !!document.querySelector('pre .warn')")
  )
  await inside(
    'log-lens',
    `{const q=document.querySelector('input');q.value='ERR';q.dispatchEvent(new Event('input'));document.querySelector('#next').click()}`
  )
  await check('log-navigation', () => inside('log-lens', "!!document.querySelector('.active-line mark')"))
  await inside(
    'log-lens',
    "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))"
  )
  ctx.backend.write(pane, 'echo FROZEN-""MARKER\r')
  await check('log-live-while-frozen', "window.__e2ePaneHas(0,'FROZEN-MARKER')")
  await delay(160)
  await check('log-freeze', () =>
    inside('log-lens', "!document.querySelector('pre').textContent.includes('FROZEN-MARKER')")
  )
  await inside('log-lens', "document.querySelector('#freeze').click()")
  await check('log-resume', () =>
    inside('log-lens', "document.querySelector('pre').textContent.includes('FROZEN-MARKER')")
  )
  await snap('log-levels')
  await inside(
    'log-lens',
    `(async()=>{
   const tm=termManager.init('log-lens')
   const id=await tm.tabs.active()
   window.seen=[0,0]
   window.release=window.seen.map((_,i)=>tm.terminals.subscribe(id,data=>{
     if(data.includes('DUAL-CHECK'))window.seen[i]++
   }))
   return true
  })()`
  )
  await delay(100)
  ctx.backend.write(pane, 'echo DUAL-""CHECK\r')
  await check('two-listeners', () => inside('log-lens', "window.seen.join(',')==='1,1'"))
  await inside('log-lens', 'window.release.forEach(f=>f())')
  const start = Date.now()
  ctx.backend.write(pane, 'seq 1 30000; echo PERF-""DONE\r')
  await check('burst-tail', () =>
    inside(
      'log-lens',
      "document.querySelector('pre').textContent.includes('PERF-DONE')&&document.querySelector('pre').textContent.split('\\n').length<=500"
    )
  )
  console.log('E2E_PLUGIN_BURST', Date.now() - start)
  await check('terminal-survives', "window.__e2ePaneHas(0,'PERF-DONE')")
  await inspectPanel('log-lens')
  await settings()
  await check('auto-pause', () =>
    inside('log-lens', "document.querySelector('#watch').getAttribute('aria-pressed')==='false'")
  )
  await click('[data-plugin-enable=log-lens]')
  await check('disable-frame', async () => !frame('log-lens'))
  await check(
    'disable-settled',
    "!!document.querySelector('[data-plugin-enable=log-lens]:enabled:not(:checked)')"
  )
  await click('[data-plugin-enable=log-lens]')
  await check(
    'reenable-lazy',
    "document.querySelector('[data-plugin=log-lens].plugin-card')?.dataset.state==='idle'"
  )
  await select('snippets')
  await check('saved-across-hide', () =>
    inside('snippets', "document.querySelector('section strong')?.textContent==='Demo'")
  )
  await inside('snippets', "document.querySelector('#new').click()")
  await inside(
    'snippets',
    `document.querySelector('#name').value='bad';document.querySelector('#code').value='ls\\npwd';document.querySelector('#save').click()`
  )
  await check('reject-multiline', () =>
    inside(
      'snippets',
      "!!document.querySelector('#edit output').innerText&&document.querySelectorAll('section strong').length===1"
    )
  )
  await settings()
  for (let pass = 0; pass < 4; pass++) {
    await click('[data-plugin-enable=snippets]')
    await check(
      'disable-clean-' + pass,
      async () =>
        !frame('snippets') &&
        (await js("!!document.querySelector('[data-plugin-enable=snippets]:enabled:not(:checked)')"))
    )
    await click('[data-plugin-enable=snippets]')
    await check('rearm-' + pass, "!!document.querySelector('[data-plugin-enable=snippets]:enabled:checked')")
    await select('snippets')
    await check(
      'single-frame-' + pass,
      async () =>
        (await inside('snippets', "document.querySelector('section strong')?.textContent==='Demo'")) &&
        (await js(`document.querySelectorAll('iframe[title="plugin:snippets"]').length===1`))
    )
    await settings()
  }
  await select('codec')
  await check('codec', () => inside('codec', "!!document.querySelector('#encode')"))
  await inside(
    'codec',
    `document.querySelector('textarea').value='你好';document.querySelector('#encode').click()`
  )
  await check('unicode-roundtrip', () =>
    inside('codec', `document.querySelector('pre').textContent==='5L2g5aW9'`)
  )
  await inside(
    'codec',
    `{
    const box=document.querySelector('textarea')
    box.value=String.fromCharCode(0xfeff)+'你好🙂'
    for(const id of ['encode','swap','decode']) document.getElementById(id).click()
  }`
  )
  await check('codec-bom', () =>
    inside('codec', "document.querySelector('pre').textContent===String.fromCharCode(0xfeff)+'你好🙂'")
  )
  await inside(
    'codec',
    `{
    const box=document.querySelector('textarea')
    box.value='keep this edit'
    box.dispatchEvent(new Event('input'))
    document.getElementById('swap').click()
  }`
  )
  await check('codec-no-stale-result', () =>
    inside(
      'codec',
      "document.querySelector('textarea').value==='keep this edit' && document.getElementById('swap').disabled"
    )
  )
  await check('codec-live', () =>
    inside(
      'codec',
      "document.querySelector('pre').textContent==='keep this edit' || !!document.querySelector('output.warn')"
    )
  )
  await inside(
    'codec',
    `{
    const box=document.querySelector('textarea')
    box.value='Hello, Felmux!'
    document.getElementById('encode').click()
    box.value='你好，Felmux!'
    box.dispatchEvent(new Event('input'))
  }`
  )
  await check('codec-auto', () =>
    inside(
      'codec',
      "document.querySelector('pre').textContent===btoa(unescape(encodeURIComponent('你好，Felmux!')))"
    )
  )
  await inside('codec', "document.querySelector('#copy').focus();document.querySelector('#copy').click()")
  await check('codec-copy', () => inside('codec', "document.querySelector('.toast')?.textContent==='已复制'"))
  await check(
    'codec-clipboard',
    async () => (await clipboard.readText()) === Buffer.from('你好，Felmux!').toString('base64')
  )
  await inspectPanel('codec')
  await settings()
  await click('[data-plugin=codec] [data-key=suspend]')
  await check('suspended', async () => !frame('codec'))
  for (const id of ['system-monitor', 'git-workbench', 'task-notes']) {
    if (id === 'git-workbench') {
      ctx.backend.write(
        pane,
        'cd "$HOME" && mkdir project && cd project && git init -q -b plugin-test && echo Before > guide.md && touch partial.md staged.md && git add guide.md partial.md staged.md && git -c user.name=demo -c user.email=demo@example.com -c commit.gpgSign=false commit -qm "First guide" && echo After > guide.md && echo Staged | tee partial.md staged.md && git add partial.md staged.md && echo Later >> partial.md && touch "draft 设计.txt" && echo GIT-""READY\r'
      )
      await check('git-repo', "window.__e2ePaneHas(0,'GIT-READY')")
    }
    await select(id)
    await check('grant-' + id, "!!document.querySelector('.perm-card')")
    await click('[data-key=session-only]')
    await click('[data-key=perm-allow]')
    await check('run-' + id, () =>
      inside(
        id,
        id === 'system-monitor'
          ? "!!document.querySelector('progress')"
          : id === 'git-workbench'
            ? "document.body.textContent.includes('plugin-test')"
            : "!!document.querySelector('#threshold')"
      )
    )
    if (id === 'git-workbench') {
      await inside(id, "document.getElementById('refresh').click()")
      await check('git-quick-refresh', () =>
        inside(
          id,
          "!document.getElementById('refresh').disabled && document.querySelector('#branch strong').textContent.includes('plugin-test')"
        )
      )
    }
    if (id === 'system-monitor') {
      await check('monitor-trend', () => inside(id, "document.querySelectorAll('polyline').length===3"))
    }
    if (id === 'git-workbench') {
      await inside(id, "document.querySelector('#history').click()")
      await check('git-timeline', () =>
        inside(id, "document.querySelector('.event')?.textContent.includes('First guide')")
      )
      await snap('git-history')
      await inside(id, "document.querySelector('#diff').click()")
      await check('git-diff', () =>
        inside(
          id,
          "[...document.querySelectorAll('pre .positive')].some(el=>el.textContent.includes('+After')) && !!document.querySelector('pre .negative')"
        )
      )
      await snap('git-diff')
      await inside(id, "document.querySelector('#status').click()")
      await check('git-filenames', () =>
        inside(id, "document.querySelector('#view').textContent.includes('draft 设计.txt')")
      )
      await check('git-visible-staging', () =>
        inside(
          id,
          `[['guide.md','未暂存'],['staged.md','已暂存'],['partial.md','部分暂存'],['draft 设计.txt','未跟踪']].every(([path,status]) =>
            [...document.querySelectorAll('#view .row')].some(row=>row.innerText.includes(path) && row.innerText.includes(status)))`
        )
      )
      await inspectPanel(id)
      await check('git-ready', () => inside(id, "!!document.querySelector('#view button')"))
      await inside(id, "document.querySelector('#view button').click()")
      await check(
        'git-files-gate',
        "!!document.querySelector('.perm-card') && !document.querySelector('iframe[title=\"plugin:files\"]')"
      )
      await click('[data-key=perm-allow]')
      await check('git-files-preview', () =>
        inside('files', "document.querySelector('.pv-markdown')?.textContent.includes('After')")
      )
      await inspectPanel('files')
    }
    if (id === 'task-notes') {
      await inside(id, "document.querySelector('#threshold').value='0'")
      ctx.backend.write(pane, "printf '\\033]133;C\\007Test_%s\\n\\033]133;D;7\\007' RESULT\r")
      await check('task-alert', () =>
        inside(id, "document.querySelector('#list')?.textContent.includes('退出码 7')")
      )
    }
    if (id === 'task-notes') {
      await inside(id, "document.querySelector('#ok').click()")
      await check('task-filter', () => inside(id, "!document.querySelector('#list .failed')"))
      await inside(id, "document.querySelector('#failed').click()")
      await check('task-failure', () => inside(id, "!!document.querySelector('#list .failed')"))
      ctx.backend.write(pane, "printf '\\033]133;C\\007Done\\n\\033]133;D;0\\007'\r")
      await check('task-success', () => inside(id, "document.querySelector('#ok').innerText!=='成功 0'"))
      await inside(id, "document.querySelector('#clear').click()")
      await check('task-confirm', () =>
        inside(id, "!!document.querySelector('#list .failed') && document.activeElement.id==='cancel'")
      )
      await snap('task-confirm')
      await inside(
        id,
        "document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))"
      )
      await check('task-cancel', () =>
        inside(id, "!!document.querySelector('#list .failed') && document.activeElement.id==='clear'")
      )
      await inside(id, "document.querySelector('#clear').click()")
      ctx.backend.write(pane, "printf '\\033]133;C\\007Later\\n\\033]133;D;9\\007'\r")
      await check('task-arrived', () =>
        inside(id, "document.querySelector('#list').innerText.includes('退出码 9')")
      )
      await inside(id, "document.querySelector('#confirm').click()")
      await check('task-clear-only-selection', () =>
        inside(
          id,
          "document.querySelector('#list').innerText.includes('退出码 9') && !document.querySelector('#list').innerText.includes('退出码 7')"
        )
      )
      await inside(id, "document.querySelector('#all').click()")
      await check('task-keep-passed', () =>
        inside(id, "document.querySelector('#list').innerText.includes('退出码 0')")
      )
    }
    if (id !== 'git-workbench') await inspectPanel(id)
    await settings()
    await check(
      'session-' + id,
      "document.querySelector('[data-plugin=" + id + "] .plugin-perm').textContent.includes('仅本次运行有效')"
    )
    if (id === 'system-monitor')
      await check('stop-hidden', () => inside(id, "document.body.dataset.polling==='false'"))
  }
  await click('[data-key=plugin-discover]')
  await click('[data-key=sample-test-explorer]')
  await check('report-preview', "!!document.querySelector('[data-key=plugin-install]:enabled')")
  await click('[data-key=plugin-install]')
  await check('report-installed', "!!document.querySelector('[data-plugin=test-explorer]')")
  await select('test-explorer')
  await check(
    'pick-only',
    "!!document.querySelector('[data-scope=pick]') && !document.querySelector('[data-scope=read]')"
  )
  await click('[data-key=perm-allow]')
  const report = join(app.getPath('userData'), 'reports.xml')
  const folderPicker = ctx.fsDeps.selectFolder
  const folder = join(app.getPath('userData'), 'reports')
  mkdirSync(folder)
  ctx.fsDeps.selectFolder = async () => folder
  const picker = ctx.fsDeps.selectTextFile
  ctx.fsDeps.selectTextFile = async () => report
  try {
    const openReport = () => inside('test-explorer', "document.querySelector('#open').click()")
    await check('report-ready', () => inside('test-explorer', "!!document.querySelector('#open')"))
    await check('report-no-disk', () =>
      inside(
        'test-explorer',
        `termManager.init('test-explorer').fs.readText(${JSON.stringify(report)}).then(()=>false,()=>true)`
      )
    )
    writeFileSync(
      report,
      '<testsuites><testsuite name="math"><testcase name="addition"/><testcase name="division" time="0.02"><failure message="expected 0">&lt;button&gt;trace&lt;/button&gt;</failure></testcase><testcase name="skip"><skipped/></testcase></testsuite></testsuites>'
    )
    await openReport()
    await check('report-loaded', () =>
      inside(
        'test-explorer',
        `document.querySelectorAll('details').length===3 && document.querySelector('pre')?.textContent.includes('<button>trace</button>') && !document.querySelector('pre button')`
      )
    )
    await inside('test-explorer', "document.querySelector('#failed').click()")
    await check('report-filtered', () =>
      inside(
        'test-explorer',
        `document.querySelectorAll('details').length===1 && document.querySelector('summary').textContent.includes('division')`
      )
    )
    await snap('report')
    writeFileSync(report, '<invalid/>')
    await openReport()
    await check('report-invalid', () =>
      inside(
        'test-explorer',
        `!!document.querySelector('output.warn') && document.querySelectorAll('details').length===1`
      )
    )
    writeFileSync(join(folder, 'a.xml'), '<testsuite><testcase name="from-directory"/></testsuite>')
    writeFileSync(join(folder, 'b.xml'), '<testsuite><testcase name="second-report"/></testsuite>')
    writeFileSync(join(folder, 'notes.txt'), 'not xml')
    await check('folder-button', () => inside('test-explorer', "!!document.querySelector('#folder')"))
    await inside('test-explorer', "document.querySelector('#folder').click()")
    await check('reports-list', () =>
      inside(
        'test-explorer',
        "document.querySelectorAll('select option').length===3 && !document.querySelector('select').textContent.includes('notes.txt')"
      )
    )
    await inside(
      'test-explorer',
      "{const s=document.querySelector('select');s.value='b.xml';s.dispatchEvent(new Event('change'))}"
    )
    await check('reports-switch', () =>
      inside('test-explorer', "document.querySelector('summary')?.textContent.includes('second-report')")
    )
    await snap('folder')
  } finally {
    ctx.fsDeps.selectTextFile = picker
    ctx.fsDeps.selectFolder = folderPicker
  }
  await settings()
  await click('[data-key=plugin-runtime]')
  await check('diagnostics', "document.querySelectorAll('[data-state=running]').length>=3")
  await snap('diagnostics')
  await check('permissions-tab', "!!document.querySelector('[data-key=plugin-permissions]')")
  await click('[data-key=plugin-permissions]')
  await check(
    'permission-list',
    "!!document.querySelector('[data-plugin=test-explorer] [data-key=plugin-revoke]') && !document.querySelector('[data-plugin=json-lab]')"
  )
  await click('[data-key=filter-session]')
  await check(
    'permission-session',
    "!!document.querySelector('[data-plugin=task-notes]') && !document.querySelector('[data-plugin=test-explorer]')"
  )
  await snap('permissions')
  await click('[data-plugin=task-notes] [data-key=plugin-revoke]')
  await check(
    'revoked-session',
    async () =>
      !frame('task-notes') &&
      (await js("window.api.listPlugins().then(ps=>ps.find(p=>p.id==='task-notes').permDecision.denied)"))
  )
  await click('[data-key=filter-all]')
  const previousReportFrame = frame('test-explorer')
  await click('[data-plugin=test-explorer] [data-key=plugin-revoke]')
  // Revocation replaces an FS-only frame. A promise sent to the old frame
  // can never resolve once Chromium destroys its execution context.
  await check('revoked-reloaded', async () => {
    const active = frame('test-explorer')
    return (
      !!active &&
      active !== previousReportFrame &&
      inside('test-explorer', "!!document.querySelector('#open')")
    )
  })
  await check('revoked-pick', () =>
    inside('test-explorer', `termManager.init('test-explorer').fs.pickText().then(()=>false,()=>true)`)
  )
  await check('revoked-pick-main', () =>
    Promise.resolve(ctx.plugins.effectiveFs('test-explorer').length === 0)
  )
  for (const id of ['diff-viewer', 'project-tasks']) {
    await click('[data-key=plugin-discover]')
    await click('[data-key=sample-' + id + ']')
    await check(id + '-preview', "!!document.querySelector('[data-key=plugin-install]:enabled')")
    await click('[data-key=plugin-install]')
    await check(id + '-installed', "!!document.querySelector('[data-plugin=" + id + "]')")
    await select(id)
    await check(
      id + '-permission',
      "!!document.querySelector('[data-scope=pick]') && !document.querySelector('[data-scope=read],[data-scope=input]')"
    )
    await click('[data-key=perm-allow]')
    try {
      if (id === 'diff-viewer') {
        await check('diff-ready', () => inside(id, "!!document.querySelector('#a')"))
        ctx.fsDeps.selectTextFile = async () => report
        writeFileSync(report, 'one\nbefore\nthree\n')
        await inside(id, "document.querySelector('#a').click()")
        await check('diff-before', () =>
          inside(id, "document.querySelector('#a').textContent.includes('reports.xml')")
        )
        writeFileSync(report, 'one\n<button>after\nthree\n')
        await inside(id, "document.querySelector('#b').click()")
        await check('diff-changes', () =>
          inside(
            id,
            "document.querySelector('.del')?.textContent.includes('before')&&document.querySelector('.add')?.textContent.includes('<button>after')&&!document.querySelector('main button')"
          )
        )
        await inside(id, "document.querySelector('#changes').click()")
        await check('diff-all', () => inside(id, "document.querySelectorAll('main div').length===4"))
      } else {
        const path = join(folder, 'package.json')
        writeFileSync(
          path,
          JSON.stringify({ scripts: { build: 'tsc', test: 'node --test', 'bad;echo': 'false' } })
        )
        ctx.fsDeps.selectTextFile = async () => path
        await check('tasks-ready', () => inside(id, "!!document.querySelector('#open')"))
        await inside(id, "document.querySelector('#open').click()")
        await check('tasks-safe', () =>
          inside(
            id,
            "document.querySelectorAll('article').length===2 && document.querySelector('article input').value==='npm run build'"
          )
        )
        await inside(
          id,
          "document.querySelector('.favorite').click();document.querySelector('#stars').click()"
        )
        await check('tasks-star', () => inside(id, "document.querySelectorAll('article').length===1"))
      }
      await snap(id)
      if (id === 'project-tasks') {
        await inside(
          id,
          "document.querySelector('input').focus();document.dispatchEvent(new KeyboardEvent('keydown',{key:'P',code:'KeyP',ctrlKey:true,shiftKey:true,bubbles:true}))"
        )
        await delay(120)
        await check(
          'panel-ignores-synthetic',
          "!document.querySelector('.palette')&&document.activeElement?.tagName==='IFRAME'"
        )
        if (certDir) {
          // sendInputEvent targets the top-level renderer even for a focused cross-origin frame.
          // Exercise the real X11 keyboard route as part of the full regression run.
          execFileSync(
            'xdotool',
            ['windowfocus', String(win.getNativeWindowHandle().readUInt32LE(0)), 'key', 'ctrl+shift+p'],
            { timeout: 3000 }
          )
        } else await ctx.pressKey(win, 'P', ['ctrl', 'shift'])
        await check('panel-palette', "!!document.querySelector('.palette')")
        await ctx.pressKey(win, 'Escape')
        await check('panel-palette-closed', "!document.querySelector('.palette')")
      }
    } finally {
      ctx.fsDeps.selectTextFile = picker
    }
    await settings()
  }
  console.log('E2E_ECOSYSTEM_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await ctx.backend.dispose()
    app.exit(0)
  }
}

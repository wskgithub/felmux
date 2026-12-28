import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { systemLanguage, isLanguagePreference, setLanguage, tr } from '../../src/shared/i18n'
import english from '../../src/shared/locales/en.json'

test('Linux message locale and saved preference', () => {
  assert.equal(systemLanguage({ LC_ALL: 'C.UTF-8', LC_MESSAGES: 'zh_CN' }, 'zh'), 'en')
  assert.equal(systemLanguage({ LC_MESSAGES: 'zh_CN.UTF-8', LANG: 'en' }, 'en'), 'zh-CN')
  assert.equal(systemLanguage({ LANGUAGE: 'en:zh_CN', LANG: 'zh' }, 'zh'), 'en')
  assert.equal(systemLanguage({ LANG: 'zh_TW' }, 'en'), 'zh-CN')
  assert.equal(systemLanguage({}, 'zh-Hans'), 'zh-CN')
  assert.equal(systemLanguage({ LANG: 'fr_FR' }, 'zh'), 'en')
  assert.ok(['zh-CN', 'en', 'system'].every(isLanguagePreference))
  assert.ok(!['', 'fr', 'constructor', {}, null].some(isLanguagePreference))
})

test('localized strings preserve arguments, including shell and replacement metacharacters', () => {
  const name = '$& $1 {0} 中文\n'
  try {
    setLanguage('en')
    assert.equal(tr('重命名组'), 'Rename group')
    assert.equal(tr('移入「{0}」', name), 'Move to “' + name + '”')
  } finally {
    setLanguage('zh-CN')
  }
  assert.equal(tr('移入「{0}」', name), '移入「' + name + '」')
})

test('all translations preserve placeholders and all files panel messages are translated', () => {
  const panel: Record<string, string> = JSON.parse(
    readFileSync('plugins-builtin/files/en.js', 'utf8').replace(/^export default /, '')
  )
  const placeholders = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort()
  for (const catalog of [english, panel]) {
    for (const [source, translation] of Object.entries(catalog)) {
      assert.ok(translation.trim() && !/\p{Script=Han}/u.test(translation), source)
      assert.deepEqual(placeholders(translation), placeholders(source), source)
    }
  }
  for (const file of ['main.js', 'preview.js']) {
    const source = readFileSync('plugins-builtin/files/' + file, 'utf8')
    for (const [, key] of source.matchAll(/\btr\('([^']+)'/g)) assert.ok(Object.hasOwn(panel, key), key)
  }
})

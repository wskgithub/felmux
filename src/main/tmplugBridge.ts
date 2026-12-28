// Tier 2 帧桥：tmplug://<id>/__tmplug_bridge__.js 的响应体（主进程合成下发，
// 不读磁盘）。它运行在插件的沙箱 iframe 里，做三件事：
//   1. 暴露 window.termManager——API 形状与 Tier 1 相同，带返回值的方法
//      （registerCommand/registerTheme/tabs.list/tabs.active）经 postMessage
//      RPC 异步化，其余为通知式（不等回执）；
//   2. 把宿主推来的事件/终端数据/命令与状态栏点击回调，扇出到插件注册的
//      本地回调（回调函数永远不出帧，跨桥的只有数据与 token）；
//   3. 插件侧异常回传宿主控制台（帧的 console 渲染层默认看不到）。
//
// 这是字符串而非模块：作为普通 <script> 注入合成页，不得使用 import/export；
// 语法故意压到 ES5 风格（var/无箭头函数），任何现代 Chromium 都能跑。
// 写法约束：不使用反引号与 ${（本文件以模板字面量承载，见 BRIDGE_BODY）。

export const BRIDGE_BODY = `
'use strict'
;(function () {
  var META = window.__TMPLUG_META__
  if (!META || typeof META.id !== 'string') return

  var seq = 0
  var pending = new Map() // rid -> {resolve, reject}
  var cmdRuns = new Map() // 命令局部 id -> run 回调
  var statusClicks = new Map() // 状态栏 itemId -> onClick 回调
  var eventCbs = new Map() // 事件名 -> Map(token -> cb)
  var dataCbs = new Map() // 标签 id -> Map(token -> cb)
  var inited = null

  function send(msg) {
    msg.__tmplug = 1
    // targetOrigin 用 '*'：接收方（宿主）按 event.source 甄别来源，帧侧无秘密可泄
    parent.postMessage(msg, '*')
  }
  function call(method, args) {
    return new Promise(function (resolve, reject) {
      seq += 1
      var rid = seq
      if (pending.size >= 256) return reject(new Error("too many plugin calls"))
      send({ kind: 'call', id: rid, method: method, args: args })
      // 回执超时：宿主重载/帧被摘除时别让插件永久挂起
      var timeout = setTimeout(function () {
        if (pending.delete(rid)) reject(new Error('tmplug rpc timeout: ' + method))
      }, method === 'fs.pickText' || method === 'fs.pickFolder' ? 300000 : 15000)
      pending.set(rid, { resolve: resolve, reject: reject, timeout: timeout })
    })
  }
  function notify(method, args) {
    send({ kind: 'call', id: 0, method: method, args: args })
  }
  function logErr(e) {
    send({ kind: 'log', level: 'error', message: String((e && e.stack) || e) })
  }

  var failed=false
  window.addEventListener('error',function(e){
    if(e.target!==window && e.target.tagName!=='SCRIPT')return
    failed=true
    send({kind:'failed',message:String(e.message||'Module failed to load').slice(0,320)})
  },true)
  window.addEventListener('load',function(){ if(!failed)send({kind:'ready'}) })
  window.addEventListener('unhandledrejection',function(e){logErr(e.reason)})
  window.addEventListener('message', function (ev) {
    var d = ev.data
    if (!d || d.__tmplug !== 1 || ev.source !== parent) return
    if (d.kind === 'reply') {
      var p = pending.get(d.id)
      if (!p) return
      pending.delete(d.id)
      clearTimeout(p.timeout)
      if (d.ok) p.resolve(d.result)
      else p.reject(new Error(d.error || 'tmplug rpc error'))
      return
    }
    if (d.kind === 'event') {
      var m = eventCbs.get(d.event)
      if (m) m.forEach(function (cb) { try { Promise.resolve(cb(d.payload)).catch(logErr) } catch (e) { logErr(e) } })
      return
    }
    if (d.kind === 'data') {
      var dm = dataCbs.get(d.termId)
      if (dm) dm.forEach(function (cb) { try { Promise.resolve(cb(d.data,d.dropped||0)).catch(logErr) } catch (e) { logErr(e) } })
      return
    }
    if (d.kind === 'invoke') {
      var f = d.what === 'command' ? cmdRuns.get(d.cmdId) : d.what === 'status' ? statusClicks.get(d.itemId) : null
      if (typeof f === 'function') {
        try { Promise.resolve(f()).catch(logErr) } catch (e) { logErr(e) }
      }
    }
  })

  // 跨桥前把函数字段剥掉（结构化克隆会拒绝函数，回调改为本地表 + token 引用）
  function wireCommand(d) {
    var o = { id: d.id, label: d.label, hasRun: typeof d.run === 'function' }
    if (typeof d.keywords === 'string') o.keywords = d.keywords
    if (typeof d.hint === 'string') o.hint = d.hint
    if (o.hasRun) cmdRuns.set(d.id, d.run)
    return o
  }
  function wireTheme(t) {
    var o = { id: t.id, name: t.name, type: t.type }
    if (t.ui) o.ui = t.ui
    if (t.terminal) o.terminal = t.terminal
    return o
  }
  // fs 通道的结果统一化：主进程的 {ok:false,error} 转异常（插件侧只 try/catch，
  // 不必再判 ok 字段）；{ok:true,value} 只留 value
  function fsCall(op, args) {
    return call('fs.' + op, args).then(function (r) {
      if (r && r.ok === false) throw new Error(r.error || 'fs call failed')
      return r && r.ok ? r.value : undefined
    })
  }

  function store(prefix) {
    function key(name) {
      if (typeof name!=='string'||!name.length||name.length>96) throw Error('Invalid storage key')
      return prefix+name
    }
    return {
      get: function(name) {
        var raw=localStorage.getItem(key(name))
        return raw===null ? undefined : JSON.parse(raw)
      },
      set: function(name,value) {
        var raw=JSON.stringify(value)
        if(typeof raw!=='string'||raw.length>65536)throw Error('Invalid or oversized value')
        localStorage.setItem(key(name),raw)
      },
      remove: function(name) {localStorage.removeItem(key(name))}
    }
  }
  var api = {
    insights: {
      git:function(){return call('insights.git',[])},
      system:function(){return call('insights.system',[])}
    },
    workspace: {active:function(){return call('workspace.active',[])}},
    editor: {selection:function(){return call('editor.selection',[])}},
    storage: store('tm.data.'),
    settings: store('tm.settings.'),
    commands: { execute: async function(id) {
      var run=cmdRuns.get(id)
      if(!run)return false
      await run()
      return true
    }},
    i18n:{text:function(zh,en){return call('ui.language',[]).then(function(lang){return lang==='en'?en:zh})}},
    notifications: {show:function(text){return call('notifications.show',[text])}},
    version: META.apiVersion === 2 ? '2' : '1',
    info: { id: META.id, name: META.name, version: META.version },
    registerCommand: function (d) {
      return d && typeof d === 'object' ? call('registerCommand', [wireCommand(d)]) : Promise.resolve(false)
    },
    unregisterCommand: function (cid) {
      cmdRuns.delete(cid)
      notify('unregisterCommand', [cid])
    },
    registerTheme: function (t) {
      return t && typeof t === 'object' ? call('registerTheme', [wireTheme(t)]) : Promise.resolve(false)
    },
    unregisterTheme: function (id) {
      notify('unregisterTheme', [id])
    },
    on: function (event, cb) {
      if (typeof event !== 'string' || typeof cb !== 'function') return function () {}
      seq += 1
      var token = seq
      var m = eventCbs.get(event)
      if (!m) { m = new Map(); eventCbs.set(event, m) }
      m.set(token, cb)
      notify('on', [event, token])
      return function () {
        var cur = eventCbs.get(event)
        if (cur && cur.delete(token)) notify('off', [token])
      }
    },
    tabs: {
      list: function () { return call('tabs.list', []) },
      active: function () { return call('tabs.active', []) },
      activate: function (id) { notify('tabs.activate', [id]) },
      create: function (profileId, cwd) { return call('tabs.create', [profileId, cwd]) }
    },
    ui: {
      setTheme: function (mode) { notify('ui.setTheme', [mode]) },
      setScheme: function (id) { notify('ui.setScheme', [id]) },
      toggleSidebar: function () { notify('ui.toggleSidebar', []) },
      openSettings: function () { notify('ui.openSettings', []) },
      language: function () { return call('ui.language', []) },
      colors: function () { return call('ui.colors', []) }
    },
    terminals: {
      has: function (scope) { return (META.terminal || []).indexOf(scope) >= 0 },
      subscribe: function (termId, cb) {
        if (typeof termId !== 'string' || typeof cb !== 'function') return function () {}
        seq += 1
        var token = seq
        var m = dataCbs.get(termId)
        if (!m) { m = new Map(); dataCbs.set(termId, m) }
        m.set(token, cb)
        notify('sub', [termId, token])
        return function () {
          var cur = dataCbs.get(termId)
          if (cur && cur.delete(token)) notify('unsub', [token])
        }
      },
      write: function (termId, data) { notify('terminals.write', [termId, data]) },
      writeChecked: function (termId, data) { return call('terminals.write', [termId, data]) },
      cwd: function (termId) { return call('terminals.cwd', [termId]) }
    },
    fs: {
      list: function (path) { return fsCall('list', [path]) },
      stat: function (path) { return fsCall('stat', [path]) },
      pickFolder: function () { return fsCall('pickFolder', []) },
      readFolderText: function (token, name) { return fsCall('readFolderText', [token, name]) },
      pickText: function () { return fsCall('pickText', []) },
      readText: function (path) { return fsCall('readText', [path]) },
      readBase64: function (path) { return fsCall('readBase64', [path]) },
      create: function (path) { return fsCall('create', [path]) },
      write: function (path, content) { return fsCall('write', [path, content]) },
      mkdir: function (path) { return fsCall('mkdir', [path]) },
      rename: function (from, to) { return fsCall('rename', [from, to]) },
      trash: function (path) { return fsCall('trash', [path]) },
      // overwrite 第三参原样透传（boolean 或 {overwrite}），归一在主进程侧
      copy: function (src, dst, o) { return fsCall('copy', [src, dst, o]) },
      move: function (src, dst, o) { return fsCall('move', [src, dst, o]) },
      find: function (root, q) { return fsCall('find', [root, q]) }
    },
    panel: {
      copyText: function (text) {
        if (!navigator.userActivation.isActive || !document.hasFocus() || !text) return false
        var field = document.createElement('textarea')
        var active = document.activeElement
        field.value = text
        field.style.position = 'fixed'
        field.style.left = '-100vw'
        document.body.appendChild(field)
        field.select()
        try { return document.execCommand('copy') }
        catch (_) { return false }
        finally {
          field.remove()
          if (active) active.focus({preventScroll:true})
        }
      },
      // Optional UI layer. No HTML interpolation, clipboard RPC or implicit permissions.
      useKit: function (render) {
        api.panel.useTheme()
        document.body.classList.add('kit')
        var english = false, localized = false
        function t(zh,en) { return english ? en : zh }
        function el(tag, cls, text) {
          var node = document.createElement(tag)
          if (cls) node.className = cls
          if (text != null) node.textContent = text
          return node
        }
        function localize(lang) {
          if (note && localized && english !== (lang === 'en')) {
            clearTimeout(timer)
            note.hidden = true
          }
          localized = true
          document.documentElement.lang = lang
          english = lang === 'en'
          render()
        }
        api.on('language-changed', function (e) { localize(e.language) })
        api.ui.language().then(function(lang) {
          if (!localized) localize(lang)
        }).catch(logErr)
        document.addEventListener('keydown', function(e) {
          if (e.isComposing || e.defaultPrevented) return
          var search = document.querySelector('input[type="search"]')
          if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'f' && search) {
            e.preventDefault()
            search.select()
          }
          if (e.key !== 'Escape') return
          e.preventDefault()
          if (search && search.value) {
            search.value = ''
            search.dispatchEvent(new Event('input', {bubbles:true}))
            search.focus()
          } else api.panel.close()
        })
        var note, timer
        function feedback(text) {
          if (!note) {
            note = el('div','toast')
            note.setAttribute('role','status')
            document.body.appendChild(note)
          }
          note.textContent = text
          note.hidden = false
          clearTimeout(timer)
          timer = setTimeout(function(){ note.hidden = true },2000)
        }
        function copy(text) {
          var ok = api.panel.copyText(text)
          feedback(ok ? t('已复制','Copied') : t('请选中文本后复制','Select text to copy'))
          return ok
        }
        return { t:t, el:el, copy:copy, feedback:feedback }
      },
      useTheme: function () {
        if(document.getElementById('tm-panel-theme')) return
        var link=document.createElement('link')
        link.id='tm-panel-theme'
        link.rel='stylesheet'
        link.href='/__tmplug_panel__.css'
        document.head.appendChild(link)
        function apply() {
          return api.ui.colors().then(function(colors){
            Object.keys(colors).forEach(function(key){ document.documentElement.style.setProperty('--'+key,colors[key]) })
          })
        }
        api.on('scheme-changed',apply)
        api.on('theme-changed',apply)
        apply().catch(logErr)
      },
      close: function () { notify('panel.close', []) }
    },
    statusbar: {
      setItem: function (itemId, item) {
        if (item === null || item === undefined) {
          statusClicks.delete(itemId)
          notify('statusbar.setItem', [itemId, null])
          return
        }
        var wire = null
        if (item && typeof item === 'object' && typeof item.text === 'string') {
          wire = { text: item.text }
          if (typeof item.color === 'string') wire.color = item.color
          if (typeof item.tooltip === 'string') wire.tooltip = item.tooltip
          wire.hasClick = typeof item.onClick === 'function'
          if (wire.hasClick) statusClicks.set(itemId, item.onClick)
        }
        notify('statusbar.setItem', [itemId, wire])
      }
    }
  }

  if (META.id === 'git-workbench') {
    api.insights.previewChange = function(index) { return call('insights.previewChange',[index]) }
  }

  window.termManager = {
    version: api.version,
    init: function (id) {
      if (typeof id !== 'string' || id !== META.id) {
        throw new Error("termManager.init: 插件 id 必须是本插件的 id '" + META.id + "'")
      }
      if (!inited) inited = api
      return inited
    }
  }
})()
`

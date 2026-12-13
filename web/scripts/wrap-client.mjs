// 把 vite 产出的 CJS 产物包成宿主 loader 认的形状：
//   window.__ModuleLoader__.load({ id: <运行时解析>, factory: require => { <CJS 正文>; return 插件对象 } })
//
// 为什么要包：产物的依赖（react / react-dom）现在声明为 external，CJS 里是 require("react")；
// 只有放进 factory 里，require 才是宿主 loader 传进来的那个模块表访问器。
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const WEB = join(HERE, '..')
const REPO = join(WEB, '..')
const target = join(REPO, 'dist', 'client.js')
const pkgName = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).name

const body = readFileSync(target, 'utf8')

const banner = `/* dsh-studio client bundle — wrapped by web/scripts/wrap-client.mjs
   The CJS body runs inside the factory; require is the host module table accessor:
   react / react/jsx-runtime / react-dom / react-dom/client are all taken from here (not bundled). */
;(function () {
  /* The module id must equal the id the host assigned to this plugin: the package name for npm installs, the directory name for local mounts.
     The authoritative source is window.__DSH_BOOT__.entries (written into the page at host startup), falling back to the script URL,
     and only then the package name. Hard-coding any one makes the panel disappear entirely under another install method. */
  function studioModuleId() {
    var fallback = ${JSON.stringify(pkgName)}
    var boot = typeof window === 'undefined' ? null : window.__DSH_BOOT__
    var entries = boot && Array.isArray(boot.entries) ? boot.entries : []
    var tail = fallback.split('/').pop()
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index]
      if (entry && typeof entry.url === 'string' && entry.url.indexOf('/' + tail + '/client.js') >= 0 && typeof entry.id === 'string' && entry.id !== '') return entry.id
    }
    var source = typeof document === 'undefined' ? '' : String((document.currentScript && document.currentScript.src) || '')
    var at = source.indexOf('/plugins/')
    if (at < 0) return fallback
    var rest = source.slice(at + '/plugins/'.length).replace(/^\\?+/, '')
    var cut = rest.indexOf('/client.js')
    if (cut >= 0) rest = rest.slice(0, cut)
    if (rest.indexOf(',') >= 0) {
      var parts = rest.split(',')
      var hit = null
      for (var part of parts) if (part.indexOf(tail) >= 0) { hit = part; break }
      rest = hit === null ? parts[0] : hit
    }
    rest = rest.replace(/^\\/+/, '')
    if (rest === '') return fallback
    try { return decodeURIComponent(rest) } catch (error) { return rest }
  }

  window.__ModuleLoader__.load({
    id: studioModuleId(),
    factory: function (require) {
      var module = { exports: {} }
      var exports = module.exports
`

const footer = `
      var built = module.exports
      var plugin = built && built.default !== undefined ? built.default : built
      return typeof plugin === 'function' ? plugin(require) : plugin
    },
  })
})()
`

writeFileSync(target, banner + body + footer)
const bytes = readFileSync(target).length
console.log(`wrap-client: wrapped dist/client.js (${bytes} B)`)

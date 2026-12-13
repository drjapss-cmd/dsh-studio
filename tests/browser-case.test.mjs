// Browser cases: shape, executability, off by default, and a real browser run.
// The real run is skipped locally when there is no browser/dependency; CI installs the root dependencies (puppeteer-core),
// and the ubuntu runner ships Google Chrome, so CI takes the real-run path.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import test from 'node:test'

import { isExecutable, coverageStrength, resolveCaseResult } from '../src/host/case-strength.js'
import { resolveBrowserExecutable, runBrowserCase, sanitizeCaseBrowser } from '../src/host/browser-runner.js'

const executablePath = resolveBrowserExecutable({ testing: {} }, existsSync)
/* 真跑那条要两个条件：这台机器有 Chrome/Edge，**并且**装得上 puppeteer-core。
   CI 先 `pnpm install` 再跑测试，ubuntu runner 自带 /usr/bin/google-chrome，
   所以 CI 会真跑；本地没装依赖/浏览器的机器才跳过。 */
const puppeteerReady = await (async () => {
  try { await import('puppeteer-core'); return true } catch { return false }
})()
const skip = executablePath === null
  ? 'No Chrome / Edge on this machine'
  : (puppeteerReady ? false : 'puppeteer-core is not installed (the devDependency is only installed locally)')

test('shape: both url / path are accepted, steps are normalised, junk steps dropped, timeout clamped', () => {
  assert.equal(sanitizeCaseBrowser(null), null)
  assert.equal(sanitizeCaseBrowser({}), null, '什么都没有就不该产生一条空用例')
  const spec = sanitizeCaseBrowser({
    path: '/login',
    expectText: '登录',
    steps: [
      { click: '#submit' },
      { fill: '#user', text: 'zhang' },
      { wait: 999999 },
      { waitFor: '.toast' },
      { nonsense: true },
      'not-an-object',
    ],
    timeoutMs: 999999,
  })
  assert.equal(spec.url, '/login')
  assert.equal(spec.expectText, '登录')
  assert.equal(spec.steps.length, 4)
  assert.deepEqual(spec.steps.map(step => step.kind), ['click', 'fill', 'wait', 'waitFor'])
  assert.equal(spec.steps[2].ms, 10000, 'wait 要夹在 10 秒内')
  assert.equal(spec.timeoutMs, 120000, '超时夹在 2 分钟内')

  const many = sanitizeCaseBrowser({ url: '/', steps: Array.from({ length: 20 }, () => ({ click: '#a' })) })
  assert.equal(many.steps.length, 10, '最多 10 步，防止一条用例跑十分钟')
})

test('shape is idempotent: sanitising again after storing must lose nothing (this is how a real machine lost all steps)', () => {
  const once = sanitizeCaseBrowser({
    url: '/',
    steps: [{ click: '#b' }, { fill: '#q', text: 'abc' }, { wait: 300 }, { waitFor: '.toast' }],
    expectText: '刷新了',
  })
  const twice = sanitizeCaseBrowser(once)
  assert.deepEqual(twice, once, '第二次清洗必须与第一次完全一致')
  assert.equal(twice.steps.length, 4, '步骤一条都不能丢')
  assert.deepEqual(twice.steps.map(step => step.kind), ['click', 'fill', 'wait', 'waitFor'])
})

test('executability: only a case with an address counts as verifiable (same yardstick as API cases)', () => {
  assert.equal(isExecutable({ browser: { url: '/x' } }), true)
  assert.equal(isExecutable({ browser: { url: '' } }), false)
  assert.equal(isExecutable({ browser: { expectText: 'x' } }), false)
  assert.equal(resolveCaseResult('pass', { browser: { url: '/x' } }), 'pass', '能跑的用例才允许标通过')
  assert.equal(resolveCaseResult('pass', { browser: { expectText: 'x' } }), 'pending', '没有地址还是草稿')
  const strength = coverageStrength([{ browser: { url: '/x' } }, { title: '只有标题' }])
  assert.equal(strength.executable, 1)
  assert.equal(strength.draft, 1)
})

test('off by default: without allowBrowser it is refused explicitly and no browser is started quietly', async () => {
  const result = await runBrowserCase({ browser: { url: 'http://127.0.0.1:1/' } }, { baseUrl: '' }, { testing: {} })
  assert.equal(result.ok, false)
  assert.match(result.error, /Browser cases are not enabled/)
})

test('no browser: gives an actionable hint instead of crashing with a stack trace', async () => {
  const result = await runBrowserCase(
    { browser: { url: 'http://127.0.0.1:1/' } },
    { baseUrl: '' },
    { testing: { allowBrowser: true, browserPath: '' , allowHosts: ['127.0.0.1'] } },
  )
  if (executablePath !== null) return // 有浏览器的机器上这条走真跑，跳过
  assert.equal(result.ok, false)
  assert.match(result.error, /No usable browser found/)
})

test('execution chain: ▶ run (runTaskCases) really picks browser cases, instead of "no executable cases"', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { SecretStore, StudioStore } = await import('../src/host/store.js')
  const { configureExecutor, runTaskCases } = await import('../src/host/executor.js')
  configureExecutor(new Proxy({}, { get: () => () => undefined }))
  const dir = mkdtempSync(join(tmpdir(), 'dsh-browser-run-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.testing = { ...state.config.testing, allowBrowser: false, allowHosts: ['127.0.0.1'], envs: [{ id: 'e1', name: 'Local', baseUrl: 'http://127.0.0.1:1', headers: {} }], defaultEnv: 'e1' }
      state.tasks.push({
        id: 't-b2', code: 'TEST-002', title: '(self-check) browser case execution chain', type: 'test', status: 'test', role: 'qa',
        requirementId: '', checklist: [], artifacts: [], comments: [], history: [], blocked: null,
        cases: [{ id: 'c-b1', title: 'The page opens', expected: 'Opens', result: 'pending', browser: { url: 'http://127.0.0.1:1/', expectText: 'x' } }],
      })
    })
    // allowBrowser 关着：用例照样要进清单（否则就是「没有可执行的用例」那个老坑），跑出来是一条带原因的失败
    const result = await runTaskCases(store, 't-b2', { by: '测试' })
    assert.equal(result.run.total, 1, '浏览器用例要进执行清单')
    assert.equal(result.run.failed, 1)
    assert.match(String(result.run.results[0].error), /Browser cases are not enabled/)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('real run: open the page, click a button, fill an input, assert what is visible', { skip }, async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><body>'
      + '<h1 id="title">Order Center</h1>'
      + '<button id="go" onclick="document.getElementById(\'out\').textContent=\'Clicked\'">Click me</button>'
      + '<div id="out">Not clicked</div>'
      + '<input id="q" />'
      + '</body></html>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const config = { testing: { allowBrowser: true, allowHosts: ['127.0.0.1'], browserPath: executablePath, timeoutMs: 20000 } }
  try {
    // 先过一遍 sanitizeCaseBrowser：真实路径里用例是「存库形状」，不是手写形状
    const ok = await runBrowserCase({
      browser: sanitizeCaseBrowser({
        url: `http://127.0.0.1:${port}/`,
        steps: [{ click: '#go' }, { fill: '#q', text: 'abc' }, { waitFor: '#out' }],
        expectText: 'Clicked',
        expectSelector: '#out',
        expectStatus: 200,
      }),
    }, { baseUrl: '' }, config)
    assert.equal(ok.ok, true, ok.error)
    assert.equal(ok.status, 200)
    assert.match(ok.preview, /Order Center/, 'preview 要带回页面上看到的内容')

    const bad = await runBrowserCase({
      browser: { url: `http://127.0.0.1:${port}/`, expectText: 'This text does not exist' },
    }, { baseUrl: '' }, config)
    assert.equal(bad.ok, false)
    assert.match(bad.error, /does not contain "This text does not exist"/)

    // 相对地址要拼测试环境 baseUrl（浏览器用例和接口用例走同一套地址守卫）
    const relative = await runBrowserCase({ browser: { url: '/', expectText: 'Order Center' } }, { baseUrl: `http://127.0.0.1:${port}` }, config)
    assert.equal(relative.ok, true, relative.error)

    // 白名单外的 host 直接拒，不启动浏览器
    const blocked = await runBrowserCase({ browser: { url: 'http://example.com/' } }, { baseUrl: '' }, config)
    assert.equal(blocked.ok, false)
    assert.match(blocked.error, /not in the allow list/)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

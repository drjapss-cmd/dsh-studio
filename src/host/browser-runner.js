// Browser case runner: really opens a Chromium-based browser (Chrome / Edge / Chromium),
// navigates to a page, performs steps, then asserts what is visible on the page.
//
// Why a separate runner: API cases can prove "the API is right" but not that "the button can be clicked".
// AGENTS.md records an incident - shell / db cases could be created in the drawer but could never run;
// so this provides both the "shape (sanitizeCaseBrowser)" and the "execution (runBrowserCase)", with neither missing.
//
// Off by default (config.testing.allowBrowser): turning it on lets the board open a browser on your machine and visit internal addresses,
// the same risk tier as allowShell.
import { resolveAllowedUrl } from './url-guard.js'

export const BROWSER_STEP_KINDS = ['click', 'fill', 'wait', 'waitFor']
const MAX_STEPS = 10
const DEFAULT_TIMEOUT = 30_000

/** Common install locations: having either Chrome or Edge is enough to run; which one does not matter. */
const KNOWN_PATHS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

/** Shape of a browser case: address + steps + assertions. Accepts `path` as an alias for `url` (consistent with API cases). */
export function sanitizeCaseBrowser(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null
  const url = String(raw.url ?? raw.path ?? '').trim().slice(0, 500)
  const expectText = String(raw.expectText ?? '').slice(0, 300)
  const expectSelector = String(raw.expectSelector ?? '').slice(0, 200)
  const expectUrl = String(raw.expectUrl ?? '').slice(0, 300)
  const expectStatus = Math.max(0, Math.min(599, Number(raw.expectStatus) || 0))
  const steps = []
  for (const step of (Array.isArray(raw.steps) ? raw.steps : []).slice(0, MAX_STEPS)) {
    if (step === null || typeof step !== 'object') continue
    const kind = String(step.kind ?? '').trim()
    /* Accepts two shapes: hand-written `{click}` / `{fill,text}` / `{wait}` / `{waitFor}`, and the stored `{kind,selector|ms}`.
       **Sanitizing must be idempotent**: a case goes through sanitizeCase once when written to the DB, and when it runs item.browser is already in stored shape;
       if a second pass only recognized the hand-written shape, the steps would be silently dropped (2026-11-20 real machine flipped exactly this way: the click did nothing,
       the assertion reported "the page has no ...", which looked like a product bug). */
    const clickSelector = kind === 'click' ? step.selector : step.click
    if (String(clickSelector ?? '').trim() !== '') {
      steps.push({ kind: 'click', selector: String(clickSelector).trim().slice(0, 200) })
      continue
    }
    const fillSelector = kind === 'fill' ? step.selector : step.fill
    if (String(fillSelector ?? '').trim() !== '') {
      steps.push({ kind: 'fill', selector: String(fillSelector).trim().slice(0, 200), text: String(step.text ?? '').slice(0, 1000) })
      continue
    }
    const waitMs = kind === 'wait' ? step.ms : step.wait
    if (Number(waitMs) > 0) {
      steps.push({ kind: 'wait', ms: Math.max(1, Math.min(10_000, Number(waitMs))) })
      continue
    }
    const waitSelector = kind === 'waitFor' ? step.selector : step.waitFor
    if (String(waitSelector ?? '').trim() !== '') {
      steps.push({ kind: 'waitFor', selector: String(waitSelector).trim().slice(0, 200) })
    }
  }
  if (url === '' && steps.length === 0 && expectText === '' && expectSelector === '' && expectUrl === '') return null
  return {
    url,
    expectStatus,
    expectText,
    expectSelector,
    expectUrl,
    steps,
    timeoutMs: Math.max(5_000, Math.min(120_000, Number(raw.timeoutMs) || DEFAULT_TIMEOUT)),
  }
}

/**
 * Find a usable browser: the one specified in settings -> env var CHROME_PATH -> common install locations.
 * Returns null if this machine has none; does not throw ("not installed" is an explainable result, not an exception).
 */
export function resolveBrowserExecutable(config, exists = undefined) {
  const explicit = String(config?.testing?.browserPath ?? '').trim() || String(process.env.CHROME_PATH ?? '').trim()
  if (explicit !== '') return explicit
  if (typeof exists === 'function') {
    for (const path of KNOWN_PATHS) {
      try { if (exists(path) === true) return path } catch { /* permissions etc., keep looking for the next */ }
    }
    return null
  }
  return KNOWN_PATHS[0]
}

/** Conclusion of a finished browser case; same shape as the http / shell / db runners. */
export async function runBrowserCase(item, env, config, seedVars = {}) {
  const started = Date.now()
  const fail = error => ({ ok: false, status: 0, ms: Date.now() - started, error: String(error).slice(0, 300), preview: '' })
  const spec = sanitizeCaseBrowser(item?.browser)
  if (spec === null) return fail('This case has no browser action definition yet (at least one of url / steps / assertions is required)')
  if (config?.testing?.allowBrowser !== true) {
    return fail('Browser cases are not enabled on this machine: turn on "Allow browser cases" in Settings → Test execution')
  }
  const { existsSync } = await import('node:fs')
  const executablePath = resolveBrowserExecutable(config, existsSync)
  if (executablePath === null) {
    return fail('No usable browser found: set the Chrome / Edge path in Settings → Test execution → Browser path, or set the CHROME_PATH environment variable')
  }
  let puppeteer
  try {
    const loaded = await import('puppeteer-core')
    puppeteer = loaded.default ?? loaded
  } catch {
    return fail('puppeteer-core is not installed on this machine (it is a devDependency): install it on the deployment machine, or use an API case instead')
  }

  const timeout = spec.timeoutMs
  let browser = null
  let status = 0
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    })
    const page = await browser.newPage()
    await page.setViewport({ width: 1280, height: 800 })
    page.setDefaultTimeout(timeout)
    const problems = []

    if (spec.url !== '') {
      const target = resolveAllowedUrl(spec.url, env?.baseUrl ?? '', config?.testing?.allowHosts ?? [])
      const response = await page.goto(target.toString(), { waitUntil: 'domcontentloaded', timeout })
      status = response === null ? 0 : response.status()
      if (spec.expectStatus > 0 && status !== spec.expectStatus) {
        problems.push(`Page returned ${status} (expected ${spec.expectStatus})`)
      }
    }

    for (const step of spec.steps) {
      if (step.kind === 'wait') {
        await new Promise(resolve => setTimeout(resolve, step.ms))
        continue
      }
      if (step.kind === 'click') {
        await page.click(step.selector)
        continue
      }
      if (step.kind === 'fill') {
        await page.click(step.selector, { clickCount: 3 })
        await page.keyboard.press('Backspace')
        await page.type(step.selector, step.text, { delay: 20 })
        continue
      }
      if (step.kind === 'waitFor') {
        await page.waitForSelector(step.selector, { timeout })
      }
    }

    const text = await page.evaluate(() => (document.body === null ? '' : document.body.innerText))
    if (spec.expectText !== '' && text.includes(spec.expectText) !== true) {
      problems.push(`The page does not contain "${spec.expectText}"`)
    }
    if (spec.expectSelector !== '') {
      const found = await page.$(spec.expectSelector)
      if (found === null) problems.push(`The page has no element ${spec.expectSelector}`)
      else await found.dispose()
    }
    if (spec.expectUrl !== '' && page.url().includes(spec.expectUrl) !== true) {
      problems.push(`Current address is ${page.url()} (expected to contain ${spec.expectUrl})`)
    }

    return {
      ok: problems.length === 0,
      status,
      ms: Date.now() - started,
      error: problems.join('; ').slice(0, 300),
      preview: text.trim().slice(-600),
    }
  } catch (error) {
    return fail(error?.message ?? error)
  } finally {
    if (browser !== null) await browser.close().catch(() => {})
  }
}

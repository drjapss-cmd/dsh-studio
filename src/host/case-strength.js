/* Case strength (pure functions): can a case actually "verify" anything?
 *
 * Background (consensus from consultation): case generation is currently a string template - one acceptance criterion = one case title,
 * and with no acceptance criteria it gives one "main flow" case. So "all cases green" does not mean verified; the gate strength is inflated.
 *
 * This does no generation (that needs a model), only **measurement and judgment**:
 * a case only counts as "able to verify" if it carries executable assertions (http / shell / db), otherwise it is just a draft.
 * Item 8 of the product definition requires the share of cases with executable assertions to be >= 60%; this is the ruler for it.
 */

/** Does this case carry executable assertions? */
export function isExecutable(testCase) {
  const item = testCase ?? {}
  const http = item.http
  if (http !== null && typeof http === 'object') {
    if (String(http.url ?? '').trim() !== '') return true
    /* Multi-step cases often write only steps, not a top-level url (the top level just repeats the first step).
       Previously these were judged as drafts - they run fine and do open real bug cards, yet coverage did not recognize them. */
    const steps = Array.isArray(http.steps) ? http.steps : []
    if (steps.length > 0 && steps.every(step => String(step?.url ?? '').trim() !== '')) return true
  }
  const shell = item.shell
  if (shell !== null && typeof shell === 'object' && String(shell.command ?? '').trim() !== '') return true
  if (item.db !== null && item.db !== undefined && typeof item.db === 'object') return true
  // Browser case: having an address counts as runnable (really opens the page and asserts what is visible)
  const browser = item.browser
  if (browser !== null && typeof browser === 'object' && String(browser.url ?? '').trim() !== '') return true
  return false
}

/** Strength of a batch of cases: total, executable count, ratio (null when there are no cases, not 0). */
export function coverageStrength(cases) {
  const list = Array.isArray(cases) ? cases : []
  const executable = list.filter(isExecutable).length
  return {
    total: list.length,
    executable,
    draft: list.length - executable,
    rate: list.length === 0 ? null : executable / list.length,
  }
}

/** The threshold from item 8 of the product definition. */
export const COVERAGE_TARGET = 0.6

/** Whether the threshold is met. Returns null when there are no cases - "no data" and "not up to standard" must be kept apart. */
export function meetsCoverageTarget(cases, target = COVERAGE_TARGET) {
  const strength = coverageStrength(cases)
  if (strength.rate === null) return null
  return strength.rate >= target
}

/** Case result: **without an executable definition it may not be marked pass** - a case that cannot run being clicked to passed is a false green.
 *  The rule lives here rather than domain.js: that one has a 2000-line limit, and the rule belongs with the other judgments. */
export function resolveCaseResult(rawResult, raw) {
  const value = String(rawResult ?? 'pending')
  if (value !== 'pass') return value
  return isExecutable(raw) ? 'pass' : 'pending'
}

/** Strip the "executable" marker from a title: `a1 normal division (executable)` -> `a1 normal division`. */
export function stripExecutableMarker(text) {
  return String(text ?? '')
    .trim()
    .replace(/^(?:可执行|executable)(?:断言| assertion)?[：:]\s*/iu, '')
    .replace(/\s*[（(]\s*(?:可执行|executable)(?:断言| assertion)?\s*[)）]\s*$/iu, '')
    .replace(/\s*[-—·]\s*(?:可执行|executable)(?:断言| assertion)?\s*$/iu, '')
    .trim()
}

/** Normalize case titles: used to judge "is this executable case supplementing a same-named draft".
 *  Strips the "executable" marker, whitespace and case differences; no fuzzy matching, to avoid wrongly merging different assertions. */
export function normalizeCaseTitle(text) {
  return stripExecutableMarker(text).replace(/\s+/gu, '').toLowerCase()
}

/** Infer cases from acceptance criteria: give an assertion when an executable one can be inferred, otherwise mark as draft.
 *
 * Previously it was "one acceptance criterion = one case with only a title"; of 101 in the whole library, 0 could run.
 * Here three things that do not depend on a model are done:
 *   1. A URL (http/https) in the criterion -> generate an API case (GET, assert status code 200)
 *   2. An obvious command line in the criterion (starts with $ or contains --flag) -> generate a shell case (needs allowShell)
 *   3. Neither -> generate a draft, **not counted in coverage**
 */
export function draftCasesFromCriteria(criteria, options = {}) {
  const allowShell = options.allowShell === true
  const list = Array.isArray(criteria) ? criteria : []
  const cases = []
  for (const [index, raw] of list.entries()) {
    const text = String(raw ?? '').trim()
    if (text === '') continue
    const title = text.slice(0, 80)
    const url = (text.match(/https?:\/\/[^\s，。；、）)】]+/) ?? [])[0] ?? ''
    if (url !== '') {
      cases.push({
        title: title.slice(0, 60),
        expected: text.slice(0, 300),
        http: { method: 'GET', url, expectStatus: 200, expectContains: '' },
        draft: false,
      })
      continue
    }
    const command = (text.match(/(?:^|\s)\$\s*([^\n]+)/) ?? [])[1] ?? (/(--[a-z][\w-]*)/i.test(text) ? text : '')
    if (allowShell && command !== '') {
      cases.push({
        title: title.slice(0, 60),
        expected: text.slice(0, 300),
        shell: { command: String(command).slice(0, 500), expectExit: 0 },
        draft: false,
      })
      continue
    }
    // Assertion cannot be inferred: keep it as a draft, but **mark it explicitly**, do not pose as covered
    cases.push({ title: title.slice(0, 60), expected: text.slice(0, 300), draft: true, index })
  }
  return cases
}

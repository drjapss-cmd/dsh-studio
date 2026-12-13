// Progressive Disclosure loader: return ONLY the section of a Markdown file that a Job asked for (`file.md#§3.1-api`),
// never the whole document. Pure; the caller reads the file.

const MAX_SLICE_CHARS = 12_000

/** "docs/SPEC.md#§3.1-api" → { file: "docs/SPEC.md", anchor: "3.1-api" } (the anchor may also be given separately). */
export function parseIndexRef(ref) {
  const text = String(ref ?? '').trim()
  const at = text.indexOf('#')
  if (at < 0) return { file: text, anchor: '' }
  return { file: text.slice(0, at), anchor: text.slice(at + 1).replace(/^§\s*/, '').replace(/^S(?=\d)/, '').trim() }
}

const slug = value => String(value).toLowerCase().replace(/[^a-z0-9.§]+/g, '-').replace(/^-+|-+$/g, '')

/**
 * Find the heading that matches `anchor` and return it with everything up to the next heading of the same or higher
 * level. Matches, in order: "§<anchor>" inside a heading, the heading's slug, then a heading that starts with the anchor.
 */
export function sliceSection(markdown, anchor) {
  const lines = String(markdown ?? '').split('\n')
  const wanted = String(anchor ?? '').replace(/^#+\s*/, '').replace(/^§\s*/, '').trim()
  if (wanted === '') return { ok: false, error: 'section_anchor is empty', text: '' }
  const headings = []
  let fence = false
  lines.forEach((line, index) => {
    if (/^```/.test(line)) fence = !fence
    const match = !fence ? /^(#{1,6})\s+(.*\S)\s*$/.exec(line) : null
    if (match !== null) headings.push({ index, level: match[1].length, title: match[2] })
  })
  const wantedSlug = slug(wanted)
  // Punctuation-insensitive form: "§3. API filter" and "3-api-filter" both become "3apifilter".
  const norm = value => String(value).toLowerCase().replace(/§/g, '').replace(/[^a-z0-9]+/g, '')
  const wantedNorm = norm(wanted)
  const matches = heading => {
    const title = heading.title
    if (norm(title) === wantedNorm) return 3
    if (/[a-z]/i.test(wanted) && wantedNorm.length >= 4 && norm(title).startsWith(wantedNorm)) return 2
    if (title.replace(/\s+/g, ' ').toLowerCase().includes(`§${wanted.toLowerCase()}`)) return 3
    if (slug(title) === wantedSlug || slug(title.replace(/^§\s*/, '')) === wantedSlug) return 3
    if (slug(title.replace(/^§\s*/, '')).startsWith(wantedSlug)) return 2
    if (new RegExp(`^§?\\s*${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[\\s.:-]|$)`, 'i').test(title)) return 2
    return 0
  }
  let best = null
  for (const heading of headings) {
    const score = matches(heading)
    if (score > 0 && (best === null || score > best.score)) best = { heading, score }
  }
  if (best === null) return { ok: false, error: `No section "${wanted}" in this file`, text: '', available: headings.slice(0, 40).map(item => item.title) }
  const start = best.heading.index
  const next = headings.find(item => item.index > start && item.level <= best.heading.level)
  const end = next === undefined ? lines.length : next.index
  let body = lines.slice(start, end).join('\n').trimEnd()
  let truncated = false
  if (body.length > MAX_SLICE_CHARS) { body = `${body.slice(0, MAX_SLICE_CHARS)}\n…[slice truncated at ${MAX_SLICE_CHARS} characters]`; truncated = true }
  return { ok: true, text: body, heading: best.heading.title, truncated, startLine: start + 1, endLine: end }
}

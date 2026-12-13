import { mineSkillFromCard } from '../skill-mine.js'
import { skillUsage } from '../skill-usage.js'
import { runtimeSkillState } from '../skills-runtime.js'

const INJECTED = ["isSkillName","readJsonBody","sendJson","skillFromMarkdown","skillFromZip","skillsRoot","getSkills","getRuntimeSkills"]
let host = {
  isSkillName: () => {},
  readJsonBody: () => {},
  sendJson: () => {},
  skillFromMarkdown: () => {},
  skillFromZip: () => {},
  skillsRoot: () => {},
  getSkills: () => undefined,
  getRuntimeSkills: () => undefined,
}
/** Read/write and upload routes for the skill library. Host capabilities are injected by configureSkillsRoutes(). */
export function configureSkillsRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}

export async function handleSkillsRoute({ method, route, req, res, store, url }) {
if (method === 'POST' && route === '/skill/mine') {
  // Skill distillation: aggregate the evidence that really happened on a card into one skill draft (disabled by default; a human reviews it before enabling).
  if (host.getSkills() === undefined) throw new Error('The skill library is not ready yet')
  const body = await host.readJsonBody(req)
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === String(body.taskId ?? body.id ?? ''))
  const mined = mineSkillFromCard(state, task, { name: body.name, projects: body.projects })
  if (mined.ok !== true) {
    host.sendJson(res, 400, { ok: false, error: mined.reason })
    return true
  }
  if (body.save === false) {
    host.sendJson(res, 200, { ok: true, skill: mined.skill, evidence: mined.evidence, saved: false })
    return true
  }
  const { skill, file, warning } = await host.getSkills().save(mined.skill)
  host.sendJson(res, 200, {
    ok: true,
    skill,
    evidence: mined.evidence,
    saved: true,
    file: file ?? null,
    warning: warning ?? null,
    skills: host.getSkills().list(),
  })
  return true
}
if (route.startsWith('/skills')) {
  if (host.getSkills() === undefined) throw new Error('The skill library is not ready yet')
  if (method === 'GET' && route === '/skills') {
    // Also work out "has it been used": a skill library with only bodies shows no value; it needs the usage evidence from the ledger.
    const usage = new Map(skillUsage(store.snapshot()).map(row => [row.name, row]))
    host.sendJson(res, 200, {
      ok: true,
      root: host.skillsRoot(),
      skills: host.getSkills().list().map(skill => ({ ...skill, usage: usage.get(skill.name) ?? null })),
      onDisk: await host.getSkills().materializedRoots(),
      runtimeSkills: await runtimeSkillState(host.getRuntimeSkills?.()),
    })
    return true
  }
  if (method === 'POST' && route === '/skills/save') {
    const body = await host.readJsonBody(req)
    const { skill, file, warning } = await host.getSkills().save(body.skill ?? body)
    host.sendJson(res, 200, { ok: true, skill, file, warning, skills: host.getSkills().list() })
    return true
  }
  if (method === 'POST' && route === '/skills/delete') {
    const body = await host.readJsonBody(req)
    await host.getSkills().remove(String(body.name ?? ''))
    host.sendJson(res, 200, { ok: true, skills: host.getSkills().list() })
    return true
  }
  if (method === 'POST' && route === '/skills/sync') {
    const { written } = await host.getSkills().syncAll()
    host.sendJson(res, 200, { ok: true, written, skills: host.getSkills().list() })
    return true
  }
  if (method === 'POST' && route === '/skills/upload') {
    const body = await host.readJsonBody(req)
    const fileName = String(body.fileName ?? body.name ?? '').trim()
    const encoded = String(body.dataBase64 ?? '')
    const plain = typeof body.text === 'string' ? body.text : ''
    let text = plain
    let sourceName = fileName
    if (encoded !== '') {
      const buffer = Buffer.from(encoded, 'base64')
      if (buffer.length === 0) throw new Error('The uploaded file is empty')
      if (buffer.length > 1_400_000) throw new Error('File too large: keep the skill package under 1.4 MB (the body itself is limited to 60,000 characters)')
      if (buffer.subarray(0, 2).toString('latin1') === 'PK') {
        const unzipped = await host.skillFromZip(buffer)
        if (!unzipped.ok) throw new Error(unzipped.error)
        text = unzipped.text
        sourceName = unzipped.fileName
      } else {
        text = buffer.toString('utf8')
      }
    }
    if (String(text).trim() === '') throw new Error('No content found: upload SKILL.md, or a .zip that contains SKILL.md')
    const draft = host.skillFromMarkdown(sourceName, text)
    if (!host.isSkillName(draft.name)) {
      throw new Error('Could not infer a valid skill name (kebab-case) from the file: add a line `name: my-skill` to the frontmatter and upload again')
    }
    const existing = host.getSkills().get(draft.name)
    if (existing !== undefined && body.overwrite !== true) {
      throw new Error(`Skill "${draft.name}" is already in the library: use a different file name, or check "Overwrite skill with the same name" and upload again.`)
    }
    const { skill, file, warning } = await host.getSkills().save(draft)
    host.sendJson(res, 200, { ok: true, skill, file, warning, overwritten: existing !== undefined, skills: host.getSkills().list() })
    return true
  }
}
  return false
}

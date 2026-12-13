// 需求澄清的必答项：不问清楚就会出现「管理后台只交付了前端」这类返工。
// 纯函数，拆卡门禁和界面提示共用。

export const DISCOVERY_FIELDS = [
  ['server', 'Is there a server side? Where is the data stored, and is it lost on refresh?'],
  ['auth', 'Who enforces authorization: the frontend hiding buttons, or the server rejecting requests?'],
  ['boundary', 'Delivery boundary: UI only, or fully working out of the box?'],
]

export function sanitizeDiscovery(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    server: String(input.server ?? '').trim().slice(0, 300),
    auth: String(input.auth ?? '').trim().slice(0, 300),
    boundary: String(input.boundary ?? '').trim().slice(0, 300),
  }
}

const BACKEND_HINT = /接口|api|endpoint|数据库|database|数据表|table|schema|建表|后端|backend|服务端|server|鉴权|auth|sqlite|postgres|持久化|persist|存储|storage/i
const BACKEND_YES = /^(有|yes|是|需要|要|y\b|true|has|have|need|required)/i

/**
 * 说了「有服务端」，功能点里却没有一条跟后端有关 —— 大概率又要只交付一半。
 * 只提示、不拦：有的需求后端在别的仓库或别的需求里，硬拦会误伤。
 */
export function backendCoverageWarning(requirement) {
  const answer = String(requirement?.discovery?.server ?? '').trim()
  if (answer === '' || BACKEND_YES.test(answer) !== true) return null
  const points = Array.isArray(requirement?.points) ? requirement.points : []
  const hit = points.some(point => BACKEND_HINT.test(String(point?.title ?? '') + ' ' + String(point?.description ?? '')))
  if (hit) return null
  return 'The clarification says there is a server side, but no feature point mentions endpoints / tables / authorization: where is the backend delivered?'
}

const BACKEND_NO = /^(没有|无|不需要|不涉及|纯前端|不做|no(?![a-z])|none|not |n\/a|frontend[- ]only|pure frontend|without|skip)/i

/**
 * 反向体检：澄清里说「没有服务端」，功能点却要建表 / 写接口 / 加鉴权。
 * 和 backendCoverageWarning 对称——一个防"少做"，一个防"说了不做却写了要做"。只提示不拦。
 */
export function frontendOnlyWarning(requirement) {
  const answer = String(requirement?.discovery?.server ?? '').trim()
  if (answer === '' || BACKEND_NO.test(answer) !== true) return null
  const points = Array.isArray(requirement?.points) ? requirement.points : []
  const hit = points.find(point => BACKEND_HINT.test(String(point?.title ?? '') + ' ' + String(point?.description ?? '')))
  if (hit === undefined) return null
  return 'The clarification says there is no server side, but the feature point "' + String(hit.title ?? '').slice(0, 24) + '" touches endpoints / tables: either add the backend, or narrow this point to what the frontend can do'
}

/**
 * 功能点太虚：没有验收标准（acceptance 为空），拆出来的卡也没法长成用例。
 * 关键词体检查不出这种"写得模糊"的情况，只能从结构上判断。只提示不拦。
 */
export function vaguePointsWarning(requirement) {
  const points = Array.isArray(requirement?.points) ? requirement.points : []
  if (points.length === 0) return null
  const vague = points.filter(point => !Array.isArray(point?.acceptance) || point.acceptance.length === 0)
  if (vague.length === 0) return null
  const names = vague.slice(0, 3).map(point => String(point?.title ?? '').slice(0, 20)).join(', ')
  return vague.length + ' feature point(s) have no acceptance criteria (' + names + (vague.length > 3 ? ', …' : '') + '): state what counts as done so they can grow into test cases'
}

/** 还缺哪几项澄清；空了才允许拆卡。 */
export function discoveryGaps(requirement) {
  const discovery = requirement?.discovery ?? {}
  return DISCOVERY_FIELDS
    .filter(([key]) => String(discovery[key] ?? '').trim() === '')
    .map(([, label]) => label)
}

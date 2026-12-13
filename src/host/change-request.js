// A card's change request (pull request), whichever system it came from. New cards carry `githubPr`;
// cards imported from older boards may still carry the legacy `gitlabMR` object, which stays readable.

export function changeRequestOf(task) {
  const pr = task?.githubPr
  if (pr !== undefined && pr !== null && (Number(pr.number) > 0 || String(pr.url ?? '') !== '')) {
    const ci = pr.ci ?? null
    return {
      kind: 'github',
      number: Number(pr.number) || 0,
      url: String(pr.url ?? ''),
      title: String(pr.title ?? ''),
      state: String(pr.state ?? ''),
      draft: pr.draft === true,
      head_commit_sha: String(pr.head_commit_sha ?? ''),
      pipeline: ci === null ? null : { status: ci.state === 'green' ? 'success' : ci.state === 'red' ? 'failed' : 'running', url: String(ci.url ?? '') },
    }
  }
  const legacy = task?.gitlabMR
  if (legacy !== undefined && legacy !== null && (Number(legacy.iid) > 0 || String(legacy.url ?? '') !== '')) {
    return { kind: 'legacy-gitlab', number: Number(legacy.iid) || 0, url: String(legacy.url ?? ''), title: String(legacy.title ?? ''), state: String(legacy.state ?? ''), draft: false, head_commit_sha: '', pipeline: legacy.pipeline ?? null }
  }
  return null
}

/** 'failed' | 'success' | 'running' | '' for the card's CI pipeline. */
export function pipelineStatusOf(task) {
  return String(changeRequestOf(task)?.pipeline?.status ?? task?.gitlabMR?.pipeline?.status ?? task?.coding?.gitlab?.pipeline ?? '')
}

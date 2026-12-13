// Reconciliation of AI Coding run records: "self-reported values vs repository facts". Pure functions, easy to unit test;
// fetching (MR / changes / commits / pipeline test reports) lives in integrations, this file only compares.
//
// Four levels of fact, weakest to strongest:
//   1. Counts match (self-reported N files / M commits, the MR also has N / M) -- only proves "roughly right";
//   2. Item-by-item match (every self-reported sha can be found in the MR's commit list) -- proves "these commits really are in this MR";
//   3. Pipeline ran (pipeline status) -- proves the code was built/tested by CI;
//   4. Unit-test numbers match (CI test_report vs self-reported passed count) -- proves "I ran them" is not just talk.
// Level 1 is only trustworthy when backed by 2/3/4, so we fetch as many of them as possible and write them into facts.

/** Commit set comparison: self-reported shas and MR shas are matched by prefix (self-reports are often 7-40 chars, GitLab short_id is 8). */
export function missingDeclaredCommits(declared, actual) {
  const norm = (value) => String(value ?? '').trim().toLowerCase().slice(0, 12)
  const pool = (Array.isArray(actual) ? actual : [])
    .map((item) => norm(item?.sha ?? item?.id))
    .filter((item) => item !== '')
  const out = []
  for (const item of Array.isArray(declared) ? declared : []) {
    const sha = norm(item?.sha ?? item?.id)
    if (sha === '') continue
    const hit = pool.some((entry) => entry.startsWith(sha) || sha.startsWith(entry))
    if (!hit && !out.includes(sha)) out.push(sha)
  }
  return out
}

/** Narrow the reconciliation result to a storable shape (written to card.coding.gitlab). The allowlist sits with the comparison logic so a field change touches one place. */
export function sanitizeGitlabFacts(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null
  const number = (value) => Math.max(0, Number(value) || 0)
  return {
    at: Number(raw.at) || 0,
    state: String(raw.state ?? '').slice(0, 20),
    title: String(raw.title ?? '').slice(0, 200),
    pipeline: raw.pipeline === null || raw.pipeline === undefined ? null : String(raw.pipeline).slice(0, 20),
    files: { declared: number(raw.files?.declared), actual: number(raw.files?.actual) },
    commits: { declared: number(raw.commits?.declared), actual: number(raw.commits?.actual) },
    // Per-commit list from the MR (fact): whether a self-reported sha can be found here is a layer of evidence above "commit counts match".
    commitList: (Array.isArray(raw.commitList) ? raw.commitList : []).slice(0, 30).map((item, index) => ({
      id: String(item?.id ?? `c${index + 1}`).slice(0, 60),
      sha: String(item?.sha ?? '').slice(0, 40),
      title: String(item?.title ?? '').slice(0, 160),
      author: String(item?.author ?? '').slice(0, 60),
    })),
    // Unit-test results from the pipeline (test_report) or job summary (jobs); null if none -- "no evidence" does not mean "not run".
    ci: raw.ci === null || raw.ci === undefined
      ? null
      : {
        total: number(raw.ci.total),
        passed: number(raw.ci.passed),
        failed: number(raw.ci.failed),
        skipped: number(raw.ci.skipped),
        source: String(raw.ci.source ?? '').slice(0, 20),
      },
    missingCommits: (Array.isArray(raw.missingCommits) ? raw.missingCommits : []).map((item) => String(item).slice(0, 40)).slice(0, 6),
    mismatches: (Array.isArray(raw.mismatches) ? raw.mismatches : []).map((item) => String(item).slice(0, 120)).slice(0, 6),
  }
}

/** Compare the self-reported file count, commit count, commit details and unit-test counts against the facts in the MR; returns a result that can be written directly to card.coding.gitlab. */
export function compareCodingFacts(coding, mr, detail, now = Date.now()) {
  const declaredFiles = Array.isArray(coding?.files) ? coding.files.length : 0
  const declaredCommits = Array.isArray(coding?.commits) ? coding.commits.length : 0
  const actualFiles = Array.isArray(detail?.changes?.files) ? detail.changes.files.length : 0
  const actualCommits = Number(detail?.changes?.commits) || 0
  const commitList = Array.isArray(detail?.commits) ? detail.commits : []
  const ci = detail?.ci ?? null
  const mismatches = []
  if (declaredFiles !== actualFiles) mismatches.push(`Reported ${declaredFiles} files, MR has ${actualFiles}`)
  if (declaredCommits !== actualCommits) mismatches.push(`Reported ${declaredCommits} commits, MR has ${actualCommits}`)
  const missingCommits = missingDeclaredCommits(coding?.commits, commitList)
  if (commitList.length > 0 && missingCommits.length > 0) {
    mismatches.push(`${missingCommits.length} reported commits not found in the MR: ${missingCommits.map((sha) => sha.slice(0, 8)).join(', ')}`)
  }
  // Unit tests: compare only when CI really reported test results and the self-report also has unit-test counts; if either side is missing it is just "no evidence", not fabrication.
  // When source is jobs it is a job count, not a case count; comparing it with unit-test counts would wrongly accuse, so only test_report counts.
  const declaredTests = Number(coding?.unitTests?.total) || 0
  const declaredPassed = Number(coding?.unitTests?.passed) || 0
  const ciTotal = Number(ci?.total) || 0
  if (ci !== null && ci.source === 'test_report' && ciTotal > 0 && declaredTests > 0 && (declaredTests !== ciTotal || declaredPassed !== (Number(ci.passed) || 0))) {
    mismatches.push(`Reported unit tests ${declaredPassed}/${declaredTests}, CI has ${Number(ci.passed) || 0}/${ciTotal}`)
  }
  // The compared shape and the stored shape go through the same allowlist so "what the UI shows" and "what is stored" never differ.
  return sanitizeGitlabFacts({
    at: now,
    state: mr?.state,
    title: mr?.title,
    pipeline: detail?.pipeline === null || detail?.pipeline === undefined ? null : detail.pipeline.status,
    files: { declared: declaredFiles, actual: actualFiles },
    commits: { declared: declaredCommits, actual: actualCommits },
    commitList,
    ci,
    missingCommits,
    mismatches,
  })
}

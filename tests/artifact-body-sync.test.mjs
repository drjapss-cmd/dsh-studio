// Two sources of cloud-drive documents with "no body": a path in the title not recognized as ref; uploading even without a body.
import assert from 'node:assert/strict'
import test from 'node:test'

import { artifactSyncBlocker, refFromTitle } from '../src/host/artifacts.js'
import { sanitizeArtifact } from '../src/host/domain.js'

test('a path in the title is recognized as ref (absolute path / relative path with a directory)', () => {
  assert.equal(refFromTitle('Test report: /tmp/studio-wt-test/BUG-042/docs/report.md (drive https://x)'), '/tmp/studio-wt-test/BUG-042/docs/report.md')
  assert.equal(refFromTitle('Evidence: docs/api.md section 3'), 'docs/api.md')
  assert.equal(refFromTitle('C:\\work\\repo\\a.md log'), 'C:\\work\\repo\\a.md')
  assert.equal(refFromTitle('7 platform cases (2 unit + 5 integration)'), '', 'no path, no guessing')
  assert.equal(refFromTitle('report.md'), '', 'bare file name is not guessed (same-name files are everywhere)')
})

test('on registration: the path in the title lands in ref so the body gets a chance to be read back', () => {
  const item = sanitizeArtifact({ title: 'Test report: /tmp/x/REQ-1/report.md (drive https://e.com/f/1)', kind: 'report', content: '' }, 0)
  assert.equal(item.ref, '/tmp/x/REQ-1/report.md')
  const explicit = sanitizeArtifact({ title: 'Test report: /tmp/x/report.md', ref: 'https://e.com/f/1', content: '' }, 0)
  assert.equal(explicit.ref, 'https://e.com/f/1', 'do not overwrite when ref is already filled')
})

test('no sync without a body: give a reason, do not create an empty document', () => {
  assert.match(artifactSyncBlocker(''), /no body/)
  assert.match(artifactSyncBlocker('   '), /no body/)
  assert.equal(artifactSyncBlocker('# Body'), '')
})

// Code fact check: when the baseline cannot be resolved, it must NOT assert "no file was changed" (real-machine false alarm, REQ-001 2026-11-26).
// Runs on a real git repo: with an empty worktree.base, look for master/main via merge-base; skipped if none is found.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { verifyCodingRecord } from '../src/host/executor.js'

const hasGit = (() => {
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true } catch { return false }
})()
const skip = hasGit ? false : 'git is not installed on this machine'

const makeRepo = (branch, files) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-verify-'))
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  git('init', '-q', '-b', branch)
  git('config', 'user.email', 'test@example.com')
  git('config', 'user.name', 'test')
  for (const [name, body] of files) writeFileSync(join(dir, name), body)
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  return { dir, git }
}

test('empty worktree.base finds master via merge-base, no more false "file not changed"', { skip }, async () => {
  const { dir, git } = makeRepo('master', [['a.txt', 'one\n']])
  try {
    git('checkout', '-q', '-b', 'task/x')
    writeFileSync(join(dir, 'b.txt'), 'two\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'feat')
    const sha = git('rev-parse', '--short', 'HEAD').trim()
    const task = {
      id: 't-v1',
      coding: { branch: 'task/x', commits: [{ sha }], files: [{ path: 'b.txt' }] },
      worktree: { path: dir, base: '' },
    }
    const out = await verifyCodingRecord({ config: {} }, task)
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.baseUsed, 'master', 'must fall back to the master that actually exists')
    assert.deepEqual(out.missingFiles, [], 'b.txt was really changed, must not be reported missing')
    assert.equal(out.fileCount.actual, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('completely unresolvable baseline returns skipped, not "file not changed"', { skip }, async () => {
  const { dir } = makeRepo('lonely', [['a.txt', 'one\n']])
  try {
    const task = {
      id: 't-v2',
      coding: { branch: 'lonely', commits: [], files: [{ path: 'a.txt' }] },
      worktree: { path: dir, base: '' },
    }
    const out = await verifyCodingRecord({ config: {} }, task)
    assert.equal(out.ok, false)
    assert.match(String(out.skipped ?? ''), /Cannot resolve the baseline branch/)
    assert.equal(out.missingFiles, undefined, 'when skipped, must not claim files are missing')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('when the commit is already merged into the baseline (master==HEAD), use "the recorded commit itself" as evidence', { skip }, async () => {
  const { dir, git } = makeRepo('master', [['a.txt', 'one\n']])
  try {
    git('checkout', '-q', '-b', 'task/y')
    writeFileSync(join(dir, 'c.txt'), 'three\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'feat')
    const sha = git('rev-parse', '--short', 'HEAD').trim()
    // The developer merged this commit into master: master points straight at it (real operation: merge --ff-only)
    git('checkout', '-q', 'master')
    git('merge', '-q', '--ff-only', 'task/y')
    git('checkout', '-q', 'task/y')
    const task = {
      id: 't-v3',
      coding: { branch: 'task/y', commits: [{ sha }], files: [{ path: 'c.txt' }] },
      worktree: { path: dir, base: '' },
    }
    const out = await verifyCodingRecord({ config: {} }, task)
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.match(String(out.baseUsed ?? ''), /^commit:/, 'must show it was computed from the commit itself')
    assert.deepEqual(out.missingFiles, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

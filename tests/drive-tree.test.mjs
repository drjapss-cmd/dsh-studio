// 云盘目录树：根 → 项目 → 需求 → 按类型分的产物子文件夹。
// 纯函数与建目录流程都用桩 larkJson 验，不碰真云盘。
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { ARTIFACT_FOLDER_LIST, artifactFolderName, findFolder, projectFolderName, requirementFolderNameOf, safeFolderName, sanitizeRequirementFolder } from '../src/host/drive-folders.js'
import { deleteProjectFolder, deleteRequirementFolder, ensureAllKindFolders, ensureKindFolder, ensureProjectFolder, ensureRequirementFolder } from '../src/host/drive-sync.js'
import { larkUploadArgs } from '../src/host/lark-upload.js'
import { commandArgs, quoteForCmd } from '../src/host/cmd-args.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

test('project folder name: KEY + name, no project falls to "Unassigned", illegal characters replaced', () => {
  assert.equal(projectFolderName({ id: 'ord', key: 'ORD', name: 'Order Center' }), 'ORD Order Center')
  assert.equal(projectFolderName({ id: 'ord', name: 'Order Center' }), 'Order Center')
  assert.equal(projectFolderName(undefined), 'Unassigned')
  assert.equal(safeFolderName('Req/Refund:Notes'), 'Req_Refund_Notes')
  assert.equal(safeFolderName('   '), 'Untitled')
})

test('requirement folder name: code first, naturally unique within a project', () => {
  assert.equal(requirementFolderNameOf({ id: 'req-1', code: 'REQ-2026-001', title: 'Points Redemption' }), 'REQ-2026-001 Points Redemption')
  assert.equal(requirementFolderNameOf({ id: 'req-1', title: 'Points Redemption' }), 'req-1 Points Redemption')
})

test('artifact kind → subfolder: numbered, unknown kinds go to "Other"', () => {
  assert.equal(artifactFolderName('design'), '02 Design')
  assert.equal(artifactFolderName('requirement'), '01 Requirements')
  assert.equal(artifactFolderName('cases'), '03 Cases')
  assert.equal(artifactFolderName('weird'), '07 Other')
  assert.equal(artifactFolderName(''), '07 Other')
})

test('all subfolders: 01–07 contiguous, no duplicates (guards against the numbering gaps seen on a real Drive)', () => {
  assert.deepEqual([...ARTIFACT_FOLDER_LIST], [
    '01 Requirements', '02 Design', '03 Cases', '04 Test Reports', '05 Releases', '06 Code Review', '07 Other',
  ])
  assert.equal(new Set(ARTIFACT_FOLDER_LIST).size, ARTIFACT_FOLDER_LIST.length, '不能有重复目录名')
})

test('requirement folder record: subfolder failure reason is stored separately in kindsError, not mixed into the "requirement folder creation failed" error', () => {
  const folder = sanitizeRequirementFolder({ token: 'T', error: '', kindsError: '03 Cases: permission denied' })
  assert.equal(folder.kindsError, '03 Cases: permission denied')
  assert.equal(folder.error, '')
  assert.equal(sanitizeRequirementFolder({ token: 'T' }).kindsError, '')
})

test('findFolder: only matches same-level same-name folders, ignores non-folder entries', () => {
  const list = [
    { name: 'ORD Order Center', token: 't1', type: 'folder' },
    { name: 'ORD Order Center', token: 'doc1', type: 'docx' },
  ]
  assert.equal(findFolder(list, 'ORD Order Center')?.token, 't1')
  assert.equal(findFolder(list, '不存在'), undefined)
  assert.equal(findFolder([{ name: 'X', token: 'x', file_type: 'folder' }], 'X')?.token, 'x', 'file_type 写法也认')
})

/** 桩 larkJson：按顺序返回预设结果，并记录调用参数。 */
const stubLark = results => {
  const calls = []
  const fn = async args => {
    calls.push(args.join(' '))
    return results.shift() ?? { ok: true, data: { items: [] } }
  }
  return { fn, calls }
}

/**
 * 有状态的假云盘：记着每个父目录下有哪些子目录。
 *
 * 为什么不用「按顺序吐结果」的桩：建需求目录之后还要建 01–07 个子目录、老需求还要跨轮补齐，
 * 按顺序排队会让每条测试都变成数调用次序的谜题。这里只认「同层同名」这一条真规则。
 */
const fakeDrive = ({ seed = [], deny } = {}) => {
  const entries = seed.map(item => ({ ...item }))
  const calls = []
  let seq = 0
  const valueOf = (args, flag) => args[args.indexOf(flag) + 1]
  const fn = async args => {
    calls.push(args.join(' '))
    if (args.includes('list')) {
      const parent = valueOf(args, '--folder-token')
      const items = entries
        .filter(item => item.parent === parent)
        .map(item => ({ name: item.name, token: item.token, url: item.url, type: 'folder' }))
      return { ok: true, data: { items } }
    }
    if (args.includes('+create-folder')) {
      const parent = valueOf(args, '--folder-token')
      const name = valueOf(args, '--name')
      if (typeof deny === 'function' && deny(name) === true) return { ok: false, error: `creating "${name}" was denied` }
      const token = `F${++seq}`
      entries.push({ parent, name, token, url: `https://x/${token}` })
      return { ok: true, data: { folder_token: token, url: `https://x/${token}`, name } }
    }
    if (args.includes('+delete')) return { ok: true, data: {} }
    return { ok: true, data: {} }
  }
  const childrenOf = parent => entries.filter(item => item.parent === parent).map(item => item.name).sort()
  return { fn, calls, entries, childrenOf }
}

/** 一份「项目目录 + 需求目录 + 01–07 子目录已经就绪」的云盘种子数据。 */
const seededDrive = () => {
  const seed = [
    { parent: 'ROOT', name: 'ORD Order Center', token: 'PROJ', url: 'https://x/proj' },
    { parent: 'PROJ', name: 'REQ-2026-001 Points Redemption', token: 'REQ', url: 'https://x/req' },
  ]
  for (const name of ARTIFACT_FOLDER_LIST) seed.push({ parent: 'REQ', name, token: `K-${name}`, url: '' })
  return seed
}

const withStore = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-drive-tree-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.feishu.driveFolder = 'ROOT'
      state.config.projects = [{ id: 'ord', key: 'ORD', name: 'Order Center', services: [], iterations: [] }]
      state.requirements.push({
        id: 'req-1', code: 'REQ-2026-001', title: 'Points Redemption', status: 'active', project: 'ord',
        points: [], docs: [], questions: [], dependsOn: [], history: [], folder: {},
      })
    })
    return await fn(store)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
}

test('create requirement folder: project folder first (under root), then the requirement folder under the project', async () => {
  await withStore(async store => {
    const { fn, calls, entries } = fakeDrive()
    const folder = await ensureRequirementFolder(store, 'req-1', fn)
    const projectToken = entries.find(item => item.name === 'ORD Order Center')?.token
    assert.equal(folder.parentToken, projectToken)
    assert.equal(folder.parentName, 'ORD Order Center')
    assert.ok(calls.some(call => call.includes('--folder-token ROOT') && call.includes('--name ORD Order Center')), calls.join(' | '))
    assert.ok(calls.some(call => call.includes(`--folder-token ${projectToken}`) && call.includes('--name REQ-2026-001 Points Redemption')), calls.join(' | '))
    assert.equal(store.snapshot().config.feishu.projectFolders.ord.token, projectToken, '项目目录要缓存进配置')
    // 新需求一次建齐 01–07：编号不能断（真机曾在云盘里只看到 01/02/04/07）
    assert.deepEqual(entries.filter(item => item.parent === folder.token).map(item => item.name).sort(), [...ARTIFACT_FOLDER_LIST])
    assert.deepEqual(Object.keys(store.snapshot().requirements[0].folder.kinds).sort(), [...ARTIFACT_FOLDER_LIST])
  })
})

test('same-name folder reuse: already listed means not created again (including 01–07 subfolders)', async () => {
  await withStore(async store => {
    const { fn, calls } = fakeDrive({ seed: seededDrive() })
    const folder = await ensureRequirementFolder(store, 'req-1', fn)
    assert.equal(folder.token, 'REQ')
    assert.ok(!calls.some(call => call.includes('+create-folder')), '不该再建目录：' + calls.join(' | '))
    assert.deepEqual(Object.keys(folder.kinds).sort(), [...ARTIFACT_FOLDER_LIST], '复用到的子目录也要缓存下来')
  })
})

test('project folder cache is invalidated after the Drive root changes: new requirements are not created under the old root', async () => {
  await withStore(async store => {
    /* 老缓存没有 root 字段（升级前的数据）：必须按未命中处理，否则永远指向旧根。 */
    await store.mutate(state => {
      state.config.feishu.projectFolders = { ord: { token: 'OLD_PROJ', url: '', name: 'ORD Order Center', at: 1, error: '' } }
    })
    const { fn, calls, entries } = fakeDrive({
      seed: [{ parent: 'OLDROOT', name: 'ORD Order Center', token: 'OLD_PROJ', url: '' }],
    })
    const folder = await ensureRequirementFolder(store, 'req-1', fn)
    const fresh = entries.find(item => item.parent === 'ROOT' && item.name === 'ORD Order Center')
    assert.equal(folder.parentToken, fresh.token)
    assert.ok(calls.some(call => call.includes('--folder-token ROOT')), '新根下要重新找/建项目目录：' + calls.join(' | '))
    assert.ok(!calls.some(call => call.includes('--folder-token OLDROOT')), '不该继续用旧根：' + calls.join(' | '))
    const cache = store.snapshot().config.feishu.projectFolders.ord
    assert.equal(cache.token, fresh.token)
    assert.equal(cache.root, 'ROOT', '缓存要记住根目录，换根后自动失效')
  })
})

test('project folder cache is reused under the same root (a complete cache sends no requests)', async () => {
  await withStore(async store => {
    await store.mutate(state => {
      state.config.feishu.projectFolders = { ord: { token: 'PROJ', url: '', name: 'ORD Order Center', root: 'ROOT', at: 1, error: '' } }
      const kinds = {}
      for (const name of ARTIFACT_FOLDER_LIST) kinds[name] = { token: `K-${name}`, url: '', name, at: 1 }
      state.requirements[0].folder = { token: 'REQ', url: '', name: 'REQ-2026-001 Points Redemption', parentToken: 'PROJ', at: 1, error: '', kinds }
    })
    const { fn, calls } = fakeDrive({ seed: seededDrive() })
    const folder = await ensureRequirementFolder(store, 'req-1', fn)
    assert.equal(folder.parentToken, 'PROJ')
    assert.equal(calls.length, 0, '缓存命中时不该再发请求：' + calls.join(' | '))
  })
})

test('artifact subfolder: created by kind under the requirement folder, and cached', async () => {
  await withStore(async store => {
    await store.mutate(state => {
      state.requirements[0].folder = { token: 'REQ', url: '', name: 'REQ-2026-001 Points Redemption', at: 1, error: '' }
    })
    const { fn } = stubLark([
      { ok: true, data: { items: [] } },
      { ok: true, data: { folder_token: 'KIND', url: 'https://x/kind' } },
    ])
    const kind = await ensureKindFolder(store, 'req-1', 'design', fn)
    assert.equal(kind.token, 'KIND')
    assert.equal(kind.name, '02 Design')
    assert.equal(store.snapshot().requirements[0].folder.kinds['02 Design'].token, 'KIND')
    // 第二次直接命中缓存，不再发请求
    const again = await ensureKindFolder(store, 'req-1', 'design', fn)
    assert.equal(again.token, 'KIND')
  })
})

test('requirements with no project land in the "Unassigned" folder', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.requirements[0].project = '' })
    const { fn, calls, entries } = fakeDrive()
    const folder = await ensureRequirementFolder(store, 'req-1', fn)
    assert.equal(folder.parentName, 'Unassigned')
    assert.ok(calls.some(call => call.includes('--name Unassigned')), calls.join(' | '))
    const misc = entries.find(item => item.parent === 'ROOT' && item.name === 'Unassigned')
    assert.ok(misc !== undefined, '未归属项目目录要建在根下')
    assert.equal(folder.parentToken, misc.token)
  })
})

test('subfolders are created all at once: 01–07 contiguous, no longer "only create the kind that has a deliverable"', async () => {
  await withStore(async store => {
    await store.mutate(state => {
      state.requirements[0].folder = { token: 'REQ', url: '', name: 'REQ-2026-001 Points Redemption', at: 1, error: '' }
    })
    const { fn, calls, childrenOf } = fakeDrive()
    const report = await ensureAllKindFolders(store, 'req-1', fn)
    assert.equal(report.ok, true)
    assert.deepEqual(report.created, [...ARTIFACT_FOLDER_LIST])
    assert.deepEqual(childrenOf('REQ'), [...ARTIFACT_FOLDER_LIST].sort())
    assert.deepEqual(Object.keys(store.snapshot().requirements[0].folder.kinds).sort(), [...ARTIFACT_FOLDER_LIST])
    // 齐了之后再调一次：不发任何请求
    const before = calls.length
    const again = await ensureAllKindFolders(store, 'req-1', fn)
    assert.equal(calls.length, before, '缓存齐了不该再发请求：' + calls.slice(before).join(' | '))
    assert.equal(again.created.length, 0)
    assert.equal(again.skipped, ARTIFACT_FOLDER_LIST.length)
  })
})

test('legacy requirement top-up: Drive already has 01/02/04/07, only 03/05/06 are added (reused by name, not duplicated)', async () => {
  await withStore(async store => {
    await store.mutate(state => {
      state.requirements[0].folder = { token: 'REQ', url: '', name: 'REQ-2026-001 Points Redemption', at: 1, error: '', kinds: {} }
    })
    const have = ['01 Requirements', '02 Design', '04 Test Reports', '07 Other']
    const seed = have.map(name => ({ parent: 'REQ', name, token: `OLD-${name}`, url: '' }))
    const { fn, childrenOf, calls } = fakeDrive({ seed })
    const report = await ensureAllKindFolders(store, 'req-1', fn)
    assert.deepEqual(report.reused, have, '已有的按名字复用')
    assert.deepEqual(report.created, ['03 Cases', '05 Releases', '06 Code Review'], '只补缺的')
    assert.deepEqual(childrenOf('REQ'), [...ARTIFACT_FOLDER_LIST].sort(), '补齐后编号连续，且没有重复目录')
    const kinds = store.snapshot().requirements[0].folder.kinds
    assert.equal(kinds['01 Requirements'].token, 'OLD-01 Requirements', '复用到的旧目录 token 要保留')
    assert.ok(calls.filter(call => call.includes('+create-folder')).length === 3, '只建 3 个：' + calls.join(' | '))
  })
})

test('a single subfolder failure does not throw: the rest are still created, the reason is recorded in kindsError (can be retried next time)', async () => {
  await withStore(async store => {
    await store.mutate(state => {
      state.requirements[0].folder = { token: 'REQ', url: '', name: 'REQ-2026-001 Points Redemption', at: 1, error: '' }
    })
    const { fn } = fakeDrive({ deny: name => name === '06 Code Review' })
    const report = await ensureAllKindFolders(store, 'req-1', fn)
    assert.equal(report.ok, false)
    assert.equal(report.errors.length, 1)
    assert.equal(report.errors[0].name, '06 Code Review')
    assert.equal(report.created.length, ARTIFACT_FOLDER_LIST.length - 1, '其余 6 个照建')
    const folder = store.snapshot().requirements[0].folder
    assert.equal(Object.keys(folder.kinds).length, ARTIFACT_FOLDER_LIST.length - 1)
    assert.ok(String(folder.kindsError).includes('06 Code Review'), '失败原因要落库：' + folder.kindsError)
    // 需求文件夹本身仍然可用：ensureRequirementFolder 不抛
    const again = await ensureRequirementFolder(store, 'req-1', fakeDrive({ deny: name => name === '06 Code Review' }).fn)
    assert.equal(again.token, 'REQ')
  })
})

test('delete requirement folder: call +delete and clear folder; skip when there is no folder', async () => {
  await withStore(async store => {
    await store.mutate(state => {
      state.requirements[0].folder = { token: 'REQ', url: 'https://x/req', name: 'REQ-2026-001 Points Redemption', at: 1, error: '' }
    })
    const { fn, calls } = stubLark([{ ok: true, data: {} }])
    const out = await deleteRequirementFolder(store, 'req-1', fn)
    assert.equal(out.ok, true)
    assert.ok(calls[0].includes('+delete') && calls[0].includes('--file-token REQ') && calls[0].includes('--type folder'), calls[0])
    assert.equal(store.snapshot().requirements[0].folder.token, undefined, 'folder 要清空，别留指向回收站的 token')
  })
  await withStore(async store => {
    const { fn, calls } = stubLark([])
    const out = await deleteRequirementFolder(store, 'req-1', fn)
    assert.equal(out.ok, true)
    assert.equal(calls.length, 0, '没有目录时不该发请求')
  })
})

test('upload args: --file is the file name only (absolute paths are judged unsafe by lark-cli), cwd points to the temp directory', () => {
  const create = larkUploadArgs({ dir: 'C:/Users/x/.dsh/tmp/artifact-a1', name: 'REQ-001-requirement-notes.md', folderToken: 'F1' })
  assert.equal(create.cwd, 'C:/Users/x/.dsh/tmp/artifact-a1')
  assert.equal(create.args[create.args.indexOf('--file') + 1], 'REQ-001-requirement-notes.md', '不能带目录')
  assert.equal(create.args.includes('C:/Users/x/.dsh/tmp/artifact-a1/REQ-001-requirement-notes.md'), false, '整条命令里都不该出现绝对路径')
  assert.equal(create.args[create.args.indexOf('--folder-token') + 1], 'F1')
  // 覆盖已有文档：不需要 folder-token，也不需要 --name
  const over = larkUploadArgs({ dir: 'C:/tmp/y', name: 'a.md', existing: 'TOK' })
  assert.deepEqual(over.args, ['markdown', '+overwrite', '--file-token', 'TOK', '--file', 'a.md'])
  // 传进来的名字带目录时也只取文件名
  assert.equal(larkUploadArgs({ dir: 'C:/tmp/y', name: 'C:/tmp/y/b.md', existing: 'T' }).args.at(-1), 'b.md')
  assert.throws(() => larkUploadArgs({ dir: '', name: 'a.md' }), /temporary directory/)
})

test('cmd argument quoting: | & and spaces must be quoted (otherwise cmd.exe treats & | as syntax and truncates the command)', () => {
  // 真机两次踩到：page-token 带 |、交付物标题带 &，命令都在那里断掉
  assert.deepEqual(quoteForCmd(['--page-size', '200']), ['--page-size', '200'], '普通参数不加引号')
  assert.deepEqual(quoteForCmd(['--page-token', 'v3|McKxW']), ['--page-token', '"v3|McKxW"'])
  assert.deepEqual(quoteForCmd(['--file', 'refund&reconcile.md']), ['--file', '"refund&reconcile.md"'])
  assert.deepEqual(quoteForCmd(['--name', 'REQ-001 Points Redemption']), ['--name', '"REQ-001 Points Redemption"'], '带空格也要加（verbatim 模式）')
  assert.deepEqual(quoteForCmd(['']), ['""'], '空参数要保住，别被 cmd 吞掉')
  // 非 Windows 不加 shell，也不加引号
  const posix = commandArgs('lark-cli', ['--name', 'a b'], 'darwin')
  assert.deepEqual(posix, { file: 'lark-cli', argv: ['--name', 'a b'] })
  const win = commandArgs('lark-cli', ['--name', 'a b'], 'win32', 'cmd.exe')
  assert.equal(win.file, 'cmd.exe')
  assert.deepEqual(win.argv, ['/c', 'lark-cli', '--name', '"a b"'])
})

test('a missing larkJson must be reported clearly at the call site, not turn into "larkJson is not a function" swallowed by the caller', async () => {
  // 2026-11-20 真机：syncArtifact 漏传第四个参数 → TypeError 被 catch 当成"云盘不可用"，
  // 交付物就一直落在需求根目录，查了两轮才定位。
  await withStore(async store => {
    await store.mutate(state => {
      state.requirements[0].folder = { token: 'REQ', url: '', name: 'x', at: 1, error: '', kinds: {} }
    })
    await assert.rejects(() => ensureKindFolder(store, 'req-1', 'design'), /ensureKindFolder requires larkJson/)
    await assert.rejects(() => ensureAllKindFolders(store, 'req-1'), /ensureAllKindFolders requires larkJson/)
    await assert.rejects(() => ensureRequirementFolder(store, 'req-1'), /ensureRequirementFolder requires larkJson/)
    await assert.rejects(() => deleteRequirementFolder(store, 'req-1'), /deleteRequirementFolder requires larkJson/)
  })
})

test('delete project folder: find the cached token by project id, clear the cache afterwards; skip when there is no folder', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.config.feishu.projectFolders = { ord: { token: 'PROJ', url: '', name: 'ORD Order Center', at: 1, error: '' } } })
    const { fn, calls } = stubLark([{ ok: true, data: {} }])
    const out = await deleteProjectFolder(store, 'ord', fn)
    assert.equal(out.ok, true)
    assert.ok(calls[0].includes('--file-token PROJ') && calls[0].includes('--type folder'), calls[0])
    assert.deepEqual(store.snapshot().config.feishu.projectFolders, {}, '删完要把缓存清掉')
    // 没缓存的项目：跳过、不发请求
    const { fn: fn2, calls: calls2 } = stubLark([])
    assert.equal((await deleteProjectFolder(store, 'nope', fn2)).skipped, 'This project has no Drive folder')
    assert.equal(calls2.length, 0)
    await assert.rejects(() => deleteProjectFolder(store, 'ord'), /deleteProjectFolder requires larkJson/)
  })
})

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { readCommit, readWorkingTree } from '../check-redirects.mjs'

const CLI = fileURLToPath(new URL('../check-redirects.mjs', import.meta.url))

const page = (path) => ({ title: path, path })
const manifest = (...paths) =>
  JSON.stringify({ routes: paths.map(page) }, null, 2) + '\n'

const directories = []
after(() => {
  for (const dir of directories) rmSync(dir, { recursive: true, force: true })
})

const git = (dir, ...args) =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8' })

// Writes files (null deletes one) without committing them.
const write = (dir, files) => {
  for (const [path, text] of Object.entries(files)) {
    const file = join(dir, path)
    if (text === null) {
      rmSync(file)
    } else {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
    }
  }
}

const commit = (dir, files) => {
  write(dir, files)
  git(dir, 'add', '--all')
  git(dir, 'commit', '--quiet', '--message', 'change')
}

const repo = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'check-redirects-'))
  directories.push(dir)
  git(dir, 'init', '--quiet', '--initial-branch', 'main')
  git(dir, 'config', 'user.name', 'Test')
  git(dir, 'config', 'user.email', 'test@example.com')
  git(dir, 'config', 'commit.gpgsign', 'false')
  commit(dir, files)
  return dir
}

const twoPages = {
  'manifest.json': manifest('/foo.mdx', '/bar.mdx'),
  'foo.mdx': '# Foo\n',
  'bar.mdx': '# Bar\n'
}

// The lines the Actions runner would run as workflow commands: those that
// start with :: or hold the legacy ##[ form, outside a stop-commands block.
const commandLines = (output) => {
  const commands = []
  let resume = null
  for (const line of output.split('\n').map((text) => text.trim())) {
    if (resume) {
      if (line === resume) resume = null
      continue
    }
    const stop = line.match(/^::stop-commands::(.+)$/)
    if (stop) {
      resume = `::${stop[1]}::`
      continue
    }
    if (line.startsWith('::') || line.includes('##[')) commands.push(line)
  }
  return commands
}

const run = (dir, args, env = {}) =>
  spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', ...env }
  })

describe('check-redirects.mjs', () => {
  it('fails a branch that removes a page, with an annotation and a summary', () => {
    const dir = repo(twoPages)
    git(dir, 'switch', '--quiet', '--create', 'feature')
    commit(dir, { 'manifest.json': manifest('/bar.mdx'), 'foo.mdx': null })
    const summaryDir = mkdtempSync(join(tmpdir(), 'check-redirects-summary-'))
    directories.push(summaryDir)
    const summaryFile = join(summaryDir, 'summary.md')

    const result = run(dir, ['--base', 'main', '--head', 'feature'], {
      GITHUB_ACTIONS: 'true',
      GITHUB_STEP_SUMMARY: summaryFile
    })

    assert.equal(result.status, 1)
    assert.match(
      result.stdout,
      /^::error file=manifest\.json,title=R1::\/docs\/foo works before/m
    )
    assert.ok(
      readFileSync(summaryFile, 'utf8').includes(
        String.raw`\{ \"source\"\: \"\/docs\/foo\"\, \"destination\"\: \"\/docs\/…\" \}`
      )
    )
  })

  it("runs none of the change's text as a workflow command in GitHub Actions", () => {
    const dir = repo({
      'manifest.json': manifest(
        '/foo ##[error]legacy\n::error::forged.mdx',
        '/bar.mdx'
      ),
      'bar.mdx': '# Bar\n'
    })
    git(dir, 'switch', '--quiet', '--create', 'feature')
    commit(dir, { 'manifest.json': manifest('/bar.mdx') })

    const result = run(dir, ['--base', 'main', '--head', 'feature'], {
      GITHUB_ACTIONS: 'true'
    })

    assert.equal(result.status, 1)
    const commands = commandLines(result.stdout)
    assert.equal(commands.length, 1)
    assert.match(commands[0], /^::error file=manifest\.json,title=R1::/)
  })

  it("keeps git's error text inert in GitHub Actions", () => {
    const dir = repo(twoPages)

    const result = run(dir, ['--base', '##[error]forged'], {
      GITHUB_ACTIONS: 'true'
    })

    assert.equal(result.status, 2)
    assert.match(result.stderr, /forged/)
    assert.deepEqual(commandLines(result.stderr), [])
  })

  it('passes a branch that keeps every page', () => {
    const dir = repo(twoPages)
    git(dir, 'switch', '--quiet', '--create', 'feature')
    commit(dir, {
      'manifest.json': manifest('/foo.mdx', '/bar.mdx', '/baz.mdx'),
      'baz.mdx': '# Baz\n'
    })

    const result = run(dir, ['--base', 'main', '--head', 'feature'])

    assert.equal(result.status, 0)
    assert.match(result.stdout, /0 errors/)
  })

  it('exits 0 when it finds only warnings', () => {
    const dir = repo({ ...twoPages, 'manifest.json': '{ "routes": [ }' })
    git(dir, 'switch', '--quiet', '--create', 'feature')
    commit(dir, { 'manifest.json': manifest('/foo.mdx', '/bar.mdx') })

    const result = run(dir, ['--base', 'main', '--head', 'feature'])

    assert.equal(result.status, 0)
    assert.match(result.stdout, /0 errors, 0 new warnings, 1 existing warning/)
  })

  it('checks the working tree when no head is given', () => {
    const dir = repo(twoPages)
    write(dir, { 'manifest.json': manifest('/bar.mdx') })

    const result = run(dir, ['--base', 'main'])

    assert.equal(result.status, 1)
    assert.match(result.stdout, /\/docs\/foo/)
  })

  it('compares a branch that is behind main with their merge base', () => {
    const dir = repo(twoPages)
    git(dir, 'switch', '--quiet', '--create', 'feature')
    commit(dir, {
      'manifest.json': manifest('/foo.mdx', '/bar.mdx', '/baz.mdx'),
      'baz.mdx': '# Baz\n'
    })
    git(dir, 'switch', '--quiet', 'main')
    commit(dir, {
      'manifest.json': manifest('/foo.mdx', '/bar.mdx', '/qux.mdx'),
      'qux.mdx': '# Qux\n'
    })

    const result = run(dir, ['--base', 'main', '--head', 'feature'])

    assert.equal(result.status, 0)
  })

  it('prints a plain list outside GitHub Actions', () => {
    const dir = repo(twoPages)
    write(dir, { 'manifest.json': manifest('/bar.mdx') })

    const result = run(dir, ['--base', 'main'])

    assert.doesNotMatch(result.stdout, /^::/m)
    assert.match(result.stdout, /^error R1 manifest\.json: \/docs\/foo/m)
  })

  // A name with a newline used to split into two cat-file requests and shift
  // every later file's contents by one, here onto manifest.json.
  it(
    'fails a branch that hides a removed page behind a file name with a newline',
    { skip: process.platform === 'win32' },
    () => {
      const dir = repo(twoPages)
      git(dir, 'switch', '--quiet', '--create', 'feature')
      commit(dir, {
        'manifest.json': manifest('/bar.mdx'),
        'foo.mdx': null,
        'manifest.jsoa.mdx': twoPages['manifest.json'],
        'manifest.jsoa.mdx\nHEAD:manifest.jsoa.mdx': 'x'
      })

      const result = run(dir, ['--base', 'main', '--head', 'feature'])

      assert.equal(result.status, 1)
      assert.match(result.stdout, /^error R1 manifest\.json: \/docs\/foo/m)
    }
  )

  it('exits 2 when a revision does not exist', () => {
    const dir = repo(twoPages)

    const result = run(dir, ['--base', 'no-such-branch'])

    assert.equal(result.status, 2)
    assert.match(result.stderr, /no-such-branch/)
  })
})

describe('readCommit', () => {
  it('reads the manifest, the file list and every .mdx file of a commit', () => {
    const dir = repo({ ...twoPages, 'graphics/logo.svg': '<svg/>' })

    const revision = readCommit(dir, 'main')

    assert.equal(revision.manifestText, twoPages['manifest.json'])
    assert.deepEqual([...revision.paths].sort(), [
      'bar.mdx',
      'foo.mdx',
      'graphics/logo.svg',
      'manifest.json'
    ])
    assert.deepEqual([...revision.mdx].sort(), [
      ['bar.mdx', '# Bar\n'],
      ['foo.mdx', '# Foo\n']
    ])
  })
})

describe('readCommit with unusual file names', () => {
  it(
    'reads a file whose name contains a newline',
    { skip: process.platform === 'win32' },
    () => {
      const dir = repo({ ...twoPages, 'odd\nname.mdx': '# Odd\n' })

      const revision = readCommit(dir, 'main')

      assert.equal(revision.manifestText, twoPages['manifest.json'])
      assert.equal(revision.mdx.get('odd\nname.mdx'), '# Odd\n')
      assert.equal(revision.mdx.get('foo.mdx'), '# Foo\n')
    }
  )
})

describe('readWorkingTree', () => {
  it('includes untracked files and leaves out deleted ones', () => {
    const dir = repo(twoPages)
    write(dir, { 'new.mdx': '# New\n', 'foo.mdx': null })

    const revision = readWorkingTree(dir)

    assert.deepEqual([...revision.paths].sort(), [
      'bar.mdx',
      'manifest.json',
      'new.mdx'
    ])
    assert.equal(revision.mdx.get('new.mdx'), '# New\n')
  })
})

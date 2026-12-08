#!/usr/bin/env node
// Fails a docs change that makes a docs URL stop working without a redirect,
// or that adds a malformed redirect or manifest path. --base defaults to upstream/main when that ref exists, else origin/main, and
// --head to the working tree. The check compares the head with the merge base
// of the two.

import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import {
  annotations,
  plainText,
  runError,
  summary
} from './check-redirects/report.mjs'
import { checkRedirects } from './check-redirects/rules.mjs'

const USAGE =
  'Usage: node .github/scripts/check-redirects.mjs [--base <rev>] [--head <rev>]'

// Room for a revision's file list and manifest.json.
const MAX_BUFFER = 512 * 1024 * 1024

/**
 * Runs the check and reports it.
 *
 * @param {string[]} argv - Arguments after the script name
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {number} 1 when a violation is an error, 2 when the check can't
 *   run, and 0 otherwise
 */
export function main(argv, env = process.env) {
  // Output quotes text from the change. On a runner, every line is an escaped
  // workflow command, so that text can't start a command of its own.
  const onRunner = env.GITHUB_ACTIONS === 'true'
  const cannotRun = (message) => {
    if (onRunner) console.log(runError(message))
    else console.error(message)
    return 2
  }

  let options
  try {
    options = parseArgs({
      args: argv,
      options: {
        base: { type: 'string' },
        head: { type: 'string' }
      }
    }).values
  } catch (err) {
    return cannotRun(`${err.message}\n${USAGE}`)
  }

  let check
  try {
    check = runCheck({ cwd: process.cwd(), ...options })
  } catch (err) {
    const detail = err.stderr?.toString().trim() || err.message
    return cannotRun(`check-redirects couldn't read the revisions: ${detail}`)
  }

  const { base, mergeBase, violations } = check
  if (onRunner) {
    for (const line of annotations(violations)) console.log(line)
    if (env.GITHUB_STEP_SUMMARY) {
      appendFileSync(env.GITHUB_STEP_SUMMARY, summary(violations))
    }
  } else {
    console.log(`Base: ${base} (merge base ${mergeBase})`)
    console.log(plainText(violations))
  }
  return violations.some(({ severity }) => severity === 'error') ? 1 : 0
}

/**
 * Checks the head against the merge base of the base and the head.
 *
 * @param {{ cwd: string, base?: string, head?: string }} options - Git
 *   revisions. Without a base, upstream/main or origin/main is the base.
 *   Without a head, the working tree is the head.
 * @returns {{
 *   base: string,
 *   mergeBase: string,
 *   violations: import('./check-redirects/rules.mjs').Violation[]
 * }}
 */
export function runCheck({ cwd, base, head }) {
  const root = git(cwd, 'rev-parse', '--show-toplevel').trim()
  const baseRef = base ?? defaultBase(root)
  const mergeBase = git(root, 'merge-base', baseRef, head ?? 'HEAD').trim()
  return {
    base: baseRef,
    mergeBase,
    violations: checkRedirects({
      base: readCommit(root, mergeBase),
      head: head ? readCommit(root, head) : readWorkingTree(root)
    })
  }
}

/**
 * Reads a commit's file list and its manifest.
 *
 * @param {string} root - The repository's top level
 * @param {string} rev - Any git revision
 * @returns {import('./check-redirects/rules.mjs').Revision}
 */
export function readCommit(root, rev) {
  const commit = git(root, 'rev-parse', '--verify', `${rev}^{commit}`).trim()
  const paths = git(root, 'ls-tree', '-r', '-z', '--name-only', commit)
    .split('\0')
    .filter(Boolean)
  return revision(paths, (path) =>
    git(root, 'cat-file', 'blob', `${commit}:${path}`)
  )
}

/**
 * Reads the working tree, including untracked files that aren't ignored.
 *
 * @param {string} root - The repository's top level
 * @returns {import('./check-redirects/rules.mjs').Revision}
 */
export function readWorkingTree(root) {
  const paths = git(
    root,
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard'
  )
    .split('\0')
    .filter((path) => path && existsSync(join(root, path)))
  return revision(paths, (path) => readFileSync(join(root, path), 'utf8'))
}

// In a fork checkout, origin is the fork and upstream is smallstep/docs.
function defaultBase(root) {
  try {
    git(root, 'rev-parse', '--verify', '--quiet', 'refs/remotes/upstream/main')
    return 'upstream/main'
  } catch {
    return 'origin/main'
  }
}

function revision(paths, read) {
  const files = new Set(paths)
  return {
    manifestText: files.has('manifest.json') ? read('manifest.json') : null,
    paths: files
  }
}

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  process.exitCode = main(process.argv.slice(2))
}

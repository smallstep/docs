import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { dirname } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { runCheck } from '../check-redirects.mjs'

// Real changes from this repo's history, so the expectations are facts.
const HERE = dirname(fileURLToPath(import.meta.url))

const inClone = (rev) => {
  try {
    execFileSync('git', ['cat-file', '-e', `${rev}^{commit}`], {
      cwd: HERE,
      stdio: 'ignore'
    })
    return true
  } catch {
    return false
  }
}

// A shallow clone lacks the old commits. The replay skips there, except in
// CI, where a skip would hide a checkout that lost its full history.
const replay = (t, base, head) => {
  if (!inClone(base) || !inClone(head)) {
    const reason = `${base} or ${head} isn't in this clone; fetch full history`
    if (process.env.CI) assert.fail(reason)
    t.skip(reason)
    return null
  }
  return runCheck({ cwd: HERE, base, head })
}

const errorKeys = (violations) =>
  violations
    .filter(({ severity }) => severity === 'error')
    .map(({ key }) => key)
    .sort()

describe('replays of docs history', () => {
  it('fails PR #529 for exactly the four guides it removed', (t) => {
    const violations = replay(t, '16d0af17^1', '16d0af17')
    if (!violations) return

    assert.deepEqual(errorKeys(violations), [
      'removed-url /docs/tutorials/apple-mdm-jamf-setup-guide',
      'removed-url /docs/tutorials/intune-mdm-setup-guide',
      'removed-url /docs/tutorials/wifi-authentication-webhooks',
      'removed-url /docs/tutorials/wifi-setup-guide'
    ])
  })

  // step-travis-ci pushed this straight to main and removed ten beta/ca
  // reference pages. Removed reference pages need no redirect.
  it('passes a step-ci push that removed only reference pages', (t) => {
    const violations = replay(t, '5184bd81^1', '5184bd81')
    if (!violations) return

    assert.deepEqual(violations, [])
  })

  it('finds nothing on main', (t) => {
    const violations = replay(t, '247185f', '247185f')
    if (!violations) return

    assert.deepEqual(violations, [])
  })

  it('fails PR #493 for exactly the tutorial it removed', (t) => {
    const violations = replay(t, '63979d5f^1', '63979d5f')
    if (!violations) return

    assert.deepEqual(errorKeys(violations), [
      'removed-url /docs/tutorials/mutual-tls-aws'
    ])
  })
})

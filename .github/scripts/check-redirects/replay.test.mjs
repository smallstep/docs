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

// A shallow clone lacks the old commits, so the replay skips there.
const replay = (t, base, head) => {
  if (!inClone(base) || !inClone(head)) {
    t.skip(`${base} or ${head} isn't in this clone; fetch full history`)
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
      'R1 /docs/tutorials/apple-mdm-jamf-setup-guide',
      'R1 /docs/tutorials/intune-mdm-setup-guide',
      'R1 /docs/tutorials/wifi-authentication-webhooks',
      'R1 /docs/tutorials/wifi-setup-guide'
    ])
  })

  // step-travis-ci pushed this straight to main and removed ten beta/ca
  // reference pages. Removed reference pages need no redirect, but a
  // hand-written page that links to one has to change.
  it('fails a step-ci push only for a hand-written link to a page it removed', (t) => {
    const violations = replay(t, '5184bd81^1', '5184bd81')
    if (!violations) return

    assert.deepEqual(errorKeys(violations), [
      'R9 certificate-manager/kubernetes-tls/kubernetes-step-issuer.mdx /docs/step-cli/reference/beta/ca/provisioner/add'
    ])
    assert.equal(
      violations.find(({ severity }) => severity === 'error').line,
      31
    )
  })

  it('finds no errors on main, and exactly the three known broken links', (t) => {
    const violations = replay(t, '247185f', '247185f')
    if (!violations) return

    assert.deepEqual(
      violations
        .map(
          ({ rule, severity, file, line }) =>
            `${rule} ${severity} ${file}:${line}`
        )
        .sort(),
      [
        'R9b warning certificate-manager/kubernetes-tls/kubernetes-step-issuer.mdx:32',
        'R9b warning step-ca/certificate-authority-server-production.mdx:837',
        'R9b warning tutorials/protect-wired-networks.mdx:30'
      ]
    )
  })

  it('fails PR #493 for exactly the tutorial it removed', (t) => {
    const violations = replay(t, '63979d5f^1', '63979d5f')
    if (!violations) return

    assert.deepEqual(errorKeys(violations), [
      'R1 /docs/tutorials/mutual-tls-aws'
    ])
  })
})

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { annotations, inert, plainText, summary } from './report.mjs'

const violation = (overrides) => ({
  rule: 'removed-url',
  key: 'removed-url /docs/foo',
  severity: 'error',
  introduced: true,
  file: 'manifest.json',
  message: '/docs/foo works before this change but not after it.',
  ...overrides
})

const removedPage = violation()
const newWarning = violation({
  rule: 'link-to-non-page',
  key: 'link-to-non-page a.mdx /docs/gone',
  severity: 'warning',
  file: 'a.mdx',
  line: 3,
  message: 'a.mdx links to /docs/gone, which is not a page.'
})
const oldWarning = violation({
  rule: 'link-to-non-page',
  key: 'link-to-non-page b.mdx /docs/old',
  severity: 'warning',
  introduced: false,
  file: 'b.mdx',
  line: 7,
  message: 'b.mdx links to /docs/old, which is not a page.'
})

describe('annotations', () => {
  it('writes a workflow command per violation', () => {
    assert.deepEqual(annotations([removedPage, newWarning]), [
      '::error file=manifest.json,title=removed-url::/docs/foo works before this change but not after it.',
      '::warning file=a.mdx,line=3,title=link-to-non-page::a.mdx links to /docs/gone, which is not a page.'
    ])
  })

  it('lists errors, then new warnings, then warnings already on the base', () => {
    const lines = annotations([oldWarning, newWarning, removedPage])

    assert.deepEqual(
      lines.map((line) => line.match(/title=([^:]+)::/)[1]),
      ['removed-url', 'link-to-non-page', 'link-to-non-page']
    )
    assert.match(lines[1], /file=a\.mdx/)
  })

  it('escapes the message and the properties', () => {
    const [line] = annotations([
      violation({ file: 'a:b,c.mdx', message: '100% broken\nsecond line\r' })
    ])

    assert.equal(
      line,
      '::error file=a%3Ab%2Cc.mdx,title=removed-url::100%25 broken%0Asecond line%0D'
    )
  })
})

describe('inert', () => {
  it('wraps text so the runner reads no workflow command in it', () => {
    assert.equal(
      inert('a\n::error::x\n##[error]y', 'token'),
      '::stop-commands::token\na\n::error::x\n##[error]y\n::token::'
    )
  })
})

describe('summary', () => {
  it('groups errors, new warnings and warnings already on the base', () => {
    const markdown = summary([oldWarning, newWarning, removedPage])

    assert.match(markdown, /1 error, 1 new warning, 1 existing warning/)
    const headings = markdown.match(/^### .+$/gm)
    assert.deepEqual(headings, [
      '### Errors',
      '### New warnings',
      '### Warnings already on the base branch'
    ])
    const lines = markdown.split('\n')
    assert.ok(
      lines.includes(
        String.raw`- **link-to-non-page** a\.mdx\:3 — a\.mdx links to \/docs\/gone\, which is not a page\.`
      )
    )
    assert.ok(
      lines.includes(
        String.raw`- **removed-url** manifest\.json — \/docs\/foo works before this change but not after it\.`
      )
    )
  })

  it('renders text from the change as plain text', () => {
    const markdown = summary([
      violation({
        file: 'odd`name.mdx',
        message: 'see [here](https://evil.example)\n# Fake <img src=x>'
      })
    ])

    assert.ok(
      markdown
        .split('\n')
        .includes(
          String.raw`- **removed-url** odd\`name\.mdx — see \[here\]\(https\:\/\/evil\.example\) ⏎ \# Fake \<img src\=x\>`
        )
    )
  })

  it('says when there is nothing to report', () => {
    assert.match(summary([]), /No problems found\./)
  })
})

describe('plainText', () => {
  it('keeps each violation on one line', () => {
    assert.equal(
      plainText([violation({ message: 'a\n::error::x\r\nb\u001b[31mc' })]),
      [
        'Redirect check: 1 error, 0 new warnings, 0 existing warnings',
        'error removed-url manifest.json: a ⏎ ::error::x ⏎ b\ufffd[31mc'
      ].join('\n')
    )
  })

  it('prints the counts and one line per violation', () => {
    assert.equal(
      plainText([newWarning, removedPage]),
      [
        'Redirect check: 1 error, 1 new warning, 0 existing warnings',
        'error removed-url manifest.json: /docs/foo works before this change but not after it.',
        'warning link-to-non-page a.mdx:3: a.mdx links to /docs/gone, which is not a page.'
      ].join('\n')
    )
  })
})

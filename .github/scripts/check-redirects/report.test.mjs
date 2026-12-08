import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { annotations, inert, plainText, summary } from './report.mjs'

const violation = (overrides) => ({
  rule: 'removed-url',
  title: 'Docs URL stops working',
  key: 'removed-url /docs/foo',
  severity: 'error',
  introduced: true,
  file: 'manifest.json',
  message: '/docs/foo works before this change but not after it.',
  ...overrides
})

const nonPage = {
  rule: 'link-to-non-page',
  title: "Link to a URL that isn't a docs page",
  severity: 'warning'
}
const removedPage = violation()
const newWarning = violation({
  ...nonPage,
  key: 'link-to-non-page a.mdx /docs/gone',
  file: 'a.mdx',
  line: 3,
  message: 'a.mdx links to /docs/gone, which is not a page.'
})
const oldWarning = violation({
  ...nonPage,
  key: 'link-to-non-page b.mdx /docs/old',
  introduced: false,
  file: 'b.mdx',
  line: 7,
  message: 'b.mdx links to /docs/old, which is not a page.'
})

// The summary escapes every ASCII punctuation mark, as CommonMark allows.
const escaped = (text) => text.replace(/[!-/:-@[-`{-~]/g, '\\$&')

describe('annotations', () => {
  it('writes a workflow command per violation, titled with its rule', () => {
    assert.deepEqual(annotations([removedPage, newWarning]), [
      '::error file=manifest.json,title=Docs URL stops working::/docs/foo works before this change but not after it.',
      "::warning file=a.mdx,line=3,title=Link to a URL that isn't a docs page::a.mdx links to /docs/gone, which is not a page."
    ])
  })

  it('uses the rule id when a violation has no title', () => {
    assert.deepEqual(annotations([violation({ title: undefined })]), [
      '::error file=manifest.json,title=removed-url::/docs/foo works before this change but not after it.'
    ])
  })

  it('lists errors, then new warnings, then warnings already on the base', () => {
    const lines = annotations([oldWarning, newWarning, removedPage])

    assert.deepEqual(
      lines.map((line) => line.match(/title=([^:]+)::/)[1]),
      [
        'Docs URL stops working',
        "Link to a URL that isn't a docs page",
        "Link to a URL that isn't a docs page"
      ]
    )
    assert.match(lines[1], /file=a\.mdx/)
  })

  it('escapes the message and the properties', () => {
    const [line] = annotations([
      violation({ file: 'a:b,c.mdx', message: '100% broken\nsecond line\r' })
    ])

    assert.equal(
      line,
      '::error file=a%3Ab%2Cc.mdx,title=Docs URL stops working::100%25 broken%0Asecond line%0D'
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
        String.raw`- **Link to a URL that isn\'t a docs page** ` +
          '`link-to-non-page` ' +
          String.raw`a\.mdx\:3 — a\.mdx links to \/docs\/gone\, which is not a page\.`
      )
    )
    assert.ok(
      lines.includes(
        '- **Docs URL stops working** `removed-url` ' +
          String.raw`manifest\.json — \/docs\/foo works before this change but not after it\.`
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
          '- **Docs URL stops working** `removed-url` ' +
            String.raw`odd\`name\.mdx — see \[here\]\(https\:\/\/evil\.example\) ⏎ \# Fake \<img src\=x\>`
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
      plainText([
        violation({
          file: 'a\nb.mdx',
          message: 'a\n::error::x\r\nb\u001b[31mc'
        })
      ]),
      [
        'Redirect check: 1 error, 0 new warnings, 0 existing warnings',
        'a ⏎ b.mdx: error: Docs URL stops working [removed-url]: a ⏎ ::error::x ⏎ b\ufffd[31mc'
      ].join('\n')
    )
  })

  it('prints the counts and one line per violation', () => {
    assert.equal(
      plainText([newWarning, removedPage]),
      [
        'Redirect check: 1 error, 1 new warning, 0 existing warnings',
        'manifest.json: error: Docs URL stops working [removed-url]: /docs/foo works before this change but not after it.',
        "a.mdx:3: warning: Link to a URL that isn't a docs page [link-to-non-page]: a.mdx links to /docs/gone, which is not a page."
      ].join('\n')
    )
  })
})

describe('rule titles in the output', () => {
  const titles = {
    'unreadable-manifest': "manifest.json can't be read",
    'unreadable-base-manifest': "The base branch's manifest.json can't be read",
    'removed-url': 'Docs URL stops working',
    'redirect-entry': 'Malformed redirects list or entry',
    'redirect-source': 'Invalid redirect source',
    'redirect-destination': 'Invalid redirect destination',
    'source-is-page': 'Redirect source is also a page',
    'duplicate-source': 'Duplicate redirect source',
    'missing-file': 'Manifest path has no file',
    'duplicate-url': 'Manifest paths share a URL'
  }

  for (const [rule, title] of Object.entries(titles)) {
    it(`shows ${rule} by its title and id`, () => {
      const finding = violation({ rule, title, key: `${rule} x` })
      const [annotation] = annotations([finding])
      const line = plainText([finding]).split('\n')[1]
      const markdown = summary([finding])

      assert.ok(annotation.includes(`,title=${title}::`))
      assert.ok(line.includes(`: ${title} [${rule}]: `))
      assert.ok(markdown.includes(`- **${escaped(title)}** \`${rule}\` `))
      for (const output of [annotation, line, markdown]) {
        assert.doesNotMatch(output, /\bR\d/)
      }
    })
  }
})

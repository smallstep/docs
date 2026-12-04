import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { checkRedirects, pageUrl, readManifest } from './rules.mjs'

const revision = (manifest) => ({
  manifestText:
    typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2),
  paths: new Set(),
  mdx: new Map()
})

const page = (path) => ({ title: path, path })

describe('readManifest', () => {
  it('accepts a heading route without a path', () => {
    const { manifest, problem } = readManifest(
      JSON.stringify({
        routes: [{ title: 'Platform', routes: [page('/platform/README.mdx')] }]
      })
    )

    assert.equal(problem, undefined)
    assert.equal(manifest.routes.length, 1)
  })

  const unreadable = [
    ['a missing manifest', null, /missing/],
    ['invalid JSON', '{ "routes": [ }', /isn't valid JSON/],
    ['a top level that is not an object', '[]', /top level/],
    ['a missing routes array', '{}', /routes/],
    ['routes that are an object', '{ "routes": {} }', /routes/],
    [
      'a route that is not an object',
      '{ "routes": ["/foo.mdx"] }',
      /routes\[0\]/
    ],
    [
      'a path that is not a string',
      '{ "routes": [{ "path": 1 }] }',
      /routes\[0\]\.path/
    ],
    [
      'a path without a leading slash',
      '{ "routes": [{ "path": "foo.mdx" }] }',
      /routes\[0\]\.path/
    ],
    [
      'a path without .mdx',
      '{ "routes": [{ "path": "/foo.md" }] }',
      /routes\[0\]\.path/
    ],
    [
      'nested routes that are not an array',
      '{ "routes": [{ "title": "Platform", "routes": {} }] }',
      /routes\[0\]\.routes/
    ],
    [
      'a bad path in a nested route',
      '{ "routes": [{ "title": "Platform", "routes": [{ "path": 2 }] }] }',
      /routes\[0\]\.routes\[0\]\.path/
    ]
  ]

  for (const [name, text, location] of unreadable) {
    it(`rejects ${name}`, () => {
      const { manifest, problem } = readManifest(text)

      assert.equal(manifest, undefined)
      assert.match(problem, location)
    })
  }
})

describe('pageUrl', () => {
  const urls = [
    ['/README.mdx', '/docs'],
    ['/foo.mdx', '/docs/foo'],
    ['/foo/README.mdx', '/docs/foo'],
    ['/step-cli/reference/ca/README.mdx', '/docs/step-cli/reference/ca']
  ]

  for (const [path, url] of urls) {
    it(`maps ${path} to ${url}`, () => {
      assert.equal(pageUrl(path), url)
    })
  }
})

describe('checkRedirects', () => {
  describe('R1', () => {
    it('fails a removed page and offers a redirect to paste', () => {
      const base = revision({ routes: [page('/foo.mdx'), page('/bar.mdx')] })
      const head = revision({ routes: [page('/bar.mdx')] })

      const [violation, ...others] = checkRedirects({ base, head })

      assert.deepEqual(others, [])
      assert.equal(violation.rule, 'R1')
      assert.equal(violation.severity, 'error')
      assert.equal(violation.file, 'manifest.json')
      assert.match(violation.message, /\/docs\/foo/)
      assert.match(
        violation.message,
        /\{ "source": "\/docs\/foo", "destination": "\/docs\/…" \}/
      )
    })

    it('fails a removed page nested under a heading route', () => {
      const heading = (...routes) => ({
        title: 'Smallstep Documentation',
        routes
      })
      const base = revision({
        routes: [heading(page('/foo.mdx'), page('/bar.mdx'))]
      })
      const head = revision({ routes: [heading(page('/bar.mdx'))] })

      assert.deepEqual(
        checkRedirects({ base, head }).map(({ key }) => key),
        ['R1 /docs/foo']
      )
    })

    it('passes when every page still works', () => {
      const base = revision({ routes: [page('/foo.mdx')] })
      const head = revision({ routes: [page('/foo.mdx'), page('/bar.mdx')] })

      assert.deepEqual(checkRedirects({ base, head }), [])
    })

    it('passes when a page moves to a README at the same URL', () => {
      const base = revision({ routes: [page('/foo.mdx')] })
      const head = revision({ routes: [page('/foo/README.mdx')] })

      assert.deepEqual(checkRedirects({ base, head }), [])
    })

    it('exempts a removed page under the CLI reference', () => {
      const reference = {
        title: 'Reference',
        path: '/step-cli/reference/README.mdx',
        isStepReference: true
      }
      const base = revision({
        routes: [
          { ...reference, routes: [page('/step-cli/reference/ca/README.mdx')] }
        ]
      })
      const head = revision({ routes: [{ ...reference, routes: [] }] })

      assert.deepEqual(checkRedirects({ base, head }), [])
    })

    it('keeps the reference root covered', () => {
      const base = revision({
        routes: [
          page('/step-cli/README.mdx'),
          page('/step-cli/reference/README.mdx')
        ]
      })
      const head = revision({ routes: [page('/step-cli/README.mdx')] })

      const violations = checkRedirects({ base, head })

      assert.equal(violations.length, 1)
      assert.equal(violations[0].rule, 'R1')
      assert.match(violations[0].message, /\/docs\/step-cli\/reference /)
    })
  })

  describe('an unreadable manifest', () => {
    it('reports only the unreadable head manifest', () => {
      const base = revision({ routes: [page('/foo.mdx')] })
      const head = revision('{ "routes": [ }')

      const violations = checkRedirects({ base, head })

      assert.equal(violations.length, 1)
      assert.equal(violations[0].severity, 'error')
      assert.equal(violations[0].file, 'manifest.json')
      assert.match(violations[0].message, /isn't valid JSON/)
    })

    it('points at the line of a JSON syntax error', () => {
      const base = revision({ routes: [page('/foo.mdx')] })
      const head = revision('{\n  "routes": [],\n}\n')

      const [violation] = checkRedirects({ base, head })

      assert.equal(violation.line, 3)
      assert.match(violation.message, /at line 3, column 1/)
    })

    it('does not quote the manifest in a JSON error', () => {
      const base = revision({ routes: [page('/foo.mdx')] })
      const head = revision('{"routes":\n::error::forged}')

      const [violation] = checkRedirects({ base, head })

      assert.match(violation.message, /isn't valid JSON/)
      assert.doesNotMatch(violation.message, /forged|\n/)
    })

    it('skips R1 and warns when the base manifest is unreadable', () => {
      const base = revision('{ "routes": [ }')
      const head = revision({ routes: [] })

      const violations = checkRedirects({ base, head })

      assert.deepEqual(
        violations.map(({ severity }) => severity),
        ['warning']
      )
      assert.match(violations[0].message, /skipped/)
    })
  })
})

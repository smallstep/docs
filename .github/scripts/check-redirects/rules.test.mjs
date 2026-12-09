import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { checkRedirects, pageUrl, readManifest } from './rules.mjs'

// Every manifest path has a file unless `files` says otherwise.
const revision = (manifest, { files, mdx = {} } = {}) => ({
  manifestText:
    typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2),
  paths: new Set(files ?? [...routeFiles(manifest), ...Object.keys(mdx)]),
  mdx: new Map(Object.entries(mdx))
})

const routeFiles = (manifest) => {
  const walk = (routes = []) =>
    routes.flatMap((route) => [
      ...(route.path ? [route.path.slice(1)] : []),
      ...walk(route.routes)
    ])
  return typeof manifest === 'string' ? [] : walk(manifest.routes)
}

const lineOf = (revision, text) =>
  revision.manifestText.split('\n').findIndex((line) => line.includes(text)) + 1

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

  for (const path of ['foo.mdx', '/foo.md', 'https://smallstep.com/blog']) {
    it(`accepts a path the site can walk but not serve: ${path}`, () => {
      const { manifest, problem } = readManifest(
        JSON.stringify({ routes: [page(path)] })
      )

      assert.equal(problem, undefined)
      assert.equal(manifest.routes[0].path, path)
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
  describe('removed-url: a docs URL that stops working', () => {
    it('fails a removed page and offers a redirect to paste', () => {
      const base = revision({ routes: [page('/foo.mdx'), page('/bar.mdx')] })
      const head = revision({ routes: [page('/bar.mdx')] })

      const [violation, ...others] = checkRedirects({ base, head })

      assert.deepEqual(others, [])
      assert.equal(violation.rule, 'removed-url')
      assert.equal(violation.severity, 'error')
      assert.equal(violation.file, 'manifest.json')
      assert.match(violation.message, /\/docs\/foo/)
      assert.match(
        violation.message,
        /\{ "source": "\/docs\/foo", "destination": "\/docs\/…" \}/
      )
      assert.match(
        violation.message,
        /If the page has no successor, redirect to the closest related page or a parent page\.$/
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
        ['removed-url /docs/foo']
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
      assert.equal(violations[0].rule, 'removed-url')
      assert.match(violations[0].message, /\/docs\/step-cli\/reference /)
    })

    it('covers reference pages once the reference root is gone', () => {
      const base = revision({
        routes: [
          page('/step-cli/README.mdx'),
          {
            ...page('/step-cli/reference/README.mdx'),
            routes: [page('/step-cli/reference/ca/README.mdx')]
          }
        ]
      })
      const head = revision({ routes: [page('/step-cli/README.mdx')] })

      assert.deepEqual(
        checkRedirects({ base, head })
          .map(({ key }) => key)
          .sort(),
        [
          'removed-url /docs/step-cli/reference',
          'removed-url /docs/step-cli/reference/ca'
        ]
      )
    })

    it('covers a sibling whose URL only starts like the reference root', () => {
      const base = revision({
        routes: [
          page('/step-cli/reference/README.mdx'),
          page('/step-cli/reference-guide.mdx')
        ]
      })
      const head = revision({
        routes: [page('/step-cli/reference/README.mdx')]
      })

      assert.deepEqual(
        checkRedirects({ base, head }).map(({ key }) => key),
        ['removed-url /docs/step-cli/reference-guide']
      )
    })

    it('covers reference pages once the reference root is a redirect', () => {
      const base = revision({
        routes: [
          page('/step-cli/README.mdx'),
          {
            ...page('/step-cli/reference/README.mdx'),
            routes: [page('/step-cli/reference/ca/README.mdx')]
          }
        ]
      })
      const head = revision({
        routes: [page('/step-cli/README.mdx')],
        redirects: [
          { source: '/docs/step-cli/reference', destination: '/docs/step-cli' }
        ]
      })

      assert.deepEqual(
        checkRedirects({ base, head }).map(({ key }) => key),
        ['removed-url /docs/step-cli/reference/ca']
      )
    })
  })

  describe('an unreadable manifest', () => {
    it('reports only the unreadable head manifest', () => {
      const base = revision({ routes: [page('/foo.mdx')] })
      const head = revision('{ "routes": [ }')

      const violations = checkRedirects({ base, head })

      assert.equal(violations.length, 1)
      assert.equal(violations[0].rule, 'unreadable-manifest')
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

    it('skips removed-url and warns when the base manifest is unreadable', () => {
      const base = revision('{ "routes": [ }')
      const head = revision({ routes: [] })

      const violations = checkRedirects({ base, head })

      assert.deepEqual(
        violations.map(({ severity }) => severity),
        ['warning']
      )
      assert.equal(violations[0].rule, 'unreadable-base-manifest')
      assert.match(
        violations[0].message,
        /"Docs URL stops working" and "Link to a page this change removes" were skipped/
      )
      assert.doesNotMatch(violations[0].message, /\bR\d/)
    })
  })
})

describe('checkRedirects: redirect entries', () => {
  const pages = [page('/README.mdx'), page('/new.mdx')]
  const site = (redirects) =>
    revision(
      redirects === undefined ? { routes: pages } : { routes: pages, redirects }
    )
  const check = (redirects, baseRedirects) =>
    checkRedirects({ base: site(baseRedirects), head: site(redirects) })
  const outcome = (violations) =>
    violations.map(
      ({ rule, severity, introduced }) =>
        `${rule} ${severity}${introduced ? '' : ' (base)'}`
    )

  it('accepts redirects to a page, with or without a fragment', () => {
    const redirects = [
      { source: '/docs/old', destination: '/docs/new' },
      { source: '/docs/older', destination: '/docs/new#install' },
      { source: '/docs/oldest', destination: '/docs' }
    ]

    assert.deepEqual(check(redirects), [])
  })

  describe('redirect-entry: a malformed redirects list or entry', () => {
    const malformed = [
      ['redirects that are not an array', {}],
      ['an entry that is not an object', ['/docs/old']],
      ['a null entry', [null]],
      ['a missing destination', [{ source: '/docs/old' }]],
      [
        'a source that is not a string',
        [{ source: 1, destination: '/docs/new' }]
      ],
      [
        'a key other than source and destination',
        [{ source: '/docs/old', destination: '/docs/new', permanent: true }]
      ]
    ]

    for (const [name, redirects] of malformed) {
      it(`fails ${name}`, () => {
        assert.deepEqual(outcome(check(redirects)), ['redirect-entry error'])
      })
    }
  })

  describe('redirect-source: an invalid redirect source', () => {
    const sources = [
      ['/docs', 'no segment after /docs'],
      ['/docs/old/', 'a trailing slash'],
      ['/docs//old', 'an empty segment'],
      ['/docs/old.mdx', '.mdx'],
      ['/docs/old?tab=linux', 'a query string'],
      ['/docs/old#install', 'a fragment'],
      ['/docs/cli/:slug*', 'pattern syntax'],
      ['/docs/old(1)', 'a parenthesis'],
      ['docs/old', 'no leading slash'],
      ['/blog/old', 'a path outside /docs'],
      ['/docs/./old', 'a . segment'],
      ['/docs/old/..', 'a .. segment'],
      ['/docs/日本', 'a non-ASCII character'],
      ['/docs/old page', 'a space'],
      ['/docs/old%20page', 'a percent sign']
    ]

    for (const [source, problem] of sources) {
      it(`fails a source with ${problem}: ${source}`, () => {
        assert.deepEqual(
          outcome(check([{ source, destination: '/docs/new' }])),
          ['redirect-source error']
        )
      })
    }

    it("points at the line of the entry's source", () => {
      const head = site([{ source: '/docs/old/', destination: '/docs/new' }])
      const expected =
        head.manifestText
          .split('\n')
          .findIndex((line) => line.includes('"/docs/old/"')) + 1

      const [violation] = checkRedirects({ base: site(), head })

      assert.equal(violation.file, 'manifest.json')
      assert.equal(violation.line, expected)
    })
  })

  describe('redirect-destination: an invalid redirect destination', () => {
    const destinations = [
      ['/docs/new/', 'a trailing slash'],
      ['/docs/new?tab=linux', 'a query string'],
      ['/docs/new.mdx', '.mdx'],
      ['/docs/new:install', 'pattern syntax'],
      ['https://smallstep.com/docs/new', 'a full URL'],
      ['/blog/new', 'a path outside /docs'],
      ['/docs/missing', 'a URL that is not a page'],
      ['/docs/missing#install', 'a URL that is not a page, with a fragment'],
      ['/docs/../new', 'a .. segment'],
      ['/docs/./new', 'a . segment'],
      ['/docs/new#日本', 'a non-ASCII fragment'],
      ['/docs/new#', 'an empty fragment']
    ]

    for (const [destination, problem] of destinations) {
      it(`fails a destination with ${problem}: ${destination}`, () => {
        assert.deepEqual(
          outcome(check([{ source: '/docs/old', destination }])),
          ['redirect-destination error']
        )
      })
    }
  })

  it('names the characters a source and a destination may use', () => {
    const allowed = '"A-Z", "a-z", "0-9", ".", "_", "~" and "-"'
    const [source, destination] = check([
      { source: '/docs/日本', destination: '/docs/new' },
      { source: '/docs/old', destination: '/docs/new#日本' }
    ])

    assert.ok(source.message.includes(allowed), source.message)
    assert.ok(destination.message.includes(allowed), destination.message)
  })

  it('source-is-page: fails a source that is also a page', () => {
    const violations = check([{ source: '/docs/new', destination: '/docs' }])

    assert.deepEqual(outcome(violations), ['source-is-page error'])
    assert.match(violations[0].message, /\/docs\/new/)
  })

  it('duplicate-source: fails two redirects with the same source, once', () => {
    const violations = check([
      { source: '/docs/old', destination: '/docs/new' },
      { source: '/docs/old', destination: '/docs' }
    ])

    assert.deepEqual(outcome(violations), ['duplicate-source error'])
    assert.match(violations[0].message, /\/docs\/old/)
  })

  it('warns about a problem that is already on the base', () => {
    const redirects = [{ source: '/docs/old/', destination: '/docs/new' }]

    assert.deepEqual(outcome(check(redirects, redirects)), [
      'redirect-source warning (base)'
    ])
  })

  it("turns the head's findings into warnings when the base manifest is unreadable", () => {
    const violations = checkRedirects({
      base: revision('{ "routes": [ }'),
      head: site([{ source: '/docs/old/', destination: '/docs/new' }])
    })

    assert.deepEqual(outcome(violations), [
      'unreadable-base-manifest warning (base)',
      'redirect-source warning (base)'
    ])
  })
})

describe('checkRedirects: removed-url with redirects', () => {
  const routes = (...paths) => paths.map(page)

  it('passes when a removed page gets a redirect', () => {
    const base = revision({
      routes: routes('/README.mdx', '/old.mdx', '/new.mdx')
    })
    const head = revision({
      routes: routes('/README.mdx', '/new.mdx'),
      redirects: [{ source: '/docs/old', destination: '/docs/new' }]
    })

    assert.deepEqual(checkRedirects({ base, head }), [])
  })

  it('fails when a redirect goes away and no page takes its URL', () => {
    const base = revision({
      routes: routes('/README.mdx', '/new.mdx'),
      redirects: [{ source: '/docs/old', destination: '/docs/new' }]
    })
    const head = revision({ routes: routes('/README.mdx', '/new.mdx') })

    assert.deepEqual(
      checkRedirects({ base, head }).map(({ key }) => key),
      ['removed-url /docs/old']
    )
  })

  it('does not count a redirect to a missing page as working', () => {
    const base = revision({
      routes: routes('/README.mdx', '/old.mdx', '/new.mdx')
    })
    const head = revision({
      routes: routes('/README.mdx', '/new.mdx'),
      redirects: [{ source: '/docs/old', destination: '/docs/missing' }]
    })

    assert.deepEqual(
      checkRedirects({ base, head })
        .map(({ rule }) => rule)
        .sort(),
      ['redirect-destination', 'removed-url']
    )
  })
})

describe('checkRedirects: manifest integrity', () => {
  const outcome = (violations) =>
    violations.map(
      ({ rule, severity, introduced }) =>
        `${rule} ${severity}${introduced ? '' : ' (base)'}`
    )

  it('missing-file: fails a manifest path with no file, at its line', () => {
    const base = revision({ routes: [page('/foo.mdx')] })
    const head = revision(
      { routes: [page('/foo.mdx'), page('/new.mdx')] },
      { files: ['foo.mdx'] }
    )

    const violations = checkRedirects({ base, head })

    assert.deepEqual(outcome(violations), ['missing-file error'])
    assert.match(violations[0].message, /\/new\.mdx/)
    assert.equal(violations[0].line, lineOf(head, '"path": "/new.mdx"'))
  })

  it('missing-file: warns about a file that is already missing on the base', () => {
    const manifest = { routes: [page('/foo.mdx'), page('/gone.mdx')] }

    const violations = checkRedirects({
      base: revision(manifest, { files: ['foo.mdx'] }),
      head: revision(manifest, { files: ['foo.mdx'] })
    })

    assert.deepEqual(outcome(violations), ['missing-file warning (base)'])
  })

  it('missing-file: fails a path that does not start with / and end in .mdx', () => {
    const base = revision({ routes: [page('/foo.mdx')] })
    const head = revision({ routes: [page('/foo.mdx'), page('foo/bar.mdx')] })

    const violations = checkRedirects({ base, head })

    assert.deepEqual(outcome(violations), ['missing-file error'])
    assert.match(
      violations[0].message,
      /foo\/bar\.mdx.*must start with \/ and end in \.mdx/
    )
    assert.equal(violations[0].line, lineOf(head, '"path": "foo/bar.mdx"'))
  })

  it('missing-file: runs every other rule when the base has a path the site cannot serve', () => {
    const blog = page('https://smallstep.com/blog')
    const base = revision({
      routes: [page('/foo.mdx'), page('/bar.mdx'), blog]
    })
    const head = revision({ routes: [page('/bar.mdx'), blog] })

    assert.deepEqual(outcome(checkRedirects({ base, head })).sort(), [
      'missing-file warning (base)',
      'removed-url error'
    ])
  })

  it('does not count a path the site cannot serve as a page', () => {
    const base = revision({ routes: [page('/foo.mdx'), page('/foo.md')] })
    const head = revision({ routes: [page('/foo.mdx')] })

    assert.deepEqual(checkRedirects({ base, head }), [])
  })

  it('duplicate-url: fails two manifest paths with the same URL, at the second one', () => {
    const base = revision({ routes: [page('/foo.mdx')] })
    const head = revision({
      routes: [page('/foo.mdx'), page('/foo/README.mdx')]
    })

    const violations = checkRedirects({ base, head })

    assert.deepEqual(outcome(violations), ['duplicate-url error'])
    assert.match(violations[0].message, /\/foo\.mdx.*\/foo\/README\.mdx/)
    assert.match(violations[0].message, /\/docs\/foo\b/)
    assert.equal(violations[0].line, lineOf(head, '"path": "/foo/README.mdx"'))
  })

  it('duplicate-url: says when one path is listed more than once', () => {
    const base = revision({ routes: [page('/foo.mdx')] })
    const head = revision({ routes: [page('/foo.mdx'), page('/foo.mdx')] })

    const violations = checkRedirects({ base, head })

    assert.deepEqual(outcome(violations), ['duplicate-url error'])
    assert.equal(
      violations[0].message,
      'manifest.json lists /foo.mdx more than once. Keep one.'
    )
  })
})

describe('checkRedirects: links', () => {
  const reference = page('/step-cli/reference/README.mdx')
  const before = {
    routes: [page('/README.mdx'), page('/old.mdx'), page('/new.mdx'), reference]
  }
  const after = {
    routes: [page('/README.mdx'), page('/new.mdx'), reference],
    redirects: [{ source: '/docs/old', destination: '/docs/new' }]
  }
  const outcome = (violations) =>
    violations.map(
      ({ rule, severity, introduced, file, line }) =>
        `${rule} ${severity}${introduced ? '' : ' (base)'} ${file}:${line}`
    )

  it('link-to-removed-page: fails a link to a page the change removes, even with a redirect', () => {
    const mdx = { 'new.mdx': '# New\n\nIt replaces [the old page](old.mdx).\n' }

    const violations = checkRedirects({
      base: revision(before, { mdx }),
      head: revision(after, { mdx })
    })

    assert.deepEqual(outcome(violations), [
      'link-to-removed-page error new.mdx:3'
    ])
    assert.match(violations[0].message, /\/docs\/old/)
  })

  it('link-to-removed-page: fails a link that only the head adds', () => {
    const violations = checkRedirects({
      base: revision(before, { mdx: { 'new.mdx': '# New\n' } }),
      head: revision(after, { mdx: { 'new.mdx': '# New\n[old](/docs/old)\n' } })
    })

    assert.deepEqual(outcome(violations), [
      'link-to-removed-page error new.mdx:2'
    ])
  })

  it('link-to-removed-page: passes a link that the head points at the new page', () => {
    const violations = checkRedirects({
      base: revision(before, { mdx: { 'new.mdx': '[old](/docs/old)\n' } }),
      head: revision(after, { mdx: { 'new.mdx': '[new](/docs/new)\n' } })
    })

    assert.deepEqual(outcome(violations), [])
  })

  it('link-to-removed-page: only warns when a generated reference page has the link', () => {
    const mdx = { 'step-cli/reference/README.mdx': 'See [old](/docs/old).\n' }

    const violations = checkRedirects({
      base: revision(before, { mdx }),
      head: revision(after, { mdx })
    })

    assert.deepEqual(outcome(violations), [
      'link-to-removed-page warning step-cli/reference/README.mdx:1'
    ])
  })

  it('link-to-non-page: warns about a new link to a URL that is not a page', () => {
    const violations = checkRedirects({
      base: revision(before, { mdx: { 'new.mdx': '# New\n' } }),
      head: revision(before, {
        mdx: { 'new.mdx': '# New\n[gone](/docs/gone)\n' }
      })
    })

    assert.deepEqual(outcome(violations), [
      'link-to-non-page warning new.mdx:2'
    ])
    assert.match(
      violations[0].message,
      /It may still work through a redirect on smallstep\.com; link to the page itself\.$/
    )
  })

  it('link-to-non-page: reports a link to a non-page that is already on the base as existing', () => {
    const mdx = { 'new.mdx': '[gone](/docs/gone)\n' }

    const violations = checkRedirects({
      base: revision(before, { mdx }),
      head: revision(before, { mdx })
    })

    assert.deepEqual(outcome(violations), [
      'link-to-non-page warning (base) new.mdx:1'
    ])
  })

  it('passes links to pages', () => {
    const mdx = {
      'new.mdx': '[home](/docs) and [new](https://smallstep.com/docs/new/)\n'
    }

    assert.deepEqual(
      checkRedirects({
        base: revision(before, { mdx }),
        head: revision(before, { mdx })
      }),
      []
    )
  })
})

describe('rule titles', () => {
  const ids = [
    'unreadable-manifest',
    'unreadable-base-manifest',
    'removed-url',
    'redirect-entry',
    'redirect-source',
    'redirect-destination',
    'source-is-page',
    'duplicate-source',
    'missing-file',
    'duplicate-url',
    'link-to-removed-page',
    'link-to-non-page'
  ]
  const home = page('/README.mdx')

  // An unreadable head manifest is always the only finding, and an unreadable
  // base skips two rules, so seeing every rule takes three comparisons.
  const everyRule = () => [
    ...checkRedirects({
      base: revision({ routes: [home] }),
      head: revision('{')
    }),
    ...checkRedirects({
      base: revision('{'),
      head: revision({ routes: [home] })
    }),
    ...checkRedirects({
      base: revision({ routes: [home, page('/new.mdx'), page('/gone.mdx')] }),
      head: revision(
        {
          routes: [
            home,
            page('/new.mdx'),
            page('/no-file.mdx'),
            page('/twin.mdx'),
            page('/twin/README.mdx')
          ],
          redirects: [
            { source: '/docs/x' },
            { source: '/docs/bad/', destination: '/docs' },
            { source: '/docs/old', destination: '/docs/missing' },
            { source: '/docs/new', destination: '/docs' },
            { source: '/docs/dup', destination: '/docs' },
            { source: '/docs/dup', destination: '/docs' }
          ]
        },
        {
          files: ['README.mdx', 'new.mdx', 'twin.mdx', 'twin/README.mdx'],
          mdx: { 'new.mdx': '[gone](/docs/gone)\n[nowhere](/docs/nowhere)\n' }
        }
      )
    })
  ]

  it('gives every rule a title of its own', () => {
    const violations = everyRule()
    const titles = new Map(violations.map(({ rule, title }) => [rule, title]))

    assert.deepEqual([...titles.keys()].sort(), [...ids].sort())
    for (const { rule, title } of violations) {
      assert.ok(
        typeof title === 'string' && title.length > 0,
        `${rule} has no title`
      )
    }
    assert.equal(new Set(titles.values()).size, ids.length)
  })
})

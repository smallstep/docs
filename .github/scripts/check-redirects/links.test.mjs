import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { performance } from 'node:perf_hooks'

import { docsLinks } from './links.mjs'

const links = (file, text) =>
  docsLinks(file, text).map(({ line, url }) => `${line} ${url}`)

describe('docsLinks', () => {
  it('reads an inline link to a docs URL', () => {
    assert.deepEqual(
      links(
        'ssh/README.mdx',
        'See [step-ca](https://smallstep.com/docs/step-ca/).'
      ),
      ['1 /docs/step-ca']
    )
  })

  it('reads a /docs path and drops its fragment and query', () => {
    assert.deepEqual(
      links('ssh/README.mdx', 'See [hosts](/docs/ssh/hosts?os=linux#keys).'),
      ['1 /docs/ssh/hosts']
    )
  })

  it('removes dot segments from a docs URL, as the browser does', () => {
    const text = [
      'https://smallstep.com/docs/step-ca/../ssh',
      '[hosts](/docs/ssh/./hosts/..#keys)'
    ].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), ['1 /docs/ssh', '2 /docs/ssh'])
  })

  it('reads a non-ASCII path as the decoded path the router matches', () => {
    const text = ['[café](café.mdx)', '<a href="café">café</a>'].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), [
      '1 /docs/ssh/café',
      '2 /docs/ssh/café'
    ])
  })

  it("resolves a relative link against the file's directory, as the site does", () => {
    const text = [
      '[templates](templates.mdx#syntax)',
      '[guide](../tutorials/acme.mdx)',
      '[CLI](../step-cli/README.mdx)',
      '[this section](README.mdx)'
    ].join('\n')

    assert.deepEqual(links('step-ca/provisioners.mdx', text), [
      '1 /docs/step-ca/templates',
      '2 /docs/tutorials/acme',
      '3 /docs/step-cli',
      '4 /docs/step-ca'
    ])
  })

  it('resolves a relative link from a README against its own directory', () => {
    assert.deepEqual(
      links('step-cli/reference/ca/README.mdx', 'See [email](email/).'),
      ['1 /docs/step-cli/reference/ca/email']
    )
  })

  it('resolves a JSX href as a browser does, from the page URL', () => {
    const wired = links(
      'tutorials/protect-wired-networks.mdx',
      'Set up <a href="./protect-wireless-networks.mdx">wireless</a>.'
    )
    const ssh = links(
      'ssh/README.mdx',
      `<a href="../step-ca">step-ca</a> and <Link href='/docs/mtls/'>mTLS</Link>`
    )

    assert.deepEqual(wired, [
      '1 /docs/tutorials/protect-wired-networks/protect-wireless-networks.mdx'
    ])
    assert.deepEqual(ssh, ['1 /docs/step-ca', '1 /docs/mtls'])
  })

  it('skips a JSX href that is not a URL or leads to another host', () => {
    const text = [
      String.raw`<a href="\\[x">x</a>`,
      String.raw`<a href="\\example.com/docs/x">y</a>`,
      '<a href="/docs/ssh">ssh</a>'
    ].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), ['3 /docs/ssh'])
  })

  it('reads reference definitions but not footnotes', () => {
    const text = [
      '[ca]: https://smallstep.com/docs/step-ca',
      '[^1]: https://smallstep.com/docs/gone'
    ].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), ['1 /docs/step-ca'])
  })

  it('reads autolinks and bare URLs without trailing punctuation', () => {
    const text = [
      'See <https://smallstep.com/docs/ssh>.',
      'Templates: https://smallstep.com/docs/step-ca/templates/index.html#syntax.'
    ].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), [
      '1 /docs/ssh',
      '2 /docs/step-ca/templates'
    ])
  })

  it('trims the punctuation that ends a sentence from a bare URL', () => {
    const text =
      'See https://smallstep.com/docs/ssh. Or https://smallstep.com/docs/step-ca, then https://smallstep.com/docs/mtls!'

    assert.deepEqual(links('ssh/README.mdx', text), [
      '1 /docs/ssh',
      '1 /docs/step-ca',
      '1 /docs/mtls'
    ])
  })

  it('skips images, code, other schemes and hosts, anchors and assets', () => {
    const text = [
      '![diagram](https://smallstep.com/docs/step-ca)',
      '```bash',
      'curl https://smallstep.com/docs/inside-a-fence',
      '```',
      'Run `open https://smallstep.com/docs/inline-code` now.',
      'Run ``a ` tick https://smallstep.com/docs/double-ticks`` too.',
      '[mail](mailto:support@smallstep.com)',
      '[other](https://example.com/docs/step-ca)',
      '[plain http](http://smallstep.com/docs/old)',
      '[upper scheme](HTTPS://smallstep.com/docs/step-ca)',
      '[anchor](#install)',
      '<a href="chrome://settings">settings</a>',
      '[sheet](https://smallstep.com/docs/sheet.pdf)',
      '[logo](../graphics/logo.png)'
    ].join('\n')

    assert.deepEqual(links('step-ca/README.mdx', text), [])
  })

  it('reads an href to smallstep.com as a browser does, whatever the case or port', () => {
    const text = [
      '<a href="HTTPS://smallstep.com/docs/step-ca/templates">scheme</a>',
      '<a href="https://SMALLSTEP.com/docs/step-ca/templates">host</a>',
      '<a href="https://smallstep.com:443/docs/step-ca/templates">port</a>',
      '<a href="http://smallstep.com/docs/old">plain http</a>'
    ].join('\n')

    assert.deepEqual(links('step-ca/README.mdx', text), [
      '1 /docs/step-ca/templates',
      '2 /docs/step-ca/templates',
      '3 /docs/step-ca/templates'
    ])
  })

  it('skips a fence indented inside a list item', () => {
    const text = [
      '1. Fetch it:',
      '    ```',
      '    curl https://smallstep.com/docs/inside-a-fence',
      '    ```',
      '2. Read [the guide](https://smallstep.com/docs/step-ca).'
    ].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), ['5 /docs/step-ca'])
  })

  it('keeps a fence open past a shorter fence', () => {
    const text = [
      '````md',
      '```',
      'curl https://smallstep.com/docs/inside-a-fence',
      '```',
      '````',
      'Read [the guide](https://smallstep.com/docs/step-ca).'
    ].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), ['6 /docs/step-ca'])
  })

  it('closes a fence only with the same character and no info string', () => {
    const text = [
      '```',
      '~~~',
      'curl https://smallstep.com/docs/after-tildes',
      '```js',
      'curl https://smallstep.com/docs/after-an-info-string',
      '```',
      '~~~ a`b',
      'curl https://smallstep.com/docs/in-a-tilde-fence',
      '```',
      '~~~~',
      'Read [the guide](https://smallstep.com/docs/step-ca).'
    ].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), ['11 /docs/step-ca'])
  })

  it('opens no fence on a backtick line whose info string has a backtick', () => {
    const text = [
      '```js` https://smallstep.com/docs/ssh',
      'Read [the guide](https://smallstep.com/docs/step-ca).'
    ].join('\n')

    assert.deepEqual(links('ssh/README.mdx', text), [
      '1 /docs/ssh',
      '2 /docs/step-ca'
    ])
  })

  it('skips a fence in a file with CRLF line endings', () => {
    const text = [
      '```bash',
      'curl https://smallstep.com/docs/inside-a-fence',
      '```',
      'Read [the guide](https://smallstep.com/docs/step-ca).'
    ].join('\r\n')

    assert.deepEqual(links('ssh/README.mdx', text), ['4 /docs/step-ca'])
  })

  it('reads each link once when the text repeats the URL', () => {
    assert.deepEqual(
      links(
        'ssh/README.mdx',
        '[https://smallstep.com/docs/ssh](https://smallstep.com/docs/ssh)'
      ),
      ['1 /docs/ssh']
    )
  })

  // What smallstep.com's remark-relative-links.js renders for each target,
  // with rootPath set to the file's manifest path, and the path the browser
  // then requests from the page URL. The first targets come from its
  // remark-relative-links.test.js.
  const rendered = [
    ['design-document.mdx', './file.mdx', '/docs/file/', '/docs/file/'],
    ['design-document.mdx', './provisioners.mdx#cloud-provisioners', '/docs/provisioners/#cloud-provisioners', '/docs/provisioners/'],
    ['design-document.mdx', '../README.md', '/', '/'],
    ['design-document.mdx', '../../parent/child.mdx', '/docs/parent/child/', '/docs/parent/child/'],
    ['step-ca/provisioners.mdx', './file.mdx', '/docs/step-ca/file/', '/docs/step-ca/file/'],
    ['step-ca/provisioners.mdx', './provisioners.mdx#cloud-provisioners', '/docs/step-ca/provisioners/#cloud-provisioners', '/docs/step-ca/provisioners/'],
    ['step-ca/provisioners.mdx', '../README.md', '/docs/', '/docs/'],
    ['step-ca/provisioners.mdx', '../../parent/child.mdx', '/parent/child/', '/parent/child/'],
    ['step-ca/README.mdx', './file.mdx', '/docs/step-ca/file/', '/docs/step-ca/file/'],
    ['step-ca/README.mdx', './provisioners.mdx#cloud-provisioners', '/docs/step-ca/provisioners/#cloud-provisioners', '/docs/step-ca/provisioners/'],
    ['step-ca/README.mdx', '../README.md', '/docs/', '/docs/'],
    ['step-ca/README.mdx', '../../parent/child.mdx', '/parent/child/', '/parent/child/'],
    ['step-cli/reference/ca/README.mdx', './file.mdx', '/docs/step-cli/reference/ca/file/', '/docs/step-cli/reference/ca/file/'],
    ['step-cli/reference/ca/README.mdx', './provisioners.mdx#cloud-provisioners', '/docs/step-cli/reference/ca/provisioners/#cloud-provisioners', '/docs/step-cli/reference/ca/provisioners/'],
    ['step-cli/reference/ca/README.mdx', '../README.md', '/docs/step-cli/reference/', '/docs/step-cli/reference/'],
    ['step-cli/reference/ca/README.mdx', '../../parent/child.mdx', '/docs/step-cli/parent/child/', '/docs/step-cli/parent/child/'],
    ['step-ca/provisioners.mdx', '../../../parent/child.mdx', '/docs/parent/child/', '/docs/parent/child/'],
    ['step-cli/reference/ca/README.mdx', '../../../../step-ca.mdx', '/step-ca/', '/step-ca/'],
    ['step-cli/reference/ca/README.mdx', '../../../../../step-ca.mdx', '/docs/step-ca/', '/docs/step-ca/'],
    ['step-ca/provisioners.mdx', 'templates.md#syntax', '/docs/step-ca/templates/#syntax', '/docs/step-ca/templates/'],
    ['step-ca/provisioners.mdx', '/docs/step-ca/README.mdx', '/docs/step-ca/', '/docs/step-ca/'],
    ['step-ca/provisioners.mdx', '/step-ca/templates.mdx', '/step-ca/templates/', '/step-ca/templates/'],
    ['step-ca/provisioners.mdx', '../README.mdx#x', '/docs/step-ca/../#x', '/docs/'],
    ['step-ca/provisioners.mdx', '../step-cli/README.mdx?os=linux#x', '/docs/step-cli?os=linux/#x', '/docs/step-cli'],
    ['step-ca/provisioners.mdx', 'http-challenge.mdx', 'http-challenge.mdx', '/docs/step-ca/provisioners/http-challenge.mdx'],
    ['step-ca/README.mdx', 'http-challenge.mdx#setup', 'http-challenge.mdx#setup', '/docs/step-ca/http-challenge.mdx'],
    ['step-cli/reference/ca/README.mdx', 'https-only.md', 'https-only.md', '/docs/step-cli/reference/ca/https-only.md'],
    ['step-ca/provisioners.mdx', 'http/README.mdx', 'http/README.mdx', '/docs/step-ca/provisioners/http/README.mdx'],
    ['step-ca/provisioners.mdx', './http-challenge.mdx', '/docs/step-ca/http-challenge/', '/docs/step-ca/http-challenge/'],
    ['step-ca/provisioners.mdx', 'index.html', '/docs/step-ca/index.html/', '/docs/step-ca/index.html/'],
    ['step-ca/README.mdx', 'templates/index.html#syntax', '/docs/step-ca/templates/index.html/#syntax', '/docs/step-ca/templates/index.html/'],
    ['step-ca/provisioners.mdx', 'https://SMALLSTEP.com/docs/step-ca/templates', 'https://SMALLSTEP.com/docs/step-ca/templates', '/docs/step-ca/templates'],
    ['step-ca/provisioners.mdx', 'https://smallstep.com:443/docs/step-ca/templates', 'https://smallstep.com:443/docs/step-ca/templates', '/docs/step-ca/templates'],
    ['step-ca/provisioners.mdx', 'http://smallstep.com/docs/step-ca/templates', 'http://smallstep.com/docs/step-ca/templates', 'http://smallstep.com/docs/step-ca/templates'],
  ]

  for (const [file, target, href, requested] of rendered) {
    it(`resolves ${target} in ${file} to where the site's ${href} leads`, () => {
      // smallstep.com redirects /:path*/index.html to /:path*/.
      const url = requested.replace(/\/$/, '').replace(/\/index\.html$/, '')

      assert.deepEqual(
        docsLinks(file, `[link](${target})`).map((link) => link.url),
        url === '/docs' || url.startsWith('/docs/') ? [url] : []
      )
    })
  }

  it('stays fast on hostile input', () => {
    const hostile = [
      '['.repeat(100_000),
      '[a]('.repeat(25_000),
      '](x'.repeat(30_000),
      '` a'.repeat(30_000),
      'https://smallstep.com/docs/' + 'a'.repeat(100_000),
      'https://smallstep.com/docs/' + '.'.repeat(100_000) + '/',
      '<a href="' + 'b'.repeat(100_000),
      '[x]: ' + 'c'.repeat(100_000)
    ].join('\n')

    const start = performance.now()
    docsLinks('ssh/README.mdx', hostile)

    assert.ok(performance.now() - start < 1000)
  })
})

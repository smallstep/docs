import { posix } from 'node:path'

const SITE = 'https://smallstep.com'

const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/
const DEFINITION = /^ {0,3}\[([^\]]{1,500})\]:[ \t]*<?([^\s<>]{1,2000})/
const INLINE =
  /(!?)\[[^\]]{0,500}\]\([ \t]{0,10}<?([^\s()<>]{1,2000})>?(?:[ \t]{1,10}(?:"[^"]{0,500}"|'[^']{0,500}'))?[ \t]{0,10}\)/g
const HREF = /\bhref[ \t]{0,5}=[ \t]{0,5}(?:"([^"]{1,2000})"|'([^']{1,2000})')/g
const BARE = /https:\/\/smallstep\.com\/docs(?![\w-])[^\s<>"'`()[\]{}]{0,2000}/g

/**
 * The URL smallstep.com serves a manifest path at, as its convertPathToSlug
 * maps it.
 *
 * @param {string} path - A manifest path such as /step-ca/README.mdx
 * @returns {string} A URL without a trailing slash
 *
 * @example
 * pageUrl('/step-ca/README.mdx') // => '/docs/step-ca'
 */
export function pageUrl(path) {
  const segments = path
    .replace(/\.mdx$/, '')
    .replace(/^\//, '')
    .split('/')
    .filter((segment) => segment !== 'README')
  return ['/docs', ...segments].join('/')
}

/**
 * The docs URLs an .mdx file links to, each with its line, resolved the way
 * smallstep.com renders the link.
 *
 * @param {string} file - Path from the repo root, such as step-ca/README.mdx
 * @param {string} text - The file's contents
 * @returns {{ url: string, line: number }[]} URLs without a trailing slash
 *
 * @example
 * docsLinks('step-ca/provisioners.mdx', 'See [templates](templates.mdx).')
 * // => [{ url: '/docs/step-ca/templates', line: 1 }]
 */
export function docsLinks(file, text) {
  const links = []
  let fence = null
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const marker = line.match(FENCE)
    if (fence) {
      if (isClosingFence(marker, fence)) fence = null
      continue
    }
    // A backtick fence's info string can't hold a backtick; ```a``` is code.
    if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
      fence = marker[1]
      continue
    }
    for (const { target, kind } of targets(withoutCodeSpans(line))) {
      const url = docsUrl(file, target, kind)
      if (url) links.push({ url, line: index + 1 })
    }
  }
  return links
}

const isClosingFence = (marker, fence) =>
  marker !== null &&
  marker[1][0] === fence[0] &&
  marker[1].length >= fence.length &&
  marker[2].trim() === ''

// A run of backticks opens a code span that the next run of the same length
// closes. A run with no partner is literal.
function withoutCodeSpans(line) {
  const runs = [...line.matchAll(/`+/g)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length
  }))
  const partner = []
  const nextOfLength = new Map()
  for (let i = runs.length - 1; i >= 0; i--) {
    const length = runs[i].end - runs[i].start
    partner[i] = nextOfLength.get(length)
    nextOfLength.set(length, i)
  }

  let result = ''
  let copied = 0
  for (let i = 0; i < runs.length; i++) {
    const close = partner[i]
    if (close === undefined) continue
    result +=
      line.slice(copied, runs[i].start) +
      ' '.repeat(runs[close].end - runs[i].start)
    copied = runs[close].end
    i = close
  }
  return result + line.slice(copied)
}

function targets(line) {
  const definition = line.match(DEFINITION)
  if (definition) {
    return definition[1].startsWith('^')
      ? []
      : [{ target: definition[2], kind: 'markdown' }]
  }

  const found = []
  const rest = line
    .replace(INLINE, (match, image, target) => {
      if (!image) found.push({ target, kind: 'markdown' })
      return ' '.repeat(match.length)
    })
    .replace(HREF, (match, double, single) => {
      found.push({ target: double ?? single, kind: 'jsx' })
      return ' '.repeat(match.length)
    })
  for (const [url] of rest.matchAll(BARE)) {
    found.push({ target: url.replace(/[.,;:!?]+$/, ''), kind: 'absolute' })
  }
  return found
}

function docsUrl(file, target, kind) {
  if (target.startsWith('#') || target.startsWith('//')) return null
  // The site rewrites a Markdown target with another scheme, such as
  // chrome://policy or HTTPS://, into a /docs path. The check skips it.
  if (
    kind === 'markdown' &&
    /^[a-z][a-z\d+.-]*:/i.test(target) &&
    !target.startsWith('http')
  )
    return null

  // The site rewrites only Markdown links. The browser resolves every href
  // from the page URL.
  const href = kind === 'markdown' ? renderedMarkdownUrl(file, target) : target
  const page = `${SITE}${pageUrl(`/${file}`)}/`
  if (!URL.canParse(href, page)) return null
  const resolved = new URL(href, page)
  if (resolved.origin !== SITE) return null

  // The router matches the decoded path. It also serves a README page at
  // <directory>/README, and smallstep.com redirects /:path*/index.html to
  // /:path*/.
  const url = decodePath(resolved.pathname)
    .replace(/\/+$/, '')
    .replace(/\/(?:index\.html|README)$/, '')
  if (isAsset(url)) return null
  return url === '/docs' || url.startsWith('/docs/') ? url : null
}

// A malformed escape such as %zz stays as written, so it matches no page.
function decodePath(path) {
  try {
    return decodeURI(path)
  } catch {
    return path
  }
}

function isAsset(path) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return (
    dot > 0 &&
    !['mdx', 'md', 'html'].includes(name.slice(dot + 1).toLowerCase())
  )
}

// How smallstep.com's remark-relative-links.js rewrites a Markdown link, quirks
// included, so the check sees the URL the site renders.
function renderedMarkdownUrl(file, target) {
  // The site leaves alone any target that starts with http, even a relative
  // one such as http-challenge.mdx.
  if (target.startsWith('http')) return target
  let rootPath = `/${file}`
  let url = target
  if (!url.startsWith('#'))
    rootPath = rootPath.split('/').slice(0, -1).join('/')
  for (const extension of ['.mdx', '.md']) {
    rootPath = rootPath.replace(extension, '')
    url = url.replace(extension, '')
  }
  if (!rootPath.startsWith('/docs')) rootPath = `/docs${rootPath}`
  rootPath = rootPath.replace('/README', '')
  url = url.replace('/README', '')

  const depth = (target.match(/\.\.\//g) ?? []).length
  const skipPrefix = depth > 0 && rootPath.split('/').slice(1).length === depth
  const resolved = posix.resolve(rootPath, url)
  return !skipPrefix && !resolved.startsWith('/docs') && !target.startsWith('/')
    ? `/docs${resolved}`
    : resolved
}

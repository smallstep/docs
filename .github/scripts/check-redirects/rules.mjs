/**
 * @typedef {object} Revision
 * @property {string | null} manifestText - manifest.json, or null when it is missing
 * @property {Set<string>} paths - every file at the revision, relative to the repo root
 * @property {Map<string, string>} mdx - the text of every .mdx file, by path
 *
 * @typedef {object} Violation
 * @property {string} rule - R1 to R9b, or manifest
 * @property {string} key - the rule and what it is about, compared between head and base
 * @property {'error' | 'warning'} severity
 * @property {boolean} introduced - false when the problem is already on the base
 * @property {string} file - where to annotate it
 * @property {number} [line]
 * @property {string} message - what is wrong and how to fix it
 */

const REFERENCE_PREFIX = '/docs/step-cli/reference/'

/**
 * Compares a PR's head with its base.
 *
 * @param {{ base: Revision, head: Revision }} revisions
 * @returns {Violation[]}
 */
export function checkRedirects({ base, head }) {
  const headRead = readManifest(head.manifestText)
  if (headRead.problem) {
    return [
      {
        rule: 'manifest',
        key: 'manifest',
        severity: 'error',
        introduced: true,
        file: 'manifest.json',
        line: headRead.line,
        message: `${headRead.problem}. No other rule runs until manifest.json can be read.`
      }
    ]
  }

  const baseRead = readManifest(base.manifestText)
  if (baseRead.problem) {
    return [
      {
        rule: 'manifest',
        key: 'base manifest',
        severity: 'warning',
        introduced: false,
        file: 'manifest.json',
        message: `The base manifest.json is unreadable (${baseRead.problem}), so R1 and R9 were skipped and every other finding is a warning.`
      }
    ]
  }

  return removedUrls(baseRead.manifest, headRead.manifest)
}

/**
 * Parses manifest.json and checks the shape smallstep.com reads.
 *
 * @param {string | null} text - manifest.json, or null when it is missing
 * @returns {{ manifest: object, problem?: undefined } | { problem: string, line?: number }}
 */
export function readManifest(text) {
  if (text === null) return { problem: 'manifest.json is missing' }

  let manifest
  try {
    manifest = JSON.parse(text)
  } catch (err) {
    return {
      problem: `manifest.json isn't valid JSON: ${err.message}`,
      line: syntaxErrorLine(err, text)
    }
  }

  const problem = shapeProblem(manifest)
  return problem ? { problem } : { manifest }
}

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

function removedUrls(baseManifest, headManifest) {
  const working = workingUrls(headManifest)
  return [...workingUrls(baseManifest)]
    .filter((url) => !working.has(url) && !url.startsWith(REFERENCE_PREFIX))
    .map((url) => ({
      rule: 'R1',
      key: `R1 ${url}`,
      severity: 'error',
      introduced: true,
      file: 'manifest.json',
      message: `${url} works before this change but not after it. Add a redirect to "redirects" in manifest.json: { "source": "${url}", "destination": "/docs/…" }`
    }))
}

function workingUrls(manifest) {
  return new Set(pageUrls(manifest.routes).keys())
}

function pageUrls(routes, urls = new Map()) {
  for (const route of routes) {
    if (route.path) {
      const url = pageUrl(route.path)
      urls.set(url, [...(urls.get(url) ?? []), route.path])
    }
    if (route.routes) pageUrls(route.routes, urls)
  }
  return urls
}

// smallstep.com walks routes without checking them, so a manifest in any other
// shape takes down every docs page.
function shapeProblem(manifest) {
  if (!isObject(manifest)) {
    return 'the top level of manifest.json must be an object'
  }
  if (!Array.isArray(manifest.routes)) return '`routes` must be an array'
  return routesProblem(manifest.routes, 'routes')
}

function routesProblem(routes, location) {
  for (const [index, route] of routes.entries()) {
    const at = `${location}[${index}]`
    if (!isObject(route)) return `${at} must be an object`
    if ('path' in route && !isPagePath(route.path)) {
      return `${at}.path must be a string that starts with / and ends in .mdx`
    }
    if ('routes' in route) {
      if (!Array.isArray(route.routes)) return `${at}.routes must be an array`
      const problem = routesProblem(route.routes, `${at}.routes`)
      if (problem) return problem
    }
  }
  return null
}

const isObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// The site finds a page by comparing /<slug>.mdx with each path.
const isPagePath = (path) =>
  typeof path === 'string' && path.startsWith('/') && path.endsWith('.mdx')

// V8 names the line in newer releases and only the offset in older ones.
function syntaxErrorLine(err, text) {
  const line = err.message.match(/\(line (\d+) column \d+\)/)
  if (line) return Number(line[1])
  const position = err.message.match(/at position (\d+)/)
  if (position) return text.slice(0, Number(position[1])).split('\n').length
  return undefined
}

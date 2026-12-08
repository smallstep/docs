import { docsLinks, pageUrl } from './links.mjs'

export { pageUrl }

/**
 * @typedef {object} Revision
 * @property {string | null} manifestText - manifest.json, or null when it is missing
 * @property {Set<string>} paths - every file at the revision, relative to the repo root
 * @property {Map<string, string>} mdx - the text of every .mdx file, by path
 *
 * @typedef {object} Violation
 * @property {string} rule - the rule's id, such as removed-url
 * @property {string} title - the rule's title, such as "Docs URL stops working"
 * @property {string} key - the rule's id and what it is about, compared between head and base
 * @property {'error' | 'warning'} severity
 * @property {boolean} introduced - false when the problem is already on the base
 * @property {string} file - where to annotate it
 * @property {number} [line]
 * @property {string} message - what is wrong and how to fix it
 */

const REFERENCE_ROOT = '/docs/step-cli/reference'

// Rules that only warn, even about a problem the change introduces.
const WARNING_RULES = new Set(['link-to-non-page'])

const TITLES = Object.freeze({
  'unreadable-manifest': "manifest.json can't be read",
  'unreadable-base-manifest': "The base branch's manifest.json can't be read",
  'removed-url': 'Docs URL stops working',
  'redirect-entry': 'Malformed redirects list or entry',
  'redirect-source': 'Invalid redirect source',
  'redirect-destination': 'Invalid redirect destination',
  'source-is-page': 'Redirect source is also a page',
  'duplicate-source': 'Duplicate redirect source',
  'missing-file': 'Manifest path has no file',
  'duplicate-url': 'Manifest paths share a URL',
  'link-to-removed-page': 'Link to a page this change removes',
  'link-to-non-page': "Link to a URL that isn't a docs page"
})

// smallstep.com matches a source exactly against /docs/<slug>, so a source is
// /docs plus at least one segment. Segments and fragments use only unreserved
// URL characters, so the site never encodes or resolves them. A destination
// may be /docs itself and may end in a fragment.
const SOURCE = /^\/docs(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9._~-]+)+$/
const DESTINATION =
  /^\/docs(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._~-]+)*(?:#[A-Za-z0-9._~-]+)?$/
const ALLOWED = '"A-Z", "a-z", "0-9", ".", "_", "~" and "-"'

/**
 * Compares a PR's head with its base.
 *
 * @param {{ base: Revision, head: Revision }} revisions
 * @returns {Violation[]}
 */
export function checkRedirects(revisions) {
  return compare(revisions).map((violation) => ({
    ...violation,
    title: TITLES[violation.rule]
  }))
}

function compare({ base, head }) {
  const headRead = readManifest(head.manifestText)
  if (headRead.problem) {
    return [
      {
        rule: 'unreadable-manifest',
        key: 'unreadable-manifest',
        severity: 'error',
        introduced: true,
        file: 'manifest.json',
        line: headRead.line,
        message: `${headRead.problem}. No other rule runs until manifest.json can be read.`
      }
    ]
  }
  const headSite = readSite(headRead.manifest, head)

  const baseRead = readManifest(base.manifestText)
  if (baseRead.problem) {
    return [
      {
        rule: 'unreadable-base-manifest',
        key: 'unreadable-base-manifest',
        severity: 'warning',
        introduced: false,
        file: 'manifest.json',
        message: `The base manifest.json is unreadable (${baseRead.problem}), so "${TITLES['removed-url']}" and "${TITLES['link-to-removed-page']}" were skipped and every other finding is a warning.`
      },
      ...[...headSite.findings, ...linkFindings(headSite)].map((finding) => ({
        ...finding,
        severity: 'warning',
        introduced: false
      }))
    ]
  }
  const baseSite = readSite(baseRead.manifest, base)
  const onBase = new Set(
    [...baseSite.findings, ...linkFindings(baseSite)].map(({ key }) => key)
  )
  const removedPages = new Set(
    [...baseSite.pages.keys()].filter((url) => !headSite.pages.has(url))
  )

  return [
    ...removedUrlViolations(baseSite, headSite),
    ...removedPageLinks(headSite, removedPages),
    ...[...headSite.findings, ...linkFindings(headSite, removedPages)].map(
      (finding) => {
        const introduced = !onBase.has(finding.key)
        return {
          ...finding,
          severity:
            introduced && !WARNING_RULES.has(finding.rule)
              ? 'error'
              : 'warning',
          introduced
        }
      }
    )
  ]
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
    // V8's message quotes the manifest around the error, so keep only where it is.
    const at = err.message.match(/\(line (\d+) column (\d+)\)/)
    if (!at) {
      return {
        problem:
          "manifest.json isn't valid JSON, and the parser gave no position; check the lines this change edits"
      }
    }
    return {
      problem: `manifest.json isn't valid JSON at line ${at[1]}, column ${at[2]}`,
      line: Number(at[1])
    }
  }

  const problem = shapeProblem(manifest)
  return problem ? { problem } : { manifest }
}

// What one revision serves, and the problems it has on its own. Findings get
// their severity once the head is compared with the base.
function readSite(manifest, revision) {
  const paths = routePaths(manifest.routes)
  const pages = pageUrls(paths)
  const lines = lineFinder(revision.manifestText)
  const redirects = readRedirects(manifest, pages, lines)
  return {
    pages,
    working: new Set([...pages.keys(), ...redirects.sources]),
    links: [...revision.mdx].flatMap(([file, text]) =>
      docsLinks(file, text).map((link) => ({ file, ...link }))
    ),
    findings: [
      ...redirects.findings,
      ...pageFindings(paths, pages, revision.paths, lines)
    ]
  }
}

function pageFindings(listed, pages, files, lines) {
  const findings = []
  for (const path of new Set(listed)) {
    if (isPagePath(path) && files.has(path.slice(1))) continue
    findings.push(
      manifestFinding(
        'missing-file',
        path,
        lines.path(path),
        isPagePath(path)
          ? `manifest.json lists ${path}, but the file doesn't exist.`
          : `manifest.json lists ${path}, which the site can't serve. A manifest path must start with / and end in .mdx.`
      )
    )
  }
  for (const [url, paths] of pages) {
    if (paths.length > 1) {
      findings.push(
        manifestFinding(
          'duplicate-url',
          url,
          lines.path(paths[1]),
          new Set(paths).size === 1
            ? `manifest.json lists ${paths[0]} more than once. Keep one.`
            : `Several manifest paths map to ${url}: ${paths.join(', ')}. Keep one.`
        )
      )
    }
  }
  return findings
}

// A source works only when its entry passes redirect-entry,
// redirect-source and redirect-destination.
function readRedirects(manifest, pages, lines) {
  const findings = []
  const sources = new Set()
  if (!('redirects' in manifest)) return { sources, findings }

  if (!Array.isArray(manifest.redirects)) {
    findings.push(
      manifestFinding(
        'redirect-entry',
        'redirects',
        lines.redirectsKey(),
        '`redirects` in manifest.json must be an array.'
      )
    )
    return { sources, findings }
  }

  const seen = new Set()
  const duplicated = new Set()
  for (const entry of manifest.redirects) {
    if (!isEntry(entry)) {
      const written = JSON.stringify(entry)
      findings.push(
        manifestFinding(
          'redirect-entry',
          written,
          undefined,
          `Each redirect must be an object with exactly "source" and "destination", both strings: ${written}`
        )
      )
      continue
    }

    const { source, destination } = entry
    const line = lines.source(source)
    const goodSource = isSource(source)
    let works = goodSource

    if (!goodSource) {
      findings.push(
        manifestFinding(
          'redirect-source',
          source,
          line,
          `The redirect source ${source} must be /docs/ plus at least one segment, with no trailing slash and no .mdx. Each segment may use only ${ALLOWED}, and can't be "." or "..".`
        )
      )
    }

    if (!isDestination(destination)) {
      works = false
      findings.push(
        manifestFinding(
          'redirect-destination',
          `${source} ${destination}`,
          line,
          `The redirect from ${source} goes to ${destination}, which must be /docs or a /docs/ path, optionally with a #fragment, and with no trailing slash and no .mdx. Each segment and the fragment may use only ${ALLOWED}, and a segment can't be "." or "..".`
        )
      )
    } else if (!pages.has(destination.replace(/#.*$/, ''))) {
      works = false
      findings.push(
        manifestFinding(
          'redirect-destination',
          `${source} ${destination}`,
          line,
          `The redirect from ${source} goes to ${destination}, which isn't a docs page after this change.`
        )
      )
    }

    if (!goodSource) continue
    if (pages.has(source)) {
      findings.push(
        manifestFinding(
          'source-is-page',
          source,
          line,
          `${source} is both a page and a redirect source, so the redirect hides the page. Remove the redirect or the page.`
        )
      )
    }
    if (seen.has(source)) {
      if (!duplicated.has(source)) {
        duplicated.add(source)
        findings.push(
          manifestFinding(
            'duplicate-source',
            source,
            line,
            `More than one redirect has the source ${source}. Keep one.`
          )
        )
      }
      continue
    }
    seen.add(source)
    if (works) sources.add(source)
  }
  return { sources, findings }
}

function manifestFinding(rule, subject, line, message) {
  return {
    rule,
    key: `${rule} ${subject}`,
    file: 'manifest.json',
    line,
    message
  }
}

const isEntry = (entry) =>
  isObject(entry) &&
  Object.keys(entry).length === 2 &&
  typeof entry.source === 'string' &&
  typeof entry.destination === 'string'

const isSource = (source) => SOURCE.test(source) && !source.endsWith('.mdx')

const isDestination = (destination) =>
  DESTINATION.test(destination) && !/\.mdx(?:#|$)/.test(destination)

// Annotations point at the first line that holds a value. JSON.stringify
// writes the value the way the manifest does.
function lineFinder(text) {
  const lines = text.split('\n')
  const find = (matches, from = 0) => {
    const index = lines.findIndex((line, i) => i >= from && matches(line))
    return index === -1 ? undefined : index + 1
  }
  const redirectsKey = () => find((line) => /"redirects"\s*:/.test(line))
  return {
    redirectsKey,
    path: (path) =>
      find(
        (line) => /"path"\s*:/.test(line) && line.includes(JSON.stringify(path))
      ),
    source: (source) =>
      find(
        (line) =>
          /"source"\s*:/.test(line) && line.includes(JSON.stringify(source)),
        (redirectsKey() ?? 1) - 1
      )
  }
}

// link-to-removed-page. Generated reference pages can only change in
// smallstep/cli, so a link there is a warning.
function removedPageLinks(headSite, removedPages) {
  return headSite.links
    .filter(({ url }) => removedPages.has(url))
    .map(({ file, line, url }) => {
      const generated = file.startsWith('step-cli/reference/')
      return {
        rule: 'link-to-removed-page',
        key: `link-to-removed-page ${file} ${url}`,
        severity: generated ? 'warning' : 'error',
        introduced: true,
        file,
        line,
        message: generated
          ? `${file} links to ${url}, which this change removes. The file is generated by smallstep/cli, so the link has to change there.`
          : `${file} links to ${url}, which this change removes. Point the link at the page that replaces it.`
      }
    })
}

// link-to-non-page. Links to removed pages belong to link-to-removed-page, so
// they are left out here.
function linkFindings(site, removedPages = new Set()) {
  return site.links
    .filter(({ url }) => !site.pages.has(url) && !removedPages.has(url))
    .map(({ file, line, url }) => ({
      rule: 'link-to-non-page',
      key: `link-to-non-page ${file} ${url}`,
      file,
      line,
      message: `${file} links to ${url}, which isn't a docs page. It may still work through a redirect on smallstep.com; link to the page itself.`
    }))
}

// smallstep.com sends a dead reference URL to its nearest parent page. Only
// the reference root guarantees that there is one.
function removedUrlViolations(baseSite, headSite) {
  const referenceFallback = headSite.pages.has(REFERENCE_ROOT)
  return [...baseSite.working]
    .filter(
      (url) =>
        !headSite.working.has(url) &&
        !(referenceFallback && url.startsWith(`${REFERENCE_ROOT}/`))
    )
    .map((url) => ({
      rule: 'removed-url',
      key: `removed-url ${url}`,
      severity: 'error',
      introduced: true,
      file: 'manifest.json',
      message: `${url} works before this change but not after it. Add a redirect to "redirects" in manifest.json: { "source": "${url}", "destination": "/docs/…" }. If the page has no successor, redirect to the closest related page or a parent page.`
    }))
}

const routePaths = (routes) =>
  routes.flatMap((route) => [
    ...('path' in route ? [route.path] : []),
    ...('routes' in route ? routePaths(route.routes) : [])
  ])

function pageUrls(paths) {
  const urls = new Map()
  for (const path of paths.filter(isPagePath)) {
    const url = pageUrl(path)
    urls.set(url, [...(urls.get(url) ?? []), path])
  }
  return urls
}

// The shape smallstep.com needs to walk the routes. Every other manifest
// problem is a finding, so it doesn't stop the other rules.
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
    if ('path' in route && typeof route.path !== 'string') {
      return `${at}.path must be a string`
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

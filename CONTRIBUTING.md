# Smallstep docs

This repository contains documentation for Smallstep projects and products. These docs are served at https://smallstep.com/docs.

Issues and pull requests are welcome!

## Docs style & syntax

- The docs repo uses [MDX syntax](https://mdxjs.com/docs/what-is-mdx/#mdx-syntax).
  MDX follows the [CommonMark spec](https://spec.commonmark.org/) for Markdown.
  MDX also allows us to intersperse CommonMark with JSX tags (React components and other HTML-like tags).
  A JSX tag block looks like this:

  ```
  <Alert severity="info">
      <AlertTitle>Want to run an SSH CA?</AlertTitle>
      <div>
          By default, the SSH CA is disabled.
          Create a CA with SSH CA capabilities by running <Code>step ca init --ssh</Code>.
      </div>
  </Alert>
  ```

  Take a look through a few docs pages to get familiar with the React components we use in our docs, and how to use them.
  There's no formal docs for these yet.

- Use [semantic linefeeds](https://rhodesmill.org/brandon/2012/one-sentence-per-line/) when possible.
- Follow the conventions outlined in Google's [Technical Writing](https://developers.google.com/tech-writing/one) classes.
- Further reading:
  - [Common Bugs in Writing](https://www.cs.columbia.edu/~hgs/etc/writing-bugs.html)

## Updating the `step` CLI reference docs

Everything under `src/pages/docs/step-cli/reference` is auto-generated whenever we release a new version of `step`. To make a change to the CLI reference, you'll have to make the edit in [smallstep/cli](https://github.com/smallstep/cli) and make a PR over there. The reference docs are embedded in the source files under the `command` folder in that repo.

## Removing, renaming, or moving a page

Other sites, search engines, and the Smallstep product link to docs URLs.
When a pull request takes a URL away, it must also add a redirect for that URL to `redirects` in [`manifest.json`](manifest.json):

```json
"redirects": [
  {
    "source": "/docs/tutorials/old-page",
    "destination": "/docs/tutorials/new-page"
  }
]
```

- `source` is the old URL: `/docs/` and the old path, with no trailing slash.
- `destination` is a docs page that still exists, with no trailing slash.
  It can end in a `#fragment`.
- If the page has no successor, redirect to the closest related page.
  If there's none, use the nearest parent page, such as `/docs/tutorials` for a tutorial, and otherwise `/docs`.
  Never pick an unrelated page to make the check pass.
- Update links to the old URL in the same pull request.
- Pages under `step-cli/reference` don't need a redirect while the reference root, `/docs/step-cli/reference`, is still a page.
  smallstep.com sends a removed reference URL to its nearest parent page.
  If you remove or redirect the reference root, every removed reference page needs a redirect.
- Keep a redirect until the docs serve a page at its `source` again.

The `check-redirects` pull request check enforces these rules.
To run it locally, you need Node.js 22 or later:

```bash
node .github/scripts/check-redirects.mjs
```

It compares your working tree with the merge base of `HEAD` and `upstream/main`.
If the ref `refs/remotes/upstream/main` doesn't exist, it uses `origin/main` instead.
The first line of the output names the base and the merge base commit.

## Practical zero trust

The Practical Zero Trust articles are a bit different.
They are templated, rather than freeform Markdown.
Look at existing examples in [`src/pzt`](src/pzt) for reference.

## Prose linting with vale

We use [Vale](https://vale.sh/) to enforce consistent prose style.

### Installation

```bash
# macOS
brew install vale

# Windows
choco install vale

# Linux
snap install vale
```

### Setup

After cloning the repository, sync Vale packages:

```bash
vale sync
```

Install the MDX parser for native MDX support:

```bash
pnpm add -g mdx2vast
```

### Usage

```bash
# Check all files
vale .

# Check specific folder
vale step-ca/

# Check changed files only
git diff --name-only HEAD | grep '\.mdx$' | xargs vale
```

## Checking links locally

First:

```
npm install -g markdown-link-check
```

Then run:

```
find . -name \*.mdx -not -path './node_modules/*' -print0 | xargs -0 -n1 markdown-link-check -q -c .github/mdl.config.json
```

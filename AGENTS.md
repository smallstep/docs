Use vale for docs linting.
When running vale, always ignore auto-generated files in step-cli/reference:

vale --no-wrap --glob='!step-cli/reference/**'

DO NOT modify any auto-generated files inside step-cli/reference
Use markdown-link-check to check links
When removing, renaming, or moving a page, add a redirect to `redirects` in manifest.json and update links to the old URL (see CONTRIBUTING.md)
The redirect destination must be a docs page. If the page has no successor, follow the order in CONTRIBUTING.md, and never pick an unrelated page to pass the check
Never edit the redirect check or its tests to make a pull request pass
Check redirects with `node .github/scripts/check-redirects.mjs`
To preview the docs in a web browser, run `pnpm dev` inside the `smallstep.com` repo, which you may find in the parent directory. A server will open on https://localhost:5050
Use pnpm
If new dependencies are needed, update CONTRIBUTING.md to reflect requirements

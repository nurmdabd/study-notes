# Repo rules for Claude

Public repo, served at <https://nurmdabd.github.io/study-notes/> (GitHub Pages, from `main`). Pushing to `main` publishes the site, which the user has agreed to.

**Before any change to the site (`index.html`, `admin.html`, `analysis.html`), `catalogue.json`, `apps-script/Code.gs`, the workflows or the tools, and before publishing, read [`SITE-RULES.md`](SITE-RULES.md) in full.** It holds every rule; the ones never to miss:

- **Start with `git fetch && git status`.** The workflow restarts the history when an item is unticked; if it was restarted, `git reset --hard origin/main` (only with no local work in it).
- **Share copies only** (print-locked `*_share.pdf` from academic-material); never a screen or print copy, sources, `.tex` or figures.
- **Publish only with `python3 tools/publish.py ../academic-material`**, after `python3 tools/pdfs.py pull` in academic-material when its PDFs are missing (a fresh clone, a cloud session). Never edit `items` in `catalogue.json` or `settings.json` by hand; keep item IDs stable.
- **Only ticked items' files are in this repo**; the rest are encrypted in the release `site-files` (key `~/.config/study-notes/site-key`).
- **After publishing:** run `node tests/apps-script.test.js` and tell the user which new items to tick on the admin page (new items stay hidden until ticked).
- **After changing `Code.gs`:** test it, then tell the user to paste it and redeploy (Manage deployments → New version).
- **Check a page change in a browser** (Playwright, 1280 and 390 px, light and dark) before pushing.

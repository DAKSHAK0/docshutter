# Docshutter · Docs Screenshot Drift

**Docshutter turns a changed UI screenshot into an offline review of the exact Markdown instruction it affects.**

Playwright captures a
single element from a local HTML file. The CLI compares its decoded RGBA pixels
and dimensions with the PNG embedded in the guide.

## Quickstart

Use Node.js 22+ with npm (tested with Node 24), Linux x86-64, Chromium runtime
libraries and Liberation Sans. The reference image was captured on Debian 13.
From the extracted project directory run

```sh
npm ci
npx playwright install chromium --only-shell
npm run check
npm test
```

On a minimal supported Linux machine, add `--with-deps` after `install` in the
browser command to install system libraries (requires administrator access).
The install steps need network access. The check runs locally without a server.

Expected check output after the npm header

```text
OK docs/export.md:4 2. Choose **Export CSV** to download the weekly report.
```

### One-minute demo · follow a moved instruction

**Follow one screenshot across a guide rewrite and see whether the UI changed too.**
After quickstart, compare the [previous Orders guide](examples/previous/docs/orders.md)
with the [current export guide](docs/export.md).

```sh
npm run check -- --review-from examples/previous
```

```text
CASE weekly-export — guide changed · section changed · step text changed · pixels unchanged
  Before: docs/orders.md:5 1. Select **Export CSV** for this week's orders. · Orders › Weekly downloads (line 3)
  After: docs/export.md:4 2. Choose **Export CSV** to download the weekly report. · Export a report (line 1)
```

Open the printed `step-review.md` for the before and after for each case in
current mapping order. The move alone exits 0. To see real drift too, run the button
rename below and repeat the review before restoring the label. It exits 1
and links to the visual comparison.

For your own project, pass the root of an older local checkout containing
`screenshots.json`, guides and approved PNGs. Give each mapping the same
stable `id` in both versions (ASCII letters, digits, underscore or hyphen).
This mode requires identical sets of unique IDs. Missing, duplicate or
unmatched IDs exit 2. It never guesses from filenames or order. The review
compares **previous approved pixels to current Playwright captures**.
It reads no previous site code and writes no approvals. Keep running the
normal check for current approvals. IDs remain optional for normal checks.
Step text includes numbering and Markdown formatting. Line shifts alone
do not count as wording or heading changes.

### Before and after · review a renamed button

The guide tells readers to choose **Export CSV**. In a fresh sample copy,
rename the button to **Download CSV** and leave the guide unchanged.

```sh
node -e "const fs=require('node:fs'),p='site/reports.html'; fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace('Export CSV','Download CSV'))"
npm run check
```

Expected exit code **1**. The run directory suffix and pixel count can vary.

```text
DRIFT docs/export.md:4 2. Choose **Export CSV** to download the weekly report. — 1997 pixels changed
  drift-results/run-ABC123/docs/export/before.png drift-results/run-ABC123/docs/export/after.png
  drift-results/run-ABC123/docs/export/diff.png
  drift-results/run-ABC123/docs/export/report.md
  drift-results/run-ABC123/docs/export/report.html
PR summary drift-results/run-ABC123/pr-summary.md
```

Open the printed `report.html` path in a browser. The page works offline
without scripts or a server. Select an image for the full-size PNG. Move
the entire report directory together so the relative links keep working.
The Markdown report remains available as `report.md`.

For equal-sized
captures, `diff.png` marks every changed RGBA pixel in magenta against a pale
grayscale copy of the approved image. For resized captures, the report shows
both dimensions and the originals without rescaling or generating an overlay.

### Review the pull request locally

Open the printed `pr-summary.md` in a Markdown viewer. The demo points to
`docs/export.md:4` under **Export a report** (line 1). Follow **Approved**
to see “Export CSV” and **Candidate** to see “Download CSV”. If the rename
is intentional, the proposed instruction is “Choose **Download CSV** to
download the weekly report.” Review the image and wording together.

Each run with visual drift gets one summary. It lists only changed mappings
and flags incomplete checks. Source locations refer to the checked-out
guides. Section paths use hash-prefixed Markdown headings, ignoring headings
in backtick or tilde fences. Other heading styles fall back to the nearest
recognized heading or the step line. The check cannot infer wording edits.

Keep the run directory intact when moving the summary. Its links are relative
to the downloaded files and will not resolve if pasted alone into GitHub.
The CLI makes no PR posts. A clean run leaves earlier reports in place.

### Export one offline file

With the button still renamed in the demo, run

```sh
npm run check -- --bundle
```

The command runs a fresh comparison and exits **1** for drift, as usual.
Open the path printed after `Offline bundle` (for example,
`drift-results/run-ABC123/review.html`). Copy just that file to another
directory and open it in a browser. The index jumps to each changed step.
The page embeds the original PNG bytes, any available diff and rendering
details. It needs no server, scripts or adjacent files. Review its contents
before sharing it.

The regular reports are still written. A clean or incomplete check produces
no bundle. Earlier runs are excluded. This option keeps the encoded images
in memory, so use the regular directory for large reviews. It cannot be
combined with `--init` or `--approve`.

Undo the demo with

```sh
node -e "const fs=require('node:fs'),p='site/reports.html'; fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace('Download CSV','Export CSV'))"
npm run check
```

### Workflow comparison

[Screenery’s PR comment workflow](https://www.screenery.dev/docs/pr-comments)
can build a preview comment from a pushed gallery and its base channel.
Docshutter can follow a stable ID between two local checkouts and show
the old and new Markdown steps alongside an independent pixel verdict.
The included CI workflow runs the default check and packages
its visual reports as an artifact on drift.

## Match the CI renderer

Drift reports and GitHub Actions logs show the current Chromium version,
OS and architecture, viewport, scale, locale and timezone. Compare these
with a passing CI log before approving unexpected drift. The CI image digest
is a reference from the workflow, not proof of where a PNG was captured.
The two Liberation Sans checks compare files at Debian's standard paths
against CI checksums. “Unverified” means a file or checksum was unavailable.
These checks cannot tell which font Chromium selected for a particular glyph.

For pixel-exact checks and approvals, use the pinned Linux x86-64 Node 24
Debian 13 image from the workflow. Playwright installs Liberation Sans 2.1.5
through Debian and the Chromium headless shell selected by the npm lockfile.
CI verifies both font files by SHA-256. The fixture requests Liberation Sans
directly because the system font selected for Arial varies across machines.

From the repository root with Docker and a POSIX shell, run

```sh
image=$(awk '/^    container: / {print $2}' .github/workflows/check.yml)
docker run --rm --platform linux/amd64 -v "$PWD:/app" -v /app/node_modules -w /app "$image" \
  sh -ec 'npm ci && npx playwright install --with-deps chromium --only-shell && npm run check && npm test'
```

This uses a temporary dependency volume and writes comparison reports to
the checkout. Replace `npm run check && npm test` inside that command with
`npm run check -- --init docs/name.png` to create one new mapped image, or
`npm run check -- --approve` to replace all mapped baselines after review.
Never approve simply to clear a platform mismatch.

## Map another screenshot

The existing [screenshots.json](screenshots.json) entry is shown below.
For another capture, append an object with a distinct PNG filename and use
that same filename in the corresponding Markdown image.

```json
{
  "id": "weekly-export",
  "doc": "docs/export.md",
  "image": "export.png",
  "route": "/reports.html",
  "selector": "#export"
}
```

The route maps to `site/reports.html`. Use a selector matching one visible
element. Keep the image beside the Markdown file. The checker reads the
step from the line immediately above the unique image in [the guide](docs/export.md).

```md
2. Choose **Export CSV** to download the weekly report.
   ![Weekly report export controls](export.png)
```

Guides can live in nested directories such as
`docs/Getting Started/Export Guide.md`. Keep the PNG beside the guide.
Quote paths containing spaces, for example
`npm run check -- --init "docs/Getting Started/export.png"`.

### Create a missing baseline

A missing PNG exits with code 2. Restore a previously approved image from
version control if it was deleted. For a new mapping, run the command printed
by the checker, substituting the mapped path for `docs/name.png`.

```sh
npm run check -- --init docs/name.png
npm run check
```

The first command captures only that mapping and refuses to overwrite an
existing file. Review the new PNG before committing it. The second command
checks every mapping, including any unrelated drift.

Initialization verifies a private copy before publishing it with a hard link.
If the filesystem rejects the link, check directory permissions or move the
checkout to a writable local filesystem that supports hard links. Retry the
same `--init` command there. Docshutter exits 2 on failure without falling back
to a direct write.

If two initializations race, only
one can create the baseline. If interrupted, check the destination and retry
`--init` if it is absent. A forced stop can leave a hidden `.docshutter-init-*`
directory beside the guide. It is ignored and does not block retries.

### Replace all baselines

Run `npm run check -- --approve` only after reviewing intentional changes.
The CLI captures every screenshot in memory before writing any approvals.
A failed capture leaves every baseline intact. Successful captures are written
in sequence, so a disk write error may still leave partial updates. Review
each image and update the prose separately. Normal checks never update approvals.

## CI and limits

- Exit **0** means success, **1** means drift and **2** means an error such as
  a missing baseline, invalid mapping or failed capture. Errors take precedence.
  On GitHub Actions, drift produces an error annotation at the Markdown line.
  Download the `screenshot-drift` archive from the workflow summary, extract
  the whole ZIP, and open the affected screenshot’s `report.html` locally.
  Each report includes the changed pixel count or the old and new dimensions.
- Pixel matching is exact. Fonts, OS and browser builds can change pixels.
  Use the same rendering environment for approval and CI. Inspect unexpected
  differences before adopting a new platform's baseline.
- The sample uses a 1024 × 720 viewport at 1×, UTC and en-US. Playwright
  intercepts the fixture URL and fulfills it from disk. JavaScript is disabled
  and other network requests are aborted. Use trusted, self-contained static
  HTML with inline styles. No login flows, live sites or remote assets.
- Only configured entries are checked. Filenames use letters, numbers, hyphens
  and underscores with lowercase extensions. Guide names and folders under
  `docs/` also allow spaces between words. Use forward slashes. Guide and PNG
  paths must not contain symbolic links or parent-directory references.
  Use one PNG per mapping. The line matcher expects a single numbered step
  and a standalone image as above. Top-level backtick and tilde fences
  (up to three leading spaces) hide example images and headings from the
  checker. An unclosed fence hides the rest of the guide. At the start of a
  guide or after a blank line, four or more spaces indent a code example
  until the next nonblank line with less indentation. An image directly
  under a real numbered step can still have four spaces. Duplicate live
  references fail validation. Nested Markdown containers and tab-indented
  code are outside this line matcher’s scope.
  Changes outside the selected element can go unnoticed.

## License

Original code and sample are [MIT licensed](LICENSE). Dependencies are installed
separately. Playwright and playwright-core retain their Apache-2.0 licenses
and notices, pngjs its MIT license, and Chromium its upstream notices.

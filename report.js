// Treat documentation, selectors and diagnostics as plain text, even when they contain HTML.
function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function figure(file, label, size, images) {
  const src = images ? 'data:image/png;base64,' + images[file].toString('base64') : file + '.png'
  const image = images
    ? `<img src="${src}" alt="${label}">`
    : `<a href="${src}"><img src="${src}" alt="Open full-size ${label.toLowerCase()}"></a>`
  return `<figure>
    <figcaption>${label} <span>${size} px</span></figcaption>
    ${image}
  </figure>`
}

function page(title, content, details, bundled = false) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${bundled ? 'data:' : "'self' file:"}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(title)}</title>
<style>
* { box-sizing: border-box }
body { background: #f6f8fa; color: #172a35; font: 16px/1.5 system-ui,sans-serif; margin: 0; overflow-wrap: anywhere }
main { max-width: 1120px; margin: auto; padding: 20px clamp(16px,4vw,36px) 48px }
header, figcaption { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px }
header { border-bottom: 1px solid #cdd8de; padding-bottom: 16px; font-size: 14px }
a { color: #00645e; text-underline-offset: 3px }
a:focus-visible, summary:focus-visible { outline: 3px solid #175ac6; outline-offset: 3px }
h1 { font-size: clamp(24px,4vw,32px); margin: 22px 0 6px; letter-spacing: -.03em }
h1 span { color: #9b194a }
code, figcaption span, details p { font: 14px/1.5 ui-monospace,monospace }
p { margin: 6px 0 }
.meta, figcaption span { color: #4c606c }
.pair, .diff { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 20px; margin-top: 24px }
figure { margin: 0; background: white; border: 1px solid #cdd8de; border-radius: 10px; padding: 14px }
figcaption { font-weight: 650; margin-bottom: 12px }
figure a { display: block; width: fit-content; max-width: 100%; margin: auto }
img { display: block; max-width: 100%; height: auto; margin: auto }
article { margin-top: 24px; padding-top: 16px; border-top: 1px solid #cdd8de }
article h2 { font-size: 22px }
article h3 { margin: 0 }
.diff { align-items: center; margin-top: 20px }
h2 { font-size: 18px; margin: 0 }
details { margin-top: 24px; padding-top: 14px; border-top: 1px solid #cdd8de }
summary { cursor: pointer; font-weight: 600 }
@media (max-width: 740px) { .pair, .diff { grid-template-columns: minmax(0,1fr); gap: 14px } }
</style>
</head>
<body>
<main>
  <header><strong>Docshutter</strong>${bundled ? 'Offline review' : '<a href="report.md">Markdown report</a>'}</header>
  ${content}
  <details><summary>Rendering details</summary>
    ${details.map(line => '<p>' + escape(line) + '</p>').join('\n    ')}
  </details>
</main>
</body>
</html>
`
}

function comparison(entry, { preview, beforeSize, afterSize, bounds }, images) {
  const heading = images ? 'h3' : 'h2'
  return `<p><code>${escape(entry.doc)}:${entry.line}</code> · ${escape(entry.step)}</p>
  <p class="meta">Route <code>${escape(entry.route)}</code> · Selector <code>${escape(entry.selector)}</code></p>
  <div class="pair">
    ${figure('before', 'Approved baseline', beforeSize, images)}
    ${figure('after', 'Candidate', afterSize, images)}
  </div>
  <div class="diff">
    ${preview ? figure('diff', 'Pixel diff', beforeSize, images) : ''}
    <div>
      <${heading}>${preview ? 'Reading the diff' : 'Image dimensions changed'}</${heading}>
      <p>${preview ? 'Magenta marks every changed pixel, including changes to transparency. Unchanged pixels appear in grayscale.' : 'No pixel overlay is available because the images have different dimensions.'}</p>
      ${bounds ? `<p>Changed region from (${bounds.left}, ${bounds.top}) to (${bounds.right}, ${bounds.bottom}), measured in pixels from the top left (0, 0).</p>` : ''}
      ${images ? '' : '<p class="meta">Select an image to open the original PNG at full size.</p>'}
    </div>
  </div>`
}

export function htmlReport(entry, difference, details) {
  const title = 'Screenshot drift · ' + entry.doc + ':' + entry.line
  const result = `<h1><span>Screenshot drift</span> · ${escape(difference.summary)}</h1>`
  return page(title, result + comparison(entry, difference), details)
}

export function bundleSection(entry, difference, before, after, index) {
  const images = { before, after, diff: difference.preview }
  return `<article id="change-${index}">
    <h2>${escape(entry.path)} · ${escape(difference.summary)}</h2>
    <p>${escape(entry.section)}</p>
    ${comparison(entry, difference, images)}
    <p><a href="#changes">Back to changes</a></p>
  </article>`
}

export function htmlBundle(changes, details) {
  const title = changes.length + (changes.length === 1 ? ' screenshot changed' : ' screenshots changed')
  const links = changes.map(({ entry, summary }, index) =>
    `<li><a href="#change-${index}">${escape(entry.doc)}:${entry.line}</a> · ${escape(summary)}</li>`)
  const content = `<h1 id="changes">${title}</h1>
    <nav aria-label="Changes"><ol>${links.join('')}</ol></nav>
    ${changes.map(change => change.section).join('\n')}`
  return page(title, content, details, true)
}

// ATX headings in source order. Keep line numbers to disambiguate repeated titles.
export function sectionAt(lines, stepLine) {
  const headings = []
  for (let i = 0; i < stepLine - 1; i++) {
    const line = lines[i]
    const heading = line.match(/^ {0,3}(#{1,6})(?=\s|$)(.*)$/)
    if (!heading) continue
    const level = heading[1].length
    const title = heading[2].replace(/\s+#+\s*$/, '').trim() || '(untitled)'
    while (headings.length && headings.at(-1).level >= level) headings.pop()
    headings.push({ level, title, line: i + 1 })
  }
  const sectionTitle = headings.map(h => h.title).join(' › ') || 'No preceding heading'
  const section = headings.length ? sectionTitle + ' (line ' + headings.at(-1).line + ')' : sectionTitle
  return { sectionTitle, section }
}

export function prSummary(changes, incomplete) {
  const lines = ['# Documentation screenshot review', '',
    changes.length + (changes.length === 1 ? ' screenshot changed.' : ' screenshots changed.'), '']
  if (incomplete) lines.push('**Incomplete check.** Resolve the errors in the CLI log before approval.', '')
  for (const { entry, summary, hasDiff, folder } of changes) {
    const base = folder.split('/').map(encodeURIComponent).join('/')
    const links = ['[Approved](' + base + '/before.png)', '[Candidate](' + base + '/after.png)']
    if (hasDiff) links.push('[Diff](' + base + '/diff.png)')
    links.push('[HTML comparison](' + base + '/report.html)')
    // Indented source text keeps markup and relative guide links literal in the artifact.
    lines.push('## `' + entry.doc + ':' + entry.line + '`', '',
      '    ' + entry.section, '    ' + entry.step, '',
      '`' + entry.path + '` · ' + summary, '', links.join(' · '), '')
  }
  return lines.join('\n')
}

export function stepReview(reviews) {
  const lines = ['# Documentation step review', '',
    'Previous approved PNGs compared with current local captures.', '']
  for (const { old, entry, summary, changed } of reviews) {
    lines.push('## `' + entry.id + '` · ' + summary, '')
    for (const [label, source] of [['Before', old], ['After', entry]]) {
      lines.push('**' + label + '** · `' + source.doc + ':' + source.line + '`', '',
        '    ' + source.section, '    ' + source.step, '')
    }
    if (changed) {
      const folder = entry.path.slice(0, -4).split('/').map(encodeURIComponent).join('/')
      lines.push('[Compare screenshots](' + folder + '/report.html)', '')
    }
  }
  return lines.join('\n')
}

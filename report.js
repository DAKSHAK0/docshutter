// Treat documentation, selectors and diagnostics as plain text, even when they contain HTML.
function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function figure(file, label, size) {
  return `<figure>
    <figcaption>${label} <span>${size} px</span></figcaption>
    <a href="${file}.png"><img src="${file}.png" alt="Open full-size ${label.toLowerCase()}"></a>
  </figure>`
}

export function htmlReport(entry, { summary, preview, beforeSize, afterSize, bounds }, details) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Screenshot drift · ${escape(entry.doc)}:${entry.line}</title>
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
img { display: block; max-width: 100%; height: auto }
.diff { align-items: center; margin-top: 20px }
h2 { font-size: 18px; margin: 0 }
details { margin-top: 24px; padding-top: 14px; border-top: 1px solid #cdd8de }
summary { cursor: pointer; font-weight: 600 }
@media (max-width: 740px) { .pair, .diff { grid-template-columns: minmax(0,1fr); gap: 14px } }
</style>
</head>
<body>
<main>
  <header><strong>Docshutter</strong><a href="report.md">Markdown report</a></header>
  <h1><span>Screenshot drift</span> · ${escape(summary)}</h1>
  <p><code>${escape(entry.doc)}:${entry.line}</code> · ${escape(entry.step)}</p>
  <p class="meta">Route <code>${escape(entry.route)}</code> · Selector <code>${escape(entry.selector)}</code></p>
  <div class="pair">
    ${figure('before', 'Approved baseline', beforeSize)}
    ${figure('after', 'Candidate', afterSize)}
  </div>
  <div class="diff">
    ${preview ? figure('diff', 'Pixel diff', beforeSize) : ''}
    <div>
      <h2>${preview ? 'Reading the diff' : 'Image dimensions changed'}</h2>
      <p>${preview ? 'Magenta marks every changed pixel, including changes to transparency. Unchanged pixels appear in grayscale.' : 'No pixel overlay is available because the images have different dimensions.'}</p>
      ${bounds ? `<p>Changed region from (${bounds.left}, ${bounds.top}) to (${bounds.right}, ${bounds.bottom}), measured in pixels from the top left (0, 0).</p>` : ''}
      <p class="meta">Select an image to open the original PNG at full size.</p>
    </div>
  </div>
  <details><summary>Rendering details</summary>
    ${details.map(line => '<p>' + escape(line) + '</p>').join('\n    ')}
  </details>
</main>
</body>
</html>
`
}

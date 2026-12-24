import { lstat, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, posix } from 'node:path'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { bundleSection, htmlBundle, htmlReport, prSummary, sectionAt, stepReview } from './report.js'
import { initialize } from './initialize.js'

const origin = 'http://fixture.test'

const pageOptions = {
  viewport: { width: 1024, height: 720 }, deviceScaleFactor: 1,
  locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce',
  javaScriptEnabled: false, serviceWorkers: 'block'
}
// Only emit fixed fields. Missing diagnostic inputs must never mask a drift.
async function rendererDetails(browser) {
  const { viewport, deviceScaleFactor, locale, timezoneId } = pageOptions
  let os = process.platform
  if (os === 'linux') {
    const release = await readFile('/etc/os-release', 'utf8').catch(() => '')
    const distro = release.match(/^ID="?(debian|ubuntu)"?$/m)?.[1]
    const version = release.match(/^VERSION_ID="?([0-9.]+)"?$/m)?.[1]
    if (distro && version) os = distro + ' ' + version
  }
  const workflow = await readFile(new URL('./.github/workflows/check.yml', import.meta.url), 'utf8')
    .catch(() => '')
  const image = workflow.match(/^ +container: (node:[\w.-]+@sha256:[a-f0-9]{64})$/m)?.[1]
  const fonts = await Promise.all(['Regular', 'Bold'].map(async weight => {
    const name = 'LiberationSans-' + weight + '.ttf'
    const expected = workflow.split(/\r?\n/).find(line => line.trim().endsWith('  ' + name))
      ?.trim().split(' ')[0]
    const bytes = await readFile('/usr/share/fonts/truetype/liberation/' + name).catch(() => null)
    if (!bytes || !expected) return weight + ' unverified'
    const actual = createHash('sha256').update(bytes).digest('hex')
    return weight + (actual === expected ? ' matches' : ' differs')
  }))
  return [
    'Current capture · Chromium ' + browser.version() + ' · ' + os + ' ' + process.arch +
      ' · ' + viewport.width + '×' + viewport.height + ' @ ' + deviceScaleFactor + '× · ' + locale + ' · ' + timezoneId,
    'Liberation Sans files vs CI · ' + fonts.join(', '),
    'CI reference · ' + (image || 'unavailable')
  ]
}

async function rejectLink(path, optional = false) {
  const stat = await lstat(path).catch(error => {
    if (!optional || error.code !== 'ENOENT') throw error
  })
  if (stat?.isSymbolicLink()) throw Error('Symbolic link in screenshot mapping: ' + path)
}

// Preserve source line numbers and adjacency for both image and heading lookup.
function guideLines(markdown) {
  let fence
  let canIndent = true
  return markdown.split(/\r?\n/).map(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fence) {
      if (marker && marker[1].startsWith(fence) && /^[ \t]*$/.test(marker[2])) fence = undefined
      return ''
    }
    // A blank line or the start of the guide can introduce indented code.
    // Stay in it until dedent, but keep indented images directly under real steps.
    if (canIndent && line.startsWith('    ')) return ''
    canIndent = !line.trim()
    // A backtick fence cannot have a backtick in its info string.
    if (!marker || (marker[1][0] === '`' && marker[2].includes('`'))) return line
    fence = marker[1]
    return ''
  })
}

async function locate({ id, doc, image, route, selector }, root) {
  if (typeof doc !== 'string' || !/^docs\/[\w-]+(?:[ /][\w-]+)*\.md$/.test(doc) || !/^[\w-]+\.png$/.test(image) ||
      !/^\/[\w-]+\.html$/.test(route) || typeof selector !== 'string' || !selector.trim()) {
    throw Error('Invalid screenshot entry: ' + JSON.stringify({ doc, image, route, selector }))
  }
  // Check each component before descending into a nested guide.
  let current = root
  for (const part of doc.split('/')) {
    current = join(current, part)
    await rejectLink(current)
  }
  const path = posix.join(posix.dirname(doc), image)
  await rejectLink(join(root, path), true)
  const lines = guideLines(await readFile(join(root, doc), 'utf8'))
  const matches = []
  for (const [i, line] of lines.entries()) {
    if (line.trim().match(/^!\[[^\]]*\]\(([^)]+)\)$/)?.[1] === image) matches.push(i)
  }
  const [index] = matches
  const step = lines[index - 1]?.trim()
  if (matches.length !== 1 || !/^\d+\.\s+\S/.test(step)) {
    throw Error(doc + ': expected one ' + image + ' directly below a numbered step')
  }
  // The zero-based image index equals the one-based preceding step line.
  return { id, doc, line: index, step, ...sectionAt(lines, index),
    label: doc + ':' + index + ' ' + step, path, route, selector }
}

async function capture(browser, entry) {
  const html = await readFile('site' + entry.route)
  const page = await browser.newPage(pageOptions)
  try {
    const url = origin + entry.route
    await page.route('**/*', route => route.request().url() === url
      ? route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' })
      : route.abort())
    await page.goto(url)
    return await page.locator(entry.selector).screenshot({
      timeout: 5000, animations: 'disabled', caret: 'hide'
    })
  } finally {
    await page.close()
  }
}

function decode(bytes, source) {
  try {
    return PNG.sync.read(bytes)
  } catch (error) {
    throw Error('Invalid ' + source + ' — ' + error.message, { cause: error })
  }
}

function compare(before, after, entry, baseline = entry.path) {
  const a = decode(before, 'approved PNG ' + baseline)
  const b = decode(after, 'capture PNG for ' + entry.route + ' ' + entry.selector)
  const beforeSize = a.width + '×' + a.height
  const afterSize = b.width + '×' + b.height
  if (a.width !== b.width || a.height !== b.height) {
    return { beforeSize, afterSize, summary: beforeSize + ' → ' + afterSize + ' px' }
  }
  if (a.data.equals(b.data)) return null

  // Reuse the decoded approval as a preview. The original PNG bytes stay intact.
  let changed = 0
  let left = a.width, top = a.height, right = 0, bottom = 0
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data.readUInt32LE(i) !== b.data.readUInt32LE(i)) {
      a.data.writeUInt32BE(0xff0080ff, i)
      const x = (i / 4) % a.width
      const y = Math.floor(i / 4 / a.width)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      changed++
    } else {
      const gray = 128 + Math.floor((a.data[i] + a.data[i + 1] + a.data[i + 2]) / 6)
      a.data.fill(gray, i, i + 3)
    }
  }
  return {
    beforeSize, afterSize, bounds: { left, top, right, bottom },
    summary: changed === 1 ? '1 pixel changed' : changed + ' pixels changed',
    preview: PNG.sync.write(a)
  }
}

function annotate(entry, difference) {
  // GitHub workflow command data must escape percent signs and line breaks.
  const message = (entry.step + ' — ' + difference)
    .replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
  console.log('::error file=' + entry.doc + ',line=' + entry.line +
    ',title=Screenshot drift::' + message)
}

async function readBaseline(path) {
  try {
    return await readFile(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    const target = path.includes(' ') ? '"' + path + '"' : path
    throw Error('Missing baseline ' + path + '. Restore a previous approval from version control. ' +
      'For a new image, run npm run check -- --init ' + target)
  }
}

async function loadEntries(root, side) {
  const manifest = join(root, 'screenshots.json')
  if (side) await rejectLink(manifest)
  const config = JSON.parse(await readFile(manifest, 'utf8'))
  if (!Array.isArray(config) || !config.length) throw Error('Expected a nonempty list')
  const entries = await Promise.all(config.map(item => locate(item, root)))
  if (new Set(entries.map(e => e.path)).size !== entries.length) throw Error('Duplicate PNG path')
  if (side) {
    const ids = new Set()
    for (const { id, doc } of entries) {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
        throw Error(side + ' ' + doc + ': --review-from requires an id using letters, digits, _ or -')
      }
      if (ids.has(id)) throw Error(side + ' duplicate id ' + id + ' in ' + doc)
      ids.add(id)
    }
  }
  return entries
}

async function createRun() {
  await mkdir('drift-results', { recursive: true })
  return mkdtemp('drift-results/run-')
}

function reviewSummary(old, entry, difference) {
  const labels = []
  if (old.doc !== entry.doc) labels.push('guide changed')
  if (old.sectionTitle !== entry.sectionTitle) labels.push('section changed')
  if (old.step !== entry.step) labels.push('step text changed')
  labels.push(difference?.summary ?? 'pixels unchanged')
  return labels.join(' · ')
}

async function main() {
  const args = process.argv.slice(2)
  const bundle = args.length === 1 && args[0] === '--bundle'
  const approve = args.length === 1 && args[0] === '--approve'
  const init = args.length === 2 && args[0] === '--init'
  const previousRoot = args.length === 2 && args[0] === '--review-from' && !args[1].startsWith('-') && args[1]
  if (args.length && !previousRoot && !approve && !init && !bundle) {
    throw Error('Usage: node cli.js [--review-from DIR | --bundle | --init docs/name.png | --approve]')
  }
  const entries = await loadEntries('.', previousRoot && 'Current')
  const previous = new Map()
  if (previousRoot) {
    for (const entry of await loadEntries(previousRoot, 'Previous')) previous.set(entry.id, entry)
    const ids = new Set(entries.map(entry => entry.id))
    const unmatched = [...ids].filter(id => !previous.has(id)).map(id => 'current only: ' + id)
      .concat([...previous.keys()].filter(id => !ids.has(id)).map(id => 'previous only: ' + id))
    if (unmatched.length) throw Error('--review-from requires matching IDs (' + unmatched.join(', ') + ')')
  }
  const reviews = []
  const selected = init ? entries.filter(e => e.path === args[1]) : entries
  if (!selected.length) throw Error('No mapping for ' + args[1])
  const browser = await chromium.launch()
  const changes = []
  const approvals = []
  let output, details
  try {
    if (process.env.GITHUB_ACTIONS === 'true' && !approve && !init) {
      details = await rendererDetails(browser)
      console.log(details.join('\n'))
    }
    for (const entry of selected) {
      try {
        const after = await capture(browser, entry)
        if (init) {
          await initialize(entry.path, after)
          console.log('CREATED', entry.path)
          continue
        }
        if (approve) {
          approvals.push({ path: entry.path, after })
          continue
        }
        const old = previous.get(entry.id)
        const baseline = old && join(previousRoot, old.path)
        const before = old
          ? await readFile(baseline).catch(error => {
              throw Error('Cannot read previous approval for ' + old.id + ': ' + error.message)
            })
          : await readBaseline(entry.path)
        const difference = compare(before, after, entry, baseline)
        if (old) {
          const summary = reviewSummary(old, entry, difference)
          console.log('CASE', entry.id, '—', summary, '\n  Before:', old.label, '·', old.section,
            '\n  After:', entry.label, '·', entry.section)
          reviews.push({ old, entry, summary, changed: !!difference })
        }
        if (!difference) {
          console.log('OK', entry.label)
          continue
        }
        details ??= await rendererDetails(browser)
        output ??= await createRun()
        const folder = entry.path.slice(0, -4)
        const dir = join(output, folder)
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, 'before.png'), before)
        await writeFile(join(dir, 'after.png'), after)
        const { summary, preview } = difference
        if (preview) await writeFile(join(dir, 'diff.png'), preview)
        await writeFile(join(dir, 'report.md'), [
          // Keep source Markdown literal so relative links cannot target the artifact directory.
          '# Screenshot drift', '', '    ' + entry.label, '',
          entry.route + ' · ' + entry.selector, '', summary, '',
          details.join('\n\n'), '',
          ...(preview ? ['![Changed pixels in magenta](diff.png)', ''] : []),
          '![Approved](before.png)', '', '![Current](after.png)', ''
        ].join('\n'))
        await writeFile(join(dir, 'report.html'), htmlReport(entry, difference, details))
        const section = bundle ? bundleSection(entry, difference, before, after, changes.length) : undefined
        changes.push({ entry, summary, hasDiff: !!preview, folder, section })
        console.log('DRIFT', entry.label, '—', summary, '\n ', dir + '/before.png', dir + '/after.png')
        if (preview) console.log(' ', dir + '/diff.png')
        console.log(' ', dir + '/report.md')
        console.log(' ', dir + '/report.html')
        if (process.env.GITHUB_ACTIONS === 'true') annotate(entry, summary)
        process.exitCode ||= 1
      } catch (error) {
        const message = init && error.code === 'EEXIST'
          ? 'Baseline already exists at ' + entry.path + '. No changes made.'
          : error.message
        console.error('ERROR', entry.label, message)
        process.exitCode = 2
      }
    }
  } finally {
    await browser.close()
  }
  if (previousRoot && process.exitCode !== 2) {
    output ??= await createRun()
    const file = join(output, 'step-review.md')
    await writeFile(file, stepReview(reviews))
    console.log('Step review', file)
  }
  if (changes.length) {
    const path = join(output, 'pr-summary.md')
    await writeFile(path, prSummary(changes, process.exitCode === 2))
    console.log('PR summary', path)
    if (bundle && process.exitCode === 1) {
      const file = join(output, 'review.html')
      await writeFile(file, htmlBundle(changes, details))
      console.log('Offline bundle', file)
    }
  }
  // A failed capture must leave every approved image untouched.
  if (process.exitCode) return
  for (const { path, after } of approvals) {
    await writeFile(path, after)
    console.log('APPROVED', path)
  }
}

main().catch(error => {
  console.error('ERROR', error.message)
  process.exitCode = 2
})

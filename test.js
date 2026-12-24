import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, symlinkSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import fs from 'node:fs/promises'
import { initialize } from './initialize.js'

function fixture(t, env = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'docs-drift-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  for (const path of ['docs', 'site', 'screenshots.json']) {
    cpSync(path, join(cwd, path), { recursive: true })
  }
  return {
    cwd,
    run(status, ...args) {
      const result = spawnSync(process.execPath, [resolve('cli.js'), ...args], {
        cwd, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'true', ...env }
      })
      const log = result.stdout + result.stderr
      assert.equal(result.status, status, log)
      return log
    }
  }
}

test('approved fixture matches and leaves no output', t => {
  const { cwd, run } = fixture(t)
  assert.match(run(0), /OK docs\/export.md:4 /)
  assert.ok(!existsSync(join(cwd, 'drift-results')))
})

test('changed button reports the current step and preserves the approved PNG', t => {
  const { cwd, run } = fixture(t)
  const html = join(cwd, 'site/reports.html')
  const doc = join(cwd, 'docs/export.md')
  const image = join(cwd, 'docs/export.png')
  const approved = readFileSync(image)
  writeFileSync(html, readFileSync(html, 'utf8').replace('Export CSV', 'Download CSV'))
  const step = readFileSync(doc, 'utf8').replace('**Export CSV**', '[Export CSV](export.md#export-a-report)')
  writeFileSync(doc, '\n' + step)
  const label = 'docs/export.md:5 2. Choose [Export CSV](export.md#export-a-report) to download the weekly report.'
  const log = run(1)
  assert.ok(log.includes('DRIFT ' + label))
  assert.match(log, /[1-9]\d* pixels changed/)
  assert.match(log, /::error file=docs\/export.md,line=5,title=Screenshot drift::2. Choose/)
  const root = join(cwd, 'drift-results')
  const dir = join(root, readdirSync(root)[0], 'docs/export')
  const report = readFileSync(join(dir, 'report.md'), 'utf8')
  assert.ok(report.includes('\n\n    ' + label + '\n\n'))
  assert.deepEqual(readFileSync(image), approved)
  assert.deepEqual(readFileSync(join(dir, 'before.png')), approved)
  const current = readFileSync(join(dir, 'after.png'))
  assert.ok(log.includes('/diff.png'))
  assert.ok(report.includes('](diff.png)'))
  const diff = PNG.sync.read(readFileSync(join(dir, 'diff.png')))
  const before = PNG.sync.read(approved)
  const after = PNG.sync.read(current)
  assert.deepEqual([diff.width, diff.height], [before.width, before.height])
  let marked = 0
  for (let i = 0; i < diff.data.length; i += 4) {
    const changed = before.data.readUInt32BE(i) !== after.data.readUInt32BE(i)
    const highlighted = diff.data.readUInt32BE(i) === 0xff0080ff
    assert.equal(highlighted, changed)
    if (highlighted) marked++
  }
  assert.ok(marked > 0)
  assert.ok(log.includes('— ' + marked + ' pixels changed'))
  run(0, '--approve')
  assert.deepEqual(readFileSync(image), current)
  run(0)
})

test('ambiguous Markdown fails before approval', t => {
  const { cwd, run } = fixture(t)
  const doc = join(cwd, 'docs/export.md')
  writeFileSync(doc, readFileSync(doc, 'utf8').repeat(2))
  assert.match(run(2, '--approve'), /expected one export.png/)
})

test('rejects remote routes', t => {
  const { cwd, run } = fixture(t)
  const config = join(cwd, 'screenshots.json')
  writeFileSync(config, readFileSync(config, 'utf8').replace('/reports.html', 'https://example.org'))
  assert.match(run(2), /Invalid screenshot entry/)
})

test('layout-only drift reports the resized crop at the original step', t => {
  const { cwd, run } = fixture(t)
  const html = join(cwd, 'site/reports.html')
  writeFileSync(html, readFileSync(html, 'utf8').replace('width: 420px', 'width: 460px'))
  const log = run(1)
  assert.match(log, /::error file=docs\/export.md,line=4,title=Screenshot drift::/)
  assert.ok(!log.includes('/diff.png'))
  assert.match(log, /472×(\d+) → 512×\1 px/)
  const report = readFileSync(join(cwd, log.match(/drift-results\/\S+\/report\.html/)[0]), 'utf8')
  assert.match(report, /472×(\d+) → 512×\1 px/)
  assert.match(report, /Image dimensions changed/)
  assert.doesNotMatch(report, /diff\.png/)
  const summary = readFileSync(join(cwd, log.match(/PR summary (.+)/)[1]), 'utf8')
  assert.match(summary, /472×(\d+) → 512×\1 px/)
  assert.doesNotMatch(summary, /diff\.png/)
})

test('a one-bit alpha change marks only the final pixel and prints the report path', t => {
  const { cwd, run } = fixture(t)
  const image = join(cwd, 'docs/export.png')
  const png = PNG.sync.read(readFileSync(image))
  png.data[png.data.length - 1] ^= 1
  writeFileSync(image, PNG.sync.write(png))
  const log = run(1)
  assert.match(log, /— 1 pixel changed/)
  const report = log.match(/drift-results\/\S+\/report\.md/)?.[0]
  assert.ok(report)
  assert.match(readFileSync(join(cwd, report), 'utf8'), /1 pixel changed/)
  const html = readFileSync(join(cwd, report, '..', 'report.html'), 'utf8')
  const corner = '(' + (png.width - 1) + ', ' + (png.height - 1) + ')'
  assert.ok(html.includes('Changed region from ' + corner + ' to ' + corner))
  const { data } = PNG.sync.read(readFileSync(join(cwd, report, '..', 'diff.png')))
  assert.equal(data.readUInt32BE(data.length - 4), 0xff0080ff)
  for (let i = 0; i < data.length - 4; i += 4) {
    assert.notEqual(data.readUInt32BE(i), 0xff0080ff)
  }
})

test('a later capture error leaves earlier approvals intact', t => {
  const { cwd, run } = fixture(t)
  const image = join(cwd, 'docs/export.png')
  const approved = readFileSync(image)
  const html = join(cwd, 'site/reports.html')
  writeFileSync(html, readFileSync(html, 'utf8').replace('Export CSV', 'Download CSV'))
  const config = join(cwd, 'screenshots.json')
  const [first] = JSON.parse(readFileSync(config, 'utf8'))
  const second = { ...first, route: '/missing.html', image: 'second.png' }
  writeFileSync(config, JSON.stringify([first, second]))
  writeFileSync(join(cwd, first.doc), '3. Verify.\n   ![Result](second.png)\n', { flag: 'a' })
  const log = run(2, '--approve')
  assert.match(log, /missing\.html/)
  assert.ok(readFileSync(image).equals(approved))
  assert.doesNotMatch(log, /APPROVED/)
})

test('local and CI reports identify the renderer without exposing paths or environment', t => {
  const workflow = readFileSync('.github/workflows/check.yml', 'utf8')
  const image = workflow.match(/container: (node:[^\s]+)/)[1]
  let previous
  for (const mode of ['false', 'true']) {
    const { cwd, run } = fixture(t, { GITHUB_ACTIONS: mode, EXTRA_INFO: 'private-marker-' + mode })
    const html = join(cwd, 'site/reports.html')
    writeFileSync(html, readFileSync(html, 'utf8').replace('Export CSV', 'Download CSV'))
    const log = run(1)
    const path = log.match(/drift-results\/\S+\/report\.md/)[0]
    const report = readFileSync(join(cwd, path), 'utf8')
    assert.match(report, /Current capture · Chromium [0-9]+(?:\.[0-9]+){3} · .* · 1024×720 @ 1× · en-US · UTC/)
    assert.ok(report.includes('CI reference · ' + image))
    assert.match(report, /Liberation Sans files vs CI · Regular (matches|differs|unverified), Bold (matches|differs|unverified)/)
    assert.equal(log.includes('Current capture · Chromium'), mode === 'true')
    for (const value of [cwd, process.cwd(), 'private-marker-', process.env.HOME]) {
      if (value && value.length > 1) assert.ok(!(report + log).includes(value))
    }
    if (previous) assert.equal(report, previous)
    previous = report
  }
})

test('a corrupt approval identifies the PNG and step without producing a drift report', t => {
  const { cwd, run } = fixture(t)
  const image = join(cwd, 'docs/export.png')
  writeFileSync(image, 'not an image')
  const log = run(2)
  assert.ok(log.includes('ERROR docs/export.md:4 '))
  assert.ok(log.includes('Invalid approved PNG docs/export.png'))
  assert.equal(readFileSync(image, 'utf8'), 'not an image')
  assert.ok(!existsSync(join(cwd, 'drift-results')))
})

test('first run explains how to initialize only the missing approval', t => {
  const { cwd, run } = fixture(t)
  const config = join(cwd, 'screenshots.json')
  const [first] = JSON.parse(readFileSync(config, 'utf8'))
  const approved = join(cwd, 'docs/export.png')
  const original = readFileSync(approved)
  const target = 'docs/second.png'
  const second = join(cwd, target)
  writeFileSync(config, JSON.stringify([first, { ...first, image: 'second.png' }]))
  writeFileSync(join(cwd, first.doc), '3. Repeat.\n   ![Again](second.png)\n', { flag: 'a' })

  const missing = run(2)
  assert.ok(missing.includes('Missing baseline ' + target))
  assert.ok(missing.includes('npm run check -- --init ' + target))
  assert.doesNotMatch(missing, /DRIFT|--approve/)
  assert.ok(!existsSync(second))
  assert.ok(!existsSync(join(cwd, 'drift-results')))

  const html = join(cwd, 'site/reports.html')
  writeFileSync(html, readFileSync(html, 'utf8').replace('Export CSV', 'Download CSV'))
  assert.match(run(0, '--init', target), /CREATED docs\/second.png/)
  assert.deepEqual(readFileSync(approved), original)
  assert.ok(!readFileSync(second).equals(original))
  assert.match(run(2, '--init', 'docs/export.png'), /already exists/)
  assert.deepEqual(readFileSync(approved), original)
  assert.match(run(2, '--init', 'docs/unknown.png'), /No mapping/)
  assert.ok(!existsSync(join(cwd, 'docs/unknown.png')))
  const mixed = run(1)
  assert.ok(mixed.includes('DRIFT docs/export.md:4 '))
  assert.ok(mixed.includes('OK docs/export.md:6 '))
})

test('nested guides initialize one missing image and report the other with a quoted command', t => {
  const { cwd, run } = fixture(t)
  const dir = 'docs/Getting Started'
  const doc = dir + '/Export Guide.md'
  mkdirSync(join(cwd, dir))
  writeFileSync(join(cwd, doc), '1. Open.\n   ![Open](one.png)\n2. Export.\n   ![Export](two.png)\n')
  const config = join(cwd, 'screenshots.json')
  const [base] = JSON.parse(readFileSync(config, 'utf8'))
  const entries = ['one.png', 'two.png'].map(image => ({ ...base, doc, image }))
  writeFileSync(config, JSON.stringify([base, ...entries]))
  const original = readFileSync(join(cwd, 'docs/export.png'))
  const first = dir + '/one.png'
  const second = dir + '/two.png'
  const missing = run(2)
  for (const path of [first, second]) {
    assert.ok(missing.includes('npm run check -- --init "' + path + '"'))
  }
  run(0, '--init', first)
  const partial = run(2)
  assert.ok(partial.includes('OK ' + doc + ':1 '))
  assert.ok(partial.includes('ERROR ' + doc + ':3 '))
  assert.ok(partial.includes('Missing baseline ' + second))
  assert.ok(!existsSync(join(cwd, second)))
  assert.deepEqual(readFileSync(join(cwd, first)), original)
  assert.deepEqual(readFileSync(join(cwd, 'docs/export.png')), original)
  run(0, '--init', second)
  run(0)
})

test('approval rejects parent traversal and linked guide directories', t => {
  const { cwd, run } = fixture(t)
  const config = join(cwd, 'screenshots.json')
  const [base] = JSON.parse(readFileSync(config, 'utf8'))
  writeFileSync(config, JSON.stringify([{ ...base, doc: 'docs/../docs/export.md' }]))
  assert.match(run(2, '--approve'), /Invalid screenshot entry/)
  symlinkSync(join(cwd, 'docs'), join(cwd, 'docs/Linked Guide'), 'junction')
  writeFileSync(config, JSON.stringify([{ ...base, doc: 'docs/Linked Guide/export.md' }]))
  assert.match(run(2, '--approve'), /Symbolic link/)
})

test('failed and truncated staging writes leave no approval and allow retry', async t => {
  const { cwd } = fixture(t)
  const dir = join(cwd, 'docs')
  const target = join(dir, 'new.png')
  const bytes = readFileSync(join(dir, 'export.png'))
  const original = readdirSync(dir)
  const write = fs.writeFile
  for (const fail of [true, false]) {
    const hook = t.mock.method(fs, 'writeFile', async (path, data, options) => {
      await write(path, data.subarray(0, 32), options)
      assert.ok(!existsSync(target))
      if (fail) throw Error('simulated disk failure')
    })
    await assert.rejects(initialize(target, bytes), fail ? /disk failure/ : /Incomplete staged PNG/)
    hook.mock.restore()
    assert.deepEqual(readdirSync(dir), original)
  }
  await assert.rejects(initialize(target, bytes.subarray(0, 32)))
  assert.deepEqual(readdirSync(dir), original)
  await initialize(target, bytes)
  assert.deepEqual(readFileSync(target), bytes)
})

test('two initializers publish exactly one complete winner', async t => {
  const { cwd } = fixture(t)
  const dir = join(cwd, 'docs')
  const target = join(dir, 'race.png')
  const candidates = [0, 255].map(red => {
    const png = new PNG({ width: 1, height: 1 })
    png.data.set([red, 0, 255 - red, 255])
    return PNG.sync.write(png)
  })
  const results = await Promise.allSettled(candidates.map(bytes => initialize(target, bytes)))
  const winner = results.findIndex(result => result.status === 'fulfilled')
  assert.notEqual(winner, -1)
  assert.equal(results[1 - winner].reason?.code, 'EEXIST')
  assert.deepEqual(readFileSync(target), candidates[winner])
  assert.ok(!readdirSync(dir).some(name => name.startsWith('.docshutter-init-')))
})

test('unsupported or denied hard links explain recovery without a write fallback', async t => {
  const { cwd } = fixture(t)
  const dir = join(cwd, 'docs')
  const existing = join(dir, 'export.png')
  const missing = join(dir, 'new.png')
  const original = readFileSync(existing)
  const candidate = PNG.sync.write(new PNG({ width: 1, height: 1, fill: true }))
  const files = readdirSync(dir)
  for (const code of ['EOPNOTSUPP', 'ENOTSUP', 'ENOSYS', 'EPERM', 'EACCES']) {
    const hook = t.mock.method(fs, 'link', async () => {
      throw Object.assign(new Error(code), { code })
    })
    for (const target of [missing, existing]) {
      await assert.rejects(initialize(target, candidate), error => {
        assert.ok(error.message.includes(target))
        assert.ok(error.message.includes(code))
        assert.match(error.message, /writable local filesystem that supports hard links/)
        assert.match(error.message, /retry --init/)
        return true
      })
    }
    hook.mock.restore()
    assert.deepEqual(readdirSync(dir), files)
    assert.deepEqual(readFileSync(existing), original)
  }
})

test('the relocated HTML report works offline and treats source text as literal', async t => {
  const { cwd, run } = fixture(t)
  const doc = join(cwd, 'docs/export.md')
  const step = '2. Choose <img src=x onerror=alert(1)> & export.'
  writeFileSync(doc, readFileSync(doc, 'utf8').replace(/^2\..*$/m, step))
  const html = join(cwd, 'site/reports.html')
  writeFileSync(html, readFileSync(html, 'utf8').replace('Export CSV', 'Download CSV'))
  const log = run(1)
  const report = log.match(/drift-results\/\S+\/report\.html/)[0]
  const moved = join(cwd, 'Review copy')
  cpSync(join(cwd, report, '..'), moved, { recursive: true })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true, javaScriptEnabled: false })
  const requests = []
  page.on('request', request => requests.push(request.url()))
  await page.goto(pathToFileURL(join(moved, 'report.html')).href)
  assert.match(await page.locator('h1').innerText(), /Screenshot drift · \d+ pixels changed/)
  assert.ok((await page.locator('main').innerText()).includes(step))
  assert.equal(await page.locator('script, [onerror]').count(), 0)
  const images = await page.locator('img').evaluateAll(nodes => nodes.map(img =>
    [img.getAttribute('src'), img.naturalWidth > 0 && !!img.alt]))
  assert.deepEqual(images, [['before.png', true], ['after.png', true], ['diff.png', true]])
  assert.ok(requests.every(url => url.startsWith(pathToFileURL(moved).href + '/')))
  await page.setViewportSize({ width: 360, height: 800 })
  await page.locator('summary').click()
  assert.match(await page.locator('details').innerText(), /Chromium/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('PR summary maps changes to exact sections and portable assets across guides', t => {
  const { cwd, run } = fixture(t)
  const config = join(cwd, 'screenshots.json')
  const [base] = JSON.parse(readFileSync(config, 'utf8'))
  const dir = 'docs/User Guides'
  const doc = dir + '/Weekly Audit.md'
  mkdirSync(join(cwd, dir))
  cpSync(join(cwd, 'docs/export.png'), join(cwd, dir, 'export.png'))
  const step = '3. Select **Export CSV** to send the weekly audit to Finance.'
  writeFileSync(join(cwd, doc), [
    '# Reports', '## Daily', '### Export', '## Weekly', '### Export ###',
    '~~~md', '# Example heading', '~~~', '', step, '   ![Audit](export.png)'
  ].join('\n'))
  writeFileSync(config, JSON.stringify([base, { ...base, doc }]))
  const page = join(cwd, 'site/reports.html')
  writeFileSync(page, readFileSync(page, 'utf8').replace('Export CSV', 'Download CSV'))
  const log = run(1)
  const file = log.match(/PR summary (.+)/)[1]
  const moved = join(cwd, 'Downloaded review')
  cpSync(join(cwd, file, '..'), moved, { recursive: true })
  const summary = readFileSync(join(moved, 'pr-summary.md'), 'utf8')
  assert.match(summary, /2 screenshots changed/)
  assert.ok(summary.includes('docs/export.md:4'))
  assert.ok(summary.includes(doc + ':10'))
  assert.ok(summary.includes('Reports › Weekly › Export (line 5)'))
  assert.ok(summary.includes(step))
  assert.doesNotMatch(summary, /Example heading|Daily|Incomplete check/)
  for (const folder of ['docs/export', 'docs/User%20Guides/export']) {
    const original = join(moved, decodeURIComponent(folder))
    for (const asset of ['before.png', 'after.png', 'diff.png', 'report.html']) {
      assert.ok(summary.includes('](' + folder + '/' + asset + ')'))
      assert.ok(existsSync(join(original, asset)))
    }
    const report = readFileSync(join(original, 'report.html'), 'utf8')
    assert.ok(report.includes(folder === 'docs/export' ? 'docs/export.md:4' : doc + ':10'))
  }
})

test('fenced examples do not change the real step, its section or duplicate checks', t => {
  const { cwd, run } = fixture(t)
  const doc = join(cwd, 'docs/export.md')
  const example = ['# Fake heading', '1. Example.', '   ![Example](export.png)']
  const lines = [
    '# Export a report', '   ````md', '```', '~~~~', ...example, '`````  ',
    '~~~markdown', '~~~ more text', ...example, '   ~~~',
    '2. Choose Export CSV.', '   ![Real](export.png)'
  ]
  writeFileSync(doc, lines.join('\r\n'))
  const page = join(cwd, 'site/reports.html')
  writeFileSync(page, readFileSync(page, 'utf8').replace('Export CSV', 'Download CSV'))
  const log = run(1)
  assert.match(log, /::error file=docs\/export.md,line=15,title=Screenshot drift::2. Choose/)
  const summary = readFileSync(join(cwd, log.match(/PR summary (.+)/)[1]), 'utf8')
  assert.ok(summary.includes('Export a report (line 1)'))
  assert.doesNotMatch(summary, /Fake heading/)
  writeFileSync(doc, [...lines, ...example].join('\n'))
  assert.match(run(2, '--approve'), /expected one export.png/)
})

test('a fenced-only screenshot cannot authorize an approval, even without a closing fence', t => {
  const { cwd, run } = fixture(t)
  const doc = join(cwd, 'docs/export.md')
  for (const fence of ['```', '~~~']) {
    writeFileSync(doc, [fence + 'md', '1. Example.', '   ![Example](export.png)'].join('\n'))
    assert.match(run(2, '--approve'), /expected one export.png/)
  }
})

test('indented examples leave the four-space image under step 10 visible', t => {
  const { cwd, run } = fixture(t)
  const doc = join(cwd, 'docs/export.md')
  const lines = [
    '# Weekly exports', '', 'The handbook template uses this Markdown.', '',
    '    1. Select a file type.', '       ![Template](export.png)',
    '10. Choose **Export CSV** to download the weekly report.',
    '    ![Weekly report](export.png)'
  ]
  writeFileSync(doc, lines.join('\r\n'))
  assert.match(run(0), /OK docs\/export.md:7 10\. Choose/)
  writeFileSync(doc, [...lines, '11. Repeat.', '    ![Again](export.png)'].join('\n'))
  assert.match(run(2, '--approve'), /expected one export.png/)
})

test('an indented example at the start of a guide cannot authorize approval', t => {
  const { cwd, run } = fixture(t)
  writeFileSync(join(cwd, 'docs/export.md'), '    1. Example.\n    ![Sample](export.png)\n')
  assert.match(run(2, '--approve'), /expected one export.png/)
})

test('a single moved bundle contains only this run’s images and needs no other files', async t => {
  const { cwd, run } = fixture(t)
  const approved = readFileSync(join(cwd, 'docs/export.png'))
  const config = join(cwd, 'screenshots.json')
  const [base] = JSON.parse(readFileSync(config, 'utf8'))
  const second = { ...base, image: 'heading.png', selector: 'h2' }
  writeFileSync(config, JSON.stringify([base, second]))
  writeFileSync(join(cwd, base.doc), '\n## Title <style>\n3. Inspect the title.\n   ![Heading](heading.png)\n', { flag: 'a' })
  writeFileSync(join(cwd, 'docs/heading.png'), approved)
  const html = join(cwd, 'site/reports.html')
  writeFileSync(html, readFileSync(html, 'utf8').replace('Export CSV', 'Download CSV'))
  const stale = join(cwd, 'drift-results/old')
  mkdirSync(stale, { recursive: true })
  writeFileSync(join(stale, 'report.html'), 'unrelated older run')
  const log = run(1, '--bundle')
  const bundle = join(cwd, log.match(/Offline bundle (.+)/)[1])
  assert.ok(!readFileSync(bundle, 'utf8').includes('unrelated older run'))
  const root = join(bundle, '..')
  const expected = ['export/before', 'export/after', 'export/diff', 'heading/before', 'heading/after']
    .map(name => readFileSync(join(root, 'docs', name + '.png')).toString('base64'))
  assert.deepEqual(readFileSync(join(cwd, 'docs/export.png')), approved)
  assert.deepEqual(readFileSync(join(cwd, 'docs/heading.png')), approved)

  const moved = mkdtempSync(join(tmpdir(), 'Review copy '))
  t.after(() => rmSync(moved, { recursive: true, force: true }))
  const file = join(moved, 'Review #1.html')
  cpSync(bundle, file)
  rmSync(cwd, { recursive: true, force: true })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true, javaScriptEnabled: false })
  const requests = []
  page.on('request', request => requests.push(request.url()))
  const url = pathToFileURL(file).href
  await page.goto(url)
  assert.equal(await page.locator('h1').innerText(), '2 screenshots changed')
  assert.match(await page.locator('main').innerText(), /Title <style>/)
  assert.equal(await page.locator('script, a:not([href^="#"])').count(), 0)
  const images = await page.locator('img').evaluateAll(nodes =>
    nodes.map(img => img.naturalWidth > 0 && img.src))
  assert.deepEqual(images, expected.map(data => 'data:image/png;base64,' + data))
  assert.deepEqual(requests, [url])
  await page.locator('nav a').last().click()
  assert.match(page.url(), /#change-1$/)
  assert.match(await page.locator('article:target').innerText(), /Image dimensions changed/)
})

test('bundling leaves clean runs empty and cannot be combined with approval commands', t => {
  const { cwd, run } = fixture(t)
  assert.match(run(0, '--bundle'), /OK docs\/export.md:4/)
  assert.match(run(2, '--bundle', '--approve'), /Usage/)
  assert.match(run(2, '--init', 'docs/export.png', '--bundle'), /Usage/)
  assert.ok(!existsSync(join(cwd, 'drift-results')))
})

test('the sample move shows both steps even with no pixel drift', t => {
  const { cwd, run } = fixture(t)
  const prior = resolve('examples/previous')
  const log = run(0, '--review-from', prior)
  assert.match(log, /CASE weekly-export — guide changed · section changed · step text changed · pixels unchanged/)
  const review = readFileSync(join(cwd, log.match(/Step review (.+)/)[1]), 'utf8')
  assert.match(review, /docs\/orders.md:5[\s\S]*Orders › Weekly downloads[\s\S]*Select/)
  assert.match(review, /docs\/export.md:4[\s\S]*Export a report[\s\S]*Choose/)
  assert.ok(!review.includes('Compare screenshots'))
})

test('case IDs survive reversed order, swapped paths and a new local approval', t => {
  const prior = fixture(t)
  const current = fixture(t)
  const [base] = JSON.parse(readFileSync('screenshots.json'))
  const title = { ...base, id: 'title', selector: 'h2', doc: 'docs/title.md', image: 'title.png' }
  for (const { cwd } of [prior, current]) {
    writeFileSync(join(cwd, title.doc), '# Overview\n\n1. Read the title.\n   ![Title](title.png)\n')
  }
  writeFileSync(join(prior.cwd, 'screenshots.json'), JSON.stringify([base, title]))
  prior.run(0, '--approve')
  const before = readFileSync(join(prior.cwd, 'docs/export.png'))
  const { cwd, run } = current
  writeFileSync(join(cwd, 'screenshots.json'), JSON.stringify([
    { ...base, id: title.id, selector: title.selector },
    { ...title, id: base.id, selector: base.selector }
  ]))
  writeFileSync(join(cwd, title.doc), '# Downloads\n\n1. Click Download CSV.\n   ![Button](title.png)\n')
  const html = join(cwd, 'site/reports.html')
  writeFileSync(html, readFileSync(html, 'utf8').replace('Export CSV', 'Download CSV'))
  run(0, '--approve')
  run(0)
  const after = readFileSync(join(cwd, 'docs/title.png'))
  const log = run(1, '--review-from', prior.cwd)
  assert.match(log, /CASE title .*pixels unchanged/)
  assert.match(log, /CASE weekly-export .*pixels changed/)
  const dir = join(cwd, 'drift-results', readdirSync(join(cwd, 'drift-results'))[0])
  assert.match(readFileSync(join(dir, 'step-review.md'), 'utf8'), /docs\/title.md:3[\s\S]*\(docs\/title\/report.html\)/)
  assert.deepEqual(readFileSync(join(dir, 'docs/title/before.png')), before)
  assert.deepEqual(readFileSync(join(dir, 'docs/title/after.png')), after)
  assert.deepEqual(readFileSync(join(prior.cwd, 'docs/export.png')), before)
  assert.deepEqual(readFileSync(join(cwd, 'docs/title.png')), after)
})

test('review rejects ambiguous or unmatched IDs without guessing or writing', t => {
  const prior = fixture(t)
  const { cwd, run } = fixture(t)
  const config = join(prior.cwd, 'screenshots.json')
  const [base] = JSON.parse(readFileSync(config))
  const review = ['--review-from', prior.cwd]
  writeFileSync(config, JSON.stringify([{ ...base, id: undefined }]))
  assert.match(run(2, ...review), /Previous .*requires an id/)
  writeFileSync(config, JSON.stringify([{ ...base, id: 'other' }]))
  assert.match(run(2, ...review), /current only: weekly-export, previous only: other/)
  writeFileSync(join(prior.cwd, base.doc), '\n3. Repeat.\n   ![Again](repeat.png)\n', { flag: 'a' })
  writeFileSync(config, JSON.stringify([base, { ...base, image: 'repeat.png' }]))
  assert.match(run(2, ...review), /Previous duplicate id weekly-export/)
  assert.match(run(2, ...review, '--approve'), /Usage/)
  assert.ok(!existsSync(join(cwd, 'drift-results')))
  writeFileSync(join(cwd, 'screenshots.json'), JSON.stringify([{ ...base, id: undefined }]))
  assert.match(run(2, ...review), /Current .*requires an id/)
  run(0)
})

test('a corrupt previous approval names its checkout and cannot produce a clean review', t => {
  const prior = fixture(t)
  const { cwd, run } = fixture(t)
  const image = join(prior.cwd, 'docs/export.png')
  writeFileSync(image, 'broken')
  assert.ok(run(2, '--review-from', prior.cwd).includes('Invalid approved PNG ' + image))
  assert.ok(!existsSync(join(cwd, 'drift-results')))
})

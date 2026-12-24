import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'

// Exercise the actual CLI on the runner's filesystem without a reference screenshot.
test('--init creates a PNG under a spaced path and refuses a different capture', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'Docshutter test '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const dir = 'docs/Getting Started'
  const doc = dir + '/First Run.md'
  const target = dir + '/tile.png'
  mkdirSync(join(cwd, dir), { recursive: true })
  mkdirSync(join(cwd, 'site'))
  writeFileSync(join(cwd, doc), '1. Inspect the tile.\n   ![Tile](tile.png)\n')
  writeFileSync(join(cwd, 'screenshots.json'), JSON.stringify([
    { doc, image: 'tile.png', route: '/tile.html', selector: '#tile' }
  ]))

  function init(color, expected) {
    writeFileSync(join(cwd, 'site/tile.html'),
      '<div id="tile" style="width:32px;height:24px;background:' + color + '"></div>')
    const result = spawnSync(process.execPath, [resolve('cli.js'), '--init', target],
      { cwd, encoding: 'utf8', timeout: 45000 })
    if (result.error) throw result.error
    const log = result.stdout + result.stderr
    assert.equal(result.status, expected, log)
    return log
  }

  assert.ok(init('red', 0).includes('CREATED ' + target))
  const first = readFileSync(join(cwd, target))
  assert.equal(PNG.sync.read(first).width, 32)
  assert.ok(init('blue', 2).includes('Baseline already exists at ' + target))
  assert.deepEqual(readFileSync(join(cwd, target)), first)
  assert.deepEqual(readdirSync(join(cwd, dir)).sort(), ['First Run.md', 'tile.png'])
})

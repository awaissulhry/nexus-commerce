import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

/** infra/factory/server/auto.sh tells a person which line starts the factory: it never names a compose file that is not there. */
const auto = readFileSync(fileURLToPath(new URL('../../infra/factory/server/auto.sh', import.meta.url)), 'utf8')
const startLine = /^start_line\(\) \{[\s\S]*?^\}/m.exec(auto)?.[0]
const home = mkdtempSync(join(tmpdir(), 'auto-'))
after(() => rmSync(home, { recursive: true }))
const folder = join(home, 'update-20260101-000000-0123456789')
const first = join(home, 'first.yml')
/** The function itself, with a Docker that remembers `remembered`. */
const said = (given, remembered = '') => execFileSync('bash', ['-uc', `docker() { echo "$remembered"; }; ${startLine}\nstart_line "$given"`], { env: { ...process.env, home, given, remembered, settings: '/s.env', db: 'x' }, encoding: 'utf8' }).trim()
const line = (file) => `docker compose --env-file /s.env -f ${file} up -d`

test('the line that starts the factory names a file that is there', () => {
  assert.ok(startLine, 'auto.sh has no start_line any more')
  // No folder, no file at all: words, never a path that is not there.
  assert.match(said(''), /^\(no compose file is here any more/)
  assert.match(said('', join(home, 'gone.yml')), /^\(no compose file/)
  // Before the first update: the file Docker remembers.
  writeFileSync(first, '')
  assert.equal(said('', first), line(first))
  // The update stopped before it wrote its copy: the one that runs.
  mkdirSync(folder)
  writeFileSync(join(home, 'compose.running.yml'), '')
  assert.equal(said(folder, first), line(join(home, 'compose.running.yml')))
  assert.equal(said('', first), line(join(home, 'compose.running.yml')))
  writeFileSync(join(folder, 'compose.before.yml'), '')
  assert.equal(said(folder, first), line(join(folder, 'compose.before.yml')))
})

test('every line that starts it comes from there', () => {
  assert.equal(auto.split('docker compose --env-file').length - 1, 1)
})

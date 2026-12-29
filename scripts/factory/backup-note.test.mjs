import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * infra/factory/server/backup.sh leaves a note for the app after each night. The script itself runs here, with a restic and a Docker that only pretend:
 * Docker's volume is a folder, and a copy fails where a file says so.
 */
const home = mkdtempSync(join(tmpdir(), 'backup-note-'))
after(() => rmSync(home, { recursive: true }))
const at = (...parts) => join(home, ...parts)
const volume = at('volume')
for (const folder of ['bin', 'volume', 'server', 'repo']) mkdirSync(at(folder))
const script = at('server', 'backup.sh')
copyFileSync(fileURLToPath(new URL('../../infra/factory/server/backup.sh', import.meta.url)), script)
writeFileSync(at('server', 'compose.yml'), 'name: factory-server\n')
writeFileSync(at('repo', 'data'), 'x'.repeat(100_000))
for (const secret of ['password', 'app.env', 'db.env']) writeFileSync(at(secret), 'made-up=1\n', { mode: 0o600 })
const program = (name, text) => (writeFileSync(at('bin', name), `#!/bin/bash\n${text}\n`), chmodSync(at('bin', name), 0o755))
program('restic', `case "$*" in version) cat "${at('version')}" ;; *" check "*) echo "$*" >>"${at('checks')}"; [ ! -e "${at('broken')}" ] || exit "$(cat "${at('broken')}")" ;; *"copy --from-repo"*) [ ! -e "${at('no-copy')}" ];; esac`)
writeFileSync(at('version'), 'restic 0.18.1 compiled with go1.25 on linux/amd64\n')
// What day it is, for `date +%u` alone.
program('date', `if [ "$1" = +%u ]; then cat "${at('day')}"; else exec /bin/date "$@"; fi`)
writeFileSync(at('day'), '3\n')
// run … --entrypoint sh IMAGE -c SCRIPT: the script runs here, on the folder that plays the volume.
program('docker', `[ "$1" = run ] || exit 0; [ ! -e "${at('no-docker')}" ] || exit 1; for last; do :; done; case "$*" in *"--entrypoint sh"*) exec bash -c "\${last//\\/files/${volume}}";; esac`)

function night({ copies = '', mode = [] } = {}) {
  writeFileSync(at('settings.env'), `FACTORY_BACKUP_REPOSITORY=${at('repo')}\nFACTORY_BACKUP_PASSWORD_FILE=${at('password')}\nFACTORY_BACKUP_COPIES=${copies}\nFACTORY_SECRETS_FILE=${at('app.env')}\nFACTORY_DB_SECRETS_FILE=${at('db.env')}\n`)
  const run = spawnSync('bash', [script, at('settings.env'), ...mode], { encoding: 'utf8', env: { ...process.env, PATH: `${at('bin')}:${process.env.PATH}` } })
  const file = join(volume, 'backup', 'last.json')
  return { status: run.status, said: run.stdout + run.stderr, note: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null }
}
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/

test('set up: the app expects a copy from now on', () => {
  const { status, note, said } = night({ copies: '/disk/one', mode: ['init'] })
  assert.equal(status, 0, said)
  assert.match(note.setUpAt, TIME)
  assert.deepEqual({ ...note, setUpAt: '' }, { version: 1, setUpAt: '', finishedAt: null, bytes: null, copies: 1, copiesDone: 0, copiedAt: null, checkedAt: null, damaged: false })
})

test('a night: when, how big, and that every copy went out; no path and no address in it', () => {
  const before = night({ copies: '/disk/one', mode: ['init'] }).note
  const { status, note, said } = night({ copies: '/disk/one s3:https://made-up.example/bucket' })
  assert.equal(status, 0, said)
  assert.equal(note.setUpAt, before.setUpAt)
  assert.match(note.finishedAt, TIME)
  assert.ok(note.bytes >= 100_000)
  assert.deepEqual([note.copies, note.copiesDone, note.copiedAt], [2, 2, note.finishedAt])
  assert.doesNotMatch(JSON.stringify(note), /disk|s3|example|repo|\//)
})

test('a copy that does not go out: the night fails as before, and the note keeps when the last one did', () => {
  const before = night({ copies: '/disk/one' }).note
  writeFileSync(at('no-copy'), '')
  const { status, note } = night({ copies: '/disk/one' })
  rmSync(at('no-copy'))
  assert.equal(status, 1)
  assert.deepEqual([note.copies, note.copiesDone, note.copiedAt], [1, 0, before.copiedAt])
  assert.match(note.finishedAt, TIME)
})

test('no other place set up', () => {
  assert.deepEqual([night().note.copies, night().status], [0, 0])
})

test('a note that cannot be left stops nothing', () => {
  writeFileSync(at('no-docker'), '')
  const { status, said } = night()
  rmSync(at('no-docker'))
  assert.equal(status, 0, said)
  assert.match(said, /the note for the app could not be left/)
  assert.match(said, /backup: done/)
})

test('damage found on a Sunday is kept in the note, the other places are still served, and each night looks again until it is good', () => {
  writeFileSync(at('day'), '7\n')
  writeFileSync(at('broken'), '11\n')
  const locked = night({ copies: '/disk/one' })
  assert.deepEqual([locked.status, locked.note.damaged, locked.note.checkedAt], [1, false, null])
  writeFileSync(at('broken'), '1\n')
  const sunday = night({ copies: '/disk/one' })
  rmSync(at('checks'))
  assert.deepEqual([sunday.status, sunday.note.damaged, sunday.note.copiesDone], [1, true, 1])
  assert.match(sunday.note.checkedAt, TIME)
  writeFileSync(at('day'), '1\n')
  assert.equal(night({ copies: '/disk/one' }).note.damaged, true)
  rmSync(at('broken'))
  const well = night({ copies: '/disk/one' })
  // After a damage all of the data is read, both nights: a tenth that is well proves nothing.
  assert.deepEqual(readFileSync(at('checks'), 'utf8').trim().split('\n').map((line) => line.split(' check ')[1]), ['--read-data', '--read-data'])
  assert.deepEqual([well.status, well.note.damaged], [0, false])
  assert.equal(night({ copies: '/disk/one' }).note.checkedAt, well.note.checkedAt)
})

test('a restic that is too old is said before anything is done', () => {
  writeFileSync(at('version'), 'restic 0.16.4 compiled with go1.22 on linux/amd64\n')
  const { status, said } = night()
  assert.equal(status, 2)
  assert.match(said, /restic is too old \(0\.16\)/)
})

test('each Sunday reads the next tenth: in ten weeks all of it', () => {
  writeFileSync(at('version'), 'restic 0.18.1 compiled with go1.25 on linux/amd64\n')
  writeFileSync(at('day'), '7\n')
  rmSync(at('checks'), { force: true })
  program('date', `case "$1" in +%u) cat "${at('day')}" ;; +%s) cat "${at('now')}" ;; *) exec /bin/date "$@" ;; esac`)
  for (let week = 0; week < 10; week++) {
    writeFileSync(at('now'), String(1_800_000_000 + week * 604_800))
    assert.equal(night().status, 0)
  }
  const parts = readFileSync(at('checks'), 'utf8').trim().split('\n').map((line) => /subset=(\d+)\/10$/.exec(line)?.[1])
  assert.deepEqual([...parts].sort((a, b) => a - b), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])
})

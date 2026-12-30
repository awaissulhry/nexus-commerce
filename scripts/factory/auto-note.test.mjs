import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * infra/factory/server/auto.sh leaves a note for the app at each look. The script itself runs here (`look`, what its timer runs), with a Docker, a GitHub and
 * an update.sh that only pretend: `how` says what the update does.
 */
const home = mkdtempSync(join(tmpdir(), 'auto-note-'))
after(() => rmSync(home, { recursive: true }))
const at = (...parts) => join(home, ...parts)
for (const folder of ['bin', 'volume', 'auto', 'new', 'repo']) mkdirSync(at(folder))
const OLD = `0123456789${'a'.repeat(30)}`
const NEW = `fedcba9876${'b'.repeat(30)}`
const settings = at('settings.env')
const runs = (commit) => writeFileSync(settings, `FACTORY_REGISTRY=ghcr.io/made-up\nFACTORY_IMAGE_TAG=sha-${commit.slice(0, 10)}\n`)
const program = (name, text) => (writeFileSync(at('bin', name), `#!/bin/bash\n${text}\n`), chmodSync(at('bin', name), 0o755))
copyFileSync(fileURLToPath(new URL('../../infra/factory/server/auto.sh', import.meta.url)), at('auto', 'auto.sh'))
writeFileSync(at('LIVE'), `commit ${NEW}\nwhen now\n${['api', 'migrate', 'web'].map((name) => `factory-${name} sha256:${'0'.repeat(64)}`).join('\n')}\n`)
program('systemctl', 'echo inactive')
program('docker', `case "$1 $2" in
  "ps "*) echo container ;;
  "inspect -f") case "$3" in *Created*) echo 2026-11-12T20:14:05.123456789Z ;; *Running*Health*) if [ -e "${at('sick')}" ]; then echo "true unhealthy"; else echo "true healthy"; fi ;; *Running*) echo true ;; esac ;;
  "run "*) for last; do :; done; exec bash -c "\${last//\\/files/${at('volume')}}" ;;
esac`)
program('curl', `[ ! -e "${at('no-github')}" ] || exit 22
out=/dev/stdout; while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; https://*) url=$1 ;; esac; shift; done
case "$url" in
  */git/ref/heads/main) echo '{"object":{"sha":"${'c'.repeat(40)}"}}' ;;
  */LIVE) cat "${at('LIVE')}" ;;
  */compare/cccc*) echo '{"status":"behind"}' ;;
  */compare/*) if [ -e "${at('older')}" ]; then echo '{"status":"behind"}'; else echo '{"status":"ahead"}'; fi ;;
  */commits/*) echo '{"sha":"${OLD}"}' ;;
  */update.sh) cp "${at('update.sh')}" "$out" ;;
  */${NEW}/*/auto.sh|*/${NEW}/*/backup.sh|*/${NEW}/*/restore-test.sh) [ -e "${at('new')}/$(basename "$url")" ] || exit 22; cp "${at('new')}/$(basename "$url")" "$out" ;;
  */check.sh) echo 'echo checked' >"$out" ;;
esac`)
writeFileSync(at('update.sh'), `# FACTORY_UPDATE_IMAGES
put() { sed -i.old "s/^FACTORY_IMAGE_TAG=.*/FACTORY_IMAGE_TAG=$1/" "${settings}"; }
folder="${home}/update-20261113-000000-${NEW.slice(0, 10)}"
if [ "$1" = back ]; then put sha-${OLD.slice(0, 10)}; exit 0; fi
case "$(cat "${at('how')}")" in
  disk) echo 'update: STOP: Docker has only 8 GB free. It needs 9 GB for the new images and the rehearsal' >&2; exit 2 ;;
  stop) echo 'update: STOP: the images cannot be downloaded' >&2; exit 2 ;;
  shut) mkdir -p "$folder"; put "$1"; exit 2 ;;
  half) mkdir -p "$folder"; : >"$folder/open"; put "$1"; exit 2 ;;
  *) put "$1" ;;
esac
`)

function look(how) {
  writeFileSync(at('how'), how)
  const run = spawnSync('bash', ['-c', `bash "${at('auto', 'auto.sh')}" look >>"${at('auto', 'auto.log')}" 2>&1`], { env: { ...process.env, FACTORY_SETTINGS: settings, PATH: `${at('bin')}:${process.env.PATH}` } })
  return { ...JSON.parse(readFileSync(at('volume', 'auto', 'last.json'), 'utf8')), status: run.status }
}
function start() {
  runs(OLD)
  for (const name of ['trouble', 'full', 'failed', 'tried', 'silent', 'said']) rmSync(at('auto', name), { force: true })
  rmSync(at(`update-20261113-000000-${NEW.slice(0, 10)}`), { recursive: true, force: true })
  writeFileSync(at('auto', 'state'), 'on since made-up\n')
}
const old = (path, hours) => utimesSync(path, new Date(Date.now() - hours * 3_600_000), new Date(Date.now() - hours * 3_600_000))
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/
const wrong = (note) => note.trouble && [note.trouble.code, note.trouble.build, note.trouble.free, note.trouble.need]

test('a build that goes in: which one runs, since when, and nothing is wrong; no path and no address in the note', () => {
  start()
  const note = look('well')
  assert.match(note.lookedAt, TIME)
  assert.deepEqual({ ...note, lookedAt: '' }, { version: 1, lookedAt: '', on: true, build: `sha-${NEW.slice(0, 10)}`, runsSince: '2026-11-12T20:14:05Z', trouble: null, status: 0 })
  assert.doesNotMatch(JSON.stringify(note), /\/|ghcr|made-up/)
})

test('a disk that is too full: said with its numbers, asked again after an hour, however often; and over when it went in', () => {
  start()
  const first = look('disk')
  assert.deepEqual(wrong(first), ['DISK', `sha-${NEW.slice(0, 10)}`, 8, 9])
  assert.equal(first.build, `sha-${OLD.slice(0, 10)}`)
  // Within the hour nothing is tried, and it stays said.
  assert.deepEqual(wrong(look('well')), wrong(first))
  for (let hour = 0; hour < 4; hour++) {
    old(at('auto', 'full'), 2)
    assert.equal(look('disk').trouble.since, first.trouble.since)
  }
  old(at('auto', 'full'), 2)
  assert.deepEqual([look('well').trouble, look('well').build], [null, `sha-${NEW.slice(0, 10)}`])
})

test('a build that cannot be loaded is said after the third try, not before', () => {
  start()
  assert.deepEqual([look('stop').trouble, look('stop').trouble], [null, null])
  assert.deepEqual(wrong(look('stop')), ['STOPPED', `sha-${NEW.slice(0, 10)}`, null, null])
})

test('a build whose pages do not open: the one before it is back', () => {
  start()
  const note = look('shut')
  assert.deepEqual([wrong(note)[0], note.build], ['BACK', `sha-${OLD.slice(0, 10)}`])
  assert.equal(wrong(look('well'))[0], 'BACK') // it is not tried again, and stays said
})

test('a build that is open but not whole: help is asked for until every program is well', () => {
  start()
  writeFileSync(at('sick'), '')
  assert.equal(wrong(look('half'))[0], 'HELP')
  assert.equal(wrong(look('well'))[0], 'HELP')
  rmSync(at('sick'))
  assert.equal(look('well').trouble, null)
})

test('a build that was given up is still said when help came', () => {
  start()
  writeFileSync(at('auto', 'failed'), `sha-${NEW.slice(0, 10)}\n`)
  writeFileSync(at('auto', 'trouble'), `HELP sha-${OLD.slice(0, 10)} 2026-11-13T00:00:00Z null null\n`)
  assert.equal(wrong(look('well'))[0], 'STOPPED')
})

test('no answer from GitHub: said after a day, over with the first answer', () => {
  start()
  writeFileSync(at('no-github'), '')
  assert.equal(look('well').trouble, null)
  old(at('auto', 'silent'), 25)
  assert.equal(wrong(look('well'))[0], 'SILENT')
  rmSync(at('no-github'))
  assert.equal(look('well').trouble, null)
})

test('an update that was cut, until its lock is gone', () => {
  start()
  runs(NEW)
  mkdirSync(at('.update.lock'))
  old(at('.update.lock'), 1)
  assert.equal(wrong(look('well'))[0], 'CUT')
  // The lock is gone, but a program stands still: not over.
  rmSync(at('.update.lock'), { recursive: true })
  writeFileSync(at('sick'), '')
  assert.equal(wrong(look('well'))[0], 'HELP')
  rmSync(at('sick'))
  assert.equal(look('well').trouble, null)
})

const read = (...parts) => readFileSync(at(...parts), 'utf8')
const REAL = readFileSync(fileURLToPath(new URL('../../infra/factory/server/auto.sh', import.meta.url)), 'utf8')
const COPY = '#!/bin/bash\n# FACTORY_BACKUP_REPOSITORY\n'

test('after a build went in well its own helpers take their places, the ones before stay beside', () => {
  start()
  writeFileSync(at('repo', 'backup.sh'), `${COPY}# old\n`)
  writeFileSync(at('new', 'backup.sh'), `${COPY}# new\n`)
  writeFileSync(at('new', 'auto.sh'), `${REAL}# new\n`)
  look('stop') // it did not go in: nothing is renewed
  assert.deepEqual([read('repo', 'backup.sh'), read('auto', 'auto.sh')], [`${COPY}# old\n`, REAL])
  assert.equal(look('well').status, 0)
  assert.deepEqual([read('repo', 'backup.sh'), read('repo', 'backup.sh.before')], [`${COPY}# new\n`, `${COPY}# old\n`])
  assert.deepEqual([read('auto', 'auto.sh'), read('auto', 'auto.sh.before')], [`${REAL}# new\n`, REAL])
  assert.match(read('auto', 'helpers'), /^fedcba9876, since \d{4}-/)
  assert.equal(look('well').trouble, null) // the new one looks from now on
})

test('a renewal that was cut before the move leaves the old one; one that may not be written stops nothing', () => {
  start()
  writeFileSync(at('auto', 'auto.sh.new'), REAL.slice(0, 500))
  assert.equal(look('well').status, 0)
  start()
  mkdirSync(at('repo', 'backup.sh.new')) // its place is taken: as a folder that this user may not write in
  writeFileSync(at('new', 'backup.sh'), `${COPY}# newer\n`)
  const note = look('well')
  assert.ok(read('auto', 'auto.log').includes(`this user may not write in ${at('repo')}: the old backup.sh works on`))
  rmSync(at('repo', 'backup.sh.new'), { recursive: true, force: true })
  assert.deepEqual([note.status, note.build, note.trouble, read('repo', 'backup.sh')], [0, `sha-${NEW.slice(0, 10)}`, null, `${COPY}# new\n`])
})

test('what stood there before the first renewal is kept for good: a person can have changed it', () => {
  start()
  writeFileSync(at('new', 'backup.sh'), `${COPY}# newest\n`)
  look('well')
  assert.deepEqual([read('repo', 'backup.sh'), read('repo', 'backup.sh.before'), read('repo', 'backup.sh.first')], [`${COPY}# newest\n`, `${COPY}# new\n`, `${COPY}# old\n`])
})

test('a helper that is cut, is something else or does not work here is not taken', () => {
  const [auto, backup] = [read('auto', 'auto.sh'), read('repo', 'backup.sh')]
  for (const [name, text] of [['auto.sh', `${REAL.slice(0, 9000)}\nif`], ['auto.sh', REAL.replace('status() {', 'status() { return 1\n')], ['backup.sh', '404: Not Found\n'], ['backup.sh', '']]) {
    start()
    writeFileSync(at('new', 'auto.sh'), auto)
    writeFileSync(at('new', 'backup.sh'), backup)
    writeFileSync(at('new', name), text)
    assert.equal(look('well').status, 0)
    assert.deepEqual([read('auto', 'auto.sh') === auto, read('repo', 'backup.sh') === backup], [true, true], `${name}: ${text.slice(0, 20)}`)
  }
})

// `on` asks a person in a terminal: `script` gives it one. A machine without the two programs leaves these out (the server and the checks have them).
const canOn = ['script', 'flock'].every((name) => spawnSync('bash', ['-c', `command -v ${name}`]).status === 0)
/** `on` from another folder, as the Owner's line runs it; `before`: what the machine does meanwhile. */
function on(text, before = '', how = 'well') {
  mkdirSync(at('download'), { recursive: true })
  writeFileSync(at('download', 'factory-auto.sh'), text)
  writeFileSync(at('how'), how)
  const env = { ...process.env, FACTORY_SETTINGS: settings, FACTORY_AUTO_NO_TIMER: '1', FACTORY_AUTO_PATIENCE: '1', FACTORY_AUTO_TOOLS: `https://made.up/${NEW}/server`, PATH: `${at('bin')}:${process.env.PATH}` }
  return spawnSync('bash', ['-c', `${before}\n(sleep 1; echo YES; sleep 6) | script -qec "bash '${at('download', 'factory-auto.sh')}' on" /dev/null`], { env, encoding: 'utf8' })
}

test('`on` waits for a look that runs, moves the scripts into place and keeps the one of before', { skip: !canOn }, () => {
  start()
  runs(NEW) // nothing waits: only the scripts change
  for (const name of ['auto.sh.first', 'auto.sh.before']) rmSync(at('auto', name), { force: true })
  // A script that runs reads its old file to the end, although the new one is longer in front: the running one says so afterwards.
  const running = `#!/bin/bash\nexec 9>"${at('auto', 'lock')}"; flock 9\n: >"${at('begun')}"\nsleep 3\necho whole >"${at('ended')}"\n`
  writeFileSync(at('auto', 'auto.sh'), running)
  const run = on(REAL, `bash "${at('auto', 'auto.sh')}" & until [ -e "${at('begun')}" ]; do sleep 0.1; done`)
  assert.match(run.stdout, /a look runs now[^]*DONE\. The factory runs the build sha-fedcba9876/)
  assert.equal(read('ended'), 'whole\n')
  assert.deepEqual([read('auto', 'auto.sh') === REAL, read('auto', 'auto.sh.first') === running, read('auto', 'auto.sh.before') === running], [true, true, true])
  assert.match(read('auto', 'update.sh'), /FACTORY_UPDATE_IMAGES/)
})

test('`on` that could not put the waiting build in says so, and why; never DONE with the old one', { skip: !canOn }, () => {
  start()
  const full = on(REAL, '', 'disk')
  assert.match(full.stdout, /a finished build waits and did not go in: sha-fedcba9876\. The disk is too full: 8 GB free, it needs 9 GB[^]*runs the build sha-0123456789, as before/)
  assert.doesNotMatch(full.stdout, /DONE/)
  start()
  const well = on(REAL)
  assert.match(well.stdout, /DONE\. The factory runs the build sha-fedcba9876/)
  assert.doesNotMatch(well.stdout, /did not go in/)
})

test('`on` says DONE only when it could be read which build waits, and when every program of it runs', { skip: !canOn }, () => {
  const live = readFileSync(at('LIVE'), 'utf8')
  const says = (words, how = 'well', before = '') => {
    const { stdout } = on(REAL, before, how)
    assert.match(stdout, words)
    assert.doesNotMatch(stdout, /DONE/)
  }
  try {
    start()
    // The tools arrive, and then GitHub is gone.
    says(/GitHub does not answer: nobody can say now[^]*runs the build sha-0123456789, as before/, 'well', `(sleep 0.8; for n in $(seq 40); do [ -e "${at('auto', 'said')}" ] && ! [ -s "${at('auto', 'said')}" ] && { : >"${at('no-github')}"; break; }; sleep 0.05; done) &`)
    rmSync(at('no-github'), { force: true })
    start()
    writeFileSync(at('LIVE'), `${live}something else\n`)
    says(/the file LIVE on GitHub is not as it must be: nothing goes in until it is right/)
    start()
    writeFileSync(at('LIVE'), live)
    writeFileSync(at('sick'), '')
    says(/ASK FOR HELP: it is on, but not every part of the factory works[^]*The build that is there: sha-fedcba9876/, 'half')
    rmSync(at('sick'), { force: true })
    start()
    says(/did not go in: sha-fedcba9876\. Read the words above\. It is tried again by itself[^,]*runs the build/, 'stop')
  } finally {
    writeFileSync(at('LIVE'), live)
    for (const name of ['no-github', 'sick']) rmSync(at(name), { force: true })
  }
})

test('`on` with tools that do not arrive changes nothing', { skip: !canOn }, () => {
  start()
  runs(NEW)
  const stood = '#!/bin/bash\n# the one of before\n'
  writeFileSync(at('auto', 'auto.sh'), stood)
  writeFileSync(at('no-github'), '')
  const run = on(REAL)
  rmSync(at('no-github'))
  assert.match(run.stdout, /STOP: update\.sh cannot be fetched: nothing was changed/)
  assert.equal(read('auto', 'auto.sh'), stood)
  writeFileSync(at('auto', 'auto.sh'), REAL)
})

test('a LIVE that names an older build is said once, not at every look', () => {
  start()
  writeFileSync(at('older'), '')
  writeFileSync(at('auto', 'auto.log'), '')
  const looks = [look('well'), look('well'), look('well')]
  rmSync(at('older'))
  assert.deepEqual(looks.map((each) => each.build), Array(3).fill(`sha-${OLD.slice(0, 10)}`))
  assert.equal(read('auto', 'auto.log').match(/is not newer than/g).length, 1)
  assert.equal(look('well').build, `sha-${NEW.slice(0, 10)}`) // and what is newer goes in as before
})

test('after a way back repo/compose.yml is the file that runs, where auto.sh works', () => {
  const text = readFileSync(fileURLToPath(new URL('../../infra/factory/server/update.sh', import.meta.url)), 'utf8')
  const line = text.match(/^ {2}if \[ -d "\$home\/auto" \] && \[ -f "\$home\/repo\/compose\.yml" \].*$/m)?.[0]
  assert.ok(line && text.indexOf(line) > text.indexOf('mv "$running_compose.new" "$running_compose"'))
  writeFileSync(at('compose.running.yml'), 'the old one\n')
  writeFileSync(at('repo', 'compose.yml'), 'the newer one\n')
  const run = spawnSync('bash', ['-c', `home="${home}"; running_compose="$home/compose.running.yml"; left=x; say() { echo "$*"; }\n${line}`], { encoding: 'utf8' })
  assert.deepEqual([run.status, run.stdout, read('repo', 'compose.yml')], [0, '', 'the old one\n'])
  for (const name of ['compose.running.yml', 'repo/compose.yml']) rmSync(at(name))
})

test('a build that a person went back from is not put in again: the next look waits for a newer one', () => {
  start()
  const text = readFileSync(fileURLToPath(new URL('../../infra/factory/server/update.sh', import.meta.url)), 'utf8')
  const noMore = text.match(/^no_more\(\) \{[^]*?^\}$/m)?.[0]
  assert.ok(noMore)
  // After the settings name the old build again, and before it starts: a start that needs help changes nothing about it.
  assert.match(text, /mv "\$settings\.new" "\$settings"[^]*\[ "\$left" = "\$old" \] \|\| no_more "\$left"[^]*start_build "\$from"/)
  const wentBack = () => spawnSync('bash', ['-c', `home="${home}"; say() { echo "$*"; }\n${noMore}\nno_more sha-${NEW.slice(0, 10)}`], { encoding: 'utf8' })
  assert.match(wentBack().stdout, /does not go in again by itself/)
  wentBack()
  assert.equal(read('auto', 'failed'), `sha-${NEW.slice(0, 10)}\n`) // once, however often
  const note = look('well')
  assert.deepEqual([wrong(note)?.[0], note.build], ['STOPPED', `sha-${OLD.slice(0, 10)}`])
  // A machine that puts nothing in by itself has no such folder: nothing is made there.
  const bare = spawnSync('bash', ['-c', `home="${at('nowhere')}"; say() { echo "$*"; }\n${noMore}\nno_more sha-${NEW.slice(0, 10)}`], { encoding: 'utf8' })
  assert.deepEqual([bare.status, bare.stdout], [0, ''])
})

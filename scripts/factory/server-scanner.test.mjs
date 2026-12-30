import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The virus scanner of the server (infra/factory/server): it can never make an update fail, it runs only where there is memory for it, a person's "off"
 * stays off, and it has no way to the internet, the database or the stored files. The functions of update.sh run here with a Docker that is made up.
 */
const read = (name) => readFileSync(fileURLToPath(new URL(`../../infra/factory/server/${name}`, import.meta.url)), 'utf8')
const update = read('update.sh')
const compose = read('compose.yml')
const part = update.slice(update.indexOf('free_memory() {'), update.indexOf('if [ "${1:-}" = scanner ]'))
const setting = /^setting\(\) .*$/m.exec(update)?.[0]

/** One run of the step. `docker` answers as the machine would; every `docker compose` line is written down. */
function step({ settings = 'FACTORY_IMAGE_TAG=sha-0123456789\n', compose: file = 'services:\n  scanner:\n', state = 'missing', free = '8000', starts = true, says = 'works: ClamAV 1' }) {
  const home = mkdtempSync(join(tmpdir(), 'scanner-'))
  writeFileSync(join(home, 'settings.env'), settings)
  writeFileSync(join(home, 'compose.running.yml'), file)
  writeFileSync(join(home, 'done'), '')
  const script = `set -euo pipefail
say() { echo "$*"; }
state() { echo "$state"; }
service() { echo "id-$1"; }
docker() {
  case "$1" in
    run) echo "$made_free" ;;
    exec) echo "$says"; [[ $says == works* ]] ;;
    compose) echo "up $(grep -c '^FACTORY_SCANNER=1' "$settings" || true)" >>"$home/done"; [ "$starts" = true ] || return 1 ;;
    stop) echo "stop $2" >>"$home/done" ;;
  esac
}
${setting}
SCANNER='scanner scanner-signatures'; SCANNER_NEEDS=3072; PG_IMAGE=pg; running_compose="$home/compose.running.yml"
${part}
scanner_step "$home/log" || true
echo THE-END`
  const env = { ...process.env, home, settings: join(home, 'settings.env'), state, made_free: free, starts: String(starts), says, FACTORY_SCANNER_WAIT: '0' }
  const words = execFileSync('bash', ['-c', script], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  assert.match(words, /THE-END\n$/)
  return { words, line: /^FACTORY_SCANNER=.*$/m.exec(readFileSync(join(home, 'settings.env'), 'utf8'))?.[0] ?? null, done: readFileSync(join(home, 'done'), 'utf8').trim().split('\n').filter(Boolean), rest: readFileSync(join(home, 'settings.env'), 'utf8') }
}

test('it starts when the machine has the memory, and says so only when it finds the test virus', () => {
  const good = step({})
  assert.match(good.words, /the virus scanner works: ClamAV 1\. Every file that people send is looked at now\n.*when the Owner has allowed it/)
  assert.equal(good.line, 'FACTORY_SCANNER=1')
  assert.match(good.rest, /^FACTORY_IMAGE_TAG=sha-0123456789$/m)
  const blind = step({ says: 'does not work: It does not find the test virus: its signatures are missing.' })
  assert.match(blind.words, /is OFF: it does not answer as it should \(does not work: It does not find the test virus/)
  assert.deepEqual([blind.line, blind.done], [null, ['up 1', 'up 0']])
})

test('with an old list of viruses it stays on, and the update says what that means', () => {
  const old = step({ says: 'works, but its list of viruses is 16 days old: ClamAV 1' })
  assert.match(old.words, /the virus scanner works\. Every file/)
  assert.match(old.words, /But its list of viruses is 16 days old: ClamAV 1\. It fetches a new one by itself: look again in ten minutes/)
  assert.equal(old.line, 'FACTORY_SCANNER=1')
  assert.doesNotMatch(step({}).words, /its list of viruses/)
})

test('without the memory, or when it cannot be started, it is off, in words, and the update goes on', () => {
  const small = step({ free: '900' })
  assert.match(small.words, /is OFF: it needs 3072 MB of free memory, and this machine has 900 MB/)
  assert.match(small.words, /customers and suppliers cannot add photos and files yet/)
  assert.deepEqual([small.line, small.done], [null, ['up 0']])
  assert.match(step({ free: '' }).words, /this machine has \? MB/)
  const broken = step({ starts: false })
  assert.match(broken.words, /is OFF: it could not be started/)
  assert.equal(broken.line, null)
})

test('one that runs well stays, whatever memory is left; a person’s 0 stays 0', () => {
  assert.match(step({ settings: 'FACTORY_SCANNER=1\n', state: 'healthy', free: '100' }).words, /works/)
  const off = step({ settings: 'FACTORY_SCANNER=0\n' })
  assert.match(off.words, /stays off, as a person wrote/)
  assert.deepEqual([off.line, off.done], ['FACTORY_SCANNER=0', ['up 0']])
})

test('back at a build that knows no scanner, a scanner that still runs is stopped', () => {
  const old = step({ compose: 'services:\n  redis:\n' })
  assert.deepEqual(old.done, ['stop id-scanner', 'stop id-scanner-signatures'])
})

test('the update never waits for it: not at the download, not at the start of the programs, not in its answer', () => {
  assert.match(update, /^NEEDED="postgres redis migrate app-login \$PROGRAMS"/m)
  assert.match(update, /pull -q \$NEEDED /)
  assert.equal(update.match(/ up -d (?!--no-deps \$SCANNER)(?!\$\{2:-\$PROGRAMS\})/g), null)
  // Each call: nothing in it ends the script.
  const calls = update.match(/^ *scanner_step .*$/gm)
  assert.equal(calls.length, 3)
  for (const call of calls) assert.match(call, / \|\| true$/)
  assert.doesNotMatch(update.match(/^PROGRAMS=.*$/m)[0], /scanner/)
})

/** The lines of one service of compose.yml. */
const block = (name) => compose.split(/^(?= {2}\S)/m).find((one) => one.startsWith(`  ${name}:\n`))

test('compose.yml: the scanner is off by itself, one fixed image, an ordinary user, no way out, and nobody waits for it', () => {
  for (const name of ['scanner', 'scanner-signatures']) {
    const lines = block(name)
    assert.match(lines, /^ {4}scale: \$\{FACTORY_SCANNER:-0\}$/m)
    assert.match(lines, /^ {4}user: clamav$/m)
    assert.match(lines, /^ {4}cap_drop: \[ALL\]$/m)
    assert.match(lines, /^ {4}mem_limit: \d+m$/m)
    assert.doesNotMatch(lines, /env_file|secrets|factory_files|ports:/i)
  }
  assert.match(block('scanner'), /image: &scanner-image clamav\/clamav:[\d.]+@sha256:[0-9a-f]{64}$/m)
  assert.match(block('scanner'), /^ {4}networks: \[scan\]$/m)
  assert.match(block('scanner'), /scanner_signatures:\/var\/lib\/clamav:ro$/m)
  assert.match(block('scanner'), /'AlertExceedsMax yes'/)
  assert.match(block('scanner'), /'AlertEncryptedArchive yes'/)
  // So one that goes over a limit is always said.
  const megabytes = (name) => Number(new RegExp(`'${name} (\\d+)M'`).exec(compose)[1])
  assert.ok(megabytes('MaxFileSize') > megabytes('MaxScanSize'))
  assert.match(block('scanner-signatures'), /^ {4}networks: \[signatures\]$/m)
  assert.match(compose, /^ {2}scan:\n {4}internal: true$/m)
  assert.equal(compose.match(/^ {6}scanner(-signatures)?:$/gm), null)
  // The two limits and 1 GB of air are what update.sh asks for.
  const limits = ['scanner', 'scanner-signatures'].reduce((sum, name) => sum + Number(/mem_limit: (\d+)m/.exec(block(name))[1]), 0)
  assert.ok(Number(/^SCANNER_NEEDS=(\d+)/m.exec(update)[1]) >= limits + 900)
})

test('compose.yml: the scanner takes the largest file that the programs take', () => {
  const rules = readFileSync(fileURLToPath(new URL('../../apps/factory-api/src/platform/files/multipart/rules.ts', import.meta.url)), 'utf8')
  const largest = Number(/TENANT_LARGE_FILE_MAX_BYTES = (\d+) \* MIB/.exec(rules)[1])
  for (const limit of ['StreamMaxLength', 'MaxFileSize']) assert.ok(Number(new RegExp(`${limit} (\\d+)M`).exec(compose)[1]) > largest, limit)
})

test('compose.yml: a newer list in the folder is loaded, once for each; the same, an older or an unreadable one, or a scanner that does not answer, is left alone', () => {
  const from = compose.indexOf('        told=\n')
  const loop = compose.slice(from, compose.indexOf('        done &\n', from)).replaceAll('$$', '$')
  /** The scanner's own lines for five minutes, beside these lists; the scanner is made up, and uses the number `uses` until it is told to load. */
  const minutes = (lists, uses) => {
    const folder = mkdtempSync(join(tmpdir(), 'signatures-'))
    for (const [name, head] of Object.entries(lists)) writeFileSync(join(folder, name), head)
    writeFileSync(join(folder, 'uses'), uses)
    const script = `set -eu
minute=0; scanner=1
sleep() { minute=$((minute + 1)); [ "$minute" -le 5 ]; }
kill() { :; }
nc() { read -r asked; case "$asked" in VERSION) cat "${folder}/uses" ;; RELOAD) echo RELOADING ;; esac; }
${loop.replaceAll('/var/lib/clamav', folder)}        done
`
    return execFileSync('sh', ['-c', script], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  }
  const list = (number) => `ClamAV-VDB:13 Dec 2026 07-26 +0000:${number}:355000:90:X:X:seed:1${' '.repeat(400)}`
  const loads = (from, to) => [`scanner: it uses the signatures ${from}, and ${to} are there; it loads them now`, 'RELOADING']
  assert.deepEqual(minutes({ 'daily.cvd': list(28210) }, 'ClamAV 1.4.7/27927/Sun Mar  1 07:26:00 2026'), loads(27927, 28210))
  // Fetched as differences it has another name; for a moment both are there.
  assert.deepEqual(minutes({ 'daily.cvd': list(27927), 'daily.cld': list(28210) }, 'ClamAV 1.4.7/27927/x'), loads(27927, 28210))
  for (const uses of ['ClamAV 1.4.7/28210/x', 'ClamAV 1.4.7/28211/x', 'ClamAV 1.4.7', '']) assert.deepEqual(minutes({ 'daily.cvd': list(28210) }, uses), [], uses)
  assert.deepEqual(minutes({}, 'ClamAV 1.4.7/28210/x'), [])
  assert.deepEqual(minutes({ 'daily.cvd': 'half a file' }, 'ClamAV 1.4.7/28210/x'), [])
})

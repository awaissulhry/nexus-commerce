// ci-report.mjs: a test tool that died is named as that and not as a red test, and an affected run is judged by all it ran.
// Run: node --test scripts/factory/ci-report.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const TOOL = fileURLToPath(new URL('./ci-report.mjs', import.meta.url))
let at = ''
beforeEach(() => {
  at = mkdtempSync(join(tmpdir(), 'ci-report-'))
  writeFileSync(join(at, 'floor.json'), JSON.stringify({ quickCheck: { 'unit-domain': { min: 5 }, 'unit-web': { min: 5 } } }))
})
afterEach(() => rmSync(at, { recursive: true, force: true }))

const run = (...args) => {
  const done = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } })
  return { status: done.status, said: `${done.stdout}${done.stderr}` }
}
const report = (passed, failed = []) =>
  JSON.stringify({ numPassedTests: passed, numFailedTests: failed.length, testResults: [{ name: 'a.vitest.test.ts', status: failed.length > 0 ? 'failed' : 'passed', assertionResults: failed.map((title) => ({ status: 'failed', fullName: title })) }] })
function record(part, exit, { shard, scope = 'full', json, log } = {}) {
  const files = join(at, `${part}${shard ?? ''}`.replace('/', '-'))
  writeFileSync(`${files}.exit`, `${exit}\n`)
  if (json !== undefined) writeFileSync(`${files}.report`, json)
  if (log !== undefined) writeFileSync(`${files}.log`, log)
  const done = run('record', '--part', part, ...(shard ? ['--shard', shard] : []), '--kind', 'vitest', '--scope', scope, '--input', `${files}.report`, ...(log === undefined ? [] : ['--log', `${files}.log`]), '--exit-file', `${files}.exit`, '--out', join(at, 'results'))
  assert.equal(done.status, 0, done.said)
}
const summary = (sources = 1) => run('summary', '--check', 'quickCheck', '--results', join(at, 'results'), '--floor', join(at, 'floor.json'), '--sources', String(sources))

const HEAP = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n'

describe('ci-report', () => {
  it('a tool without memory: it died, no test was red, and the check stays red', () => {
    record('unit-domain', 0, { json: report(9) })
    for (const n of [1, 2]) record('unit-web', 134, { shard: `${n}/2`, scope: 'affected', log: ` RUN  v4\n${HEAP}` })
    const done = summary()
    assert.equal(done.status, 1)
    assert.match(done.said, /\*\*The tool died in 2 job\(s\): unit-web 1\/2, unit-web 2\/2\. No test was red\. The check stays red/)
    assert.match(done.said, /shard 1: THE TOOL DIED \(exit 134: it stopped itself, no memory was left\); no test was red/)
    assert.doesNotMatch(done.said, /Failing tests|no related test ran/)
  })
  it('names the tests that were red before it died', () => {
    record('unit-domain', 0, { json: report(9) })
    record('unit-web', 137, { log: ' ❯ src/a.vitest.test.ts (3 tests | 1 failed) 12ms\n     \u001b[31m×\u001b[39m adds up 3ms\n' })
    const { said } = summary()
    assert.match(said, /THE TOOL DIED \(exit 137: the machine killed it\); 1 test\(s\) were red until then/)
    assert.match(said, /1 test\(s\) were red\. The check stays red/)
    assert.match(said, /#### Failing tests[\s\S]*adds up/)
  })
  it('a worker that ended, with a report: the same words', () => {
    record('unit-domain', 0, { json: report(9) })
    record('unit-web', 1, { json: report(20), log: 'Error: [vitest-pool]: Worker forks emitted error.\nCaused by: Error: Worker exited unexpectedly\n' })
    assert.match(summary().said, /THE TOOL DIED \(exit 1: one of its workers ended\); no test was red/)
  })
  it('without the output nobody can say more', () => {
    record('unit-domain', 0, { json: report(9) })
    record('unit-web', 134)
    const { said } = summary()
    assert.match(said, /THE TOOL DIED \(exit 134: it stopped itself\); its output was not kept, so nobody can say whether a test was red/)
    assert.match(said, /unit-web\. Whether a test was red there, nobody can say\./)
  })
  it('a red test is a red test, and nothing is said to have died', () => {
    record('unit-domain', 0, { json: report(9) })
    record('unit-web', 1, { json: report(20, ['adds up']), log: '     × adds up 3ms\n' })
    const done = summary()
    assert.equal(done.status, 1)
    assert.match(done.said, /1 failed/)
    assert.doesNotMatch(done.said, /died/i)
  })
  it('an affected run: a part with nothing to run is fine beside one that ran in full, and that one is held to its floor', () => {
    record('unit-domain', 0, { scope: 'affected' })
    record('unit-web', 0, { json: report(9) })
    const done = summary()
    assert.equal(done.status, 0, done.said)
    assert.match(done.said, /9 test\(s\) ran in 2 part\(s\).*run in full, because the change is central: unit-web/)
    record('unit-web', 0, { json: report(2) })
    assert.match(summary().said, /ran 2 < floor 5/)
  })
  it('sources changed and no test ran at all: red', () => {
    for (const part of ['unit-domain', 'unit-web']) record(part, 0, { scope: 'affected' })
    assert.equal(summary(3).status, 1)
    assert.equal(summary(0).status, 0)
    assert.equal(readdirSync(join(at, 'results')).length, 2)
    assert.equal(JSON.parse(readFileSync(join(at, 'results', 'unit-web.json'), 'utf8')).note, null)
  })
})

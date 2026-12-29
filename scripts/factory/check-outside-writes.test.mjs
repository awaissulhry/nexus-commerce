// check-outside-writes.mjs, proven on a small made-up server: what is a fault, and what is not.
// Run: node --test scripts/factory/check-outside-writes.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const GUARD = fileURLToPath(new URL('./check-outside-writes.mjs', import.meta.url))
const made = []
afterEach(() => made.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

/** A route whose handler writes in a command, reads beside it, and calls helpers of another file. */
const SERVER = {
  'modules/notes/routes.ts': "import { writeNote } from './notes'\nexport const routes = async (app) => {\n  app.get('/notes', async (request) => request.withClient((client) => client.note.create({})))\n  app.post('/notes', async (request) => writeNote(request))\n}\n",
  'modules/notes/notes.ts': "import { command } from '../../core/command'\nexport async function writeNote(request) {\n  await request.withClient((client) => client.note.findMany({}))\n  return command(request, { name: 'notes.write' }, async ({ tx }) => {\n    const client = tx\n    await client.note.create({ data: {} })\n    return null\n  })\n}\nexport async function nobodyCalls(client) {\n  await client.note.deleteMany({})\n}\n",
  'core/command.ts': 'export const command = async (caller, spec, work) => work(caller)\n',
}
function guard(over = {}) {
  const root = mkdtempSync(join(tmpdir(), 'outside-writes-'))
  made.push(root)
  for (const [path, text] of Object.entries({ ...SERVER, ...over })) {
    const at = join(root, 'apps/factory-api/src', path)
    mkdirSync(dirname(at), { recursive: true })
    writeFileSync(at, text)
  }
  symlinkSync(fileURLToPath(new URL('../../node_modules', import.meta.url)), join(root, 'node_modules'))
  const run = spawnSync(process.execPath, [GUARD, root], { encoding: 'utf8' })
  return { status: run.status, said: `${run.stdout}${run.stderr}` }
}
const fault = (over, words) => {
  const run = guard(over)
  assert.equal(run.status, 1, run.said)
  assert.match(run.said, /^check-outside-writes: 1 problem/)
  assert.match(run.said, words)
}
const handler = (body, before = '') => ({ 'modules/notes/routes.ts': `${before}export const routes = async (app) => {\n  app.post('/notes', ${body})\n}\n` })

describe('check-outside-writes', () => {
  it('a write in a command, a read beside it, a question by GET, and a function that no route reaches are no fault', () => {
    const run = guard()
    assert.equal(run.status, 0, run.said)
    assert.match(run.said, /ok \(1 write routes; 0 small mark/)
  })
  it('finds a write in the handler itself', () => {
    fault(handler('async (request) => request.withClient((client) => client.note.update({}))'), /modules\/notes\/routes\.ts:2 {2}\(handler\) writes note\.update beside a command/)
  })
  it('finds it behind a helper of another file, a name of its own there, and a whole file as one name', () => {
    fault(handler('async (request) => mark(request)', "import { nobodyCalls as mark } from './notes'\n"), /modules\/notes\/notes\.ts:11 {2}nobodyCalls writes note\.deleteMany/)
    fault(handler('async (request) => notes.nobodyCalls(request)', "import * as notes from './notes'\n"), /nobodyCalls writes note\.deleteMany/)
    fault({ ...handler('async (request) => mark(request)', "import { mark } from './all'\n"), 'modules/notes/all.ts': "export { nobodyCalls as mark } from './notes'\n" }, /nobodyCalls writes note\.deleteMany/)
  })
  it('finds it in a function inside the handler, after the command, and in raw words of the database', () => {
    fault(handler("async (request) => {\n    const mark = (db) => db.note.upsert({})\n    await command(request, {}, async () => null)\n    await request.withClient(mark2)\n    return mark(request)\n  }"), /\(handler\) writes note\.upsert/)
    fault(handler('async (request) => request.withClient((db) => db.$executeRaw`DELETE FROM "Note"`)'), /\(handler\) writes \$executeRaw beside/)
  })
  it('finds a transaction of its own: what is written in it goes by the name of a command’s', () => {
    fault(handler('async (request) => request.withClient((client) => client.$transaction(async (tx) => tx.note.create({})))'), /\(handler\) writes \$transaction beside/)
  })
  it('the gateway has a door of its own', () => {
    const run = guard({ ...handler('async (request) => call(request)', "import { call } from '../../platform/gateway/gateway'\n"), 'platform/gateway/gateway.ts': 'export async function call(client) {\n  await client.integrationCall.create({})\n}\n' })
    assert.equal(run.status, 0, run.said)
  })
})

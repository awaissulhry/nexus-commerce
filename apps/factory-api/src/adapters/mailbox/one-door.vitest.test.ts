import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'

// scripts/factory/check-mailbox-reading.mjs, proven on plants: a small made-up repository with one file, and the guard on it.

const GUARD = fileURLToPath(new URL('../../../../../scripts/factory/check-mailbox-reading.mjs', import.meta.url))
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function guard(plant?: { readonly path: string; readonly text: string }) {
  const root = plant ? mkdtempSync(join(tmpdir(), 'factory-mailbox-reading-')) : null
  if (root && plant) {
    roots.push(root)
    mkdirSync(dirname(join(root, plant.path)), { recursive: true })
    writeFileSync(join(root, plant.path), plant.text)
  }
  const run = spawnSync(process.execPath, [GUARD, ...(root ? [root] : [])], { encoding: 'utf8' })
  return { status: run.status, output: `${run.stdout}${run.stderr}` }
}

const MODULE = 'apps/factory-api/src/modules/sales/inbox.ts'

describe('check-mailbox-reading', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('passes on the repository', () => {
    expect(guard()).toMatchObject({ status: 0, output: expect.stringMatching(/^check-mailbox-reading: ok/) })
  })

  it.each<[string, string, string, RegExp]>([
    ['a reading server', MODULE, "export const host = 'imap.mail.example'\n", /inbox\.ts:1 {2}names a reading server/],
    ['a reading address', MODULE, 'export const at = (host: string) => `imaps://${host}`\n', /names a reading server/],
    ['the port as a number', MODULE, 'export const port = 993\n', /names port 993/],
    ['the port as a text', 'packages/factory-domain/src/email/other.ts', "export const port = '995'\n", /email\/other\.ts:1 {2}names port 995/],
    ['a word to a mailbox', MODULE, 'export const all = (n: number) => `UID FETCH ${n} (BODY[TEXT])`\n', /speaks to a mailbox/],
    ['opening it for writing', MODULE, "export const open = 'SELECT INBOX'\n", /speaks to a mailbox/],
    ['a client', MODULE, "import { ImapFlow } from 'imapflow'\nexport { ImapFlow }\n", /imports imapflow/],
    ['a client loaded later', MODULE, "export const load = () => import('node-imap')\n", /imports node-imap/],
    ['the mail service’s own interface', 'apps/factory-api/src/adapters/mail/read.ts', "export const url = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'\n", /reading interface/],
    ['the door, from a module', MODULE, "import { lookForReturned } from '../../adapters/mailbox/imap'\nexport { lookForReturned }\n", /imports the reading door/],
    ['the door, from another file beside it', 'apps/factory-api/src/adapters/mailbox/second.ts', "export { lookForReturned } from './imap'\n", /imports the reading door/],
  ])('fails on %s', (_label, path, text, expected) => {
    const run = guard({ path, text })
    expect(run.status, run.output).toBe(1)
    expect(run.output).toMatch(expected)
  })

  it.each<[string, string, string, RegExp]>([
    ['a connection of one’s own in a module', MODULE, "import { connect } from 'node:net'\nexport { connect }\n", /inbox\.ts:1 {2}names the module node:net/],
    ['one that is loaded later', MODULE, "export const load = () => import('tls')\n", /names the module tls/],
    ['one by its name in a variable', MODULE, "const name = 'node:tls'\nexport const load = () => import(name)\n", /names the module node:tls/],
    ['one from the program itself', MODULE, "export const net = process.getBuiltinModule('net')\n", /names the module net/],
    ['one in test support', 'apps/factory-api/src/platform/x/testing.ts', "import { connect } from 'node:tls'\nexport { connect }\n", /names the module node:tls/],
    ['one in a script beside src', 'packages/factory-db/scripts/read.mjs', "import net from 'net'\nexport default net\n", /scripts\/read\.mjs:1 {2}names the module net/],
    ['one in the web', 'apps/factory-web/src/lib/x.ts', "import { connect } from 'node:tls'\nexport { connect }\n", /names the module node:tls/],
    ['a package that reads mail', 'apps/factory-api/package.json', '{ "dependencies": { "imapflow": "1.0.0" } }', /factory-api\/package\.json {2}holds imapflow/],
    ['one in the whole project', 'package.json', '{ "dependencies": { "mail-listener5": "2.1.1" } }', /^ {2}package\.json {2}holds mail-listener5/m],
    ['a mail service’s general package', 'apps/factory-web/package.json', '{ "dependencies": { "@microsoft/microsoft-graph-client": "3.0.7", "googleapis": "144.0.0" } }', /holds @microsoft\/microsoft-graph-client[^]*holds googleapis/],
    ['such a package under another name', 'packages/factory-domain/package.json', '{ "devDependencies": { "helper": "npm:node-imap@1" } }', /holds helper, which reads mail/],
  ])('fails on %s', (_label, path, text, expected) => {
    const run = guard({ path, text })
    expect(run.status, run.output).toBe(1)
    expect(run.output).toMatch(expected)
  })

  it('holds the wall word for word: another sentence, another server, another thing given out, a second place that writes', () => {
    const path = 'apps/factory-api/src/adapters/mailbox/imap.ts'
    const wall = readFileSync(fileURLToPath(new URL('./imap.ts', import.meta.url)), 'utf8')
    expect(guard({ path, text: wall })).toMatchObject({ status: 0 })
    for (const [from, to, said] of [
      ['  /^LOGOUT$/,\n', '  /^LOGOUT$/,\n  /^NOOP$/,\n', 'the sentences it may say'],
      ['FROM CONTENT-TYPE IN-REPLY-TO REFERENCES\\)', 'FROM SUBJECT CONTENT-TYPE IN-REPLY-TO REFERENCES\\)', 'the sentences it may say'],
      ["host: 'imap.gmail.com'", "host: 'imap.other.example'", 'the servers it reads'],
      ['class Talk {', 'export class Talk {', 'what it gives to others'],
      ['    if (!ALLOWED.some(', '    if (false && !ALLOWED.some(', 'the line that refuses every other sentence'],
      ["    this.socket.write(`${tag} ${command}\\r\\n`)\n", '', 'the places where it writes'],
      ['    const lines: (readonly Piece[])[] = []\n', '    const lines: (readonly Piece[])[] = []\n    this.socket.write(command)\n', 'the places where it writes'],
    ] as const) {
      expect(wall.split(from).length, from).toBe(2)
      const run = guard({ path, text: wall.replace(from, () => to) })
      expect(run.status, said).toBe(1)
      expect(run.output).toContain(said)
    }
  })

  it('leaves alone what only sounds like it: a comment, a test, sending, a picture of 993 points in a text', () => {
    for (const [path, text] of [
      [MODULE, '// imap.mail.example, port 993: UID FETCH\nexport const x = 1\n'],
      [MODULE.replace('.ts', '.vitest.test.ts'), "export const host = 'imap.mail.example'\n"],
      [MODULE, "export const server = { host: 'smtp.mail.example', port: 465, words: 'the body[s] of 993 pieces' }\n"],
      ['apps/factory-api/src/adapters/mailbox/mailbox.ts', "import { lookForReturned } from './imap'\nexport { lookForReturned }\n"],
      [MODULE, "export const amount = { kind: 'net', words: ['net', 'gross'] }\n"],
      ['apps/factory-api/src/modules/shipping/x.ts', "import { read } from './imap'\nexport { read }\n"],
    ] as const) expect(guard({ path, text }), text).toMatchObject({ status: 0 })
  })
})

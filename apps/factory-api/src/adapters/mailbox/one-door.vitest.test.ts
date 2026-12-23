import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

  it('leaves alone what only sounds like it: a comment, a test, sending, a picture of 993 points in a text', () => {
    for (const [path, text] of [
      [MODULE, '// imap.mail.example, port 993: UID FETCH\nexport const x = 1\n'],
      [MODULE.replace('.ts', '.vitest.test.ts'), "export const host = 'imap.mail.example'\n"],
      [MODULE, "export const server = { host: 'smtp.mail.example', port: 465, words: 'the body[s] of 993 pieces' }\n"],
      ['apps/factory-api/src/adapters/mailbox/mailbox.ts', "import { lookForReturned } from './imap'\nexport { lookForReturned }\n"],
      ['apps/factory-api/src/modules/shipping/x.ts', "import { read } from './imap'\nexport { read }\n"],
    ] as const) expect(guard({ path, text }), text).toMatchObject({ status: 0 })
  })
})

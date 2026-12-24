import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { SLOW_TEST_TIMEOUT_MS } from '../testing/timeouts'

// scripts/factory/check-load-rings.mjs, proven on plants: a small made-up repository with a ring of imports, and the guard on it. (Whether the
// programs themselves load: ../entries-load.)

const REPOSITORY = fileURLToPath(new URL('../../../..', import.meta.url))
const GUARD = join(REPOSITORY, 'scripts/factory/check-load-rings.mjs')
const SRC = 'apps/factory-api/src'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A file's text by its name under src (without .ts). */
type Plant = Readonly<Record<string, string>>

function planted(plant: Plant, src = SRC): string {
  const root = mkdtempSync(join(tmpdir(), 'factory-load-rings-'))
  roots.push(root)
  for (const [name, text] of Object.entries(plant)) {
    const path = join(root, src, `${name}.ts`)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  return root
}
function guard(root?: string) {
  const run = spawnSync(process.execPath, [GUARD, ...(root ? [root] : [])], { encoding: 'utf8' })
  return { status: run.status, output: `${run.stdout}${run.stderr}` }
}
/** Loads one file of the plant alone, as Node does it. */
const loads = (root: string, name: string) =>
  spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `await import(${JSON.stringify(join(root, SRC, `${name}.ts`))})`], { cwd: REPOSITORY, encoding: 'utf8' }).status === 0

/** A ring of two: the chat asks the files, and the files want the chat's NAME. */
const ring = (files: string, over: Plant = {}): Plant => ({
  chat: "import { ownerOf } from './files'\nexport const NAME = 'chat.addFile'\nexport function nameOf() {\n  return NAME\n}\nexport const read = () => ownerOf()\n",
  files,
  ...over,
})
const WANTS = "import { NAME } from './chat'\n"
const OWNER = 'export const ownerOf = () => ROWS\n'
const EARLY = 'apps/factory-api/src/files.ts:2  reads NAME while it loads; it is not there yet when apps/factory-api/src/door.ts is loaded first. It stands in apps/factory-api/src/chat.ts'
/** Outside the ring, and it comes in at the chat: what starts here finds no NAME. */
const DOOR = { door: "import { read } from './chat'\nexport const open = () => read()\n" }

describe('check-load-rings', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('passes on the repository', () => {
    expect(guard()).toMatchObject({ status: 0, output: expect.stringMatching(/^check-load-rings: ok/) })
  })

  it('fails on a name read too early, and Node says the same: from the door it does not load, from the other side it does', () => {
    const files = `${WANTS}const ROWS = [NAME]\n${OWNER}`
    const root = planted(ring(files, DOOR))
    const run = guard(root)
    expect(run.status, run.output).toBe(1)
    expect(run.output).toContain(EARLY)
    expect([loads(root, 'door'), loads(root, 'files')]).toEqual([false, true])
    // Without the door nothing starts at the chat.
    expect(guard(planted(ring(files)))).toMatchObject({ status: 0 })
  })

  it('fails when a file of the ring itself starts it on the wrong side', () => {
    const root = planted(ring(`${WANTS}import { look } from './desk'\nconst ROWS = [NAME, () => look()]\n${OWNER}`, { desk: "import { read } from './chat'\nexport const look = () => read()\n" }))
    expect(guard(root)).toMatchObject({ status: 1, output: expect.stringContaining('files.ts:3  reads NAME while it loads; it is not there yet when apps/factory-api/src/desk.ts is loaded first. ') })
    expect([loads(root, 'desk'), loads(root, 'files')]).toEqual([false, true])
  })

  it.each<[string, string]>([
    ['an object', 'const ROWS = { name: NAME }\n'],
    ['its short form', 'const ROWS = { NAME }\n'],
    ['a call', 'const ROWS = Object.freeze([NAME])\n'],
    ['a function that runs at once', "const ROWS = ['a'].map((row) => row + NAME)\n"],
    ['a function of the file, called there', 'const ROWS = made()\nfunction made() {\n  return [NAME]\n}\n'],
    ['a static field', 'class ROWS { static readonly name1 = NAME }\n'],
  ])('fails on a name read in %s', (_label, rows) => {
    const run = guard(planted(ring(`${WANTS}${rows}${OWNER}`, DOOR)))
    expect(run.status, run.output).toBe(1)
    expect(run.output).toMatch(/files\.ts:\d+ {2}reads NAME while it loads/)
  })

  it('fails on a function of the ring that is called there, and on a name that is passed on', () => {
    const called = guard(planted(ring(`import { nameOf } from './chat'\nconst ROWS = [nameOf()]\n${OWNER}`, DOOR)))
    expect(called).toMatchObject({ status: 1, output: expect.stringMatching(/files\.ts:2 {2}reads nameOf/) })
    const passedOn = guard(planted(ring(`import { NAME } from './names'\nconst ROWS = [NAME]\n${OWNER}`, { ...DOOR, names: "export * from './chat'\n" })))
    expect(passedOn).toMatchObject({ status: 1, output: expect.stringMatching(/reads NAME .* It stands in \S+\/chat\.ts/) })
  })

  it('counts `import { type X }`, which the project keeps, and not `import type`', () => {
    const files = `${WANTS}const ROWS = [NAME]\n${OWNER}`
    const chat = (line: string) => ring(files, { ...DOOR, chat: `${line}\nexport const NAME = 'chat.addFile'\nexport const read = () => 1\n` })
    expect(guard(planted(chat("import { type Row } from './files'"))).status).toBe(1)
    expect(guard(planted(chat("import type { Row } from './files'"))).status).toBe(0)
  })

  it('sees the rings of the domain too', () => {
    expect(guard(planted(ring(`${WANTS}const ROWS = [NAME]\n${OWNER}`, DOOR), 'packages/factory-domain/src'))).toMatchObject({ status: 1, output: expect.stringContaining('packages/factory-domain/src/files.ts:2') })
  })

  it.each<[string, Plant]>([
    ['read where it is used', ring(`${WANTS}const ROWS = () => [NAME]\n${OWNER}`, DOOR)],
    ['kept for later in a call', ring(`${WANTS}const later = (run: () => unknown) => run\nconst ROWS = later(() => [NAME])\n${OWNER}`, DOOR)],
    ['a type', ring(`${WANTS}type Name = typeof NAME\nconst ROWS: readonly Name[] = []\n${OWNER}`, DOOR)],
    ['a function that is only named', ring(`import { nameOf } from './chat'\nconst ROWS = [nameOf]\n${OWNER}`, DOOR)],
    ['a name in a file of its own', ring(`import { NAME } from './name'\nconst ROWS = [NAME]\n${OWNER}`, { ...DOOR, name: "export const NAME = 'chat.addFile'\n" })],
    ['another thing of the same name', ring(`${WANTS}const ROWS = ['a'].map((NAME) => NAME)\n${OWNER}`, DOOR)],
    // A list of parts reads its parts; nothing starts at a part.
    ['a list of parts', { list: "import { part } from './part'\nexport const PARTS = [part]\n", part: "import { PARTS } from './list'\nexport const part = { all: () => PARTS }\n", app: "import { PARTS } from './list'\nexport const count = () => PARTS.length\n" }],
    ['no ring at all', { a: "import { B } from './b'\nexport const A = [B]\n", b: 'export const B = 1\n' }],
  ])('passes: %s', (_label, plant) => {
    const run = guard(planted(plant))
    expect(run.status, run.output).toBe(0)
  })
})

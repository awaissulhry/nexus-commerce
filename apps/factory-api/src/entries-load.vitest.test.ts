import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

/**
 * Every program of this package starts at a file of its own, and each loads the others in another order. A constant built from a file that waits
 * for the first one in a circle of imports is not there yet: then that program does not start at all, and neither the types nor a test that
 * begins at another file can see it. So each entry is loaded here alone, to its end. (The background program: background-loads.)
 *
 * FACTORY_ENV names an environment that does not exist, and the process wins over any .env file: every program loads all of its files, says
 * that its settings are not valid, and stops before it touches a thing. A new command file (…cli.ts) is found by itself.
 */
const API = fileURLToPath(new URL('..', import.meta.url))
const NOWHERE = { FACTORY_ENV: 'nowhere' }
const STOPPED = /configuration is not valid: .*FACTORY_ENV\b|--link-file must be|no scanner is set/
const LOADED = 'every file is loaded'

interface Entry {
  readonly file: string
  readonly run: readonly string[]
  readonly says: RegExp
}
const program = (file: string): Entry => ({ file, run: [file], says: STOPPED })
const ENTRIES: readonly Entry[] = [
  program('src/index.ts'),
  // The app alone: the tests with a database and the browser flow begin here.
  { file: 'src/core/app.ts', run: ['--input-type=module', '-e', `await import('./src/core/app.ts'); console.log('${LOADED}')`], says: new RegExp(LOADED) },
  ...readdirSync(`${API}src`, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('cli.ts')).sort().map((file) => program(`src/${file}`)),
]

const load = (entry: Entry) =>
  new Promise<string>((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', ...entry.run], { cwd: API, env: NOWHERE, timeout: 110_000 })
    let said = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part: Buffer) => (said += part.toString('utf8')))
    child.on('close', () => resolve(said))
  })

it('every entry of the API loads, each in a process of its own', { timeout: 600_000 }, async () => {
  expect(ENTRIES.length, 'the command files are found').toBeGreaterThan(5)
  const red: string[] = []
  const waiting = [...ENTRIES]
  const oneAfterAnother = async () => {
    for (let entry = waiting.shift(); entry; entry = waiting.shift()) {
      const said = await load(entry)
      if (!entry.says.test(said)) red.push(`${entry.file}: ${said.trim().slice(0, 600) || 'it said nothing'}`)
    }
  }
  await Promise.all([oneAfterAnother(), oneAfterAnother()])
  expect(red).toEqual([])
})

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * A SET-UP HAS TIME. The `beforeAll` of a PostgreSQL test copies a database and fills it: 5 to 40 seconds here, near a minute on a cold
 * machine of GitHub. With a short limit it is cut off there now and then, none of the file's tests begins, and nothing is wrong. So each
 * gives its set-up at least two minutes, by its own number (vitest's default for a PostgreSQL run is 30 seconds).
 */
const LEAST_MS = 120_000
const ROOT = fileURLToPath(new URL('../../../..', import.meta.url))
const SOURCES = ['apps/factory-api/src', 'packages/factory-db/src']
/** What makes a set-up slow: a database, a world of seeds, every route of the app. */
const SLOW = /migratedDatabase|start[A-Z]\w*\(|\bseed\w*\(/

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.pg.vitest.test.ts') ? [join(dir, entry.name)] : []))

/** The slow set-ups of a file that have less than two minutes: line and limit. */
function short(source: string): string[] {
  return [...source.matchAll(/^( *)beforeAll\((?:async )?\(\) => (\{[\s\S]*?^\1\}|[^\n]*?)(?:, ([^\n{}]*?))?\)(?: \/\/.*)?$/gm)].flatMap((found) => {
    const [, , body, limit = ''] = found
    if (!SLOW.test(body!)) return []
    const number = /^[\d_]+$/.test(limit) ? limit : (new RegExp(`const ${limit || '\\0'} = ([\\d_]+)`).exec(source)?.[1] ?? '0')
    return Number(number.replaceAll('_', '')) >= LEAST_MS ? [] : [`${source.slice(0, found.index).split('\n').length} (${limit || 'no limit of its own'})`]
  })
}

describe('the set-up of a PostgreSQL test', () => {
  it('is measured by its own number, a constant of the file too', () => {
    const setUp = (limit: string) => `beforeAll(async () => {\n  h = await startHarness('x')\n}${limit})\n`
    expect(short(setUp(', 180_000'))).toEqual([])
    expect(short(`const LONG = 600_000\n${setUp(', LONG')}`)).toEqual([])
    expect(short(setUp(', 60_000'))).toEqual(['1 (60_000)'])
    expect(short(setUp(''))).toEqual(['1 (no limit of its own)'])
    expect(short('beforeAll(() => {\n  useClock()\n})\n')).toEqual([])
  })

  it('has at least two minutes, in every file', () => {
    const all = SOURCES.flatMap((source) => files(join(ROOT, source)))
    expect(all.length).toBeGreaterThan(900)
    expect(all.flatMap((file) => short(readFileSync(file, 'utf8')).map((where) => `${relative(ROOT, file)}:${where}`))).toEqual([])
  })
})

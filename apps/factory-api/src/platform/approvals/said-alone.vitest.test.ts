import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * A yes that one person said alone is told to the second person who comes (./alone markSaidAlone). An act that writes "alone" in the history marks it
 * in the same file, or writes it in a column of its row, which the database's guard of that row marks.
 */
const SRC = fileURLToPath(new URL('../..', import.meta.url))
/** Marked by another file: the yes of the request behind it (./engine markApproved), or the one that hands the word to these. */
const ELSEWHERE = ['modules/costing/sheet-versions/approval.ts', 'modules/purchasing/bank/store.ts']

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'testing' ? [] : files(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })

describe('what one person said yes to alone', () => {
  it('is marked for the second person by every act that writes it in the history', () => {
    const acts = files(SRC).map((path) => ({ path: relative(SRC, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') })).filter(({ text }) => /\{ alone: true \}|, alone: true \}/.test(text))
    const unmarked = acts.filter(({ text }) => !/\b(markSaidAlone|saidWhileAlone)\(|\b(saidAlone|approvedAlone|decidedAlone):/.test(text)).map(({ path }) => path)
    expect(acts.length).toBeGreaterThan(20)
    expect(unmarked.sort()).toEqual([...ELSEWHERE].sort())
  })
})

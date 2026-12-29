import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { CountLine } from './api'
import { LINES } from './demo/fixtures'
import { goneOn, newestLines, ownVersion, readFailed, settledCells } from './model'
import type { CellSave } from './view-model'

/** The answer of a count was lost, and the count shows that all went well: the page must not go on saying "no connection, try again". Made-up data. */

const line = (over: Partial<CountLine>): CountLine => ({ ...LINES[0]!, id: 'l-1', recount: null, counted: null, ...over })
const lost = (sent?: string | null): Record<string, CellSave> => ({ 'l-1': { state: 'failed', words: { key: 'problem.offline' }, ...(sent === undefined ? {} : { sent }) } })

describe('a count whose answer was lost', () => {
  it('a number that the count shows now was saved, also a second count, and one that was taken out', () => {
    expect(settledCells(lost('51.8'), [line({ counted: '51.800' })])).toEqual({ 'l-1': { state: 'saved' } })
    expect(settledCells(lost(null), [line({ counted: null })])).toEqual({ 'l-1': { state: 'saved' } })
    const again = { ...LINES[0]!.recount, quantity: '7' } as NonNullable<CountLine['recount']>
    expect(settledCells(lost('7'), [line({ counted: '9', recount: again })])).toEqual({ 'l-1': { state: 'saved' } })
  })

  it('another number, a line that was not read again, and a real no stay as they are: the very same object, so nothing is drawn anew', () => {
    for (const [cells, lines] of [
      [lost('51.8'), [line({ counted: '50' })]],
      [lost('51.8'), [line({ counted: null })]],
      [lost('51.8'), null],
      [lost('51.8'), [line({ id: 'l-2', counted: '51.8' })]],
      [lost(), [line({ counted: '51.8' })]],
      [{}, [line({ counted: '51.8' })]],
    ] as const)
      expect(settledCells(cells, lines)).toBe(cells)
  })

  it('read again and no answer: the lines stay, with what is typed in them, and the frame says that they are not new; only a list that never stood there says that it could not be read', () => {
    const there = { items: [line({})], more: false, problem: null }
    expect(readFailed<typeof there>('problem.offline')(there)).toBe(there)
    const never = { items: null, more: false, problem: null as string | null }
    expect(readFailed<typeof never>('problem.offline')(never)).toEqual({ items: null, more: false, problem: 'problem.offline' })
    const page = readFileSync(new URL('./record/CountRecord.tsx', import.meta.url), 'utf8')
    expect(page).toContain("setRecord(keptOnFailure<Loaded<CountRecordValue>>({ status: 'error', problem: readProblem(error) }, (held) => held.status === 'ready'))")
    expect(page).toContain('setLines(readFailed<LinesPart>(readProblem(error)))')
    expect(page).toContain("setDiffs(readFailed<CountRecordModel['diffs']>(readProblem(error)))")
  })

  it('a reading that left before an own save never puts the line back as it was; a newer one, and a line that is gone, are taken', () => {
    const held = [line({ version: 5, counted: '8' }), line({ id: 'l-2', version: 1 }), line({ id: 'l-3', version: 1 })]
    const read = [line({ version: 4, counted: '6' }), line({ id: 'l-2', version: 2, counted: '3' })]
    expect(newestLines(held, read).map((one) => [one.id, one.version, one.counted])).toEqual([['l-1', 5, '8'], ['l-2', 2, '3']])
    expect(newestLines(null, read)).toEqual(read)
  })

  it('the answer of an own save may tell of a colleague’s that came right behind: the next own save goes with one’s own version, and is refused by theirs', () => {
    expect(ownVersion(4, line({ version: 5, counted: '8.000' }), '8')).toBe(5)
    // Theirs behind mine: the same number, or another one.
    expect(ownVersion(4, line({ version: 6, counted: '8' }), '8')).toBe(5)
    expect(ownVersion(4, line({ version: 6, counted: '9' }), '8')).toBe(4)
    // Nothing was changed by it, and a colleague came right behind.
    expect(ownVersion(4, line({ version: 4, counted: '8' }), '8')).toBe(4)
    expect(ownVersion(4, line({ version: 5, counted: '9' }), '8')).toBe(4)
    // Only a reason was written.
    expect([ownVersion(4, line({ version: 5 }), undefined), ownVersion(4, line({ version: 7 }), undefined)]).toEqual([5, 5])
  })

  it('a step was taken when the count stands elsewhere than where it was pressed', () => {
    expect([goneOn('COUNTING', 'SUBMITTED'), goneOn('SUBMITTED', 'APPLIED'), goneOn('SUBMITTED', 'SUBMITTED'), goneOn(null, 'APPLIED'), goneOn('SUBMITTED', null)]).toEqual([true, true, false, false, false])
  })

  it('then the window that says "try again" closes, never another one that was opened since, and the page says it; where it was pressed is kept only when no answer came', () => {
    const page = readFileSync(new URL('./record/CountRecord.tsx', import.meta.url), 'utf8')
    expect(page).toMatch(/if \(!lost \|\| !goneOn\(lost\.from, countStatus\)\) return\n\s+setLost\(null\)\n.*\n\s+if \(dialog\?\.kind === lost\.window\) \{\n\s+setDialog\(null\)\n\s+setProblem\(null\)\n\s+\}\n\s+setNotice\(\{ tone: 'info', words: \{ key: 'done\.goneOn' \} \}\)/)
    expect(page).toContain("if (isApiError(error) && error.kind === 'unavailable') setLost({ from, window: dialog?.kind ?? null })")
  })
})

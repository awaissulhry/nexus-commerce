import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { letRowsStand, rowsAreHighEnough } from './rows-stand'

const SRC = fileURLToPath(new URL('../..', import.meta.url))

interface Row {
  high: number
  words: number[]
}
/** As much of a grid as the look needs. */
const gridOf = (rows: Row[]) => ({
  querySelectorAll: () => rows.map((row) => ({ offsetHeight: row.high, querySelectorAll: () => row.words.map((offsetHeight) => ({ offsetHeight })) })),
})

describe('the words of a row that grows with them', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('are ready when every drawn row is as high as they are, and not before there are any', () => {
    expect(rowsAreHighEnough(gridOf([{ high: 40, words: [66] }]) as unknown as ParentNode)).toBe(false)
    expect(rowsAreHighEnough(gridOf([{ high: 67, words: [66] }, { high: 40, words: [66] }]) as unknown as ParentNode)).toBe(false)
    expect(rowsAreHighEnough(gridOf([{ high: 67, words: [66] }]) as unknown as ParentNode)).toBe(true)
    expect(rowsAreHighEnough(gridOf([{ high: 40, words: [0] }]) as unknown as ParentNode)).toBe(false)
    expect(rowsAreHighEnough(gridOf([]) as unknown as ParentNode)).toBe(false)
  })

  it('show when their column comes after the first rows: at the second look that finds the rows high enough, at the latest after a moment', () => {
    const run = (rows: Row[], measured: string | null = 'no') => {
      const marks = new Map<string, string>(measured === null ? [] : [['data-rows-measured', measured]])
      const wrap = { ...gridOf(rows), isConnected: true, getAttribute: (name: string) => marks.get(name) ?? null, hasAttribute: (name: string) => marks.has(name), setAttribute: (name: string, value: string) => void marks.set(name, value), querySelector: () => rows[0] ?? null }
      const frames: Array<() => void> = []
      let now = 0
      vi.stubGlobal('document', { querySelector: () => ({ closest: () => wrap }) })
      vi.stubGlobal('performance', { now: () => now })
      vi.stubGlobal('requestAnimationFrame', (look: () => void) => frames.push(look))
      letRowsStand('1')
      letRowsStand('1')
      expect(frames.length).toBeLessThan(2)
      return { frame: (ms = 16) => ((now += ms), frames.shift()?.()), shown: () => marks.has('data-rows-stand'), waits: () => frames.length > 0 }
    }
    const rows: Row[] = [{ high: 40, words: [66] }]
    const grid = run(rows)
    grid.frame()
    grid.frame()
    expect(grid.shown()).toBe(false)
    rows[0]!.high = 67
    grid.frame()
    expect(grid.shown()).toBe(false)
    grid.frame()
    expect(grid.shown()).toBe(true)
    expect(grid.waits()).toBe(false)
    // Rows that never get high enough: the words are there all the same.
    const never = run([{ high: 40, words: [66] }])
    never.frame()
    never.frame(3_000)
    expect(never.shown()).toBe(false)
    never.frame(3_100)
    expect(never.shown()).toBe(true)
    // No row yet, or a list that waits for nothing: no look goes on.
    for (const quiet of [run([]), run([{ high: 40, words: [66] }], 'yes'), run([{ high: 40, words: [66] }], null)]) {
      quiet.frame()
      expect(quiet.shown() || quiet.waits()).toBe(false)
    }
  })

  it('every list with such a column looks again when its columns change', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(SRC, dir), { withFileTypes: true })) {
        const path = posix.join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (/\.tsx$/.test(path) && !/\.test\.tsx$/.test(path)) files.push(path)
      }
    }
    walk('')
    // A list draws the shared grid (FitGrid, the list frame), or it is a grid of its own that asks for the look itself.
    const own = files.filter((path) => /<NexusGrid\b/.test(readFileSync(join(SRC, path), 'utf8')))
    expect(own).toContain('lib/grid-fit/FitGrid.tsx')
    for (const path of own) {
      const source = readFileSync(join(SRC, path), 'utf8')
      if (/autoHeight: true/.test(source) || path === 'lib/grid-fit/FitGrid.tsx') expect(source, path).toContain('letRowsStand(')
    }
    expect(readFileSync(join(SRC, 'shell/grid-edges.css'), 'utf8')).toContain(".nds-ag-wrap[data-rows-measured='no'][data-rows-stand] .ag-cell-auto-height .ag-cell-wrapper {\n  visibility: visible;")
  })
})

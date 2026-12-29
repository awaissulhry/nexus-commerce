import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** A row leaves its sheet while somebody types in it: the grid closes the cell and writes nothing; the page says so. The browser walk is the proof; this holds the wiring. */
describe('a row that leaves its sheet while somebody types in it', () => {
  it('is said in all four sheets, only when something was typed', () => {
    for (const path of ['prices-sheet/view/PricesSheet.tsx', 'orders-sheet/view/OrdersSheet.tsx', 'returns-grid/view/ReturnsGridView.tsx', 'lines-grid/view/LinesGrid.tsx']) {
      const text = read(`../${path}`)
      for (const wired of [/ = useRowLeaves\(/, /\b(leaves|rowGone)\.began\([^)]*, event\.event\)/, /\b(leaves|rowGone)\.closed\(\)/, /onInput=\{(leaves|rowGone)\.typing\}/]) expect(text, `${path} ${wired}`).toMatch(wired)
    }
    const rule = read('./use-row-leaves.ts')
    expect(rule).toContain("if (typed) say(t('left'))")
    // One figure pressed on the cell opens it with that figure in it: no `input` tells of it.
    expect(rule).toContain('typed: typedBy(by)')
    expect(rule).toContain("event.target.matches('[type=checkbox], [type=radio]')")
    for (const locale of ['en', 'it']) expect((JSON.parse(read(`../../../messages/${locale}/typed-cell.json`)) as Record<string, string>).left, locale).toBeTruthy()
  })
})

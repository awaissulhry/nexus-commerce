import { expect, type Locator, type Page } from '@playwright/test'
import { typeIntoCell } from './ui'
import { words } from './words'

/**
 * Session 2 (N2–N10): an order's Lines tab and the portal's order window hold THE lines grid (apps/factory-web/src/lib/lines-grid): an
 * AG Grid in the region named "Lines", ONE row per size. A line of the order is the row `<lineId>~<size>` (order/model.ts sizeKey), a
 * new row `r-…`; its cells by column id (status, product, material, colour, size, pieces, note, price:brand, price:factory, …). The bar
 * at the foot ("1 change not saved · Undo · Discard · Review and save…") is a region named by its words. These read it as a person sees it.
 */
const LG = words('lines-grid')

/** The lines grid of a page or a window. */
export const linesGrid = (scope: Page | Locator): Locator => scope.getByRole('region', { name: LG('name'), exact: true }).first()

/** A line of the order, one size of it: its row id. */
export const sizeRowId = (lineId: string, size: string): string => `${lineId}~${size}`

/** A row of the grid (the pinned part and the rest have one id). */
export const gridRow = (grid: Locator, rowId: string): Locator => grid.locator(`.ag-row[row-id="${rowId}"]`)

/** The cell of a row and a column. */
export const gridCell = (grid: Locator, rowId: string, colId: string): Locator => grid.locator(`.ag-row[row-id="${rowId}"] .ag-cell[col-id="${colId}"]`).first()

/** The bar at the foot while something is typed and not sent: a region named by its words ("1 change not saved"). */
export const changesBar = (page: Page, count: number, kind: 'notSaved' | 'notAsked' = 'notSaved'): Locator => page.getByRole('region', { name: LG(`changes.${kind}`, { count }), exact: true })

/** Types into a cell as a person does: a double click opens its editor, the value, Enter keeps it. */
export async function typeInCell(grid: Locator, rowId: string, colId: string, value: string): Promise<void> {
  const cell = gridCell(grid, rowId, colId)
  // As a click without the click: it scrolls, and asks for the cell anew when the rows are drawn again under it.
  await cell.click({ trial: true })
  const editor = grid.locator('.ag-cell-inline-editing input').first()
  await typeIntoCell(cell, editor, value)
  await editor.press('Enter')
  await expect(grid.locator('.ag-cell-inline-editing')).toHaveCount(0)
}

/**
 * Every column the grid has and every word it shows — the columns off to the right included: AG Grid draws only the columns in view,
 * so the grid is read while it is scrolled from its left edge to its right one (then back).
 */
export async function wholeGrid(grid: Locator): Promise<{ readonly columns: readonly string[]; readonly text: string }> {
  const scroller = grid.locator('.ag-body-horizontal-scroll-viewport').first()
  const width = await scroller.evaluate((element) => element.scrollWidth)
  const columns = new Set<string>()
  const texts: string[] = []
  for (let left = 0; ; left += 300) {
    await scroller.evaluate((element, x) => {
      element.scrollLeft = x
    }, left)
    await grid.page().waitForTimeout(200)
    for (const id of await grid.locator('.ag-header-cell[col-id]').evaluateAll((cells) => cells.map((cell) => cell.getAttribute('col-id') ?? ''))) columns.add(id)
    texts.push(await grid.innerText())
    if (left >= width) break
  }
  await scroller.evaluate((element) => {
    element.scrollLeft = 0
  })
  return { columns: [...columns], text: texts.join('\n') }
}

/** The money wall on the grid: no price column (brand, factory, total) and no amount anywhere in it, to its right edge. */
export async function expectNoMoney(grid: Locator, who: string): Promise<void> {
  const whole = await wholeGrid(grid)
  expect(whole.columns, `${who}: the grid is read whole (its pieces column is there)`).toContain('pieces')
  expect(whole.columns.filter((id) => id.startsWith('price:')), `${who}: no price column`).toEqual([])
  expect(whole.text, `${who}: no amount`).not.toMatch(/€|\bEUR\b/)
}

/**
 * The rows of ONE line of a draft, by their ids (lib/lines-grid/draft/model.ts draftGridLinesOf): a line in one row is the row of its key
 * (the grid's key it was typed under) or of its id; a line with several sizes is a row per size, `<lineId>-<n>`. Read from the rows drawn
 * (each row once).
 */
export async function draftRowIdsOf(grid: Locator, line: { readonly id: string; readonly key?: string | null }): Promise<string[]> {
  const ids = await grid.locator('.ag-row[row-id]').evaluateAll((rows) => rows.map((row) => row.getAttribute('row-id') ?? ''))
  return [...new Set(ids)].filter((rowId) => rowId === line.id || (!!line.key && rowId === line.key) || rowId.startsWith(`${line.id}-`))
}

/** A row's tick: the grid's own box (`.ag-selection-checkbox`, its `input[type=checkbox]` inside); only a row that is a line has one. */
export const tickBox = (grid: Locator, rowId: string): Locator => gridRow(grid, rowId).locator('.ag-selection-checkbox').first()

/** Words a person reads in a cell: drawn, and inside the cell's own box (not pushed out of it by a style, as a picture stacked over them). */
export async function expectReadInCell(cell: Locator, text: string): Promise<void> {
  const shown = cell.getByText(text, { exact: true }).first()
  await expect(shown).toBeVisible({ timeout: 60_000 })
  const inner = await shown.boundingBox()
  const outer = await cell.boundingBox()
  const inside = !!inner && !!outer && inner.width > 0 && inner.x >= outer.x - 1 && inner.y >= outer.y - 1 && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1
  expect(inside, `"${text}" is drawn inside its cell (${JSON.stringify(inner)} in ${JSON.stringify(outer)})`).toBe(true)
}

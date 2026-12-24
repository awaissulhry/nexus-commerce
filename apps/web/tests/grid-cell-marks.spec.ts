/**
 * The marks the grid writes on its cells (`packages/ui/src/grid/cellMarks.ts`) say exactly what `:has()` would say, on
 * the catalogue's real grids, before and after cells change: rows that open and close, a scroll sideways, an editor, a
 * grid that is drawn anew. And the Ask AI button says on <html> that it is on the page. No data and no writes.
 *   PLAYWRIGHT_BASE_URL=http://localhost:3215 npx playwright test grid-cell-marks
 * A signed-in session (PLAYWRIGHT_STORAGE) is needed where the catalogue is behind the login.
 */
import { expect, test, type Page } from '@playwright/test'

if (process.env.PLAYWRIGHT_STORAGE) test.use({ storageState: process.env.PLAYWRIGHT_STORAGE })

/** [the question, the mark], in real grids (`.nds-ag-wrap`; the catalogue also draws one loose sample cell). An icon's own parts carry no mark (`svg *`). */
const PAIRS: [string, string][] = [
  ['.nds-ag-wrap .ag-cell:not(:has(*)), .nds-ag-wrap .ag-cell :not(:has(*), svg *)', '.nds-ag-wrap .ag-cell[data-nds-plain], .nds-ag-wrap .ag-cell [data-nds-plain]'],
  ['.nds-ag-wrap .ag-cell:has(.nds-tooltip), .nds-ag-wrap .ag-cell :has(.nds-tooltip)', '.nds-ag-wrap .ag-cell[data-nds-tip], .nds-ag-wrap .ag-cell [data-nds-tip]'],
  [".nds-ag-nexus:has(.ag-header-cell[col-id='ag-Grid-SelectionColumn'])", ".nds-ag-nexus[data-nds-ticks='ag-Grid-SelectionColumn']"],
  [".nds-ag-dg .nds-ag-nexus:has(.ag-header-cell[col-id='__ck'])", ".nds-ag-dg .nds-ag-nexus[data-nds-ticks='__ck']"],
  ['.nds-ag-nexus .ag-header-cell-comp-wrapper > :has(.nds-grid-group-sticky)', '.nds-ag-nexus [data-nds-sticky-name]'],
  ['.nds-ag-nexus .ag-overlay-loading-wrapper:has(.nds-grid-skel), .nds-ag-nexus .ag-overlay-loading-wrapper > :has(> .nds-grid-skel)', '.nds-ag-nexus [data-nds-skeleton]'],
  [':root:has([data-nds-fab])', ':root[data-nds-fab-on-page]'],
  ['body:has(.h10-shell)', 'body[data-nds-has-h10-shell]'],
  ['body:has(.nds-theme-responsive)', 'body[data-nds-has-theme-responsive]'],
  ['body:has(.nds-area-frame.has-bottombar)', 'body[data-nds-has-bottombar]'],
]

async function expectMarksTrue(page: Page, after: string) {
  const wrong = await page.evaluate((pairs) => pairs.flatMap(([asked, marked]) => {
    const said = new Set(document.querySelectorAll(marked)), is = new Set(document.querySelectorAll(asked))
    return [...[...is].filter((e) => !said.has(e)).map((e) => `not marked, ${asked}: ${e.outerHTML.slice(0, 160)}`), ...[...said].filter((e) => !is.has(e)).map((e) => `marked and not so, ${marked}: ${e.outerHTML.slice(0, 160)}`)].slice(0, 3)
  }), PAIRS)
  expect(wrong, after).toEqual([])
}
const open = async (page: Page) => {
  await page.goto('/design-system')
  await page.locator('.nds-ag-wrap .ag-row').first().waitFor({ state: 'attached' })
}
const scrollToEnd = async (page: Page) => {
  await page.locator('.nds-ag-wrap .ag-grid-viewport').evaluateAll((all) => { for (const v of all) v.scrollLeft = v.scrollWidth })
  await page.waitForTimeout(300)
}

test('desktop: every cell carries what it holds, and keeps it while cells change', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await open(page)
  const rows = page.locator('#table-rows-example')
  await rows.locator('.ag-row[row-id="jacket~s"]').waitFor()
  await expectMarksTrue(page, 'as it opens')
  const chevron = rows.locator('.ag-row[row-id="jacket"] .nds-cell-expand')
  for (const step of ['closed', 'open again']) { await chevron.click(); await expectMarksTrue(page, `a parent row ${step}`) }
  await rows.getByRole('radio', { name: 'DataGrid' }).click()
  await rows.locator('.ag-row[row-id="jacket~s"]').waitFor()
  await expectMarksTrue(page, 'the same rows in a DataGrid')
  await scrollToEnd(page)
  await expectMarksTrue(page, 'scrolled to the last columns')
})

// The rows example draws cards at this width; the catalogue's other grids stay tables.
test('phone: every cell carries what it holds', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await expect.poll(() => page.locator('.nds-ag-wrap .ag-cell').count()).toBeGreaterThan(20)
  await expectMarksTrue(page, 'as it opens')
  await scrollToEnd(page)
  await expectMarksTrue(page, 'scrolled to the last columns')
})

test('the Ask AI button is on the page while <html> says so', async ({ page }) => {
  await open(page)
  const root = page.locator('html'), button = page.locator('[data-nds-fab]')
  await expect(button).toBeVisible()
  await expect(root).toHaveAttribute('data-nds-fab-on-page')
  await button.click()
  await expect(button).toHaveCount(0)
  await expect(root).not.toHaveAttribute('data-nds-fab-on-page')
})

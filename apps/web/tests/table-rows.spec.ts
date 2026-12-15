/**
 * The one table structure, in a browser: the design-system catalogue's "table rows" example. No data and no writes.
 *   PLAYWRIGHT_BASE_URL=http://localhost:3215 npx playwright test table-rows
 * A signed-in session (PLAYWRIGHT_STORAGE) is needed where the catalogue is behind the login.
 */
import { expect, test, type Page } from '@playwright/test'

if (process.env.PLAYWRIGHT_STORAGE) test.use({ storageState: process.env.PLAYWRIGHT_STORAGE })

const box = (page: Page) => page.locator('#table-rows-example')
const row = (page: Page, id: string) => box(page).locator(`.ag-row[row-id="${id}"]`)
const said = (page: Page) => page.locator('#table-rows-said')
const open = async (page: Page) => {
  await page.goto('/design-system')
  await page.getByRole('button', { name: 'Grid', exact: true }).first().click({ timeout: 3000 }).catch(() => {})
  await box(page).scrollIntoViewIfNeeded()
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('the chevron opens and closes, and is never a click on the row', async ({ page }) => {
    await open(page)
    const chevron = row(page, 'jacket').locator('.nds-cell-expand')
    await expect(chevron).toHaveAttribute('aria-expanded', 'true')
    for (const now of ['false', 'true', 'false', 'true']) {
      await chevron.click()
      await expect(chevron).toHaveAttribute('aria-expanded', now)
      await page.waitForTimeout(150)
      await expect(said(page)).toContainText('Last: nothing yet')
    }
    await row(page, 'jacket').locator('[col-id="kind"]').click()
    await expect(said(page)).toContainText('Row: Touring Jacket')
  })

  test('all photos stand in one line, children too; actions are last', async ({ page }) => {
    await open(page)
    const left = async (id: string) => (await row(page, id).locator('.nds-thumb, [class*="thumb"]').first().boundingBox())?.x
    const at = await left('jacket')
    expect(at).toBeGreaterThan(0)
    for (const id of ['jacket~s', 'jacket~m', 'helmet', 'move', 'move~a', 'transfer~a', 'move-alone']) expect(await left(id), id).toBe(at)
    const heads = await box(page).locator('.ag-header-cell').evaluateAll((all) => all.map((e) => [e.getAttribute('col-id'), e.getBoundingClientRect().x] as const).sort((a, b) => a[1] - b[1]).map((e) => e[0]))
    const end = async (id: string) => (await row(page, id).locator('[col-id="actions"]').boundingBox())?.x
    for (const id of ['jacket~s', 'transfer~a', 'move~a']) expect(await end(id), id).toBe(await end('jacket'))
    expect(heads).toEqual(['ag-Grid-SelectionColumn', 'product', 'kind', 'units', 'actions'])
  })

  for (const kind of ['NexusGrid', 'DataGrid']) {
    test(`${kind}: with columns narrower than the table, the actions of a child row stay under its parent's`, async ({ page }) => {
      await open(page)
      await box(page).getByRole('radio', { name: kind }).click()
      await expect(row(page, 'jacket~s')).toBeVisible()
      for (const col of ['kind', 'product']) {
        const handle = (await box(page).locator(`.ag-header-cell[col-id="${col}"] .ag-header-cell-resize`).boundingBox())!
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
        await page.mouse.down()
        await page.mouse.move(handle.x - 250, handle.y + 5, { steps: 5 })
        await page.mouse.up()
      }
      const at = async (id: string, col: string) => (await row(page, id).locator(`[col-id="${col}"]`).boundingBox())!
      const units = await at('jacket', 'units')
      const end = await at('jacket', 'actions')
      expect(end.x - units.x - units.width, 'free room before the actions').toBeGreaterThan(100)
      for (const id of ['jacket~s', 'transfer~a', 'move~a']) expect((await at(id, 'actions')).x, id).toBe(end.x)
    })
  }

  test('DataGrid: a note starts where the photos do', async ({ page }) => {
    await open(page)
    await box(page).getByRole('radio', { name: 'DataGrid' }).click()
    const photo = await row(page, 'jacket').locator('.nds-thumb').boundingBox()
    const note = await row(page, '__sub:boot').locator('.nds-grid-note').boundingBox()
    expect(Math.abs(note!.x - photo!.x)).toBeLessThanOrEqual(2)
    await expect(row(page, '__sub:glove').getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  test('notes: reading, failed with Try again, none; no tick box where no action takes the row', async ({ page }) => {
    await open(page)
    await expect(row(page, 'boot~note')).toContainText('Reading…')
    await expect(row(page, 'vest~note')).toContainText('No lines')
    await expect(row(page, 'glove~note')).toContainText('could not be read')
    const visibleBox = (id: string) => row(page, id).locator('.ag-selection-checkbox:not(.ag-invisible) input:visible')
    await expect(visibleBox('jacket~s')).toHaveCount(1)
    await expect(visibleBox('transfer~a')).toHaveCount(0)
    await box(page).locator('.ag-header-cell[col-id="ag-Grid-SelectionColumn"] input').check()
    await expect(said(page)).toContainText('Ticked: 10')
    await expect(async () => {
      if (await row(page, 'glove~m').count()) return
      await row(page, 'glove~note').getByRole('button', { name: 'Try again' }).click({ timeout: 500 })
      await expect(row(page, 'glove~m')).toBeVisible({ timeout: 500 })
    }).toPass()
  })

  test('keys: arrows, Space, Enter into the cell, Enter on the chevron, Escape; Enter on a failed row', async ({ page }) => {
    await open(page)
    const cell = row(page, 'jacket').locator('[col-id="product"]')
    await row(page, 'jacket').locator('[col-id="units"]').click()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(cell).toBeFocused()
    await page.keyboard.press('Enter')
    const chevron = row(page, 'jacket').locator('.nds-cell-expand')
    await expect(chevron).toHaveAttribute('aria-expanded', 'false')
    await expect(chevron).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(chevron).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(cell).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(row(page, 'jacket~s').locator('[col-id="product"]')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press(' ')
    await expect(said(page)).toContainText('Ticked: 1')
    await expect(said(page)).toContainText('Row: Touring Jacket')
    await row(page, 'glove').locator('[col-id="units"]').click()
    await page.keyboard.press('ArrowDown')
    await expect(row(page, 'glove~note')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(row(page, 'glove~m').or(row(page, 'glove~note'))).toBeVisible()
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('cards: photo first, the fold opens the children under the card, 44 px, no sideways scroll', async ({ page }) => {
    await open(page)
    const card = box(page).locator('.nds-cardlist-card', { hasText: 'Touring Jacket' }).first()
    await expect(card.locator('.nds-cardlist-photo')).toBeVisible()
    const fold = card.locator('.nds-cardlist-fold')
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    expect((await fold.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expect(box(page).locator('.is-child', { hasText: 'DEMO-JKT' }).or(box(page).locator('.is-child', { hasText: 'Size S' })).first()).toBeVisible()
    const before = await box(page).locator('.is-child').count()
    await fold.click()
    await expect(box(page).locator('.is-child')).toHaveCount(before - 2)
    expect(await box(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  })
})

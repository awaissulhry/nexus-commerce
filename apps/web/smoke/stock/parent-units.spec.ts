/**
 * Own units booked on a parent row: the tiles count them and no table shows them, so "Needs a look" must. The chip, the list, the way to
 * the sizes, and the parent's count set to 0 with the window's own dialog. How to run: ../_area/books.ts.
 */
import type { Page } from '@playwright/test'
import { books, freshGateSeed, openRead, server } from '../_area/books'
import { PHONE, expect, stock, test } from '../_area/test'

const PARENT = 'AIREON-VEST-YEL'
const PARENT_ID = 'isr2_b_parent_aireon_vest_yel'
const KPIS = /\/api\/stock\/kpis$/

/** Units on the parent, booked through the same door as every count. */
async function unitsOnParent(page: Page, value: number) {
  const { locations } = await server(page, '/api/stock/locations')
  const locationId = locations.find((l: { code: string }) => l.code === 'IT-MAIN').id as string
  const status = await page.evaluate(async (body) => {
    const app = performance.getEntriesByType('resource').map((e) => /^(.*?)\/api\/stock\//.exec(e.name)?.[1]).find(Boolean)
    const r = await fetch(`${app}/api/stock/adjust-location`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(body) })
    return r.status
  }, { productId: PARENT_ID, locationId, value, reason: 'INVENTORY_COUNT' })
  expect(status).toBe(200)
}

async function walk(page: Page, phone: boolean) {
  const chip = phone ? page.getByRole('menuitem', { name: /Units on a parent/ }) : page.getByRole('link', { name: /Units on a parent/ })
  const open = async () => { if (phone) await page.getByRole('button', { name: /Needs a look/ }).click() }
  await openRead(page, stock(''), KPIS)
  const before = await server(page, '/api/stock/kpis')
  expect(before.unitsOnParents).toBe(0)
  await open()
  await expect(chip).toHaveCount(0)

  await unitsOnParent(page, 10)
  await openRead(page, stock(''), KPIS)
  await open()
  await expect(chip).toContainText('10')
  await chip.click()
  const list = page.getByRole('dialog', { name: 'Units on a parent' })
  const row = list.getByRole('row').filter({ hasText: PARENT })
  await expect(row).toContainText('IT-MAIN')
  await expect(row).toContainText('10')

  await row.getByRole('link', { name: 'Open the sizes' }).click()
  await expect(page.getByRole('dialog').getByRole('table', { name: `Sizes of ${PARENT} by location` })).toBeVisible()
  await page.goBack()

  await row.getByRole('button', { name: 'Set the count…' }).click()
  const count = page.getByRole('dialog', { name: 'Set the count' })
  await count.getByRole('textbox', { name: 'New count' }).fill('0')
  expect(await books(page, 'POST', /\/api\/stock\/adjust-location$/, () => count.getByRole('button', { name: 'Save the count' }).click())).toMatchObject({ ok: true, noop: false })
  await expect(list.getByText('No units on a parent now.')).toBeVisible()
  await list.getByRole('button', { name: 'Close' }).last().click()
  await expect(list).toHaveCount(0)
  await open()
  await expect(chip).toHaveCount(0)
  expect(await server(page, '/api/stock/kpis')).toMatchObject({ unitsOnParents: 0, totalStockUnits: before.totalStockUnits, totalAvailable: before.totalAvailable })
}

test.describe('@stock units on a parent', () => {
  test.beforeAll(() => freshGateSeed('stock'))
  test.afterEach(async ({ page }) => { await openRead(page, stock(''), KPIS); await unitsOnParent(page, 0) })
  test('@stock the chip, the list, the sizes, and the parent set to 0', ({ page }) => walk(page, false))
  test.describe('on a phone', () => {
    test.use({ viewport: PHONE })
    test('@stock the same on a phone', ({ page }) => walk(page, true))
  })
})

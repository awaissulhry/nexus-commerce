/**
 * One word for one size (Owner D1): the row on Overview, the size's own window (its supply card) and Sizes in the
 * parent's window say the same supply status. Read only. How to run: ../_area/books.ts.
 */
import type { Locator, Page } from '@playwright/test'
import { gridRow, openRead, server, productId } from '../_area/books'
import { expect, PHONE, stock, test } from '../_area/test'

const PARENT = 'XAVIA-HLM-WHT'
const SOLD_OUT_AT_AMAZON = `${PARENT}-L` // own units free, Amazon IT has none to sell
const SUPPLY = /\/api\/fulfillment\/supply$/
const WORDS: Record<string, string> = { OUT: 'Out', CRITICAL: 'Critical', LOW: 'Low', OK: 'OK', OVER: 'Over' }

const statusOf = async (page: Page, sku: string) => (await server(page, `/api/fulfillment/supply/${productId(sku)}`)).status
/** The level pill itself, so a word elsewhere in the row or card never counts. */
const pill = (within: Locator, word: string) => within.locator('.nds-supply-lv').first().filter({ hasText: new RegExp(`^${word}$`) })
const sizes = (page: Page) => page.getByRole('dialog').getByRole('table', { name: `Sizes of ${PARENT} by location` })

async function checkSizes(page: Page, skus: string[]) {
  await openRead(page, stock(`?product=${PARENT}`), SUPPLY)
  for (const sku of skus) {
    const word = WORDS[(await statusOf(page, sku)).level]!
    const row = sizes(page).getByRole('row').filter({ hasText: sku })
    await expect(pill(row, word), `${sku} in Sizes`).toBeVisible()
    await expect(row.getByText('In stock', { exact: true })).toHaveCount(0)
  }
}

test.describe('@stock one supply word for one size', () => {
  test('@stock the row on Overview, the size window and Sizes say the same, also for an FBA size that is sold out', async ({ page }) => {
    await openRead(page, stock(`?q=${PARENT}`), SUPPLY)
    const family = await gridRow(page, PARENT, '3 sizes')
    await family.locator('button[aria-expanded="false"]').first().click()
    const skus = [SOLD_OUT_AT_AMAZON, `${PARENT}-M`]
    expect((await statusOf(page, skus[1]!)).level, 'the two sizes differ').toBe('CRITICAL')
    const l = await statusOf(page, SOLD_OUT_AT_AMAZON)
    expect(l, 'own units to sell, none at Amazon').toMatchObject({ level: 'OUT', where: { fba: { units: 0 } } })
    expect(l.where.own.units).toBeGreaterThan(0)
    for (const sku of skus) {
      const word = WORDS[(await statusOf(page, sku)).level]!
      await expect(pill(page.locator('.ag-row').filter({ hasText: sku }).first(), word), `${sku} on Overview`).toBeVisible()
    }
    for (const sku of skus) {
      await openRead(page, stock(`?product=${sku}`), /\/api\/fulfillment\/supply\/[^/]+$/)
      const card = page.getByRole('dialog').locator('section, article, div').filter({ has: page.getByRole('heading', { name: 'Supply status' }) }).last()
      await expect(pill(card, WORDS[(await statusOf(page, sku)).level]!), `${sku} in its window`).toBeVisible()
    }
    await checkSizes(page, skus)
    await expect(page.getByRole('dialog').getByText('1 size out · 2 critical', { exact: true })).toBeVisible()
  })

  test('@stock the status read fails: Sizes says "Not read", never a word from the shelf', async ({ page, fences }) => {
    fences.allowConsoleError(/503/)
    await page.route((url) => SUPPLY.test(url.pathname) && url.searchParams.has('ids'), (route) => route.fulfill({ status: 503, json: { error: 'down' } }))
    await page.goto(stock(`?product=${PARENT}`))
    const row = sizes(page).getByRole('row').filter({ hasText: SOLD_OUT_AT_AMAZON })
    await expect(row.getByText('Not read', { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog').getByText('The supply status of the sizes was not read')).toBeVisible()
  })

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE })
    test('@stock at 390: Sizes says the supply status', async ({ page }) => { await checkSizes(page, [SOLD_OUT_AT_AMAZON, `${PARENT}-M`]) })
  })
})

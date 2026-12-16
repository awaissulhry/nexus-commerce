/**
 * Replenishment books for real: draft POs from ticked suggestions (one per supplier), a reorder setting that the suggestion
 * shows, and a dismissed suggestion. Each spec loads the page again and then asks the server. How to run: ../_area/books.ts.
 */
import { books, freshGateSeed, gridRow, openRead, productId, server, writesOf, type Json } from '../_area/books'
import { expect, replenishment, test } from '../_area/test'
import type { Page } from '@playwright/test'

const LIST = '/api/fulfillment/replenishment'
const suggestion = async (page: Page, sku: string) => ((await server(page, LIST)).suggestions as Json[]).find((s) => s.sku === sku)

test.describe('@replenishment books for real', () => {
  test.beforeEach(() => freshGateSeed('replenishment'))
  test.afterAll(() => freshGateSeed('replenishment'))

  for (const { title, skus, suppliers } of [
    { title: 'two SKUs of one supplier make one PO', skus: ['MOSS-BAG-GRN-12', 'MOSS-BOOT-BRN-43'], suppliers: ['MOSS Outdoor GmbH'] },
    { title: 'two SKUs of two suppliers make two POs', skus: ['MOSS-BAG-GRN-12', 'MOSS-VEST-GRN-M'], suppliers: ['MOSS Outdoor GmbH', 'Porto Textile Lda'] },
  ]) {
    test(`@replenishment draft POs: ${title}, with one press`, async ({ page }) => {
      const drafts = async () => (await server(page, '/api/fulfillment/purchase-orders?status=DRAFT&pageSize=200')).items as Json[]
      await page.goto(replenishment('?q=MOSS'))
      for (const sku of skus) await (await gridRow(page, sku)).getByRole('checkbox').first().click()
      const before = new Set((await drafts()).map((po) => po.id))
      const writes = writesOf(page)

      await page.getByRole('button', { name: /^Draft POs · 2$/ }).click()
      const dialog = page.getByRole('dialog', { name: /Draft POs for 2 ticked SKUs/ })
      for (const name of suppliers) await expect(dialog.getByRole('table', { name: `Lines for ${name}` })).toBeVisible()
      const many = suppliers.length
      const answer = await books(page, 'POST', /\/replenishment\/bulk-draft-po$/, () => dialog.getByRole('button', { name: `Create ${many} draft PO${many === 1 ? '' : 's'}` }).click())
      expect(writes.filter((w) => w.endsWith('/bulk-draft-po')), 'one press, one booking').toHaveLength(1)
      const made = answer.createdPos as Json[]
      expect(made.map((po) => po.supplierName).sort()).toEqual(suppliers)
      await expect(page.getByRole('dialog').getByRole('table', { name: 'What was made' })).toBeVisible()

      await page.goto(replenishment('?q=MOSS'))
      await gridRow(page, skus[0])
      const after = await drafts()
      for (const po of made) {
        const saved = after.find((x) => x.id === po.id)!
        expect(saved, `${po.poNumber} is a draft on the server`).toBeTruthy()
        expect(saved.supplier.name).toBe(po.supplierName)
        expect(before.has(po.id)).toBe(Boolean(po.addedToExisting))
      }
      const lines = after.filter((x) => made.some((po) => po.id === x.id)).flatMap((x) => (x.items as Json[]).map((l) => l.sku))
      for (const sku of skus) expect(lines.filter((s) => s === sku), `${sku} is on one PO, once`).toHaveLength(1)
    })
  }

  test('@replenishment reorder setting: a lead time of 30 days is saved and the suggestion uses it', async ({ page }) => {
    const SKU = 'XAVIA-HLM-BLK-M'
    const open = async () => {
      await page.goto(replenishment('/rules?tab=reorder'))
      await page.getByRole('searchbox', { name: 'Search a SKU' }).fill(SKU)
      await page.getByRole('button', { name: `Edit ${SKU}` }).click()
      const dialog = page.getByRole('dialog', { name: new RegExp(`^${SKU} · reorder settings`) })
      const lead = dialog.getByLabel('Lead time')
      await expect(lead).toBeEnabled()
      return { dialog, lead }
    }
    const { dialog, lead } = await open()
    const before = (await suggestion(page, SKU))!
    expect(before.leadTimeDays, 'the seed starts with another lead time').not.toBe(30)
    await lead.fill('30')
    const path = new RegExp(`/suppliers/[^/]+/products/${productId(SKU)}$`)
    await books(page, 'PATCH', path, () => dialog.getByRole('button', { name: 'Save', exact: true }).click())

    await expect((await open()).lead).toHaveValue('30')
    const after = (await suggestion(page, SKU))!
    expect(after.leadTimeDays).toBe(30)
    expect(after.reorderPoint, 'a longer wait needs an earlier order').toBeGreaterThan(before.reorderPoint)
    await page.goto(replenishment(`?q=${SKU}`))
    await expect((await gridRow(page, SKU)).getByText(/lead time 30 d/).first()).toBeVisible()
  })

  test('@replenishment dismiss: the suggestion is dismissed with its reason and leaves the list', async ({ page }) => {
    const SKU = 'GALE-JKT-GRY-L'
    const url = replenishment(`?q=${SKU}`)
    await page.goto(url)
    await gridRow(page, SKU)
    const row = (await suggestion(page, SKU))!
    expect(row.recommendationId).toBeTruthy()
    await page.getByRole('button', { name: `More for ${SKU}` }).click()
    await page.getByRole('menuitem', { name: 'Dismiss…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Dismiss 1 suggestion' })
    await dialog.getByRole('radio', { name: 'Enough stock elsewhere' }).click()
    await books(page, 'POST', /\/recommendations\/(bulk-dismiss|[^/]+\/dismiss)$/, () => dialog.getByRole('button', { name: 'Dismiss 1' }).click())

    await page.goto(replenishment(`?sku=${SKU}&tab=history`))
    await expect(page.getByRole('table', { name: 'Suggestions for this SKU' }).getByText('Dismissed').first()).toBeVisible()
    const saved = await server(page, `${LIST}/recommendations/${row.recommendationId}`)
    expect(saved.status).toBe('DISMISSED')
    expect(saved.dismissedReason).toContain('Enough stock elsewhere')

    // The window's own words: "It leaves To decide."
    await openRead(page, url, /\/api\/fulfillment\/replenishment$/)
    await expect(page.getByRole('heading', { name: 'Suggestions', exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: `More for ${SKU}` }), 'a dismissed suggestion is not in the list to decide').toHaveCount(0)
  })

  for (const way of ['Undo', 'Bring back'] as const) {
    test(`@replenishment dismiss: the way back (${way}) puts the suggestion in the list again`, async ({ page }) => {
      const SKU = 'GALE-JKT-GRY-L'
      await page.goto(replenishment(`?q=${SKU}`))
      await gridRow(page, SKU)
      const row = (await suggestion(page, SKU))!
      await page.getByRole('button', { name: `More for ${SKU}` }).click()
      await page.getByRole('menuitem', { name: 'Dismiss…' }).click()
      await books(page, 'POST', /\/recommendations\/[^/]+\/dismiss$/, () => page.getByRole('dialog', { name: 'Dismiss 1 suggestion' }).getByRole('button', { name: 'Dismiss 1' }).click())
      await expect(page.getByRole('button', { name: `More for ${SKU}` })).toHaveCount(0)

      if (way === 'Bring back') {
        await page.goto(replenishment(`?filter=DISMISSED&q=${SKU}`))
        await gridRow(page, SKU)
      }
      const button = way === 'Undo' ? page.getByRole('button', { name: 'Undo' }) : page.getByRole('button', { name: `Bring back ${SKU}` })
      const answer = await books(page, 'POST', /\/recommendations\/restore$/, () => button.click())
      expect(answer).toMatchObject({ restored: 1, failed: [] })

      await page.goto(replenishment(`?q=${SKU}`))
      await gridRow(page, SKU)
      expect((await server(page, `${LIST}/recommendations/${row.recommendationId}`)).status).not.toBe('DISMISSED')
      expect((await suggestion(page, SKU))!.dismissed).toBeNull()
    })
  }
})

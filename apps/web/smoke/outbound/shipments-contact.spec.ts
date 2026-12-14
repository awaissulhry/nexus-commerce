/**
 * Outbound v2 — Shipments › Exceptions "Contact buyer…" (lead ruling R8): the order page's draft modal (Cancel · Save
 * draft), a real click on the row's ⋯ menu. The box starts with the exception's draft (a failed upload: "did not reach …
 * yet", never "delayed with the carrier") and the hint says it is English (lead ruling 12-11). No reseed: the Exceptions list is made here from a parcel the stack already
 * has (read only), the draft route is answered here and every other write is aborted, so nothing reaches a buyer, a
 * channel or the database.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts shipments-contact.spec.ts
 */
import type { Page, Route } from '@playwright/test'
import { expect, outbound, test } from './_fixtures/test'

const REF = 'EXC-CONTACT'

type Row = Record<string, unknown> & { id: string; order?: Record<string, unknown> | null }

/** Exceptions answered here: one failed-upload row made from the first parcel the stack has on a tab with an order. */
async function fakeExceptions(page: Page) {
  await page.route('**/api/fulfillment/shipments?*', async (route: Route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('tab') !== 'exceptions') { await route.fallback(); return }
    try {
      let base: Row | undefined
      let answer: { items: Row[]; counts: { tabs: Record<string, number> } } | undefined
      for (const tab of ['label_printed', 'in_transit', 'label_to_buy', 'delivered']) {
        url.searchParams.set('tab', tab)
        answer = await (await route.fetch({ url: url.toString() })).json() as typeof answer
        base = answer?.items.find((r) => r.order)
        if (base) break
      }
      if (!base || !answer) { await route.fulfill({ status: 500, json: { error: 'The stack has no parcel with an order to make the row from' } }); return }
      const row: Row = {
        ...base, id: 'exc-contact', order: { ...base.order, channelOrderId: REF }, status: 'SHIPPED', labelUrl: null,
        shippedAt: new Date().toISOString(), exceptionReason: 'UPLOAD_FAILED',
        trackingUpload: { id: 'exc-contact-up', status: 'FAILED', lastError: 'eBay refused carrier “BRT Express”' },
      }
      await route.fulfill({ json: { ...answer, tab: 'exceptions', items: [row], total: 1, counts: { tabs: { ...answer.counts.tabs, exceptions: 1 } } } })
    } catch {
      // The page aborted this read (a newer read replaced it): nothing to answer.
    }
  })
}

test.describe('Shipments › Exceptions — Contact buyer… (R8) @outbound', () => {
  test('opens the order page’s draft modal with the exception’s draft; Cancel sends nothing; Save draft saves ONE keyed draft (answered here)', async ({ page }) => {
    const drafts: Array<{ url: string; key: string | undefined; body: unknown }> = []
    const otherWrites: string[] = []
    await page.route('**/api/**', async (route: Route) => {
      const r = route.request()
      if (r.method() === 'GET' || r.method() === 'HEAD') { await route.fallback(); return }
      if (/\/api\/orders\/[^/]+\/buyer-messages\/draft$/.test(new URL(r.url()).pathname)) {
        drafts.push({ url: r.url(), key: r.headers()['idempotency-key'], body: r.postDataJSON() })
        await route.fulfill({ status: 200, json: { id: 'bm_1', status: 'DRAFT' } })
        return
      }
      // Reads that go by POST (rates) may pass; nothing else is written from this test.
      if (/bulk-rates$|\/rates$/.test(r.url())) { await route.fallback(); return }
      otherWrites.push(`${r.method()} ${r.url()}`)
      await route.abort()
    })
    await fakeExceptions(page)
    const response = await page.goto(outbound('/shipments?tab=exceptions'))
    expect(response?.status()).toBe(200)
    const row = page.locator('.nds-gridcard .ag-row:has([col-id="order"])').filter({ hasText: REF }).first()
    await expect(row).toBeVisible()
    const index = await row.getAttribute('row-index')
    const actions = page.locator(`.nds-gridcard .ag-row[row-index="${index}"]:has([col-id="action"])`)
    const trigger = actions.getByRole('button', { name: `More actions for ${REF}` })

    // Cancel: nothing is saved.
    await trigger.click()
    await page.getByRole('menuitem', { name: 'Contact customer…' }).click()
    let dialog = page.getByRole('dialog', { name: /^Message to / })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('saved as a draft')
    await expect(dialog.getByRole('button', { name: 'Send' })).toHaveCount(0)
    // The exception's draft is in the box, with the honest hint.
    const box = dialog.getByLabel('Message', { exact: true })
    const draft = await box.inputValue()
    expect(draft).toMatch(new RegExp(`^Hello, your parcel for order ${REF}\\b.* has left our warehouse, but its tracking number did not reach .+ yet\\. We are fixing that now\\.`))
    expect(draft).not.toMatch(/delayed with the carrier/)
    // Lead L10: the draft's language is named once (the subtitle); the hint follows the market of the order.
    await expect(dialog).toContainText(/These words are in English: change them to Italian before it is sent\.|Ready-made words: change them before it is sent if needed\./)
    await expect(dialog).not.toContainText('buyer’s language')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(drafts).toHaveLength(0)

    // Save draft: the draft is there again; held with an empty box; then one keyed draft of the exception's words.
    await trigger.click()
    await page.getByRole('menuitem', { name: 'Contact customer…' }).click()
    dialog = page.getByRole('dialog', { name: /^Message to / })
    const save = dialog.getByRole('button', { name: 'Save draft' })
    const message = dialog.getByLabel('Message', { exact: true })
    await expect(message).toHaveValue(draft)
    await message.fill('')
    await expect(save).toHaveAttribute('aria-disabled', 'true')
    expect(drafts).toHaveLength(0)
    await message.fill(draft)
    if (await dialog.getByRole('option', { name: 'Pick one…' }).count()) await dialog.getByLabel('Kind of message').selectOption('shipping-update')
    await expect(save).not.toHaveAttribute('aria-disabled', 'true')
    await save.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
    expect(drafts).toHaveLength(1)
    expect(drafts[0].key).toBeTruthy()
    expect(drafts[0].body).toMatchObject({ message: draft })
    expect(otherWrites).toEqual([])
  })
})

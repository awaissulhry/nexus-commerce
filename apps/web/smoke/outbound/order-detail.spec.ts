/**
 * Outbound v2 ov2/orders-detail (U18; board O35OrderDetail) — the order page /orders/<id> by real clicks on the seeded
 * local stack. The file reseeds first and runs in order (Trash and the note change the seed).
 *
 *   ov2_order_21 (Amazon IT, 2 parcels, 1 seeded note): the board's cards; Parcels read-only with its Outbound link
 *     (clicked: the order popup opens by ?order=, never the dead ?id=); none of the removed parts; Add tag and Request a
 *     review held with their reasons; the seeded note (old saved state) and a typed-then-clicked Save note (real POST).
 *   Contact buyer… (stubbed: a draft only, but no write here may reach a buyer): Save draft held until an Amazon kind
 *     of message is picked; the POST carries an Idempotency-Key and the template; "Draft saved".
 *   Issue invoice (stubbed: no invoice number is taken from the seed) → "Invoice issued".
 *   Move to Trash… asks (Keep it writes nothing), then moves it (real) and Restore from Trash brings it back (real).
 *   Phone 390: no sideways scroll.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { PHONE, expect, test } from './_fixtures/test'
import { WORKSPACE } from './_fixtures/env'

const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')
const ORDER = 'ov2_order_21'
const orderPage = (id: string) => `/w/${WORKSPACE}/orders/${id}`
const card = (page: Page, heading: string) => page.locator('.nds-card').filter({ has: page.getByRole('heading', { name: heading, exact: true }) })

async function open(page: Page, id = ORDER) {
  await page.goto(orderPage(id))
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Reading the order…' })).toHaveCount(0)
}

/**
 * Every write that would reach a marketplace, SDI or a buyer, stubbed for the whole file (a test may route one again to
 * read what was sent): Issue invoice, Send to SDI, Request a review, Contact buyer drafts, and any other channel write.
 */
const EXTERNAL = /\/api\/orders\/(bulk-issue-invoices|[^/]+\/(fattura-pa\/dispatch|request-review|buyer-messages\/[^/]+|ship|cancel|refund|sync[^/]*))$/
async function stubExternal(page: Page) {
  await page.route(EXTERNAL, (route) => route.request().method() === 'GET' ? route.fallback()
    : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, stubbed: true }) }))
}

/** Shows the seed order with some facts changed (issued invoice, delivered): the read is real, only the shape is bent. */
async function bendOrder(page: Page, patch: Record<string, unknown>) {
  await page.route(new RegExp(`/api/orders/${ORDER}$`), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const res = await route.fetch()
    return route.fulfill({ response: res, json: { ...(await res.json()), ...patch } })
  })
}

async function moreMenu(page: Page) {
  await page.getByRole('button', { name: 'More actions for this order' }).click()
  return page.getByRole('menu')
}

test.describe.serial('Orders · order detail @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through stack.sh`)
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
  })
  test.beforeEach(async ({ page }) => { await stubExternal(page) })
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('O35: the board cards; parcels read-only; no removed parts; held controls say why', async ({ page }) => {
    await open(page)
    for (const heading of ['Items', 'Parcels', 'Routing decision', 'Timeline', 'Seller notes', 'Buyer', 'Ship to', 'Invoice · Fiscal Italia', 'Financials', 'Returns', 'Tags']) {
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    }
    await expect(card(page, 'Parcels')).toContainText('Read-only here. Labels are bought and printed in Outbound.')
    await expect(page.getByText(/Mark delivered|Print packing slip|Amazon Buy Shipping card|Get rates/)).toHaveCount(0)
    await expect(page.locator('a[href*="/fulfillment/outbound?id="]')).toHaveCount(0)

    const addTag = card(page, 'Tags').getByRole('button', { name: /Add tag/ })
    await expect(addTag).toHaveAttribute('aria-disabled', 'true')
    await expect(addTag).toHaveAttribute('aria-description', 'Coming later: there is no route to add a tag to an order yet.')

    const menu = await moreMenu(page)
    const review = menu.getByRole('menuitem', { name: /Request a review/ })
    await expect(review).toBeVisible()
    await expect(menu).toContainText('The order must be delivered first')
    await page.keyboard.press('Escape')

    // Old saved state: the seeded note shows with its author, never an e-mail.
    const notes = card(page, 'Seller notes')
    await expect(notes).toContainText('Buyer asked for one box per item: split into 2 parcels.')
    await expect(notes).not.toContainText('@')
  })

  test('the Parcels link (real click) opens Outbound: the popup by ?order= (Buy and print) or the page of the stage', async ({ page }) => {
    await open(page)
    const link = card(page, 'Parcels').getByRole('link', { name: /in Outbound/ })
    const href = (await link.getAttribute('href'))!
    expect(href).not.toMatch(/[?&]id=/)
    await link.click()
    await expect(page).toHaveURL((url) => url.pathname.endsWith(new URL(href, 'http://x').pathname))
    if (/[?&]order=/.test(href)) await expect(page.getByRole('dialog').first()).toBeVisible()
    else await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  })

  test('Seller notes: typed then clicked Save note saves it (real)', async ({ page }) => {
    await open(page)
    const notes = card(page, 'Seller notes')
    const box = notes.getByLabel('Note for the team')
    await box.click()
    await box.pressSequentially('Parcel 2 leaves with GLS today.')
    const posted = page.waitForResponse((r) => new RegExp(`/api/orders/${ORDER}/notes$`).test(r.url()) && r.request().method() === 'POST')
    await notes.getByRole('button', { name: 'Save note' }).click()
    const answer = await posted
    expect(answer.ok()).toBe(true)
    expect(answer.request().headers()['idempotency-key']).toBeTruthy()
    await expect(notes).toContainText('Parcel 2 leaves with GLS today.')
    await expect(box).toHaveValue('')
    await expect(page.getByText('Note saved', { exact: true })).toBeVisible()
  })

  test('Contact buyer… saves a keyed draft (stubbed); Amazon needs a kind of message first', async ({ page }) => {
    let sent: { key?: string; body?: unknown } | null = null
    await page.route(new RegExp(`/api/orders/${ORDER}/buyer-messages/draft$`), async (route) => {
      sent = { key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'bm_1', status: 'DRAFT' }) })
    })
    await open(page)
    await card(page, 'Buyer').getByRole('button', { name: 'Contact buyer…' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Amazon buyer messaging · Italian · saved as a draft')
    const save = dialog.getByRole('button', { name: 'Save draft' })
    await dialog.getByLabel('Message', { exact: true }).pressSequentially('Il secondo pacco parte oggi con GLS.')
    await expect(save).toHaveAttribute('aria-disabled', 'true')
    await expect(save).toHaveAttribute('aria-description', /Amazon allows only its own kinds/)
    await dialog.getByLabel('Kind of message').selectOption('shipping-update')
    await save.click()
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
    expect(sent).not.toBeNull()
    expect(sent!.key).toBeTruthy()
    expect(sent!.body).toEqual({ template: 'shipping-update', message: 'Il secondo pacco parte oggi con GLS.' })
  })

  test('Issue invoice… asks first (Cancel sends nothing), then issues (stubbed); Open link always there', async ({ page }) => {
    let issues = 0
    await page.route(/\/api\/orders\/bulk-issue-invoices$/, (route) => {
      issues += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, scanned: 1, newlyIssued: 1, alreadyIssued: 0, failed: 0, errors: [] }) })
    })
    await open(page)
    const inv = card(page, 'Invoice · Fiscal Italia')
    await expect(inv.getByRole('link', { name: /Open (draft )?invoice/ })).toHaveAttribute('href', new RegExp(`/api/orders/${ORDER}/invoice\\.html$`))
    await inv.getByRole('button', { name: 'Issue invoice…' }).click()
    let ask = page.getByRole('dialog', { name: 'Issue the invoice?' })
    await expect(ask).toContainText('This takes the next invoice number. It cannot be undone.')
    await ask.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(ask).toBeHidden()
    expect(issues).toBe(0)
    await inv.getByRole('button', { name: 'Issue invoice…' }).click()
    ask = page.getByRole('dialog', { name: 'Issue the invoice?' })
    await ask.getByRole('button', { name: 'Issue invoice' }).click()
    await expect(page.getByText('Invoice issued', { exact: true })).toBeVisible()
    expect(issues).toBe(1)
  })

  test('Send to SDI (stubbed) on an issued B2B invoice answers in words', async ({ page }) => {
    let sent = 0
    await page.route(new RegExp(`/api/orders/${ORDER}/fattura-pa/dispatch$`), (route) => {
      sent += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'PENDING', message: 'Queued for the SDI run.' }) })
    })
    await bendOrder(page, { fiscalKind: 'B2B', fiscalInvoice: { invoiceNumber: 'FT-TEST-1', issuedAt: '2026-12-09T09:00:00Z', sdiStatus: null } })
    await open(page)
    const inv = card(page, 'Invoice · Fiscal Italia')
    await expect(inv.getByRole('link', { name: 'Open invoice' })).toBeVisible()
    await inv.getByRole('button', { name: 'Send to SDI' }).click()
    await expect(page.getByText('Queued, not sent to SDI', { exact: true })).toBeVisible()
    expect(sent).toBe(1)
  })

  test('Request a review on a delivered order (stubbed) sends one keyed request', async ({ page }) => {
    let key: string | undefined
    await page.route(new RegExp(`/api/orders/${ORDER}/request-review$`), (route) => {
      key = route.request().headers()['idempotency-key']
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ outcome: 'sent', words: 'Amazon asked the buyer.' }) })
    })
    await bendOrder(page, { deliveredAt: '2026-12-05T10:00:00Z', reviewRequests: [] })
    await open(page)
    const menu = await moreMenu(page)
    await menu.getByRole('menuitem', { name: 'Request a review' }).click()
    await expect(page.getByText('Review request sent', { exact: true })).toBeVisible()
    expect(key).toBeTruthy()
  })

  test('VAT per line: picking 10% saves it (real) and the line shows the new VAT', async ({ page }) => {
    await open(page)
    const items = card(page, 'Items')
    const vat = items.getByRole('combobox', { name: /Italian VAT rate of/ }).first()
    const saved = page.waitForResponse((r) => /\/items\/[^/]+\/vat$/.test(r.url()) && r.request().method() === 'PATCH')
    await vat.selectOption('10')
    expect((await saved).ok()).toBe(true)
    await expect(page.getByText('VAT set to 10%', { exact: true })).toBeVisible()
    await expect(vat).toHaveValue('10')
    await vat.selectOption('')
    await expect(page.getByText('VAT set to the default 22%', { exact: true })).toBeVisible()
  })

  test('Seller notes: Pin then Unpin, then Delete the typed note (real)', async ({ page }) => {
    await open(page)
    const notes = card(page, 'Seller notes')
    const box = notes.getByLabel('Note for the team')
    await box.click()
    await box.pressSequentially('Delete me: spec note.')
    await notes.getByRole('button', { name: 'Save note' }).click()
    await expect(notes).toContainText('Delete me: spec note.')
    await expect(notes.getByRole('button', { name: 'Save note' })).toHaveAttribute('aria-disabled', 'true')
    await notes.getByRole('button', { name: 'Pin' }).first().click()
    await expect(notes.getByText('Pinned', { exact: true })).toBeVisible()
    await notes.getByRole('button', { name: 'Unpin' }).first().click()
    await expect(notes.getByText('Pinned', { exact: true })).toHaveCount(0)
    const deleted = page.waitForResponse((r) => /\/notes\/[^/]+$/.test(r.url()) && r.request().method() === 'DELETE')
    // Newest first: the note just saved is the first row.
    await notes.getByRole('button', { name: 'Delete' }).first().click()
    expect((await deleted).ok()).toBe(true)
    await expect(notes).not.toContainText('Delete me: spec note.')
  })

  test('Move to Trash… asks; Keep it writes nothing; Move to Trash then Restore from Trash (real)', async ({ page }) => {
    let trashPosts = 0
    page.on('request', (r) => { if (r.method() === 'POST' && /bulk-soft-delete$/.test(r.url())) trashPosts += 1 })
    await open(page)
    let menu = await moreMenu(page)
    await menu.getByRole('menuitem', { name: 'Move to Trash…' }).click()
    let ask = page.getByRole('dialog', { name: 'Move this order to Trash?' })
    await expect(ask).toContainText('Nothing is sent to Amazon.')
    await ask.getByRole('button', { name: 'Keep it' }).click()
    await expect(ask).toBeHidden()
    expect(trashPosts).toBe(0)

    menu = await moreMenu(page)
    await menu.getByRole('menuitem', { name: 'Move to Trash…' }).click()
    ask = page.getByRole('dialog', { name: 'Move this order to Trash?' })
    await ask.getByRole('button', { name: 'Move to Trash' }).click()
    await expect(page.getByText('Order moved to Trash', { exact: true })).toBeVisible()
    expect(trashPosts).toBe(1)
    const banner = page.locator('.nds-banner').filter({ hasText: 'This order is in Trash' })
    await expect(banner).toBeVisible()
    await banner.getByRole('button', { name: 'Restore from Trash' }).click()
    await expect(page.getByText('Order restored', { exact: true })).toBeVisible()
    await expect(banner).toBeHidden()
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390: the cards stack, no sideways scroll; header = Open in Outbound + ⋯ (44 px), the invoice in the menu', async ({ page }) => {
      await open(page)
      await expect(page.getByRole('heading', { name: 'Tags', exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      const more = page.getByRole('button', { name: 'More actions for this order' })
      // Audit r2: the primary action stays on the phone, as on a desktop and the board; the invoice moves into ⋯.
      const outbound = page.locator('.nds-pagehdr-actions').getByRole('link', { name: 'Open in Outbound' })
      for (const target of [more, outbound]) {
        const box = (await target.boundingBox())!
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(box.x + box.width).toBeLessThanOrEqual(390)
      }
      await expect(page.locator('.nds-pagehdr-actions').getByRole('link', { name: /invoice|pro forma/i })).toHaveCount(0)
      await more.click()
      await expect(page.getByRole('menuitem', { name: /invoice|pro forma/i }).first()).toBeVisible()
    })
  })
})

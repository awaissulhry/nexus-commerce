/**
 * Outbound v2 — End of day (ov2/end-of-day; boards O34EndOfDay, O34EndOfDayPhone). Real clicks on the local stack.
 *
 * Mark all shipped writes the local seeded database (stack.sh reseed first: the local nexus_ov2_test only; no worker or
 * scheduler runs). Every pickup read and write is answered here by page.route: no carrier is ever called. The seed has
 * no pickup, so the routes hand the page today's pickups as the board draws them.
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3200 npx playwright test -c smoke/outbound.config.ts end-of-day.spec.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page, Request, Route } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/end-of-day')
const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')

function reseed() {
  if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through the worktree's stack.sh`)
  execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const TODAY = `${ymd(new Date())}T00:00:00.000Z`
const EVERY_DAY = 127

const pickup = (id: string, extra: Record<string, unknown>) => ({
  id, warehouseId: null, isRecurring: false, daysOfWeek: null, scheduledFor: TODAY, windowStart: '16:00', windowEnd: '18:00', notes: null,
  externalRef: null, status: 'ACTIVE', lastDispatchAt: null, lastDispatchErr: null, createdAt: new Date().toISOString(), ...extra,
})

/** Answers every pickup call (no carrier is reached): today's Sendcloud pickups, a Buy Shipping one, Book and Cancel. */
async function routePickups(page: Page, seen: { book: Request[]; cancel: Request[] }) {
  await page.route(/\/api\/fulfillment\/carriers$/, (route: Route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ items: [
      { id: 'c1', code: 'SENDCLOUD', name: 'Sendcloud', isActive: true, hasCredentials: true },
      { id: 'c2', code: 'AMAZON_BUY_SHIPPING', name: 'Amazon Buy Shipping', isActive: true, hasCredentials: true },
    ] }),
  }))
  await page.route(/\/api\/fulfillment\/carriers\/[A-Z_]+\/pickups(\/[^/]+\/cancel)?$/, async (route: Route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === 'POST' && path.endsWith('/cancel')) {
      seen.cancel.push(req)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, pickup: { status: 'CANCELLED' } }) })
    }
    if (req.method() === 'POST') {
      seen.book.push(req)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, pickup: { id: 'new', externalRef: null } }) })
    }
    if (path.includes('/SENDCLOUD/')) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          items: [
            pickup('rec', { isRecurring: true, daysOfWeek: EVERY_DAY, scheduledFor: null, windowStart: '15:00', windowEnd: '17:00' }),
            pickup('once', { externalRef: 'SC-4471' }),
          ],
          carriers: [{ code: 'dhl', name: 'DHL', contractId: 7, needsProvince: false, needsPhone: false }],
        }),
      })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [pickup('amz', { windowStart: '17:00', windowEnd: '18:00' })] }) })
  })
}

async function open(page: Page) {
  const response = await page.goto(PAGE)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'End of day', level: 1 })).toBeVisible()
}

const step = (page: Page, name: string) => page.getByRole('region', { name }).or(page.locator('.nds-card', { has: page.getByRole('heading', { name, exact: true }) })).first()

test.describe('End of day @outbound', () => {
  test('desktop as drawn: close the day, today bar, pickup lanes, carrier cards, the printed parcels', async ({ page }) => {
    reseed()
    const seen = { book: [] as Request[], cancel: [] as Request[] }
    await routePickups(page, seen)
    await open(page)
    // Visual pass (board O34): the tiles went to the shell's strip; the numbered steps became the checklist.
    await expect(page.getByText('Overdue on the Ship queue', { exact: true })).toHaveCount(0)
    for (const h of ['Ship what is printed', 'Pickups today']) await expect(page.getByRole('heading', { name: h, exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: /^Close the day · \w{3} \d+ \w{3}$/ })).toBeVisible()
    const steps = page.getByRole('list', { name: 'Close the day' })
    for (const t of ['Every printed parcel shipped', 'A pickup for every carrier with parcels', 'Handover list printed']) await expect(steps.getByText(t, { exact: true })).toBeVisible()
    // Printed parcels wait: Day closed is held with its reason, never plain disabled.
    const closeDay = page.getByRole('button', { name: 'Day closed' })
    await expect(closeDay).toHaveAttribute('aria-disabled', 'true')
    await expect(closeDay).toHaveAttribute('aria-description', 'Mark every printed parcel shipped first.')
    // The today bar from GET /today: the four parts as chips.
    for (const c of ['Shipped', 'Labelled', 'In progress', 'Not started']) await expect(page.locator('.nds-stagebar-chip', { hasText: c })).toHaveCount(1)

    // Step 1: the board's four columns; the count in the toolbar; the chips filter.
    const ship = step(page, 'Ship what is printed')
    for (const h of ['Order', 'Items', 'Carrier · tracking', 'Label bought']) await expect(ship.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    await expect(ship.locator('.nds-toolbar .cnt')).toHaveText(/^\d+ parcels?$/)
    await expect(ship.getByRole('button', { name: /^All printed/ })).toHaveAttribute('aria-pressed', 'true')
    await ship.getByRole('button', { name: /^Printed today/ }).click()
    await expect(ship.getByRole('button', { name: /^Printed today/ })).toHaveAttribute('aria-pressed', 'true')
    await ship.getByRole('button', { name: /^All printed/ }).click()
    await expect(ship.getByRole('link', { name: 'Open in Shipments' })).toHaveAttribute('href', /\/fulfillment\/outbound\/shipments\?tab=label_printed$/)

    // Pickup lanes, 08:00–20:00: each carrier with parcels or a pickup today; only the one-time pickups cancel here.
    const lanes = page.getByRole('list', { name: 'Pickup windows, 08:00 to 20:00' })
    await expect(lanes.getByRole('img', { name: /^Sendcloud, .*15:00–17:00 · Recurring Mon–Sun/ })).toBeVisible()
    await expect(lanes.getByRole('img', { name: /^Amazon Buy Shipping, .*17:00–18:00 · One-time · recorded in Nexus only$/ })).toBeVisible()
    await expect(lanes.getByRole('button', { name: /^Cancel the pickup/ })).toHaveCount(2)

    // A card per carrier with parcels: Mark n shipped, and Close and print held as Coming later.
    const print = page.getByRole('button', { name: 'Close and print' }).first()
    await expect(print).toHaveAttribute('aria-disabled', 'true')
    await expect(print).toHaveAttribute('aria-description', 'Coming later: a manifest per carrier needs a new endpoint.')
    await expect(print).not.toHaveAttribute('disabled', '')
    await expect(page.getByRole('button', { name: /^Mark \d+ shipped$/ }).first()).toBeVisible()
    expect(seen.book.length + seen.cancel.length).toBe(0)
  })

  test('Book a pickup: the carriers form in a modal, one keyed POST (answered here), the notice', async ({ page }) => {
    const seen = { book: [] as Request[], cancel: [] as Request[] }
    await routePickups(page, seen)
    await open(page)
    const book = page.getByRole('button', { name: 'Book a pickup' })
    await book.click()
    const dialog = page.getByRole('dialog', { name: 'Book a pickup' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('radio', { name: 'Once' }).click()
    await dialog.getByRole('button', { name: 'Book pickup' }).click()
    await expect(dialog).toBeHidden()
    expect(seen.book).toHaveLength(1)
    expect(seen.book[0].headers()['idempotency-key']).toBeTruthy()
    await expect(page.getByText('Pickup booked with Sendcloud')).toBeVisible()
  })

  test('Cancel a one-time pickup: asks first, one keyed POST (answered here), the notice; Esc gives focus back', async ({ page }) => {
    const seen = { book: [] as Request[], cancel: [] as Request[] }
    await routePickups(page, seen)
    await open(page)
    const cancel = page.getByRole('button', { name: 'Cancel the pickup Sendcloud · today 16:00–18:00' })
    await cancel.click()
    const confirm = page.getByRole('dialog', { name: 'Cancel this pickup?' })
    await expect(confirm).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(confirm).toBeHidden()
    await expect(cancel).toBeFocused()
    expect(seen.cancel).toHaveLength(0)

    await cancel.click()
    await confirm.getByRole('button', { name: 'Cancel pickup' }).click()
    await expect(confirm).toBeHidden()
    expect(seen.cancel).toHaveLength(1)
    expect(new URL(seen.cancel[0].url()).pathname).toMatch(/\/carriers\/SENDCLOUD\/pickups\/once\/cancel$/)
    expect(seen.cancel[0].headers()['idempotency-key']).toBeTruthy()
    await expect(page.getByText('Pickup cancelled', { exact: true })).toBeVisible()
  })

  test('Mark all shipped: s asks, Esc keeps everything; then asks once per carrier, one keyed call, the done end, See In transit', async ({ page }) => {
    reseed()
    const seen = { book: [] as Request[], cancel: [] as Request[] }
    await routePickups(page, seen)
    await open(page)
    const mark = page.getByRole('button', { name: /^Mark all \d+ shipped$/ })
    await expect(mark).toBeVisible()
    const n = Number((await mark.textContent())?.match(/\d+/)?.[0])
    expect(n).toBeGreaterThan(0)

    // The s key asks (the grid's keys, from a row); Esc closes and nothing is sent.
    await page.getByRole('gridcell').filter({ hasText: /Today|Yesterday|\d{1,2} [A-Z][a-z]{2}/ }).first().click()
    await page.keyboard.press('s')
    const ask = page.getByRole('dialog', { name: `Mark ${n} ${n === 1 ? 'parcel' : 'parcels'} shipped?` })
    await expect(ask).toBeVisible()
    await expect(ask.getByText('Only parcels with a printed label move. Up to 200 at a time.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(ask).toBeHidden()

    await mark.click()
    await expect(ask).toBeVisible()
    const post = page.waitForRequest((r) => r.method() === 'POST' && /\/shipments\/bulk-mark-shipped$/.test(new URL(r.url()).pathname))
    await ask.getByRole('button', { name: `Mark ${n} shipped` }).click()
    const sent = await post
    expect(sent.headers()['idempotency-key']).toBeTruthy()
    expect((sent.postDataJSON() as { shipmentIds: string[] }).shipmentIds).toHaveLength(n)
    await expect(page.getByRole('heading', { name: `${n} ${n === 1 ? 'parcel' : 'parcels'} marked shipped` })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mark all shipped' })).toHaveCount(0)
    await page.getByRole('button', { name: 'See In transit' }).click()
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/shipments\?tab=in_transit$/)
    reseed()
  })

  test('dark: the page and the stacked confirm open dark', async ({ page }) => {
    const seen = { book: [] as Request[], cancel: [] as Request[] }
    await routePickups(page, seen)
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await page.getByRole('button', { name: 'Cancel the pickup Sendcloud · today 16:00–18:00' }).click()
    const confirm = page.getByRole('dialog', { name: 'Cancel this pickup?' })
    await expect(confirm).toBeVisible()
    await expect.poll(() => confirm.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgb(255, 255, 255)')
    await confirm.getByRole('button', { name: 'Keep it' }).click()
    expect(seen.cancel).toHaveLength(0)
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

test.describe('End of day on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('stacked: checklist, lanes, three cards at most with Show n more, no sideways scroll, no key hint', async ({ page }) => {
    reseed()
    const seen = { book: [] as Request[], cancel: [] as Request[] }
    await routePickups(page, seen)
    await open(page)
    await expect(page.getByRole('heading', { name: 'Pickups today', exact: true })).toBeVisible()
    const cards = page.locator('.nds-cardlist-card')
    await expect(cards.first()).toBeVisible()
    expect(await cards.count()).toBeLessThanOrEqual(3)
    const more = page.getByRole('button', { name: /^Show \d+ more in Shipments$/ })
    if (await more.count()) await expect(more).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expect(page.locator('.nds-grid-keyhint, [aria-label^="Keys:"]')).toHaveCount(0)
  })
})

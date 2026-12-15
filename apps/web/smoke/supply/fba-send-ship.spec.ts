/**
 * FBA v3 FW-34 (lane G) — the send window's Ship & track step (boards F56 FbaSendShipTrack + F56 phone). Real clicks on
 * the local ISR stack with seed-fba's plans. The seed has no own-carrier plan, so the read is changed here; the one write
 * (POST …/shipments/:id/shipped) is refused here, so no stock moves and the plans stay as seeded.
 *
 *   ISR2_BASE_URL=http://localhost:3215 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page fba \
 *     -c smoke/supply/supply.config.ts smoke/supply/fba-send-ship.spec.ts
 */
import type { Page } from '@playwright/test'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PHONE, expect, expectTheme, test, theme, type ThemeMode } from '../_area/test'
import { WORKSPACE } from '../_area/env'

const HOME = `/w/${WORKSPACE}/fulfillment/outbound/fba`
const SHOTS = process.env.FW34_SHOTS ?? join(homedir(), 'nexus-commerce', 'docs', 'fulfillment-redesign', 'isr-v2', 'look', 'fw-34')
const READY = 'isr2_fba_plan_void_passed_labels'
const SHIPPED = 'isr2_fba_plan_shipped'
const REFUSAL = 'Refused by the test'

interface SeedPlan { id: string; amazonAhead?: unknown; shipments: Array<{ id: string; shipmentConfirmationId: string; transport: Record<string, unknown> | null; tracking: unknown; boxes: unknown[] }> }

/** The READY plan as an own-carrier one Amazon is ahead on (F56's second board). */
async function ownCarrier(page: Page, { noBoxes = false } = {}) {
  const change = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(change); return }
    if (!node || typeof node !== 'object') return
    const plan = node as SeedPlan
    if (plan.id === READY && Array.isArray(plan.shipments)) {
      for (const s of plan.shipments) {
        s.tracking = null
        if (noBoxes) s.boxes = []
        s.transport = { ...s.transport, carrierName: 'GLS', carrierCode: 'GLS', quote: null, shippingSolution: 'USE_YOUR_OWN_CARRIER', deliveryWindow: { start: '2026-12-18T08:00:00Z', end: '2026-12-24T08:00:00Z' } }
      }
      const first = plan.shipments[0]
      plan.amazonAhead = { shipmentId: first.id, shipmentConfirmationId: first.shipmentConfirmationId, amazonStatus: 'IN_TRANSIT', since: '2026-12-13T09:20:00Z' }
      return
    }
    Object.values(node).forEach(change)
  }
  await page.route(/\/api\/fba\/inbound\/plans/, async (route) => {
    if (route.request().method() !== 'GET' || /\/labels$/.test(new URL(route.request().url()).pathname)) return route.fallback()
    const response = await route.fetch()
    const json = await response.json().catch(() => null)
    if (!json) return route.fulfill({ response })
    change(json)
    return route.fulfill({ response, json })
  })
}

/** The confirm, refused: what was sent, and its key. */
async function refuseShipped(page: Page) {
  const sent: Array<{ body: unknown; key: string | null }> = []
  await page.route('**/api/fba/inbound/shipments/*/shipped', async (route) => {
    const request = route.request()
    sent.push({ body: request.postDataJSON(), key: request.headers()['idempotency-key'] ?? null })
    return route.fulfill({ status: 400, json: { ok: false, code: 'REFUSED', error: REFUSAL } })
  })
  return sent
}

async function openPlan(page: Page, plan: string) {
  const response = await page.goto(`${HOME}?plan=${plan}`)
  expect(response?.status()).toBe(200)
  const win = page.getByRole('dialog').first()
  await expect(win.getByRole('tablist', { name: 'Parts of this send' })).toBeVisible()
  return win
}

/** Tab from the window's first control; the names the keyboard reaches, in order. */
async function tabbed(page: Page, presses: number) {
  const names: string[] = []
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press('Tab')
    names.push(await page.evaluate(() => { const el = document.activeElement as HTMLElement | null; return (el?.getAttribute('aria-label') || el?.textContent || '').trim() }))
  }
  return names
}

test.describe('FBA send window · Ship & track @supply', () => {
  test('partnered: Amazon gives the tracking, nothing to type, the confirm sends none', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 400/)
    const sent = await refuseShipped(page)
    const win = await openPlan(page, READY)
    await expect(win.getByText('Now · ready to ship')).toBeVisible()
    await expect(win.getByRole('columnheader', { name: 'UPS tracking (from Amazon)' })).toBeVisible()
    await expect(win.getByPlaceholder('Paste or scan')).toHaveCount(0)
    await win.getByRole('button', { name: /^Confirm .* shipped$/ }).click()
    const ask = page.getByRole('dialog', { name: /^Mark .* shipped\?$/ })
    await expect(ask.getByRole('textbox')).toHaveCount(0)
    expect(sent).toEqual([])
    await ask.getByRole('button', { name: 'Mark shipped' }).click()
    await expect(ask.getByText(REFUSAL)).toBeVisible()
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toEqual({})
    expect(sent[0].key).toBeTruthy()
  })

  test('own carrier: Confirm waits for every box; a pasted list fills the boxes', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 400/)
    await ownCarrier(page)
    const sent = await refuseShipped(page)
    const win = await openPlan(page, READY)
    await expect(win.getByText('Now · ready to ship · own carrier')).toBeVisible()
    await expect(win.getByText(/nobody marked it shipped here\. Stock still counts as held/)).toBeVisible()
    const fields = win.getByPlaceholder('Paste or scan')
    const n = await fields.count()
    expect(n).toBeGreaterThan(1)
    const confirm = win.getByRole('button', { name: /^Confirm .* shipped$/ })
    await expect(confirm).toHaveAttribute('aria-disabled', 'true')
    await fields.first().evaluate((el, text) => {
      const data = new DataTransfer()
      data.setData('text', text)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, Array.from({ length: n }, (_, i) => `GLS-${i + 1}`).join('\n'))
    await expect(fields.last()).toHaveValue(`GLS-${n}`)
    await expect(win.getByText(`${n} of ${n} boxes have tracking`)).toBeVisible()
    await confirm.click()
    await page.getByRole('dialog', { name: /^Mark .* shipped\?$/ }).getByRole('button', { name: 'Mark shipped' }).click()
    await expect(page.getByText(REFUSAL).first()).toBeVisible()
    expect((sent[0].body as { tracking: Array<{ trackingId: string }> }).tracking.map((t) => t.trackingId)).toEqual(Array.from({ length: n }, (_, i) => `GLS-${i + 1}`))
  })

  test('no boxes from Amazon yet: Print box labels and Confirm are shown, held with why', async ({ page }) => {
    await ownCarrier(page, { noBoxes: true })
    const sent = await refuseShipped(page)
    const win = await openPlan(page, READY)
    await expect(win.getByText('Now · ready to ship · own carrier')).toBeVisible()
    for (const name of [/^Print box labels$/, /^Confirm .* shipped$/]) {
      const button = win.getByRole('button', { name })
      await expect(button).toBeVisible()
      await expect(button).toHaveAttribute('aria-disabled', 'true')
      await button.hover()
      await expect(page.getByText(/Amazon has not given this shipment.s boxes yet: wait for the labels\./).first()).toBeVisible()
      await button.click({ force: true })
    }
    await expect(page.getByRole('dialog', { name: /^Mark .* shipped\?$/ })).toHaveCount(0)
    expect(sent).toEqual([])
  })

  test('on the way: the carrier\'s numbers, what left, nothing to confirm', async ({ page }) => {
    const win = await openPlan(page, SHIPPED)
    await expect(win.getByText('Now · on the way')).toBeVisible()
    await expect(win.getByText('3 of 3 boxes have tracking · nobody typed it')).toBeVisible()
    await expect(win.getByText('Partnered: nothing to confirm or type')).toBeVisible()
    await expect(win.getByText(/^Own stock moved: \d+ units left/)).toBeVisible()
    await expect(win.getByText(/years? ago/)).toHaveCount(0)
    await expect(win.getByRole('button', { name: /^Confirm .* shipped$/ })).toHaveCount(0)
  })

  test('phone: Scan tracking gives each number to the next box', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await ownCarrier(page)
    const win = await openPlan(page, READY)
    await win.getByRole('button', { name: 'Scan tracking' }).click()
    const scan = page.getByRole('dialog', { name: 'Scan tracking' })
    await scan.getByPlaceholder('Paste or scan').fill('GLS-1')
    await page.keyboard.press('Enter')
    await expect(scan.getByText('Box 1: GLS-1')).toBeVisible()
    await scan.getByRole('button', { name: 'Done' }).click()
    await expect(win.getByText(/^1 of \d+ boxes have tracking$/)).toBeVisible()
  })

  test('keyboard: Tab goes box to box and to Confirm; Enter asks, Escape closes the question only', async ({ page }) => {
    await ownCarrier(page)
    const win = await openPlan(page, READY)
    const fields = win.getByPlaceholder('Paste or scan')
    const n = await fields.count()
    await fields.first().focus()
    for (let i = 0; i < n; i++) {
      await expect(fields.nth(i)).toBeFocused()
      await page.keyboard.type(`GLS-${i + 1}`)
      await page.keyboard.press('Tab')
    }
    const names = await tabbed(page, 60)
    expect(names.some((x) => /^Confirm .* shipped$/.test(x)), 'Confirm by Tab').toBe(true)
    await win.getByRole('button', { name: /^Confirm .* shipped$/ }).focus()
    await page.keyboard.press('Enter')
    const ask = page.getByRole('dialog', { name: /^Mark .* shipped\?$/ })
    await expect(ask).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(ask).toBeHidden()
    await expect(win.getByRole('tablist', { name: 'Parts of this send' })).toBeVisible()
  })

  for (const mode of ['light', 'dark'] as const satisfies readonly ThemeMode[]) {
    test(`look ${mode}: 1440 and 390`, async ({ page }) => {
      await theme(page, mode)
      for (const [w, size] of [['1440', { width: 1440, height: 900 }], ['390', PHONE]] as const) {
        await page.setViewportSize(size)
        await page.unrouteAll({ behavior: 'wait' })
        const way = await openPlan(page, SHIPPED)
        await expectTheme(page, mode)
        await expect(way.getByText('Now · on the way')).toBeVisible()
        await page.screenshot({ path: join(SHOTS, `way-${w}-${mode}.png`) })
        await ownCarrier(page)
        const own = await openPlan(page, READY)
        await expect(own.getByText('Now · ready to ship · own carrier')).toBeVisible()
        await page.screenshot({ path: join(SHOTS, `own-${w}-${mode}.png`) })
      }
    })
  }
})

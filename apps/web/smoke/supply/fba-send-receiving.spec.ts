/**
 * FBA v3 FW-35 (lane G) — the send window's Receiving step (board F57 FbaSendReceiving). Real clicks on the local ISR
 * database with seed-fba's plans. The claim's writes are answered here, so no claim is kept and the plans stay as seeded.
 *
 *   ISR2_BASE_URL=http://localhost:3215 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page fba \
 *     -c smoke/supply/supply.config.ts smoke/supply/fba-send-receiving.spec.ts
 */
import type { Page } from '@playwright/test'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PHONE, expect, expectTheme, test, theme, type ThemeMode } from '../_area/test'
import { WORKSPACE } from '../_area/env'

const HOME = `/w/${WORKSPACE}/fulfillment/outbound/fba`
const SHOTS = process.env.FW35_SHOTS ?? join(homedir(), 'nexus-commerce', 'docs', 'fulfillment-redesign', 'isr-v2', 'look', 'fw-35')
const RECEIVING = 'isr2_fba_plan_receiving'

interface Read { shipment: { id: string; shipmentConfirmationId: string; destinationFc: string }; receivingClosed: boolean; sent: number; received: number; missing: number; lines: Array<{ sku: string; sent: number; received: number; diff: number }>; claim: unknown }

const claimOf = (r: Read, over: Record<string, unknown> = {}) => ({
  id: 'e2e-claim', shipmentId: r.shipment.id, shipmentConfirmationId: r.shipment.shipmentConfirmationId, status: 'DRAFT', statusWords: 'Draft', unitsMissing: r.missing, expectedCents: 28760, currency: 'EUR',
  evidence: [
    { key: 'RECEIVING_CLOSED', ok: false, required: true, words: 'Amazon receiving closed? not yet · Amazon may still find them (up to 25 days after check-in)' },
    { key: 'CARRIER_PROOF', ok: true, required: true, words: 'Carrier proof of delivery · 1 file' },
    { key: 'BOX_CONTENT', ok: true, required: true, words: 'Box content sent · by API' },
    { key: 'BOX_WEIGHT', ok: true, required: false, words: 'Weighed at packing · box 5 16.9 kg' },
    { key: 'BOX_PHOTOS', ok: false, required: false, words: 'No photos kept of box 5' },
  ],
  missingEvidence: ['Amazon receiving closed?'], proof: [{ id: 'f1', kind: 'CARRIER_PROOF', boxRef: null, url: 'data:text/plain,pod', filename: 'pod.txt' }],
  text: `Shipment ${r.shipment.shipmentConfirmationId} (${r.shipment.destinationFc}).\nPlease investigate and reimburse the ${r.missing} units.`,
  caseId: null, filedAt: null, version: 1, actions: { refresh: true, file: true }, ...over,
})

/** The reads as the server gives them, with a gap of `missing` on the first line; the claim's writes answered here. */
async function gap(page: Page, missing: number) {
  const sent: Array<{ path: string; body: unknown; key: string | null }> = []
  let last: Read | null = null
  let claim: ReturnType<typeof claimOf> | null = null
  await page.route('**/api/fba/inbound/shipments/*/reconcile', async (route) => {
    const response = await route.fetch()
    const body = await response.json() as Read
    body.lines = body.lines.map((l, i) => ({ ...l, received: l.sent - (i === 0 ? missing : 0), diff: i === 0 && missing ? -missing : 0 }))
    body.received = body.sent - missing
    body.missing = missing
    body.claim = claim ? { id: claim.id, status: claim.status, unitsMissing: claim.unitsMissing, caseId: claim.caseId, version: claim.version } : null
    last = body
    return route.fulfill({ response, json: body })
  })
  await page.route(/\/api\/fba\/inbound\/(shipments\/[^/]+\/claim|claims\/)/, async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill(claim ? { json: claim } : { status: 404, json: { ok: false, code: 'NOT_FOUND', error: 'No claim yet' } })
    const path = new URL(request.url()).pathname
    const body = request.postDataJSON() as { caseId?: string }
    sent.push({ path, body, key: request.headers()['idempotency-key'] ?? null })
    claim = path.endsWith('/file')
      ? claimOf(last!, { status: 'FILED', statusWords: 'Filed in Seller Central', caseId: body.caseId, filedAt: new Date().toISOString(), version: 2, actions: { refresh: false, file: false } })
      : claimOf(last!)
    return route.fulfill(path.endsWith('/file') ? { json: { claim, warnings: [] } } : { status: 201, json: { claim, created: true } })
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

test.describe('FBA send window · Receiving @supply', () => {
  // A saved claim reads the shipment again; a test that ends during that read must not fail on it.
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('as seeded: received vs sent, a row a SKU, Amazon\'s Reconcile, Close held with why', async ({ page }) => {
    const win = await openPlan(page, RECEIVING)
    await expect(win.getByText(/^Now · at Amazon · /)).toBeVisible()
    const rail = win.getByRole('list', { name: 'Where it is' }).getByRole('listitem').filter({ hasText: 'Receiving' })
    await expect(rail).toHaveAttribute('aria-current', 'step')
    await expect(win.getByText(/ of \d+ received/).first()).toBeVisible()
    await expect(win.getByRole('table', { name: 'Received vs sent per SKU' }).getByRole('row')).not.toHaveCount(1)
    await expect(win.getByRole('link', { name: 'Open Amazon\'s Reconcile' })).toBeVisible()
    await expect(win.getByRole('button', { name: 'Close the plan' })).toHaveAttribute('aria-disabled', 'true')
  })

  test('a gap: draft the claim, copy its text, save the case id; each write once with a key', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const sent = await gap(page, 4)
    const win = await openPlan(page, RECEIVING)
    await expect(win.getByText('Gap − 4')).toBeVisible()
    await expect(win.getByText(/1 SKU short \(− 4\)/)).toBeVisible()
    expect(sent).toEqual([])
    await win.getByRole('button', { name: 'Draft the claim' }).click()
    await expect(win.getByText(/^Claim draft · 4 units · value €287\.60$/)).toBeVisible()
    await expect(win.getByText('Ready when receiving closes')).toBeVisible()
    await win.getByRole('button', { name: 'Copy the text' }).click()
    await expect(win.getByText('The text is copied.')).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('reimburse the 4 units')
    const save = win.getByRole('button', { name: 'Save the case id' })
    await expect(save).toHaveAttribute('aria-disabled', 'true')
    await win.getByLabel('Seller Central case id').fill('1234567890')
    await save.click()
    await expect(win.getByText(/^Case 1234567890 · filed /)).toBeVisible()
    await expect(win.getByText('Filed in Seller Central')).toBeVisible()
    expect(sent.map((x) => x.body)).toEqual([{}, { version: 1, caseId: '1234567890' }])
    expect(sent.every((x) => !!x.key)).toBe(true)
  })

  test('the proof as a ZIP', async ({ page }) => {
    await gap(page, 4)
    const win = await openPlan(page, RECEIVING)
    await win.getByRole('button', { name: 'Draft the claim' }).click()
    const file = page.waitForEvent('download')
    await win.getByRole('button', { name: 'Download the proof (ZIP)' }).click()
    expect((await file).suggestedFilename()).toMatch(/^claim-.+\.zip$/)
  })

  test('no gap: every unit arrived, no claim', async ({ page }) => {
    await gap(page, 0)
    const win = await openPlan(page, RECEIVING)
    await expect(win.getByText('Now · at Amazon · all received')).toBeVisible()
    await expect(win.getByText('Every unit arrived')).toBeVisible()
    await expect(win.getByText(/ received · no gap$/)).toBeVisible()
    await expect(win.getByRole('button', { name: 'Draft the claim' })).toHaveCount(0)
  })

  test('keyboard: Tab reaches the claim, the Reconcile link and the held Close', async ({ page }) => {
    await gap(page, 4)
    await openPlan(page, RECEIVING)
    const names = await tabbed(page, 60)
    for (const want of ['Draft the claim', 'Open Amazon\'s Reconcile', 'Close the plan']) expect(names, `${want} by Tab`).toContain(want)
  })

  for (const mode of ['light', 'dark'] as const satisfies readonly ThemeMode[]) {
    test(`look ${mode}: 1440 and 390`, async ({ page }) => {
      await theme(page, mode)
      for (const [w, size] of [['1440', { width: 1440, height: 1100 }], ['390', PHONE]] as const) {
        await page.setViewportSize(size)
        for (const [name, missing] of [['gap', 4], ['nogap', 0]] as const) {
          await page.unrouteAll({ behavior: 'wait' })
          await gap(page, missing)
          const win = await openPlan(page, RECEIVING)
          await expectTheme(page, mode)
          await expect(win.getByText(/^Now · at Amazon/)).toBeVisible()
          if (missing) {
            await win.getByRole('button', { name: 'Draft the claim' }).click()
            await expect(win.getByText(/^Claim draft/)).toBeVisible()
          }
          await page.screenshot({ path: join(SHOTS, `${name}-${w}-${mode}.png`) })
        }
      }
    })
  }
})

/**
 * Outbound v2 visual pass §9 (ov2v/w3-order-window) — the order window's eight states of board O10States, Layout B: ONE
 * header, the hero (NextStepHero) above the tabs on every tab, ⚠ tab flags, the window 880 px tall and never jumping.
 *
 *   1 ready, overdue (ov2_order_2) · 2 short (ov2_order_13) · 3 held by a rule (ov2_order_17) · 4 two parcels, one to
 *   label (ov2_order_21) · 5 shipped, no scan, tracking never reached the channel (ov2_order_32 + a page.route stub: the
 *   seed has no MISSING upload with no scan) · 6 outside the EU, HS code missing (ov2_order_22) · 7 reading (the read held
 *   back) · 8 the read fails (500, the server's words, Try again).
 * Shots: 1440 and 390, light and dark (~/nexus-archive/outbound-v2/order-window/). Reseeds first.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')
const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'order-window')
const dialog = (page: Page) => page.getByRole('dialog').first()
const hero = (page: Page) => dialog(page).getByRole('region', { name: 'Next step' })
const H = 3_600_000

type State = { n: number; name: string; order: string; section?: string; hero: RegExp | string; button?: string | RegExp; flag?: RegExp }

const STATES: State[] = [
  { n: 1, name: 'ready-overdue', order: 'ov2_order_2', hero: /Late \d+ (h|d) · Ready to ship/, button: 'Create shipment' },
  { n: 2, name: 'short', order: 'ov2_order_13', hero: /^.*Can't ship: .* short/, button: /^(Create anyway…|Ship what we have)$/ },
  { n: 3, name: 'held', order: 'ov2_order_17', hero: /On hold: /, button: 'Release', flag: /Parcels.*On hold/ },
  { n: 4, name: 'two-parcels', order: 'ov2_order_21', section: 'parcels', hero: 'Parcel 2 needs a label', button: /^Buy label/ },
  { n: 5, name: 'no-scan-not-sent', order: 'ov2_order_32', section: 'activity', hero: /tracking never reached eBay/, button: 'Send tracking to eBay', flag: /Activity.*Tracking not sent/ },
  { n: 6, name: 'outside-eu-hs', order: 'ov2_order_22', section: 'customs', hero: /Customs: .* has no HS code/, button: 'Add HS code', flag: /Customs.*HS code missing/ },
]

async function stubNoScan(page: Page) {
  await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_32$/, async (route) => {
    // Under full-suite load the local server can drop this one passthrough read (ECONNRESET): try it again, up to 3 times.
    // Only the stub's own fetch is retried; every check on the window stays the same.
    let res
    for (let attempt = 1; ; attempt++) {
      try { res = await route.fetch(); break } catch (e) {
        if (attempt >= 3 || !/ECONNRESET|socket hang up/.test(String(e))) throw e
        await new Promise((r) => setTimeout(r, 500 * attempt))
      }
    }
    const j = await res.json()
    const shipped = new Date(Date.now() - 8 * 24 * H).toISOString()
    j.channel = 'EBAY'
    j.shipments = (j.shipments ?? []).slice(0, 1).map((s: Record<string, unknown>) => ({ ...s, status: 'SHIPPED', shippedAt: shipped, lastScanAt: null, firstScanAt: null }))
    const sid = j.shipments[0]?.id
    j.uploads = [{ shipmentId: sid, channel: 'EBAY', marketplace: j.marketplace, state: 'MISSING', attempts: 0, maxAttempts: 8, lastError: null, waitingSince: null, waitedMs: null, sentAt: null }]
    j.blockers = [{ kind: 'no_scan', words: 'No carrier scan', tab: 'parcels', shipmentId: sid, since: shipped }]
    j.nextAction = { kind: 'check_carrier', label: 'Check with carrier', shipmentIds: [sid], productId: null }
    j.deliveredAt = null
    await route.fulfill({ response: res, json: j })
  })
}

async function open(page: Page, s: State) {
  await page.goto(outbound(`?order=${s.order}${s.section ? `&section=${s.section}` : ''}`))
  await expect(dialog(page)).toBeVisible()
  await expect(hero(page)).not.toHaveAttribute('aria-busy', 'true')
}

test.describe.serial('Order window · Layout B states @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through stack.sh`)
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
    mkdirSync(SHOTS, { recursive: true })
  })
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('states 1–6: the hero says it once with ONE button; flags only on the tab that holds a blocker; the height never moves', async ({ page }) => {
    await stubNoScan(page)
    for (const s of STATES) {
      await open(page, s)
      await expect(hero(page), `state ${s.n}`).toContainText(s.hero)
      if (s.button) await expect(hero(page).getByRole(typeof s.button === 'string' && s.button === 'Add HS code' ? 'link' : 'button', { name: s.button }), `state ${s.n}`).toHaveCount(1)
      if (s.flag) await expect(dialog(page).getByRole('tab', { name: s.flag }), `state ${s.n}`).toBeVisible()
      // No footer: the hero is the one place.
      await expect(dialog(page).locator('.nds-modal-f')).toHaveCount(0)
      // Fixed height: the same on every tab.
      const heights: number[] = []
      for (const tab of ['Overview', 'Parcels', 'Customs', 'Activity']) {
        await dialog(page).getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
        await expect(hero(page)).toBeVisible()
        heights.push(Math.round((await dialog(page).boundingBox())!.height))
      }
      expect(new Set(heights).size, `state ${s.n} heights ${heights.join(',')}`).toBe(1)
    }
  })

  test('state 7: reading — the hero spins "Reading the order…", the body is a skeleton', async ({ page }) => {
    let release = () => {}
    const gate = new Promise<void>((r) => { release = r })
    await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_2$/, async (route) => { await gate; await route.continue() })
    await page.goto(outbound('?order=ov2_order_2'))
    await expect(hero(page)).toHaveAttribute('aria-busy', 'true')
    await expect(hero(page)).toContainText('Reading the order…')
    release()
    await expect(hero(page)).not.toHaveAttribute('aria-busy', 'true')
  })

  test('state 8: the read fails — "Could not read this order", the server\'s words, Try again in the hero', async ({ page, fences }) => {
    fences.allowConsoleError(/500|Failed to load resource/)
    let fail = true
    await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_2$/, async (route) => {
      if (fail) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The database did not answer."}' })
      return route.continue()
    })
    await page.goto(outbound('?order=ov2_order_2'))
    await expect(hero(page)).toContainText('Could not read this order')
    await expect(hero(page)).toContainText('The database did not answer. Nothing was changed.')
    fail = false
    await hero(page).getByRole('button', { name: 'Try again' }).click()
    await expect(hero(page)).not.toContainText('Could not read this order')
  })

  test('looks: the eight states at 1440 and 390, light and dark', async ({ page, fences }) => {
    test.setTimeout(300_000)
    fences.allowConsoleError(/500|Failed to load resource/)
    await stubNoScan(page)
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      for (const mode of ['light', 'dark'] as const) {
        await page.setViewportSize(viewport)
        await theme(page, mode)
        for (const s of STATES) {
          await open(page, s)
          await expectTheme(page, mode)
          await page.screenshot({ path: join(SHOTS, `${s.n}-${s.name}-${size}-${mode}.png`) })
        }
        // 7: held reading.
        let release = () => {}
        const gate = new Promise<void>((r) => { release = r })
        await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_3$/, async (route) => { await gate; await route.continue() })
        await page.goto(outbound('?order=ov2_order_3'))
        await expect(hero(page)).toHaveAttribute('aria-busy', 'true')
        await page.screenshot({ path: join(SHOTS, `7-reading-${size}-${mode}.png`) })
        release()
        // 8: the read fails.
        await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_4$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The database did not answer."}' }))
        await page.goto(outbound('?order=ov2_order_4'))
        await expect(hero(page)).toContainText('Could not read this order')
        await page.screenshot({ path: join(SHOTS, `8-error-${size}-${mode}.png`) })
      }
    }
  })
})

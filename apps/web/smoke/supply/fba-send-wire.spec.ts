/**
 * FBA v3 FW-37 (lane G) — the send window shows the FB-21 reads (boards F50, F52, F53, F54, F55): capacity and the limit a
 * SKU of a draft, the plan's boxes nobody opened, what the run decided, who booked, packed and printed, and a print of
 * some rows. The fields are laid over the local server's own answers here, so the spec holds whether or not the API on the
 * stack has FB-21 yet. No write reaches the server.
 *
 *   ISR2_BASE_URL=http://localhost:3215 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page <an ISR page> \
 *     -c smoke/supply/supply.config.ts smoke/supply/fba-send-wire.spec.ts
 */
import type { Page } from '@playwright/test'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PHONE, expect, expectTheme, test, theme, type ThemeMode } from '../_area/test'
import { WORKSPACE } from '../_area/env'

const HOME = `/w/${WORKSPACE}/fulfillment/outbound/fba`
const SHOTS = process.env.FW37_SHOTS ?? join(homedir(), 'nexus-commerce', 'docs', 'fulfillment-redesign', 'isr-v2', 'look', 'fw-37')
const PDF = 'data:application/pdf;base64,JVBERi0xLjQKJSVFT0YK'
const LOGIN = 'marco@login.example'
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** This server's send has one kind of label that prints (Amazon writes are off): give the item labels 12 of their own. */
const withItems = (v: Json): Json => {
  const item = v.rows.find((r: Json) => r.kind === 'ITEM')
  return { ...v, totals: { ...v.totals, labels: v.totals.labels + 12 - item.count }, rows: v.rows.map((r: Json) => (r === item ? { ...r, count: 12, waiting: 0, state: 'READY', words: '' } : r)) }
}

/** One GET answer of the plan's routes, changed on its way to the page. `path` = what follows /plans/<id>. */
async function over(page: Page, id: string, path: string, change: (body: Json) => Json) {
  await page.route((url) => url.pathname.endsWith(`/api/fba/inbound/plans/${id}${path}`), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    return route.fulfill({ response, json: change(await response.json()) })
  })
}
async function open(page: Page, id: string) {
  expect((await page.goto(`${HOME}?plan=${id}`))?.status()).toBe(200)
  const win = page.getByRole('dialog').first()
  // A draft has no tab row: the steps are always there.
  await expect(win.getByRole('list', { name: 'Where it is' })).toBeVisible()
  return win
}
const check = (code: string, pass: boolean | null, value: number | null, limit: number | null, words: string) => ({ code, pass, value, limit, words })

const DRAFT = 'isr2_fba_plan_draft_quantities'
const PACK = 'isr2_fba_plan_pack_weigh'
const PICK = 'isr2_fba_plan_your_pick'
const BOOKED = 'isr2_fba_plan_void_open'
const PRINT = 'isr2_fba_plan_void_near_end'

const asDraft = (page: Page) => over(page, DRAFT, '', (p) => ({
  ...p, skuUnitsLimit: 120,
  capacity: {
    market: 'IT', month: '2026-12', stale: false, staleDays: 13, fits: true, words: 'Fits', types: [
      { type: 'APPAREL', needM3: 0.6, limitM3: 14, atAmazonM3: 9.1, bookedM3: 1.3, leftM3: 3.6, unknown: null },
      { type: 'STANDARD', needM3: 0.8, limitM3: 4.5, atAmazonM3: 3.2, bookedM3: 0, leftM3: 1.3, unknown: null },
    ],
  },
}))
const asPacking = (page: Page) => over(page, PACK, '/boxes', (v) => {
  const opened = new Set(v.boxes.map((b: Json) => b.boxNumber))
  const n = Math.max(0, ...v.boxes.map((b: Json) => b.boxNumber)) + 1
  return {
    ...v, boxes: v.boxes.map((b: Json) => ({ ...b, packedBy: LOGIN, packedByName: 'Marco' })), plannedBoxes: Math.max(v.plannedBoxes, n),
    unopenedBoxes: opened.has(n) ? [] : [{ boxNumber: n, packingGroupId: null, contents: [{ productId: 'x', sku: 'GALE-JKT-BLK-XL', msku: null, units: 6 }], units: 6, planKg: 8.3, weighedKg: null, weightVerified: false, lengthCm: 55, widthCm: 40, heightCm: 40, state: null }],
  }
})
const asStopped = (page: Page) => over(page, PICK, '', (p) => ({
  ...p,
  decision: {
    id: 'd1', level: 'AUTO', verdict: 'STOP', decidedBy: 'AUTO', decidedByName: null, decidedAt: new Date(Date.parse(p.options.readAt) + 60_000).toISOString(),
    checks: [
      check('EUR_PER_SEND', true, 23140, 25000, '€231.40 within €250 a send'), check('EUR_PER_MONTH', true, 87780, 150000, '€877.80 within €1,500 a month'), check('UNITS_PER_SEND', true, 217, 400, '217 u within 400 a send'),
      check('UNITS_PER_SKU', false, 144, 120, 'GALE-JKT-BLK-M 144 u over 120 a SKU'), check('BOXES_PER_SEND', true, 15, 20, '15 boxes within 20 a send'), check('PALLETS_PER_SEND', true, 0, 2, 'No pallet'),
      check('AMAZON_FEE', true, 0, 0, 'Amazon fee €0'), check('CAPACITY', true, null, null, 'Fits the capacity left this month'), check('OWN_FLOOR', true, 18, 14, 'Own stock keeps 18 d or more (floor 14 d)'), check('DATA_FRESH', true, 2, 26, 'FBA stock read 2 h ago, within 26 h'),
    ],
  },
}))
const asBooked = (page: Page) => over(page, BOOKED, '', (p) => ({ ...p, confirmedBy: LOGIN, transport: { ...(p.transport ?? {}), bookedBy: 'PERSON', bookedByActor: LOGIN, bookedByName: 'Anna' } }))
const asVoided = (page: Page) => over(page, PRINT, '', (p) => JSON.parse(JSON.stringify(p).replace(/"voidableUntil":"[^"]+"/g, '"voidableUntil":"2026-01-01T00:00:00.000Z"')))

test.describe('FBA send window · the FB-21 reads @supply', () => {
  test('F50: the capacity bars, the limit a SKU, and Volume', async ({ page }) => {
    await asDraft(page)
    const win = await open(page, DRAFT)
    await expect(win.getByText('fits December capacity')).toBeVisible()
    await win.getByText('fits December capacity').click()
    await expect(win.getByText('Capacity · Apparel (December)')).toBeVisible()
    await expect(win.getByText('9.1 at Amazon · 1.3 booked · 0.6 this send · 3.0 m³ left of 14.0')).toBeVisible()
    await win.getByRole('button', { name: /^Why/ }).first().click()
    await expect(win.getByText(/Max a SKU · \d+ of 120 · not capping/)).toBeVisible()
  })

  test('F52: a box nobody opened shows the plan; the packer by name, never the login', async ({ page }) => {
    await asPacking(page)
    const win = await open(page, PACK)
    const row = win.getByRole('row').filter({ hasText: 'GALE-JKT-BLK-XL × 6' }).filter({ hasText: 'To pack' })
    await expect(row.first()).toContainText('8.3')
    await expect(row.first()).toContainText('55 × 40 × 40')
    await expect(win.getByText(/since (\d+ \w{3} )?\d\d:\d\d · Marco/)).toBeVisible()
    await expect(page.getByText(LOGIN)).toHaveCount(0)
  })

  test('F53: the run stopped for a person: why, every limit, and when', async ({ page }) => {
    await asStopped(page)
    const win = await open(page, PICK)
    await expect(win.getByText('Stopped for a person: GALE-JKT-BLK-M 144 u over 120 a SKU')).toBeVisible()
    const limits = win.getByRole('region', { name: 'Limits for Auto within limits' })
    await expect(limits.getByRole('listitem')).toHaveCount(10)
    await expect(limits.getByText('9 of 10 hold')).toBeVisible()
    await expect(limits.getByText('€231.40 of €250')).toBeVisible()
    await expect(win.getByText(/stopped (\d+ \w{3} )?\d\d:\d\d by the run/)).toBeVisible()
  })

  test('F54: booked by a name, never the login', async ({ page }) => {
    await asBooked(page)
    const win = await open(page, BOOKED)
    await expect(win.getByText(/^Anna · \d+ \w{3} \d\d:\d\d$/)).toBeVisible()
    await expect(page.getByText(LOGIN)).toHaveCount(0)
  })

  test('F55: some rows only: the kinds go to the server once, and the step stays to print', async ({ page }) => {
    await asVoided(page)
    await over(page, PRINT, '/labels', withItems)
    const sent: Array<{ body: Json; key: string | null }> = []
    await page.route((url) => url.pathname.endsWith(`/plans/${PRINT}/labels`), async (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.fallback()
      const body = request.postDataJSON() as Json
      sent.push({ body, key: request.headers()['idempotency-key'] ?? null })
      const { 'content-type': _type, 'content-length': _length, ...headers } = request.headers()
      const view = withItems(await (await route.fetch({ method: 'GET', headers, postData: '' })).json())
      const run = { proofId: 'e2e', url: PDF, at: new Date().toISOString(), by: LOGIN, byName: 'Anna', partial: !!body.kinds, labels: body.kinds ? 3 : view.totals.labels }
      return route.fulfill({ json: { ...view, printed: run, printedFull: body.kinds ? null : run, built: { pages: {}, totalPages: 1, duplicate: false } } })
    })
    const win = await open(page, PRINT)
    const item = win.getByRole('checkbox', { name: 'Print FNSKU item labels' })
    await expect(item).toBeChecked()
    await item.focus()
    await page.keyboard.press('Space')
    await expect(item).not.toBeChecked()
    const some = page.waitForEvent('popup')
    await win.getByRole('button', { name: /^Print \d+ labels?$/ }).click()
    await some
    await expect(win.getByText(/Printed \d\d:\d\d by Anna · 3 labels\. The rest is not printed yet\.$/)).toBeVisible()
    await expect(win.getByText('Now · print the labels')).toBeVisible()
    expect(sent[0].body.kinds).toContain('BOX')
    expect(sent[0].body.kinds).not.toContain('ITEM')
    const all = page.waitForEvent('popup')
    await win.getByRole('button', { name: /^Print labels · \d+$/ }).click()
    await all
    await expect(win.getByText(/^Printed \d\d:\d\d by Anna · \d+ labels?$/)).toBeVisible()
    expect(sent).toHaveLength(2)
    expect(sent[1].body).toEqual({})
    expect(sent[1].key).not.toBe(sent[0].key)
    await expect(page.getByText(LOGIN)).toHaveCount(0)
  })

  for (const mode of ['light', 'dark'] as const satisfies readonly ThemeMode[]) {
    test(`look ${mode}: 1440 and 390`, async ({ page }) => {
      test.setTimeout(120_000)
      await theme(page, mode)
      await asDraft(page); await asPacking(page); await asStopped(page); await asBooked(page); await asVoided(page); await over(page, PRINT, '/labels', withItems)
      for (const [name, id] of [['quantities', DRAFT], ['pack', PACK], ['placement', PICK], ['booked', BOOKED], ['labels', PRINT]] as const) {
        for (const [width, size] of [['1440', { width: 1440, height: 1300 }], ['390', PHONE]] as const) {
          await page.setViewportSize(size)
          const win = await open(page, id)
          await expectTheme(page, mode)
          await expect(win.getByText(/Reading the /)).toHaveCount(0)
          const at = name === 'quantities' ? win.getByText('Capacity · Apparel (December)') : name === 'placement' ? win.getByText(/^Limits for/) : null
          if (name === 'quantities') await win.getByText('fits December capacity').click()
          if (at) await at.evaluate((el) => el.scrollIntoView({ block: 'center' }))
          const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
          expect(wide, `${name} ${width} scrolls sideways`).toBeLessThanOrEqual(0)
          await page.screenshot({ path: join(SHOTS, `${name}-${width}-${mode}.png`) })
        }
      }
    })
  }
})

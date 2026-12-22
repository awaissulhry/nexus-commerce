/**
 * FBA v3 FW-37 (lane G) — the real look: every seeded plan's window against what the server itself says (FB-21). Nothing is
 * laid over an answer here; fba-send-wire.spec.ts covers the cases the seed does not have. Read only.
 *
 *   ISR2_BASE_URL=http://localhost:3215 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page <an ISR page> \
 *     -c smoke/supply/supply.config.ts smoke/supply/fba-send-real.spec.ts
 */
import type { Page } from '@playwright/test'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PHONE, expect, expectTheme, test, theme, type ThemeMode } from '../_area/test'
import { WORKSPACE } from '../_area/env'

const HOME = `/w/${WORKSPACE}/fulfillment/outbound/fba`
const SHOTS = join(homedir(), 'nexus-commerce', 'docs', 'fulfillment-redesign', 'isr-v2', 'look', 'fw-37', 'real')
const PLANS = ['draft_quantities', 'draft_cartons', 'pack_weigh', 'placement', 'your_pick', 'void_open', 'void_near_end', 'void_passed_labels', 'shipped', 'receiving', 'draft_capacity', 'auto_stopped', 'pack_unopened', 'auto_booking']
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i

async function open(page: Page, key: string) {
  const id = `isr2_fba_plan_${key}`
  const read = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/plans/${id}`))
  expect((await page.goto(`${HOME}?plan=${id}`))?.status()).toBe(200)
  const answer = await read
  const win = page.getByRole('dialog').first()
  // A draft has no tab row: the steps are always there.
  await expect(win.getByRole('list', { name: 'Where it is' })).toBeVisible()
  await expect(win.getByText(/Reading the /)).toHaveCount(0)
  const get = (path: string): Promise<Json> => page.evaluate(async (url) => (await fetch(url, { credentials: 'include' })).json(), `${answer.url().split('?')[0]}${path}`)
  return { win, plan: await answer.json() as Json, get }
}

test.describe('FBA send window · the real FB-21 reads @supply', () => {
  test('every plan: no e-mail on the window; what the server sent is written to the report', async ({ page }) => {
    test.setTimeout(120_000)
    const mails: string[] = []
    for (const key of PLANS) {
      const { win, plan, get } = await open(page, key)
      const boxes = await get('/boxes'); const labels = await get('/labels')
      if (key === 'draft_quantities' && plan.capacity.fits === null) {
        // Not known: the server's one sentence in Caps and under the bars, not one per storage type.
        await expect(win.getByText(plan.capacity.words, { exact: false })).toHaveCount(2)
        await expect(win.getByText(/at Amazon: .* has no unit size/)).toHaveCount(0)
      }
      if (plan.transport.booked && key === 'void_open') {
        const at = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(new Date(plan.transport.bookedAt))
        await expect(win.getByText(new RegExp(`^${plan.transport.bookedByName} · .* ${at}$`))).toBeVisible()
        await expect(win.getByText(`Booked ${at} · void until`, { exact: false })).toBeVisible()
      }
      const found = (await win.innerText()).match(EMAIL)
      if (found) mails.push(`${key}: ${found[0]}`)
      console.log(`REAL ${JSON.stringify({ key, status: plan.status, capacity: plan.capacity, skuUnitsLimit: plan.skuUnitsLimit, loads: plan.placementLoads, options: plan.options?.placements?.length,
        optionsReadAt: plan.options?.readAt, confirmedBy: plan.confirmedBy, transport: plan.transport, decision: plan.decision && { ...plan.decision, checks: plan.decision.checks?.length },
        planned: boxes.plannedBoxes, boxes: boxes.boxes?.map((b: Json) => `${b.boxNumber}:${b.state}:${b.packedByName}`), unopened: boxes.unopenedBoxes, rows: labels.rows?.map((r: Json) => `${r.kind}:${r.state}:${r.count}`), printed: labels.printed })}`)
    }
    expect(mails).toEqual([])
  })

  test('F50 known capacity: the bar, the cap and the hint are the server\'s numbers', async ({ page }) => {
    const { win, plan } = await open(page, 'draft_capacity')
    const [type] = plan.capacity.types.filter((t: Json) => t.needM3 > 0)
    expect(plan.capacity.fits).toBe(true)
    await win.getByText(/fits \w+ capacity$/).click()
    await expect(win.getByText(/^Capacity · Standard-size \(\w+\)$/)).toBeVisible()
    await expect(win.getByText(`${type.atAmazonM3.toFixed(1)} at Amazon`, { exact: false })).toBeVisible()
    await win.getByRole('button', { name: /^Why/ }).first().click()
    await expect(win.getByText(/of the \d+\.\d m³ left this month · not capping/)).toBeVisible()
  })

  test('F53 Auto stopped: every limit the server checked, the fee one stopped, and when', async ({ page }) => {
    const { win, plan } = await open(page, 'auto_stopped')
    expect(plan.decision).toMatchObject({ level: 'AUTO', verdict: 'STOP', decidedBy: 'AUTO' })
    await expect(win.getByText('Stopped for a person: every option Amazon gave has a fee')).toBeVisible()
    const limits = win.getByRole('region', { name: 'Limits for Auto within limits' })
    await expect(limits.getByRole('listitem')).toHaveCount(plan.decision.checks.length)
    await expect(limits.getByText(`${plan.decision.checks.filter((c: Json) => c.pass === true).length} of ${plan.decision.checks.length} hold`)).toBeVisible()
    await expect(win.getByText(/stopped (\d+ \w{3} )?\d\d:\d\d by the run/)).toBeVisible()
  })

  test('boxes not read yet, or not readable: Pack & weigh, never "Waiting for Amazon"; the tab counts every planned box', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 500/)
    let held = true
    await page.route('**/plans/isr2_fba_plan_pack_unopened/boxes*', async (route) => { if (held) await route.fulfill({ status: 500, json: { error: 'Test: no answer' } }); else await route.continue() })
    const { win, plan } = await open(page, 'pack_unopened')
    await expect(win.getByText('Now · pack and weigh')).toBeVisible()
    await expect(win.getByText('Test: no answer')).toBeVisible()
    await expect(win.getByText('Waiting for Amazon')).toHaveCount(0)
    expect(plan.boxes).toHaveLength(5)
    await expect(win.getByRole('tab', { name: /^Boxes\s*5$/ })).toBeVisible()
    held = false
  })

  test('F52 unopened boxes: contents, plan kg and size of each, To pack', async ({ page }) => {
    const { win, get } = await open(page, 'pack_unopened')
    const { unopenedBoxes } = await get('/boxes')
    expect(unopenedBoxes.length).toBeGreaterThan(0)
    for (const b of unopenedBoxes as Json[]) {
      const row = win.getByRole('row').filter({ hasText: 'To pack' }).filter({ hasText: `${b.contents[0].sku} × ${b.contents[0].units}` }).first()
      await expect(row).toContainText(`${b.lengthCm} × ${b.widthCm} × ${b.heightCm}`)
      await expect(row).toContainText(String(Math.round(b.planKg * 10) / 10))
    }
  })

  for (const mode of ['light', 'dark'] as const satisfies readonly ThemeMode[]) {
    test(`look ${mode}: 1440 and 390`, async ({ page }) => {
      test.setTimeout(180_000)
      await theme(page, mode)
      for (const key of ['draft_capacity', 'auto_stopped', 'pack_unopened', 'auto_booking', 'draft_quantities', 'void_open']) {
        for (const [width, size] of [['1440', { width: 1440, height: 1300 }], ['390', PHONE]] as const) {
          await page.setViewportSize(size)
          const { win } = await open(page, key)
          await expectTheme(page, mode)
          if (key === 'pack_unopened' && width === '1440') await expect(win.getByRole('row').filter({ hasText: 'To pack' })).toHaveCount(2)
          if (key.startsWith('draft')) {
            const at = win.getByText(/^Capacity · /).first()
            if (await at.count()) await at.evaluate((el) => el.scrollIntoView({ block: 'center' }))
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${key} ${width} scrolls sideways`).toBeLessThanOrEqual(0)
          await page.screenshot({ path: join(SHOTS, `${key}-${width}-${mode}.png`) })
        }
      }
    })
  }
})

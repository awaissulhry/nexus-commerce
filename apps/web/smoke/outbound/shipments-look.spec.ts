/**
 * Outbound v2 visual pass — Shipments (unit ov2v/w3-shipments; boards O18LabelToBuy, O18LabelToBuyPhone, O19LabelPrinted,
 * O19cInTransit, O19dDelivered, O20Exceptions, O21Trash; P1 §3.5). Real clicks on the local stack, reads only: every
 * write the page could send is refused here (409), so nothing changes.
 *
 *   Where it is   the row's stage line on every tab but Trash (six dots, the current step and its age; no step count on
 *                 the desktop); Status only on Trash, Problem only on Exceptions, the date only on Trash
 *   Trash         a toolbar chip "Trash n" beside Export CSV (no tab); pressed on Trash, it goes back to Label to buy
 *   Reason bar    Exceptions: "Why they need a look", the pipeline's split; a part filters the tab (`reason=`)
 *   Phone         the stage line at the top of each card, with "Step n of 6"; the Trash chip beside the count (44 px)
 *
 * Shots for the look check go to ~/nexus-archive/outbound-v2/v-w3-shipments/.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts smoke/outbound/shipments-look.spec.ts
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/shipments')
const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'v-w3-shipments')
const TABS = ['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions', 'trash'] as const

/** Reads only: a write is refused here, never sent on. */
async function readsOnly(page: Page) {
  await page.route(/\/api\//, (route) => {
    const req = route.request()
    if (req.method() === 'GET') return route.fallback()
    // The rate read is a POST that only reads: answered here with no rate (never a carrier).
    if (/\/bulk-rates$/.test(new URL(req.url()).pathname)) return route.fulfill({ json: { results: [] } })
    return route.fulfill({ status: 409, json: { error: 'reads only (look spec)' } })
  })
}

const heads = async (page: Page) => (await page.locator('.nds-gridcard .ag-header-cell-text').allTextContents()).filter(Boolean)
const rows = (page: Page) => page.locator('.nds-gridcard .ag-row:has([col-id="order"])')
const trashChip = (page: Page) => page.getByRole('button', { name: /^Trash/ })

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Shipments' }).first()).toBeVisible()
}

/** Waits until the tab has answered (its rows, or its empty state). */
async function answered(page: Page) {
  await expect(page.locator('.nds-grid-sheet-status-live, .nds-cardlist-count').first()).toHaveText(/\d/)
}

test.describe('Shipments visual pass @outbound', () => {
  test('desktop: the columns per tab (boards O18–O21), the stage line, the Trash chip', async ({ page }) => {
    await readsOnly(page)
    await open(page)
    await answered(page)
    const expected: Record<(typeof TABS)[number], string[]> = {
      label_to_buy: ['Order', 'Items', 'Where it is', 'Carrier · tracking', 'Action'],
      label_printed: ['Order', 'Items', 'Where it is', 'Carrier · tracking', 'Label cost', 'Action'],
      in_transit: ['Order', 'Items', 'Where it is', 'Carrier · tracking', 'Label cost', 'To channel', 'Action'],
      delivered: ['Order', 'Items', 'Where it is', 'Carrier · tracking', 'Label cost', 'To channel', 'Action'],
      exceptions: ['Order', 'Items', 'Problem', 'Where it is', 'Carrier · tracking', 'Label cost', 'Action'],
      trash: ['Order', 'Items', 'Status', 'Carrier · tracking', 'Moved to trash', 'Action'],
    }
    for (const tab of TABS) {
      await open(page, tab === 'label_to_buy' ? '' : `?tab=${tab}`)
      await answered(page)
      if (await rows(page).count()) await expect.poll(() => heads(page), { message: tab }).toEqual(expected[tab])
    }

    // The stage line: six dots, the current step's name, no "Step n of 6" on the desktop.
    await open(page, '?tab=in_transit')
    const stage = rows(page).first().locator('[col-id="stage"] .nds-milestones[data-layout="compact"]')
    await expect(stage).toBeVisible()
    await expect(stage.locator('.nds-milestones-dot')).toHaveCount(6)
    await expect(stage.locator('.nds-milestones-now-label')).toHaveText(/^(First scan|Delivered)$/)
    await expect(stage.locator('.nds-milestones-now-of')).toHaveCount(0)
    await expect(stage.getByRole('list', { name: 'Where it is' })).toHaveCount(1)
    // Delivered: every dot done, "Delivered" and the days on the way.
    await open(page, '?tab=delivered')
    const done = rows(page).first().locator('[col-id="stage"] .nds-milestones')
    await expect(done.locator('.nds-milestones-dot[data-state="done"]')).toHaveCount(6)
    await expect(done.locator('.nds-milestones-now-label')).toHaveText('Delivered')
    // The warehouse Pill beside the carrier.
    await expect(rows(page).first().locator('[col-id="carrier"] .nds-pill.neutral').first()).toHaveAttribute('title', /^Ships from warehouse /)
    // To channel: a dot Pill with the word in its name, or a plain dash.
    const upload = rows(page).first().locator('[col-id="upload"]')
    await expect(upload.locator('.nds-pill.has-dot, .nds-cell-muted').first()).toBeVisible()

    // Trash is a chip, not a tab: five tabs; the chip opens Trash (no tab selected), pressed again it goes back.
    await expect(page.getByRole('tab')).toHaveCount(5)
    await trashChip(page).click()
    await expect(page).toHaveURL(/tab=trash/)
    await expect(trashChip(page)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[role="tab"][aria-selected="true"]')).toHaveCount(0)
    await trashChip(page).click()
    await expect(page).not.toHaveURL(/tab=/)
    await expect(page.getByRole('tab', { name: /^Label to buy/ })).toHaveAttribute('aria-selected', 'true')
  })

  test('Exceptions: the reason bar from the pipeline; a part filters the tab with reason=', async ({ page }) => {
    await readsOnly(page)
    await open(page, '?tab=exceptions')
    await answered(page)
    const bar = page.locator('.nds-stagebar').filter({ hasText: 'Why they need a look' })
    await expect(bar).toBeVisible()
    await expect(bar).toContainText(/parcels? · no pickup after 48 h, no scan after 72 h/)
    for (const name of ['No pickup', 'No carrier scan', 'Upload failed', 'Returned', 'Attempted']) await expect(bar.getByRole('button', { name: new RegExp(`^${name}`) })).toHaveCount(1)
    const part = bar.getByRole('button', { name: /^Upload failed/ })
    if (await part.isDisabled() || (await part.getAttribute('aria-disabled')) === 'true') test.info().annotations.push({ type: 'note', description: 'no upload failure on the stack: the press is not tried' })
    else {
      const read = page.waitForRequest((r) => /\/api\/fulfillment\/shipments\?/.test(r.url()) && new URL(r.url()).searchParams.get('reason') === 'UPLOAD_FAILED')
      await part.click()
      await read
      await expect(page).toHaveURL(/reason=upload/)
      await expect(part).toHaveAttribute('aria-pressed', 'true')
    }
  })

  test('keyboard: Tab reaches the tabs and the Trash chip; Enter on the chip opens Trash; the tabs keep one stop there', async ({ page }) => {
    await readsOnly(page)
    await open(page)
    await answered(page)
    await trashChip(page).focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/tab=trash/)
    await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveCount(1)
    await page.locator('[role="tab"][tabindex="0"]').focus()
    await expect(page.getByRole('tab', { name: /^Label to buy/ })).toBeFocused()
  })

  test.describe('phone (board O18LabelToBuyPhone)', () => {
    test.use({ viewport: PHONE })
    test('the stage line at the top of each card with "Step n of 6"; the Trash chip beside the count, 44 px', async ({ page }) => {
      await readsOnly(page)
      await open(page)
      await answered(page)
      const card = page.locator('.nds-cardlist-card').first()
      const line = card.locator('.nds-milestones[data-layout="compact"]')
      await expect(line).toBeVisible()
      await expect(line.locator('.nds-milestones-now-of')).toHaveText(/^Step \d of 6$/)
      const chip = page.locator('.nds-cardlist-meta').getByRole('button', { name: /^Trash/ })
      await expect(chip).toBeVisible()
      expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    })
  })

  test('shots: every tab at 1440 and 390, light and dark', async ({ page }) => {
    test.setTimeout(300_000)
    mkdirSync(SHOTS, { recursive: true })
    await readsOnly(page)
    for (const mode of ['light', 'dark'] as const) {
      await theme(page, mode)
      for (const vp of [DESKTOP, PHONE]) {
        await page.setViewportSize(vp)
        for (const tab of TABS) {
          await open(page, tab === 'label_to_buy' ? '' : `?tab=${tab}`)
          await expectTheme(page, mode)
          await answered(page)
          await page.waitForTimeout(400)
          await page.screenshot({ path: join(SHOTS, `${tab}-${vp.width}-${mode}.png`), fullPage: vp === PHONE })
        }
      }
    }
  })
})

/**
 * FBA v3 FW-27 (lane G) — the send window frame (boards F58 FbaSendTabs, F59 FbaSendStates): the 8-step rail on top of
 * Now, the tab row Now · SKUs · Boxes · Costs · Activity over one scroll, and the Now states. Real clicks on the local
 * ISR stack with seed-fba's plans (isr2_fba_plan_*). Nothing here writes: no plan is sent, picked, retried or shipped.
 *
 *   ISR2_BASE_URL=http://localhost:3215 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page stock \
 *     -c smoke/supply/supply.config.ts smoke/supply/fba-send-frame.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PHONE, expect, expectTheme, test, theme, type ThemeMode } from '../_area/test'
import { WORKSPACE } from '../_area/env'

const HOME = `/w/${WORKSPACE}/fulfillment/outbound/fba`
const SHOTS = process.env.FW27_SHOTS ?? join(homedir(), 'nexus-commerce', 'docs', 'fulfillment-redesign', 'isr-v2', 'look', 'fw-27')
const STEPS = ['Quantities', 'Cartons', 'Pack & weigh', 'Placement', 'Transport', 'Labels', 'Ship & track', 'Receiving']

async function openPlan(page: Page, plan: string, query = '') {
  const response = await page.goto(`${HOME}?plan=${plan}${query}`)
  expect(response?.status()).toBe(200)
  const win = page.getByRole('dialog').first()
  await expect(win.getByRole('tablist', { name: 'Parts of this send' })).toBeVisible()
  return win
}
const rail = (page: Page) => page.getByRole('dialog').first().getByRole('list', { name: 'Where it is' })
const tab = (page: Page, name: string) => page.getByRole('tablist', { name: 'Parts of this send' }).getByRole('tab', { name: new RegExp(`^${name}`) })

/** Every write to the FBA routes seen while a test runs. */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    const path = new URL(r.url()).pathname
    if (r.method() !== 'GET' && /\/api\/fba\//.test(path)) seen.push(`${r.method()} ${path}`)
  })
  return seen
}

test.describe('FBA send window frame @supply', () => {
  test('F59 refused: 8 steps, Placement is your turn, Amazon\'s words with Try again; nothing written', async ({ page }) => {
    const seen = writes(page)
    await openPlan(page, 'isr2_fba_plan_failed')
    const steps = rail(page).getByRole('listitem')
    await expect(steps).toHaveCount(8)
    for (const [i, name] of STEPS.entries()) await expect(steps.nth(i)).toContainText(name)
    await expect(steps.nth(3)).toHaveAttribute('aria-current', 'step')
    await expect(steps.nth(3)).toContainText('Your turn')
    await expect(page.getByText('Now · pick where it goes')).toBeVisible()
    await expect(page.getByRole('dialog').first().getByText('Amazon refused the placement', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible()
    await expect(page.getByText('Failed', { exact: true }).first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('F59 Amazon is working: the parts of the step and the next check', async ({ page }) => {
    await openPlan(page, 'isr2_fba_plan_placement')
    await expect(page.getByText('Now · Amazon is working')).toBeVisible()
    await expect(page.getByText(/Amazon is working out the placement options/)).toBeVisible()
    await expect(page.getByText(/You can close the window: Nexus keeps checking/)).toBeVisible()
    await expect(page.getByText('Waiting for Amazon').first()).toBeVisible()
  })

  test('F58 tabs: counts, a click moves to its section, an old ?tab= lands, keys move between tabs', async ({ page }) => {
    await openPlan(page, 'isr2_fba_plan_shipped')
    await expect(tab(page, 'SKUs')).toContainText('2')
    await expect(tab(page, 'Boxes')).toContainText('3')
    await tab(page, 'Costs').click()
    await expect(tab(page, 'Costs')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('columnheader', { name: 'Settled (Amazon)' })).toBeInViewport()
    // An old address lands on its section.
    await openPlan(page, 'isr2_fba_plan_shipped', '&tab=shipments')
    await expect(tab(page, 'Boxes')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('columnheader', { name: 'Weighed' })).toBeInViewport()
    // Keyboard: the tab row is a real tablist.
    await tab(page, 'Boxes').focus()
    await page.keyboard.press('ArrowRight')
    await expect(tab(page, 'Costs')).toBeFocused()
  })

  for (const mode of ['light', 'dark'] as const satisfies readonly ThemeMode[]) {
    test(`look ${mode}: 1440 and 390`, async ({ page }) => {
      await theme(page, mode)
      for (const plan of ['isr2_fba_plan_failed', 'isr2_fba_plan_placement', 'isr2_fba_plan_shipped']) {
        await page.setViewportSize({ width: 1440, height: 900 })
        await openPlan(page, plan)
        await expectTheme(page, mode)
        await page.screenshot({ path: join(SHOTS, `${plan.replace('isr2_fba_plan_', '')}-1440-${mode}.png`) })
        await page.setViewportSize(PHONE)
        await openPlan(page, plan)
        // A phone keeps the rail to one line, so Now is on screen.
        await expect(rail(page)).toBeVisible()
        await expect(tab(page, 'Now')).toBeVisible()
        await page.screenshot({ path: join(SHOTS, `${plan.replace('isr2_fba_plan_', '')}-390-${mode}.png`) })
      }
    })
  }
})

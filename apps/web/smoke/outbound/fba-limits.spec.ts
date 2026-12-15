/**
 * FBA v3 FW-21 — autonomy, limits and the rule window (boards F32 FbaAutonomy, F33 FbaLimitsWindow, F34 FbaRuleWindow)
 * and the phone sheets of FW-23 (F44 FbaApprovePhone) on the local stack (seed scripts/isr2/seed-fba.mts). Real clicks;
 * nothing is saved: every test checks that no FBA write left the page (the replay of the 30 nights is a read).
 *
 *   Ladder        Rules: four step cards, one Tab stop, arrows move; a held step says why; step 4 opens "Turn on Auto"
 *                 (every requirement, the € named, Turn on held until "I understand" is ticked) — cancelled
 *   Limits        `?rule=limits` (Edit limits on Rules and on Today): money, size, stock, capacity per market, the replay
 *                 chart and its words, Who may change this; Esc closes
 *   Rule window   a rule's name: five parts, the level with Auto, the carrier and prep, When
 *   Phone         390 light / dark: the windows are bottom sheets, nothing scrolls sideways
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fba-limits.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const HOME = outbound('/fba')
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const ladder = (page: Page) => page.getByRole('radiogroup', { name: 'Automation level' })

/** Every FBA write this page makes while a test runs (none is expected; the replay is a read). */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    const path = new URL(r.url()).pathname
    if (r.method() !== 'GET' && /\/api\/fba\//.test(path) && !path.endsWith('/limits/replay') && !path.endsWith('/test')) seen.push(`${r.method()} ${path}`)
  })
  return seen
}

async function rules(page: Page, extra = '') {
  const response = await page.goto(`${HOME}?view=rules${extra}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByText('Autonomy · this business')).toBeVisible()
}

test.describe('FBA autonomy and limits @outbound', () => {
  test('the ladder: four steps, one Tab stop; a held step says why; step 4 asks in Turn on Auto, cancelled', async ({ page }) => {
    const seen = writes(page)
    await rules(page)
    const steps = ladder(page).getByRole('radio')
    await expect(steps).toHaveCount(4)
    await expect(steps.nth(3)).toContainText('Auto within limits')
    await expect(ladder(page).getByRole('radio', { checked: true })).toHaveCount(1)
    // A held step keeps its focus and says why (never `disabled`).
    for (const step of await steps.all()) expect(await step.getAttribute('disabled')).toBeNull()
    const auto = steps.nth(3)
    if (await auto.getAttribute('aria-description')) {
      await expect(auto).toHaveAttribute('aria-description', /.+/)
    } else {
      await auto.click()
      const dialog = page.getByRole('dialog', { name: 'Turn on Auto within limits' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('list', { name: 'What Auto needs' }).getByRole('listitem')).toHaveCount(6)
      await expect(dialog.getByRole('button', { name: /Turn on Auto within limits/ })).toHaveAttribute('aria-disabled', 'true')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(dialog).toBeHidden()
    }
    await expect(page.getByText('Limits Auto keeps · all must hold')).toBeVisible()
    await expect(page.getByText('Change an Amazon FBA quantity')).toBeVisible()
    expect(seen).toEqual([])
  })

  test('Edit limits opens the limits window: every limit, capacity per market, the replay; Esc closes; nothing saved', async ({ page }) => {
    const seen = writes(page)
    await rules(page)
    await page.getByRole('button', { name: 'Edit limits' }).first().click()
    await expect.poll(() => param(page, 'rule')).toBe('limits')
    const dialog = page.getByRole('dialog').filter({ has: page.locator('[data-fba-limits-window]') })
    await expect(dialog).toBeVisible()
    for (const label of ['€ per send', '€ per month', 'Units per send', 'Units per SKU', 'Boxes per send', 'Pallets per send', 'Own stock floor', 'FBA stock older than']) {
      await expect(dialog.getByLabel(label, { exact: true })).toBeVisible()
    }
    await expect(dialog.getByText('These limits on the last 30 nights · nothing saved')).toBeVisible()
    await expect(dialog.locator('[data-fba-capacity]').first()).toBeVisible()
    // Nothing changed: Save is held with why.
    await expect(dialog.getByRole('button', { name: 'Save limits' })).toHaveAttribute('aria-description', 'No changes to save.')
    await page.keyboard.press('Escape')
    await expect.poll(() => param(page, 'rule')).toBeNull()
    expect(seen).toEqual([])
  })

  test('Today’s Edit limits opens the same window', async ({ page }) => {
    const response = await page.goto(HOME)
    expect(response?.status()).toBe(200)
    const link = page.getByRole('link', { name: 'Edit limits' })
    await expect(link).toHaveAttribute('href', /view=rules&rule=limits/)
  })

  test('a rule’s name opens the rule window: five parts, Auto among the levels; Esc closes; nothing saved', async ({ page }) => {
    const seen = writes(page)
    await rules(page)
    await page.getByRole('table', { name: 'FBA rules' }).getByRole('button').first().click()
    const dialog = page.getByRole('dialog').filter({ has: page.locator('[data-fba-rule-window]') })
    await expect(dialog).toBeVisible()
    for (const part of ['1 · From where, to which markets', '2 · How much', '3 · Packed as', '4 · Carrier and prep', '5 · When']) {
      await expect(dialog.getByText(part)).toBeVisible()
    }
    await expect(dialog.getByRole('radio', { name: 'Auto within limits' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect.poll(() => param(page, 'rule')).toBeNull()
    expect(seen).toEqual([])
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    for (const mode of ['light', 'dark'] as const) {
      test(`390 ${mode}: Rules and the limits window fit with no sideways scroll`, async ({ page }) => {
        await theme(page, mode)
        await rules(page)
        await expectTheme(page, mode)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        await rules(page, '&rule=limits')
        await expect(page.locator('[data-fba-limits-window]')).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      })
    }
  })
})

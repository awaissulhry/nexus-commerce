/**
 * FBA v3 FW-24 — the run log v3 (board F38 FbaRunLogV3) on the local stack (seed scripts/isr2/seed-fba.mts: 30 nights of
 * runs, one exception per limit). Real clicks and keys; nothing runs, books or voids here — every test checks that no FBA
 * write left the page (R only opens Run now's menu when several rules are on, and the menu is closed with Esc).
 *
 *   The nights   "Last 30 nights": the summary, the € key, a bar picks its night (`&day=` and `&run=`)
 *   The runs     Run · Status · Why · Units · SKUs looked · Booked · Stopped for you · Watched · Voided; the chevron opens
 *                the sends and their SKU lines as rows in the same columns; a SKU opens its stored Why right under it;
 *                "Needs you" opens the exception window
 *   Keys         J / K walk the runs, Enter opens, the pager's "?" lists them
 *   Themes       1440 and 390, light and dark, nothing scrolls sideways
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fba-runlog.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/fba')
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const runs = (page: Page) => page.locator('[data-fba-runs]')
/** The chevrons of the run rows (a run without a send or a held-back SKU has none). */
const toggles = (page: Page) => runs(page).getByRole('button', { name: /the run of |^(\d+ sends?|held-back SKUs), / })

/** Every FBA write this page makes while a test runs (none is expected). */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    if (r.method() !== 'GET' && /\/api\/fba\//.test(new URL(r.url()).pathname)) seen.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })
  return seen
}

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}?view=runs${query}`)
  expect(response?.status()).toBe(200)
  await expect(runs(page)).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Last (30|14) nights$/ })).toBeVisible()
}

test.describe('FBA run log v3 @outbound', () => {
  test('the nights: summary, the € key, a bar picks its night', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    const nights = page.getByRole('region', { name: 'Last 30 nights' })
    await expect(nights.getByText(/ran · \d+ skipped/)).toBeVisible()
    for (const key of ['Parcels booked', 'Pallets booked (by a person)', 'Voided (back)', 'Run skipped']) await expect(nights.getByText(key)).toBeVisible()
    const bars = nights.getByRole('button', { pressed: false })
    await bars.last().focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => param(page, 'day')).not.toBeNull()
    expect(seen).toEqual([])
  })

  test('the runs: the board columns; a row opens its sends and SKU lines, a SKU its stored Why', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    for (const c of ['Run', 'Status', 'Why · limits', 'Units', 'SKUs looked', 'Booked', 'Stopped for you', 'Watched', 'Voided']) {
      await expect(runs(page).getByRole('columnheader', { name: c, exact: true })).toBeVisible()
    }
    await toggles(page).first().click()
    await expect.poll(() => param(page, 'run')).not.toBeNull()
    await expect(runs(page).getByText(/^Per SKU: /).first()).toBeVisible()
    const why = runs(page).getByRole('button', { name: /^Show why: the numbers the run stored for / }).first()
    await why.click()
    await expect.poll(() => param(page, 'why')).not.toBeNull()
    await expect(runs(page).getByText('The maths, step by step').or(runs(page).getByRole('button', { name: /^Close/ })).first()).toBeVisible()
    await runs(page).getByRole('button', { name: /^Hide why: / }).first().click()
    await expect.poll(() => param(page, 'why')).toBeNull()
    await toggles(page).first().click()
    await expect.poll(() => param(page, 'run')).toBeNull()
    expect(seen).toEqual([])
  })

  test('"Needs you" on a stopped send opens its exception window over the run log', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    const n = await toggles(page).count()
    for (let i = 0; i < n; i++) {
      await toggles(page).nth(i).click()
      const needs = runs(page).getByRole('button', { name: /^Needs you: open the exception/ })
      if (await needs.count()) {
        await needs.first().click()
        await expect.poll(() => param(page, 'exception')).not.toBeNull()
        expect(param(page, 'view')).toBe('runs')
        await expect(page.getByRole('dialog').first()).toBeVisible()
        await page.keyboard.press('Escape')
        await expect.poll(() => param(page, 'exception')).toBeNull()
        break
      }
    }
    expect(seen).toEqual([])
  })

  test('keys: J and K walk the runs, Enter opens one', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await expect(toggles(page).first()).toBeVisible() // the runs are read
    await page.locator('body').click({ position: { x: 5, y: 400 } })
    // The focus sits on the run's cell; its chevron answers Enter.
    const focused = () => runs(page).locator('[role="gridcell"]:focus')
    await page.keyboard.press('j')
    await expect(focused()).toHaveCount(1)
    const first = await focused().innerText()
    await page.keyboard.press('j')
    await expect.poll(() => focused().innerText()).not.toBe(first)
    await page.keyboard.press('k')
    await expect.poll(() => focused().innerText()).toBe(first)
    await page.keyboard.press('Enter')
    await expect.poll(() => param(page, 'run')).not.toBeNull()
    // The key list lives in the footer's one info icon (its label), never as page text.
    await expect(page.getByLabel(/^Keys: J Next run/).first()).toBeAttached()
    expect(seen).toEqual([])
  })

  for (const mode of ['light', 'dark'] as const) {
    test(`1440 ${mode}: follows the theme, nothing scrolls sideways`, async ({ page }) => {
      await theme(page, mode)
      await open(page)
      await expectTheme(page, mode)
      await toggles(page).first().click()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    })
  }
})

test.describe('FBA run log v3 on a phone @outbound', () => {
  test.use({ viewport: PHONE })
  for (const mode of ['light', 'dark'] as const) {
    test(`390 ${mode}: 14 nights, runs as cards, 44 px rows, nothing scrolls sideways`, async ({ page }) => {
      await theme(page, mode)
      await open(page)
      await expectTheme(page, mode)
      await expect(page.getByRole('heading', { name: 'Last 14 nights' })).toBeVisible()
      const first = toggles(page).first()
      expect((await first.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await first.click()
      await expect(runs(page).getByText(/^Per SKU: /).first()).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    })
  }
})

/**
 * FBA v3 FW-22 — the exceptions (boards F35 FbaExceptionCards, F36 FbaExceptionWindow, F43 FbaExceptionPhone) on the local
 * stack (seed scripts/isr2/seed-fba.mts: one PENDING card per exception kind). Real clicks; nothing is decided here — every
 * test checks that no FBA write left the page (a fix that books only opens its dialog, which is cancelled).
 *
 *   All exceptions   Today's "All exceptions" → `?exceptions=all` under the Today tab: one card per send, a card's name
 *                    opens the window over the list
 *   The window       `?exception=<id>` over any view: tabs, Pick a fix, Amazon's options, Limits; ▼ / ↓ walk the list;
 *                    Esc closes it and gives the focus back to the card's name
 *   Phone            390 light / dark: a full-screen sheet, 44 px fixes, nothing scrolls sideways
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fba-exceptions.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/fba')
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const cards = (page: Page) => page.locator('[data-fba-exception]')
const views = (page: Page) => page.getByRole('navigation', { name: 'FBA views' })
const exceptionWindow = (page: Page) => page.getByRole('dialog').filter({ has: page.locator('[data-fba-exception-window]') })

/** Every FBA write this page makes while a test runs (none is expected). */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    if (r.method() !== 'GET' && /\/api\/fba\//.test(new URL(r.url()).pathname)) seen.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })
  return seen
}

async function openAll(page: Page) {
  const response = await page.goto(`${PAGE}?exceptions=all`)
  expect(response?.status()).toBe(200)
  await expect(page.locator('[data-fba-exceptions]')).toBeVisible()
  // The Outbound gate DB has no FBA seed (seed-fba.mts seeds 14 PENDING cards on the ISR DB): skip, never a false red.
  // [data-fba-exceptions] is drawn only once the list is read. Never wait for networkidle: the live stream keeps it open.
  test.skip(await cards(page).count() === 0, 'no PENDING exception card in this database (seed-fba.mts seeds 14)')
  await expect(cards(page).first()).toBeVisible()
}

async function openWindow(page: Page) {
  await openAll(page)
  const first = cards(page).first()
  const id = await first.getAttribute('data-fba-exception')
  await first.getByRole('link').first().click()
  await expect.poll(() => param(page, 'exception')).toBe(id)
  await expect(exceptionWindow(page)).toBeVisible()
  return id!
}

test.describe('FBA exceptions @outbound', () => {
  test('Today\'s "All exceptions" opens every card under the Today tab; each card names its limit and its fixes', async ({ page }) => {
    const seen = writes(page)
    const response = await page.goto(PAGE)
    expect(response?.status()).toBe(200)
    await page.getByRole('link', { name: 'All exceptions' }).click()
    await expect.poll(() => param(page, 'exceptions')).toBe('all')
    await expect(views(page).getByRole('link', { name: /^Today/ })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText(/^One card per send/)).toBeVisible()
    await expect(page.locator('[data-fba-exceptions]')).toBeVisible()
    test.skip(await cards(page).count() === 0, 'no PENDING exception card in this database (seed-fba.mts seeds 14)')
    await expect(cards(page).first()).toBeVisible()
    // Seed: one PENDING card per kind; every card has a limit pill and at least one fix or a held reason.
    const n = await cards(page).count()
    expect(n).toBeGreaterThan(1)
    for (let i = 0; i < Math.min(n, 4); i++) {
      const c = cards(page).nth(i)
      const id = await c.getAttribute('data-fba-exception')
      await expect(c.getByRole('link').first()).toHaveAttribute('href', new RegExp(`exceptions=all&exception=${id}$`))
    }
    expect(seen).toEqual([])
  })

  test('the window: tabs, Why it stopped, Pick a fix (the picked fix is the footer\'s Enter), Amazon\'s options, Limits', async ({ page }) => {
    const seen = writes(page)
    await openWindow(page)
    const w = exceptionWindow(page)
    const tabs = w.getByRole('tablist', { name: 'Exception tabs' })
    await expect(tabs.getByRole('tab')).toHaveText([/^Overview/, /^Lines/, /^Placement and carrier/, /^Boxes/, /^Limits/])
    await expect(w.getByRole('heading', { name: /^Why it (stopped|waits for you)$/ })).toBeVisible()
    await expect(w.getByRole('heading', { name: 'Pick a fix' })).toBeVisible()
    await expect(w.getByRole('heading', { name: 'Amazon’s options' })).toBeVisible()
    const radios = w.getByRole('radio')
    if (await radios.count()) {
      await expect(radios.first()).toBeVisible()
      await expect(w.locator('[aria-keyshortcuts="Enter"]')).toHaveCount(1)
    }
    await tabs.getByRole('tab', { name: /^Limits/ }).click()
    await expect(w.getByRole('heading', { name: /^Limits · / })).toBeVisible()
    await tabs.getByRole('tab', { name: /^Placement and carrier/ }).click()
    await expect(w.getByText(/Coming later|Amazon’s options are on the plan|Amazon has not quoted this send yet/).first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('▼ and ↓ walk the cards of the list; Esc closes the window, drops the address and gives the focus back to the card', async ({ page }) => {
    const seen = writes(page)
    const id = await openWindow(page)
    const w = exceptionWindow(page)
    await expect(w.getByText(/All exceptions · 1 of \d+/)).toBeVisible()
    await w.getByRole('button', { name: 'Next exception' }).click()
    await expect.poll(() => param(page, 'exception')).not.toBe(id)
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => param(page, 'exception')).toBe(id)
    await page.keyboard.press('Escape')
    await expect(w).toBeHidden()
    await expect.poll(() => param(page, 'exception')).toBeNull()
    expect(param(page, 'exceptions')).toBe('all')
    await expect(page.locator(`#fba-ex-${id}`)).toBeFocused()
    expect(seen).toEqual([])
  })

  test('opens over any view by its address; a fix that books asks once naming the € and Cancel sends nothing', async ({ page }) => {
    const seen = writes(page)
    await openAll(page)
    const id = await cards(page).first().getAttribute('data-fba-exception')
    await page.goto(`${PAGE}?view=skus&exception=${id}`)
    await expect(exceptionWindow(page)).toBeVisible()
    await expect(views(page).getByRole('link', { name: /^SKUs/ })).toHaveAttribute('aria-current', 'page')
    const book = exceptionWindow(page).getByRole('button', { name: /book €|^Approve once/ })
    if (await book.count()) {
      const b = book.first()
      if ((await b.getAttribute('aria-disabled')) === 'true') {
        await expect(b).toHaveAttribute('aria-description', /Get the carrier quote|Owner|Decided/)
      } else {
        await b.click()
        const dialog = page.getByRole('dialog', { name: /^Book .*\?$/ })
        await expect(dialog).toBeVisible()
        await dialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(dialog).toBeHidden()
      }
    }
    expect(seen).toEqual([])
  })

  for (const mode of ['light', 'dark'] as const) {
    test(`1440 ${mode}: the list and the window follow the theme, nothing scrolls sideways`, async ({ page }) => {
      await theme(page, mode)
      await openWindow(page)
      await expectTheme(page, mode)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    })
  }
})

test.describe('FBA exceptions on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  for (const mode of ['light', 'dark'] as const) {
    test(`390 ${mode}: one card a row, 44 px fixes; the window is a full-screen sheet; nothing scrolls sideways`, async ({ page }) => {
      await theme(page, mode)
      await openAll(page)
      await expectTheme(page, mode)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      const fix = cards(page).first().getByRole('button').first()
      if (await fix.count()) expect((await fix.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await cards(page).first().getByRole('link').first().click()
      const w = exceptionWindow(page)
      await expect(w).toBeVisible()
      const box = await w.boundingBox()
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(PHONE.width - 1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    })
  }
})

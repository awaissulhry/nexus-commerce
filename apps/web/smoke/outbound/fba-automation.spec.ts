/**
 * Outbound v2 — FBA automation home (ov2/fba-auto-home, plan U12 PR 1; boards F01FbaAutoHome, F01FbaAutoHomePhone,
 * F08FbaStates) and SKU settings with the calculator (ov2/fba-auto-skus, PR 2; boards F03FbaSkuSettings, F04FbaCalculator). Today half only: the numbers are live reads, every rule control is held "Coming later". Real clicks on
 * the local stack: the header's held buttons, the Status card (Level shown locked), the tiles that filter SKUs to send,
 * the tabs by click and by keys 1–3, an old saved address, the phone, dark, and the no-permission session.
 *
 * The page writes nothing: every test fails on any request to the API that is not a GET.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fba-automation.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/fba/automation')

/** Every API request that is not a read, seen while a test runs. */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    const url = new URL(r.url())
    if (url.pathname.startsWith('/api/') && r.method() !== 'GET' && r.method() !== 'HEAD' && r.method() !== 'OPTIONS') seen.push(`${r.method()} ${url.pathname}`)
  })
  return seen
}

async function open(page: Page, query = '') {
  const skusRead = page.waitForResponse((r) => r.url().includes('/api/fulfillment/replenishment/fba') && !r.url().includes('restock'))
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'FBA automation' }).first()).toBeVisible()
  await skusRead
}

const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name })

async function expectHeld(page: Page, name: string | RegExp, reason: RegExp = /^Coming later: /) {
  const button = page.getByRole('button', { name }).first()
  await expect(button).toHaveAttribute('aria-disabled', 'true')
  await expect(button).toHaveAttribute('aria-description', reason)
  expect(await button.getAttribute('disabled'), 'never plain disabled').toBeNull()
  return button
}

test.describe('FBA automation @outbound', () => {
  test('the board: Today banner, held header, Status with the Level locked, tiles, tabs, Rules empty; nothing writes', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await expect(page.getByText('Coming later: rules that make FBA drafts')).toBeVisible()
    await expect(page.getByText(/Today a person starts every send/)).toBeVisible()

    for (const name of ['Run now (dry run)', 'Emergency stop', 'New rule']) {
      const held = await expectHeld(page, name)
      await held.click({ force: true }) // a real click on a held control: nothing opens, nothing is sent
    }
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await expect(page.getByText('Status', { exact: true })).toBeVisible()
    await expectHeld(page, 'Level: OFF', /AUTO stays locked/)
    await expectHeld(page, 'FBA settings')
    for (const words of ['Automation', 'FBA settings', 'From → FBA pool', 'Sending to Amazon', 'Restock report', 'FBA numbers read']) {
      await expect(page.getByText(words, { exact: true }).first()).toBeVisible()
    }

    for (const label of ['Critical', 'High', 'Reorder point', 'Drafts waiting', 'Last run']) {
      await expect(page.locator('.nds-metric').filter({ hasText: label }).first()).toBeVisible()
    }

    await expect(page.getByRole('tab')).toHaveText([/^Rules/, /^Drafts waiting/, /^SKUs to send/])
    await expect(tab(page, /^Rules/)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('No FBA rules')).toBeVisible()
    await expect(page.getByText('No rules yet · first match wins, top to bottom')).toBeVisible()
    expect(seen).toEqual([])
  })

  test('keys then clicks: 1–3 switch the tabs, a tile filters SKUs to send and a second press clears it', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await page.keyboard.press('2')
    await expect.poll(() => param(page, 'tab')).toBe('drafts')
    await expect(page.getByText(/drafts? in FBA shipments · not sent to Amazon|No drafts waiting/).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'All drafts in FBA shipments' })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\?view=drafts$/)
    await page.keyboard.press('3')
    await expect.poll(() => param(page, 'tab')).toBe('skus')
    await expect(page.getByRole('link', { name: 'FBA stock at Amazon' })).toHaveAttribute('href', /\/fulfillment\/stock\/fba-pan-eu$/)
    await page.keyboard.press('1')
    await expect.poll(() => param(page, 'tab')).toBeNull()

    const critical = page.locator('button.nds-metric').filter({ hasText: 'Critical' })
    await critical.click()
    await expect.poll(() => param(page, 'band')).toBe('critical')
    await expect(tab(page, /^SKUs to send/)).toHaveAttribute('aria-selected', 'true')
    await expect(critical).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(/SKUs? · Critical: cover|No SKU in Critical/).first()).toBeVisible()
    await critical.click()
    await expect.poll(() => param(page, 'band')).toBeNull()
    await expect(page.getByText(/at or under the reorder point/).first()).toBeVisible()

    await page.locator('button.nds-metric').filter({ hasText: 'Drafts waiting' }).click()
    await expect.poll(() => param(page, 'tab')).toBe('drafts')
    expect(seen).toEqual([])
  })

  test('SKUs to send: the board\'s columns; Explain opens the calculator; or an honest state', async ({ page }) => {
    await open(page, '?tab=skus')
    const grid = page.getByRole('columnheader', { name: 'FBA cover', exact: true })
    const empty = page.getByText(/No SKU at or under the reorder point|No Amazon FBA stock location|No default warehouse|You cannot see FBA cover/)
    await expect(grid.or(empty).first()).toBeVisible()
    if (await grid.isVisible()) {
      for (const header of ['Product', 'FBA available', 'FBA in transit', 'Amazon says', 'Ours', 'Today’s run · rule', 'Action']) {
        await expect(page.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
      }
      const explain = page.getByRole('link', { name: /^Explain / }).first()
      await expect(explain).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/automation\/skus\?calc=/)
      await explain.click()
      await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/fba\/automation\/skus$/)
      await expect(page.getByRole('dialog', { name: /^How many to send/ })).toBeVisible()
    }
  })

  test('the old saved state: ?band=high&market=it opens SKUs to send on High; ?tab=drafts opens Drafts waiting', async ({ page }) => {
    await open(page, '?band=high&market=it')
    await expect(tab(page, /^SKUs to send/)).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('button.nds-metric').filter({ hasText: 'High' })).toHaveAttribute('aria-pressed', 'true')
    await open(page, '?tab=drafts')
    await expect(tab(page, /^Drafts waiting/)).toHaveAttribute('aria-selected', 'true')
    const review = page.getByRole('link', { name: 'Review', exact: true }).first()
    if (await review.count()) await expect(review).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\?view=drafts&plan=/)
    else await expect(page.getByText('No drafts waiting')).toBeVisible()
  })

  test('the menu: FBA automation is a live row under Amazon ships, the current page', async ({ page }) => {
    await open(page)
    await page.getByRole('button', { name: /^Expand .*navigation$/i }).click()
    const menu = page.getByRole('navigation', { name: 'Outbound navigation' })
    const row = menu.getByRole('link', { name: /^FBA automation/ })
    await expect(row).toBeVisible()
    await expect(row).toHaveAttribute('aria-current', 'page')
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  })

  test('dark: the page follows the theme', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await expect(page.getByText('No FBA rules')).toBeVisible()
  })

  test.describe('SKU settings (F03) and the calculator (F04)', () => {
    const SKUS = outbound('/fba/automation/skus')
    async function openSkus(page: Page, query = '') {
      const skusRead = page.waitForResponse((r) => r.url().includes('/api/fulfillment/replenishment/fba') && !r.url().includes('restock'))
      const response = await page.goto(`${SKUS}${query}`)
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'SKU settings' }).first()).toBeVisible()
      await skusRead
    }
    const grid = (page: Page) => page.getByRole('columnheader', { name: 'FBA cover', exact: true })
    const honest = (page: Page) => page.getByText(/No FBA SKU|No Amazon FBA stock location|No default warehouse|You cannot see FBA cover/).first()

    test('the board: Today banner, Rules link, the columns, Customize held; ticks show Edit held; nothing writes', async ({ page }) => {
      const seen = writes(page)
      await openSkus(page)
      await expect(page.getByText(/^Today: FBA available, FBA in transit, the cover and our send quantity are live/)).toBeVisible()
      await expect(page.getByRole('link', { name: 'Rules' })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/automation$/)
      await expect(grid(page).or(honest(page))).toBeVisible()
      if (await grid(page).isVisible()) {
        for (const header of ['Product', 'Level', 'Case size', 'FBA available', 'FBA in transit', 'Ours', 'Action']) {
          await expect(page.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
        }
        await expectHeld(page, 'Customize')
        await page.getByRole('checkbox').nth(1).click()
        await expect(page.getByText(/^Selected 1 of /)).toBeVisible()
        const edit = await expectHeld(page, /^Edit 1…/, /nothing can be saved/)
        await edit.click({ force: true })
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await page.getByRole('button', { name: 'Clear', exact: true }).click()
        await expect(page.getByText(/^\d+ FBA SKUs?$/)).toBeVisible()
      }
      expect(seen).toEqual([])
    })

    test('type then click: the search narrows and lands in the address; Explain opens ?calc=, Esc closes, Back closes', async ({ page }) => {
      const seen = writes(page)
      await openSkus(page)
      await expect(grid(page).or(honest(page))).toBeVisible()
      if (!(await grid(page).isVisible())) return
      const firstSku = (await page.locator('.nds-cell-sku').first().textContent())?.trim() ?? ''
      await page.getByRole('searchbox', { name: 'Search SKU or name' }).fill(firstSku)
      await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(firstSku)
      await page.getByRole('button', { name: `Explain ${firstSku}` }).click()
      await expect.poll(() => new URL(page.url()).searchParams.get('calc')).toBe(firstSku)
      const dialog = page.getByRole('dialog', { name: /^How many to send/ })
      await expect(dialog).toBeVisible()
      for (const step of ['Amazon sales a day', 'FBA cover', 'Need', 'Warehouse free', 'Caps']) await expect(dialog.getByRole('listitem').filter({ hasText: step }).first()).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'Open in Replenishment R08' })).toHaveAttribute('href', /\/fulfillment\/replenishment$/)
      await expectHeld(page, 'Change rule')
      await expectHeld(page, /^(Use|Save) /, /packing per SKU is not saved yet/)
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect.poll(() => new URL(page.url()).searchParams.get('calc')).toBeNull()
      await expect(page.getByRole('button', { name: `Explain ${firstSku}` })).toBeFocused()

      await page.getByRole('button', { name: `Explain ${firstSku}` }).click()
      await expect(dialog).toBeVisible()
      await page.goBack()
      await expect(dialog).toBeHidden()
      expect(seen).toEqual([])
    })

    test('the old saved state: ?calc=<sku> opens the calculator; an unknown SKU says so', async ({ page }) => {
      await openSkus(page, '?calc=NO-SUCH-SKU-123')
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText(/No FBA SKU “NO-SUCH-SKU-123” in this read|No Amazon FBA stock location|You cannot see FBA cover/)).toBeVisible()
      await dialog.getByRole('button', { name: 'Close' }).first().click()
      await expect(dialog).toBeHidden()
      await expect(grid(page).or(honest(page))).toBeVisible()
      if (await grid(page).isVisible()) {
        const sku = (await page.locator('.nds-cell-sku').first().textContent())?.trim() ?? ''
        await openSkus(page, `?calc=${encodeURIComponent(sku)}`)
        await expect(page.getByRole('dialog', { name: /^How many to send/ })).toBeVisible()
        await page.getByRole('button', { name: 'Next SKU' }).click()
        await expect.poll(() => new URL(page.url()).searchParams.get('calc')).not.toBe(sku)
      }
    })

    test('the menu: FBA automation stays the current row; dark follows the theme', async ({ page }) => {
      await theme(page, 'dark')
      await openSkus(page)
      await expectTheme(page, 'dark')
      await page.getByRole('button', { name: /^Expand .*navigation$/i }).click()
      const menu = page.getByRole('navigation', { name: 'Outbound navigation' })
      await expect(menu.getByRole('link', { name: /^FBA automation/ })).toHaveAttribute('aria-current', 'page')
    })

    test.describe('phone', () => {
      test.use({ viewport: PHONE })
      test('390: cards, no sideways scroll, no key hint; a card opens the calculator as a sheet', async ({ page }) => {
        const seen = writes(page)
        await openSkus(page)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        await expect(page.getByRole('button', { name: 'Show the keyboard shortcuts' })).toHaveCount(0)
        const card = page.locator('a[href*="/fba/automation/skus?"][href*="calc="]').first()
        if (await card.count()) {
          await card.click()
          await expect(page.getByRole('dialog', { name: /^How many to send/ })).toBeVisible()
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        }
        expect(seen).toEqual([])
      })
    })
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390: tiles, Status, drafts cards, Dry run and Stop all held; no tabs, no key hint, no sideways scroll', async ({ page }) => {
      const seen = writes(page)
      await open(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      await expect(page.getByRole('tab')).toHaveCount(0)
      await expect(page.locator('.nds-metric').filter({ hasText: 'Last run' })).toHaveCount(0)
      await expectHeld(page, 'Dry run')
      await expectHeld(page, 'Stop all')
      await expect(page.getByRole('button', { name: 'Show the keyboard shortcuts' })).toHaveCount(0)
      await expect(page.getByText(/^Drafts waiting · \d+$|No drafts waiting/).first()).toBeVisible()
      expect(seen).toEqual([])
    })
  })

  test('no permission: the page is refused (the route guard, as on every Outbound page)', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

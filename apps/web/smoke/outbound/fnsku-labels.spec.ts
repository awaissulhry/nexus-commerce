/**
 * Outbound v2 — FNSKU labels (ov2/fnsku-labels-1, plan U9 PR 2 of 3; board O26FnskuLabels). Real clicks on the local
 * stack. The seed's Ready-to-ship FBA plan "DE restock GALE 12-09" carries the SKUs; its id is read from the FBA
 * shipments page (Open → ?plan=), since the route is not live yet and the row's FNSKU link still goes to the old page.
 *
 * Nothing here writes: the page reads the plan, the catalogue and the templates, and looks FNSKUs up (a read that
 * keeps Amazon's FNSKU on the product; on this Mac SP-API is not set up, so a SKU without a cached FNSKU says why). The
 * outputs (A4, ZPL, PDF) are held until ov2/fnsku-labels-2. Every test fails on a console error and on any request
 * off this Mac (the fixtures' fences).
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fnsku-labels.spec.ts
 */
import type { Page } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/fba/labels')
const READY = 'DE restock GALE 12-09'
const GALE = 'GALE-JKT-BLK-L'

/** The seeded plan's id, read off its Open button on FBA shipments (a grid row on a desktop, a card on a phone). */
async function planId(page: Page): Promise<string> {
  await page.goto(outbound('/fba'))
  const openButton = page.locator('[role="row"], li').filter({ hasText: READY }).locator('[data-fba-open]').first()
  await expect(openButton).toBeVisible()
  return (await openButton.getAttribute('data-fba-open'))!
}

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'FNSKU labels' }).first()).toBeVisible()
}

const list = (page: Page) => page.getByRole('list', { name: 'SKUs on the labels' })
const qty = (page: Page, sku: string) => page.getByRole('textbox', { name: `Labels for ${sku}` }).or(page.getByRole('spinbutton', { name: `Labels for ${sku}` }))

test.describe('FNSKU labels @outbound', () => {
  test('from a plan: the banner, its SKUs and units, the exact label total, the preview of the first SKU, the held outputs', async ({ page }) => {
    const id = await planId(page)
    // The plan as the page reads it: one label per unit the seller labels (Amazon-labelled lines start at 0).
    const read = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/api/fba/inbound/plans/${id}`) && r.request().method() === 'GET')
    await open(page, `?plan=${id}`)
    const plan = await (await read).json() as { lines: Array<{ quantity: number; labelOwner: string | null }> }
    const expected = plan.lines.reduce((n, l) => n + (l.labelOwner === 'AMAZON' || l.labelOwner === 'NONE' ? 0 : l.quantity), 0)
    await expect(page.getByText(`${expected} ${expected === 1 ? 'label' : 'labels'}`, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: `Download PDF · ${expected} ${expected === 1 ? 'label' : 'labels'}` })).toBeVisible()
    await expect(page.getByText(new RegExp(`From the FBA plan “${READY}”`))).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to the plan' })).toHaveAttribute('href', new RegExp(`/fulfillment/outbound/fba\\?plan=${id}$`))
    await expect(list(page).getByText(GALE).first()).toBeVisible()
    await expect(page.getByText(`Preview · ${GALE}`)).toBeVisible()
    await expect(page.getByText(/· Amazon DE$/)).toBeVisible()
    await expect(page.getByRole('figure', { name: new RegExp(`Label preview for ${GALE}`) })).toBeVisible()
    for (const name of ['A4 sheets', 'ZPL', /^Download PDF · /]) {
      const button = page.getByRole('button', { name })
      await expect(button).toHaveAttribute('aria-disabled', 'true')
      await expect(button).toHaveAttribute('aria-description', /^Coming later: /)
    }
  })

  test('quantities by click and by typing; the total follows', async ({ page }) => {
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    const field = qty(page, GALE)
    const before = Number(await field.inputValue())
    await page.getByRole('button', { name: `One more ${GALE}` }).click()
    await expect(field).toHaveValue(String(before + 1))
    await page.getByRole('button', { name: `One fewer ${GALE}` }).click()
    await expect(field).toHaveValue(String(before))
    await field.fill('12')
    await field.press('Tab')
    await expect(field).toHaveValue('12')
    await expect(page.getByRole('button', { name: /^Download PDF · \d+ labels$/ })).toBeVisible()
  })

  test('back to the plan opens its window on FBA shipments', async ({ page }) => {
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    await page.getByRole('link', { name: 'Back to the plan' }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('plan')).toBe(id)
    await expect(page.getByRole('dialog', { name: READY, exact: true })).toBeVisible()
  })

  test('the catalogue answers honestly: a query nothing matches says so', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.removeItem('fnsku-label-items'))
    await open(page)
    await page.getByRole('searchbox', { name: 'Search variant SKU or name' }).fill('zz-no-such-variant')
    await expect(page.getByText('No variant in the catalogue matches.')).toBeVisible()
  })

  test('type then click: a catalogue variant, Add, the SKU is selected and looked up; Delete removes it', async ({ page }) => {
    // The seed's 49 products have no parent, and the catalogue search lists variants (child products) only: this one
    // answer is the server's shape with a real seeded SKU. Everything after the click (the FNSKU look-up) is real.
    await page.route('**/api/products/variant-search?**', (route) => route.fulfill({
      json: { variants: [{ sku: GALE, fnsku: null, asin: null, productName: 'GALE Touring Jacket', variationAttributes: { Color: 'Black', Size: 'L' }, imageUrl: null }] },
    }))
    await page.addInitScript(() => window.localStorage.removeItem('fnsku-label-items'))
    await open(page)
    await expect(page.getByText('No SKUs yet')).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search variant SKU or name' }).fill('GALE')
    const looked = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/api/fulfillment/fnsku/lookup'))
    await page.getByRole('button', { name: `Add ${GALE}` }).click()
    await looked
    await expect(list(page).getByText(GALE).first()).toBeVisible()
    await expect(page.getByText(`Preview · ${GALE}`)).toBeVisible()
    await expect(list(page).getByRole('button', { pressed: true })).toContainText(GALE)
    await expect(list(page).getByText('Reading the FNSKU…')).toHaveCount(0)
    // The key works from the page, not from a field: leave the search first.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Delete')
    await expect(page.getByText('No SKUs yet')).toBeVisible()
  })

  test('old saved state: the list the old designer kept in this browser comes back; / focuses the search, j / k walk', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('fnsku-label-items', JSON.stringify({
      version: 2,
      items: [
        { sku: 'GALE-JKT-BLK-L', fnsku: 'X00GALE01L', quantity: 3, productName: 'GALE Touring Jacket', listingTitle: null, variationAttributes: {}, imageUrl: null },
        { sku: 'XAVIA-HLM-WHT-L', fnsku: '', quantity: 4, productName: 'XAVIA Carbon Helmet', listingTitle: null, variationAttributes: {}, imageUrl: null },
      ],
    })))
    await open(page)
    await expect(list(page).getByRole('listitem')).toHaveCount(2)
    await expect(page.getByText('Preview · GALE-JKT-BLK-L')).toBeVisible()
    await page.keyboard.press('j')
    await expect(page.getByText('Preview · XAVIA-HLM-WHT-L')).toBeVisible()
    await page.keyboard.press('k')
    await expect(page.getByText('Preview · GALE-JKT-BLK-L')).toBeVisible()
    await page.keyboard.press('/')
    await expect(page.getByRole('searchbox', { name: 'Search variant SKU or name' })).toBeFocused()
    await page.keyboard.type('carbon')
    await expect(list(page).getByRole('listitem')).toHaveCount(1)
  })

  test('a plan that is not there: the read fails with Try again, nothing changed', async ({ page, fences }) => {
    fences.allowConsoleError(/404/)
    await open(page, '?plan=no-such-plan')
    await expect(page.getByText('The FBA plan could not be read')).toBeVisible()
    await expect(page.getByText(/Nothing was changed\./)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  test('no permission: the page is refused (the route guard, as on every Outbound page)', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

test.describe('FNSKU labels on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('one column, nothing scrolls sideways', async ({ page }) => {
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    await expect(list(page)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})

test.describe('FNSKU labels in dark @outbound', () => {
  test('the label stays white paper with black print', async ({ page }) => {
    await theme(page, 'dark')
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    await expectTheme(page, 'dark')
    const figure = page.getByRole('figure', { name: /Label preview for / })
    await expect(figure).toBeVisible()
    const bg = await figure.evaluate((e) => getComputedStyle(e).backgroundColor)
    const [r, g, b] = (bg.match(/\d+/g) ?? []).map(Number)
    expect((r! + g! + b!) / 3).toBeGreaterThan(240)
  })
})

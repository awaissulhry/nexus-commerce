/**
 * Outbound v2 — FBA shipments (ov2/fba-shipments, plan U9 PR 1; boards O25FbaShipments, O25FbaShipmentsPhone). Real
 * clicks on the local stack. The seed has three Send-to-FBA plans (FIXTURES.json fbaShipments): one Ready to ship, two
 * Shipped; no draft, so the page opens on In progress.
 *
 * Nothing here sends to Amazon: "Send to Amazon" and "Cancel plan" are only opened and kept ("Keep the plan", "Cancel");
 * the one write is a local draft (New draft → Delete draft), which never leaves Nexus. Every test fails on a console
 * error and on any request off this Mac (the fixtures' fences).
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fba.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/fba')
const READY = 'DE restock GALE 12-09'

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'FBA shipments' }).first()).toBeVisible()
  // The list has answered: the tabs carry the server's counts.
  await expect(page.getByRole('tab', { name: /In progress/ })).toContainText(/\d/)
}

const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const planWindow = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const openButton = (page: Page, id: string) => page.locator(`[data-fba-open="${id}"]`)
/** Every write this page can make, seen while a test runs. */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    if (r.method() !== 'GET' && /\/api\/fba\//.test(new URL(r.url()).pathname)) seen.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })
  return seen
}

test.describe('FBA shipments @outbound', () => {
  test('the page as drawn: header buttons, R-4, the tabs, the grid with Open and FNSKU labels', async ({ page }) => {
    await open(page)
    // FBA automation is live (U12 PR 1): a link to its page.
    await expect(page.getByRole('link', { name: 'FBA automation' }).first()).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/automation$/)
    await expect(page.getByRole('link', { name: 'FNSKU labels' }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'New draft' })).toBeVisible()

    await expect(page.getByText('Amazon FBA lives in three places')).toBeVisible()
    await expect(page.getByRole('link', { name: 'FBA stock', exact: true })).toHaveAttribute('href', /\/fulfillment\/stock\/fba-pan-eu$/)
    await expect(page.getByRole('link', { name: 'FBA restock', exact: true })).toHaveAttribute('href', /\/fulfillment\/replenishment$/)

    await expect(page.getByRole('tab')).toHaveText([/^Drafts/, /^In progress/, /^Done/])
    await expect(page.getByRole('tab', { name: /In progress/ })).toHaveAttribute('aria-selected', 'true')
    for (const header of ['Name', 'To', 'From', 'SKUs', 'Units', 'Boxes', 'Status', 'Updated', 'Action']) {
      await expect(page.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
    }
    const ready = page.getByRole('row').filter({ hasText: READY })
    await expect(ready.getByText('Ready to ship')).toBeVisible()
    await expect(ready.getByRole('link', { name: /FNSKU labels/ })).toBeVisible()
    await expect(page.getByText(/^\d+ shipments?$/).first()).toBeVisible()
  })

  test('a tab by click and by key; the empty Drafts tab points at FBA automation', async ({ page }) => {
    await open(page)
    await page.getByRole('tab', { name: /^Drafts/ }).click()
    await expect.poll(() => param(page, 'view')).toBe('drafts')
    await expect(page.getByText('No drafts')).toBeVisible()
    await expect(page.getByText(/Let a rule make drafts/)).toBeVisible()
    // 1–3 work as soon as the page has loaded: nothing has to be clicked or focused first.
    await page.keyboard.press('2')
    await expect.poll(() => param(page, 'view')).toBe('active')
  })

  test('a plan window: opens by click, tabs follow the address, Esc gives the focus back to Open', async ({ page }) => {
    await open(page)
    const row = page.getByRole('row').filter({ hasText: READY })
    await row.getByRole('button', { name: 'Open', exact: true }).click()
    const dialog = planWindow(page, READY)
    await expect(dialog).toBeVisible()
    const id = param(page, 'plan')
    expect(id).toBeTruthy()
    await expect(dialog.getByRole('tab')).toHaveText([/^Overview/, /^SKUs/, /^Shipments/, /^Timeline/])
    await expect(dialog.getByText('Also in Nexus')).toBeVisible()
    await expect(dialog.getByText('Confirmed with Amazon')).toBeVisible()
    await expect(dialog.getByRole('link', { name: /Print FNSKU labels/ })).toBeVisible()

    await dialog.getByRole('tab', { name: /^SKUs/ }).click()
    await expect.poll(() => param(page, 'tab')).toBe('skus')
    await expect(dialog.getByText('GALE-JKT-BLK-L').first()).toBeVisible()
    await dialog.getByRole('tab', { name: /^Timeline/ }).click()
    await expect.poll(() => param(page, 'tab')).toBe('timeline')
    await expect(dialog.getByText('Options ready')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect.poll(() => param(page, 'plan')).toBeNull()
    await expect(openButton(page, id!)).toBeFocused()
  })

  test('J and K walk the tab\'s plans in the window (from the first row of In progress)', async ({ page }) => {
    await open(page, '?view=active')
    const first = page.getByRole('row').locator('[data-fba-open]').first()
    const firstId = await first.getAttribute('data-fba-open')
    await first.click()
    await expect.poll(() => param(page, 'plan')).toBe(firstId)
    await page.keyboard.press('j')
    await expect.poll(() => param(page, 'plan')).not.toBe(firstId)
    await expect.poll(() => param(page, 'plan')).not.toBeNull()
    await page.keyboard.press('k')
    await expect.poll(() => param(page, 'plan')).toBe(firstId)
    await page.keyboard.press('Escape')
    await expect.poll(() => param(page, 'plan')).toBeNull()
  })

  test('fresh load (audit): j takes the first row with nothing focused, j / k walk, Enter opens; rows are compact', async ({ page }) => {
    await open(page, '?view=active')
    await expect(page.locator('.ag-row').first()).toBeVisible()
    // Compact (lead R1): no row taller than the board's 52 px.
    const heights = await page.locator('.ag-center-cols-container .ag-row').evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height))
    expect(Math.max(...heights)).toBeLessThanOrEqual(52)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('j')
    await expect(page.locator('.ag-cell-focus')).toHaveCount(1)
    const rowOf = () => page.locator('.ag-cell-focus').evaluate((c) => c.closest('.ag-row')?.getAttribute('row-index'))
    expect(await rowOf()).toBe('0')
    const count = await page.locator('.ag-center-cols-container .ag-row').count()
    if (count > 1) {
      await page.keyboard.press('j')
      await expect.poll(rowOf).toBe('1')
      await page.keyboard.press('k')
      await expect.poll(rowOf).toBe('0')
    }
    const firstId = await page.locator('.ag-row[row-index="0"] [data-fba-open]').first().getAttribute('data-fba-open')
    await page.keyboard.press('Enter')
    await expect.poll(() => param(page, 'plan')).toBe(firstId)
  })

  test('SKUs tab as the board: Product (title over SKU) · Amazon SKU · Cases · Prep by · Labels by · Units', async ({ page }) => {
    await open(page)
    await page.getByRole('row').filter({ hasText: READY }).getByRole('button', { name: 'Open', exact: true }).click()
    const dialog = planWindow(page, READY)
    await dialog.getByRole('tab', { name: /^SKUs/ }).click()
    for (const header of ['Product', 'Amazon SKU', 'Cases', 'Prep by', 'Labels by', 'Units']) {
      await expect(dialog.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
    }
    await expect(dialog.getByRole('columnheader', { name: 'SKU', exact: true })).toHaveCount(0)
  })

  test('Cancel plan asks once; "Keep the plan" sends nothing', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await page.getByRole('row').filter({ hasText: READY }).getByRole('button', { name: 'Open', exact: true }).click()
    const dialog = planWindow(page, READY)
    await dialog.getByRole('button', { name: 'Cancel plan' }).click()
    const confirm = page.getByRole('dialog', { name: `Cancel the plan ${READY}?` })
    await expect(confirm).toBeVisible()
    await expect(confirm.getByText(/stock holds are released/)).toBeVisible()
    await confirm.getByRole('button', { name: 'Keep the plan' }).click()
    await expect(confirm).toBeHidden()
    await expect(dialog).toBeVisible()
    expect(seen).toEqual([])
  })

  test('New draft (type, then click): pick a SKU, the draft opens on its SKUs tab; Send asks and is kept; Delete deletes', async ({ page }) => {
    const seen = writes(page)
    // The plan this test makes is deleted through the API at the end, whatever happens: a failed run leaves nothing.
    let created: { origin: string; id: string } | null = null
    const draftsRead = page.waitForResponse((r) => /\/api\/fba\/inbound\/plans/.test(r.url()))
    await open(page)
    const listUrl = (await draftsRead).url()
    const origin = listUrl.slice(0, listUrl.indexOf('/api/'))
    try {
      await page.getByRole('button', { name: 'New draft' }).click()
      const modal = page.getByRole('dialog', { name: 'New draft' })
      await expect(modal).toBeVisible()
      const add = modal.getByRole('button', { name: /^Add/ })
      await expect(add).toHaveAttribute('aria-disabled', 'true')

      await modal.getByRole('searchbox', { name: 'Search a SKU or a name' }).fill('GALE-JKT')
      await modal.getByRole('checkbox').first().click()
      await expect(add).toHaveText('Add 1 SKU')
      // The stock of From is read first; then Add is free, or held because no Amazon account sells in any market.
      const addState = async () => {
        if ((await add.getAttribute('aria-disabled')) !== 'true') return 'free'
        return /No Amazon account sells/.test((await add.getAttribute('aria-description')) ?? '') ? 'no-account' : 'waiting'
      }
      await expect.poll(addState).not.toBe('waiting')
      if ((await addState()) === 'no-account') {
        // A stack with no Amazon market that has a marketplace id: Add says so, and nothing is written.
        test.info().annotations.push({ type: 'stack', description: 'No Amazon market with an account: New draft checked up to the held Add' })
        await expect(add).toHaveAttribute('aria-disabled', 'true')
        await expect(modal.getByRole('combobox', { name: 'To' }).locator('option')).toHaveCount(0)
        await add.click({ force: true })
        await expect(modal).toBeVisible()
        expect(seen).toEqual([])
        return
      }
      await expect(add).not.toHaveAttribute('aria-disabled', 'true')
      await add.click()

      await expect(modal).toBeHidden()
      await expect.poll(() => param(page, 'view')).toBe('drafts')
      await expect.poll(() => param(page, 'tab')).toBe('skus')
      const planId = param(page, 'plan')
      if (planId) created = { origin, id: planId }
      await expect(page.getByText(/^Draft started with 1 SKU$/)).toBeVisible()
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('tab', { name: /^SKUs/ }) })
      await expect(dialog).toBeVisible()

      // Send to Amazon: asked once, then kept — never sent from a test.
      const send = dialog.getByRole('button', { name: /^Send to Amazon/ })
      await expect(send).toBeVisible()
      if ((await send.getAttribute('aria-disabled')) !== 'true') {
        await send.click()
        const ask = page.getByRole('dialog', { name: 'Send this draft to Amazon?' })
        await expect(ask).toBeVisible()
        await ask.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(ask).toBeHidden()
      } else {
        await expect(send).toHaveAttribute('aria-description', /.+/)
      }

      await dialog.getByRole('button', { name: 'Delete draft' }).click()
      const ask = page.getByRole('dialog', { name: 'Delete this draft?' })
      await ask.getByRole('button', { name: 'Delete draft' }).click()
      await expect(dialog).toBeHidden()
      await expect(page.getByText('Draft deleted', { exact: true })).toBeVisible()
      expect(seen.some((w) => /\/plans\/[^/]+\/send$/.test(w))).toBe(false)
      expect(seen.some((w) => w.startsWith('DELETE '))).toBe(true)
    } finally {
      // Gone already when Delete worked (404 is fine); else the draft does not outlive the test.
      if (created) {
        const { origin: o, id } = created
        await page.evaluate(async (url) => { await fetch(url, { method: 'DELETE' }).catch(() => null) }, `${o}/api/fba/inbound/plans/${encodeURIComponent(id)}`)
      }
    }
  })

  test('the old saved state: a plan opened by its address on a tab', async ({ page }) => {
    await open(page)
    const id = await page.getByRole('row').filter({ hasText: READY }).locator('[data-fba-open]').getAttribute('data-fba-open')
    await open(page, `?view=active&plan=${id}&tab=shipments`)
    const dialog = planWindow(page, READY)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('tab', { name: /^Shipments/ })).toHaveAttribute('aria-selected', 'true')
  })

  test('no permission: the page is refused (the route guard, as on every Outbound page)', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

test.describe('FBA shipments on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('cards with Open; the window is a full-screen sheet; nothing scrolls sideways', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('button', { name: 'New draft' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'FBA automation' }).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const card = page.locator('li').filter({ hasText: READY })
    await expect(card.getByText('Ready to ship')).toBeVisible()
    await card.getByRole('button', { name: 'Open', exact: true }).click()
    const dialog = planWindow(page, READY)
    const box = await dialog.boundingBox()
    expect(box?.width).toBe(PHONE.width)
    // The name is the window's only identifier: it wraps, it is never cut (audit).
    const title = dialog.locator('.nds-modal-h .t').first()
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await expect(title).toHaveText(READY)
    // 44 px to touch (lead R9).
    for (const name of ['Close', 'Cancel plan']) {
      const b = await dialog.locator('.nds-modal-f').getByRole('button', { name, exact: true }).boundingBox()
      expect(b?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
  })
})

test.describe('FBA shipments in dark @outbound', () => {
  test('the window and its stacked confirm follow the dark theme', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await page.getByRole('row').filter({ hasText: READY }).getByRole('button', { name: 'Open', exact: true }).click()
    const dialog = planWindow(page, READY)
    await dialog.getByRole('button', { name: 'Cancel plan' }).click()
    const confirm = page.getByRole('dialog', { name: `Cancel the plan ${READY}?` })
    await expect(confirm).toBeVisible()
    const bg = await confirm.evaluate((e) => getComputedStyle(e).backgroundColor)
    const [r, g, b] = (bg.match(/\d+/g) ?? []).map(Number)
    expect((r! + g! + b!) / 3).toBeLessThan(100)
    await confirm.getByRole('button', { name: 'Keep the plan' }).click()
    await expect(confirm).toBeHidden()
  })
})

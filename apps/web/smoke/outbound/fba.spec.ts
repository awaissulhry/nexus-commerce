/**
 * Outbound v2 — the FBA home, Shipments view (visual pass ov2v/w3-fba-home; boards O25FbaShipments, O25FbaShipmentsPhone):
 * the five-lane board, the cards' one action, the plan window. Real clicks on the local stack. The seed has three
 * Send-to-FBA plans (FIXTURES.json fbaShipments): one Ready to ship (Needs you, "Pack & mark shipped"), two Shipped (On the way).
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
  await expect(page.getByRole('heading', { name: 'FBA', exact: true }).first()).toBeVisible()
  // The plans have answered: the board has its cards.
  await expect(page.locator('[data-fba-card]').first()).toBeVisible()
}

const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const planWindow = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const card = (page: Page, name: string) => page.locator('[data-fba-card]').filter({ hasText: name })
const lane = (page: Page, id: string) => page.locator(`[data-fba-lane="${id}"]`)
/** Every write this page can make, seen while a test runs. */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    if (r.method() !== 'GET' && /\/api\/fba\//.test(new URL(r.url()).pathname)) seen.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })
  return seen
}

test.describe('FBA home, Shipments @outbound', () => {
  test('the page as drawn: header, view tabs, the StageBar, five lanes, the ready plan in Needs you with its one action', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('button', { name: 'New draft' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Print labels' })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/labels$/)
    const views = page.getByRole('navigation', { name: 'FBA views' })
    await expect(views.getByRole('link')).toHaveText([/^Shipments/, /^Proposals/, /^SKUs/, /^Rules/, /^Run log/])
    await expect(views.getByRole('link', { name: /^Shipments/ })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText('Where they are')).toBeVisible()
    for (const id of ['needs', 'working', 'way', 'receiving', 'done']) await expect(lane(page, id)).toBeVisible()
    const ready = card(page, READY)
    await expect(lane(page, 'needs').locator('[data-fba-card]').filter({ hasText: READY })).toHaveCount(1)
    await expect(ready.getByText('Pack & mark shipped').first()).toBeVisible()
    await expect(ready.getByText(/Step 4 of 7/)).toBeVisible()
    await expect(lane(page, 'way').locator('[data-fba-card]').first()).toBeVisible()
    await expect(page.getByText('One card per plan. A plan with a flag sits in Needs you only.')).toBeVisible()
  })

  test('a lane by the StageBar: the board narrows to it and the address keeps it; Clear the lane brings all five back', async ({ page }) => {
    await open(page)
    await page.getByRole('button', { name: /^On the way/ }).first().click()
    await expect.poll(() => param(page, 'lane')).toBe('way')
    await expect(lane(page, 'needs')).toHaveCount(0)
    await page.getByRole('button', { name: /^On the way/ }).first().click()
    await expect.poll(() => param(page, 'lane')).toBeNull()
    await expect(lane(page, 'needs')).toBeVisible()
  })

  test('search by plan name: typed fast, the address and the board keep every letter', async ({ page }) => {
    await open(page)
    await page.keyboard.press('/')
    await expect(page.getByRole('searchbox', { name: 'Search a SKU or a plan' })).toBeFocused()
    await page.keyboard.type('GALE 12-09')
    await expect.poll(() => param(page, 'q')).toBe('GALE 12-09')
    await expect(page.locator('[data-fba-card]')).toHaveCount(1)
  })

  test('views not built here yet open their FBA automation page; the old tabs ?view=… open their lane', async ({ page }) => {
    await open(page, '?view=done')
    await expect.poll(() => param(page, 'lane')).toBe('done')
    await expect(page.getByRole('navigation', { name: 'FBA views' }).getByRole('link', { name: /^Proposals/ })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/automation$/)
  })

  test('a plan window: opens by its name, tabs follow the address, Esc gives the focus back to the name', async ({ page }) => {
    await open(page)
    const name = card(page, READY).locator('[data-fba-open]')
    const id = await name.getAttribute('data-fba-open')
    await name.click()
    const dialog = planWindow(page, READY)
    await expect(dialog).toBeVisible()
    expect(param(page, 'plan')).toBe(id)
    await expect(dialog.getByRole('tab')).toHaveText([/^Now/, /^SKUs/, /^Boxes/, /^Activity/])
    await expect(dialog.getByText(/^Now · ready to ship/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Print box labels|Mark shipped|Confirm shipped/ }).first()).toBeVisible()

    await dialog.getByRole('tab', { name: /^SKUs/ }).click()
    await expect.poll(() => param(page, 'tab')).toBe('skus')
    await expect(dialog.getByText('GALE-JKT-BLK-L').first()).toBeVisible()
    await dialog.getByRole('tab', { name: /^Activity/ }).click()
    await expect.poll(() => param(page, 'tab')).toBe('timeline')
    await expect(dialog.getByText('Options ready')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect.poll(() => param(page, 'plan')).toBeNull()
    await expect(name).toBeFocused()
  })

  test('the card\'s one action: Pack & mark shipped opens the plan on Now (boxes, hold, Mark shipped), and writes nothing', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await card(page, READY).getByRole('button', { name: /Pack & mark shipped/ }).click()
    const dialog = planWindow(page, READY)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('tab', { name: /^Now/ })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByText(/^Now · ready to ship/)).toBeVisible()
    expect(seen).toEqual([])
  })

  test('J and K walk the board\'s plans in the window', async ({ page }) => {
    await open(page)
    const first = page.locator('[data-fba-open]').first()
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

  test('fresh load: j takes the first card with nothing focused, l the next lane, Enter opens', async ({ page }) => {
    await open(page)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('j')
    const focusedCard = () => page.evaluate(() => document.activeElement?.closest('[data-fba-card]')?.getAttribute('data-fba-card') ?? null)
    const focusedLane = () => page.evaluate(() => document.activeElement?.closest('[data-fba-lane]')?.getAttribute('data-fba-lane') ?? null)
    await expect.poll(focusedLane).toBe('needs')
    const firstId = await focusedCard()
    // l goes to the next lane that has a card (the seed decides which).
    const lanes = await page.locator('[data-fba-lane]').evaluateAll((els) => els.filter((el) => el.querySelector('[data-fba-card]')).map((el) => el.getAttribute('data-fba-lane')))
    await page.keyboard.press('l')
    await expect.poll(focusedLane).toBe(lanes[lanes.indexOf('needs') + 1])
    await page.keyboard.press('h')
    await expect.poll(focusedCard).toBe(firstId)
    await page.keyboard.press('Enter')
    await expect.poll(() => param(page, 'plan')).toBe(firstId)
  })

  test('an old FBA automation draft address opens the plan window here', async ({ page }) => {
    await open(page)
    const id = await card(page, READY).locator('[data-fba-open]').getAttribute('data-fba-open')
    await page.goto(outbound(`/fba/automation/drafts/${id}`))
    await expect.poll(() => param(page, 'plan')).toBe(id)
    await expect(planWindow(page, READY)).toBeVisible()
  })

  test('SKUs tab as the board: Product (title over SKU) · Amazon SKU · Cases · Prep by · Labels by · Units', async ({ page }) => {
    await open(page)
    await card(page, READY).locator('[data-fba-open]').click()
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
    await card(page, READY).locator('[data-fba-open]').click()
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
      // The stock is read again when the read fills From (and To): Add can say "no account" between two reads, so wait
      // until it says the same for a second.
      const settled = async () => {
        const a = await addState()
        await page.waitForTimeout(1000)
        return a === (await addState()) ? a : 'waiting'
      }
      await expect.poll(settled, { timeout: 15_000 }).not.toBe('waiting')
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
    const id = await card(page, READY).locator('[data-fba-open]').getAttribute('data-fba-open')
    await open(page, `?view=active&plan=${id}&tab=shipments`)
    await expect.poll(() => param(page, 'lane')).toBe('working')
    const dialog = planWindow(page, READY)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('tab', { name: /^Boxes/ })).toHaveAttribute('aria-selected', 'true')
  })

  test('no permission: the page is refused (the route guard, as on every Outbound page)', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

test.describe('FBA home on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('one lane at a time (Needs you), + and ⋯ in the header; the window is a full-screen sheet; nothing scrolls sideways', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('button', { name: 'New draft' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'More' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect(page.locator('[data-fba-lane]')).toHaveCount(1)
    await expect(lane(page, 'needs')).toBeVisible()
    const ready = card(page, READY)
    const action = await ready.getByRole('button', { name: /Pack & mark shipped/ }).boundingBox()
    expect(action?.height ?? 0).toBeGreaterThanOrEqual(44)
    await ready.locator('[data-fba-open]').click()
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

test.describe('FBA home in dark @outbound', () => {
  test('the window and its stacked confirm follow the dark theme', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await card(page, READY).locator('[data-fba-open]').click()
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

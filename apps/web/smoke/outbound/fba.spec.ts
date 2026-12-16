/**
 * Outbound v2 — the FBA home, Shipments view (visual pass ov2v/w3-fba-home; boards O25FbaShipments, O25FbaShipmentsPhone):
 * the five-lane board, the cards' one action, the plan window. FBA v3 FW-20: Today is the landing view (F30, F31, F42;
 * seed scripts/isr2/seed-fba.mts: one PENDING exception card per kind, 30 nights) — its own describe at the end.
 * Shipments is opened by its address (`?view=shipments`) since Today lands first. Real clicks on the local stack. The seed has three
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
  // Today is the landing view (FW-20): the board is Shipments, by its address (an old ?view=drafts|active|done still works).
  const q = /[?&]view=/.test(query) ? query : `?view=shipments${query ? `&${query.replace(/^\?/, '')}` : ''}`
  const response = await page.goto(`${PAGE}${q}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'FBA', exact: true }).first()).toBeVisible()
  // The plans have answered: the board has its cards.
  await expect(page.locator('[data-fba-card]').first()).toBeVisible()
}

const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const planWindow = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const card = (page: Page, name: string) => page.locator('[data-fba-card]').filter({ hasText: name })
const lane = (page: Page, id: string) => page.locator(`[data-fba-lane="${id}"]`)
/** The send window's sections (FBA v3 F58, R-V9: one scroll, a tab row that jumps): Now · SKUs · Boxes · Costs · Activity. */
const section = (dialog: ReturnType<Page['getByRole']>, name: string) => dialog.getByRole('region', { name, exact: true })
const sendTab = (dialog: ReturnType<Page['getByRole']>, name: string) =>
  dialog.getByRole('tablist', { name: 'Parts of this send' }).getByRole('tab', { name: new RegExp(`^${name}`) })
/** The window's ⋯ menu: Print labels, Activity, Cancel plan. */
async function menuItem(page: Page, dialog: ReturnType<Page['getByRole']>, name: string | RegExp) {
  await dialog.getByRole('button', { name: /^More for / }).click()
  await page.getByRole('menuitem', { name }).click()
}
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
    await expect(views.getByRole('link')).toHaveText([/^Today/, /^Shipments/, /^Proposals/, /^SKUs/, /^Rules/, /^Run log/])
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

  test('every view is a tab of the home; the old tabs ?view=… open their lane', async ({ page }) => {
    await open(page, '?view=done')
    await expect.poll(() => param(page, 'lane')).toBe('done')
    await expect(page.getByRole('navigation', { name: 'FBA views' }).getByRole('link', { name: /^Proposals/ })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\?view=proposals$/)
  })

  test('a plan window: opens by its name, tabs follow the address, Esc gives the focus back to the name', async ({ page }) => {
    await open(page)
    const name = card(page, READY).locator('[data-fba-open]')
    const id = await name.getAttribute('data-fba-open')
    await name.click()
    const dialog = planWindow(page, READY)
    await expect(dialog).toBeVisible()
    expect(param(page, 'plan')).toBe(id)
    // One scroll (R-V9) with the F58 tab row: Now first, then SKUs, Boxes, Costs, Activity.
    await expect(dialog.getByRole('tablist', { name: 'Parts of this send' }).getByRole('tab')).toHaveText([/^Now/, /^SKUs\s*\d+/, /^Boxes\s*\d+/, /^Costs/, /^Activity/])
    // FW-33 (F55): ready to ship is Labels until the run is printed, then Ship & track; the step can be passed.
    await expect(dialog.getByText(/^Now · print everything once/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: /^Print all/ })).toBeVisible()
    await dialog.getByRole('button', { name: 'Next: ship & track' }).click()
    await expect(dialog.getByText(/^Now · ready to ship/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Print box labels|Mark shipped|Confirm shipped/ }).first()).toBeVisible()

    await sendTab(dialog, 'SKUs').click()
    await expect(section(dialog, 'SKUs').getByText('GALE-JKT-BLK-L').first()).toBeVisible()
    await menuItem(page, dialog, 'Activity')
    await expect(sendTab(dialog, 'Activity')).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByText('Options ready')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect.poll(() => param(page, 'plan')).toBeNull()
    await expect(name).toBeFocused()
  })

  test('FW-37: the server sends what the send window reads (FB-21): the plan, its boxes, its labels', async ({ page }) => {
    await open(page)
    const name = card(page, READY).locator('[data-fba-open]')
    const id = await name.getAttribute('data-fba-open')
    const planRead = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/plans/${id}`))
    await name.click()
    const read = await planRead
    const plan = await read.json()
    for (const field of ['decision', 'placementLoads', 'capacity', 'skuUnitsLimit']) expect(plan, field).toHaveProperty(field)
    expect(plan.capacity, 'a capacity is for a draft only').toBeNull()
    const get = (path: string) => page.evaluate(async (url) => (await fetch(url, { credentials: 'include' })).json(), `${read.url().split('?')[0]}${path}`)
    expect(Array.isArray((await get('/boxes')).unopenedBoxes)).toBe(true)
    const labels = await get('/labels')
    expect(labels).toHaveProperty('printed')
    expect(labels).toHaveProperty('printedFull')
  })

  test('the card\'s one action: Pack & mark shipped opens the plan on Now (boxes, hold, Mark shipped), and writes nothing', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await card(page, READY).getByRole('button', { name: /Pack & mark shipped/ }).click()
    const dialog = planWindow(page, READY)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Next: ship & track' }).click()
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

  test('SKUs as board F58: SKU · Units · Prep category · Who preps · Barcode · Dangerous goods · Cases', async ({ page }) => {
    await open(page)
    await card(page, READY).locator('[data-fba-open]').click()
    const dialog = planWindow(page, READY)
    await sendTab(dialog, 'SKUs').click()
    for (const header of ['SKU', 'Units', 'Prep category', 'Who preps', 'Barcode', 'Dangerous goods', 'Cases']) {
      await expect(section(dialog, 'SKUs').getByRole('columnheader', { name: header, exact: true })).toBeVisible()
    }
  })

  test('Cancel plan asks once; "Keep the plan" sends nothing', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await card(page, READY).locator('[data-fba-open]').click()
    const dialog = planWindow(page, READY)
    await menuItem(page, dialog, /^Cancel plan/)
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
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Delete draft' }) })
      await expect(dialog).toBeVisible()
      // A new draft opens on its SKUs (the quantities are the work).
      await expect(sendTab(dialog, 'SKUs')).toHaveAttribute('aria-selected', 'true')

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

  test('the old saved state: a plan opened by its address on a tab lands on that section', async ({ page }) => {
    await open(page)
    const id = await card(page, READY).locator('[data-fba-open]').getAttribute('data-fba-open')
    await open(page, `?view=active&plan=${id}&tab=shipments`)
    await expect.poll(() => param(page, 'lane')).toBe('working')
    const dialog = planWindow(page, READY)
    await expect(dialog).toBeVisible()
    await expect(sendTab(dialog, 'Boxes')).toHaveAttribute('aria-selected', 'true')
    await expect(section(dialog, 'Boxes')).toBeInViewport()
  })

  // Audit V MUST: ?do=ship and ?do=delete crashed the page ("Maximum update depth exceeded"). The fixtures fail on any
  // console error, so the page staying up with ONE ask is the check. Nothing is written: each ask is dismissed.
  for (const [action, ask] of [['Confirm shipped', /^Mark .* shipped\?$/], ['Delete draft', /^Delete this draft\?$/]] as const) {
    test(`a card's "${action}" asks once in the window and the page stays up`, async ({ page }) => {
      const seen = writes(page)
      await open(page)
      const button = page.locator('[data-fba-card]').getByRole('button', { name: action, exact: true }).first()
      test.skip((await button.count()) === 0, `no card offers ${action} in this seed`)
      await button.click()
      const confirm = page.getByRole('dialog', { name: ask })
      await expect(confirm).toBeVisible()
      await expect(confirm).toHaveCount(1)
      await expect.poll(() => param(page, 'do')).toBeNull()
      await expect(page.getByText('Something went wrong')).toHaveCount(0)
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(confirm).toBeHidden()
      // The ask is not asked again after it was dismissed.
      await page.waitForTimeout(500)
      await expect(page.getByRole('dialog', { name: ask })).toHaveCount(0)
      expect(seen).toEqual([])
    })
  }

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
    // 44 px to touch (lead R9, R-V5): the window's ⋯, the header's + / ⋯ / search.
    const more = await dialog.getByRole('button', { name: /^More for / }).boundingBox()
    expect(more?.height ?? 0).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Escape')
    for (const name of ['New draft', 'More']) {
      const b = await page.getByRole('button', { name, exact: true }).boundingBox()
      expect(Math.min(b?.width ?? 0, b?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    // V3: the strip's chips are ONE scrolling row, not a 2-column grid.
    await expect(page.locator('.nds-stagebar[data-phone="scroll"]').first()).toBeVisible()
  })
})

test.describe('FBA home in dark @outbound', () => {
  test('the window and its stacked confirm follow the dark theme', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await card(page, READY).locator('[data-fba-open]').click()
    const dialog = planWindow(page, READY)
    await menuItem(page, dialog, /^Cancel plan/)
    const confirm = page.getByRole('dialog', { name: `Cancel the plan ${READY}?` })
    await expect(confirm).toBeVisible()
    const bg = await confirm.evaluate((e) => getComputedStyle(e).backgroundColor)
    const [r, g, b] = (bg.match(/\d+/g) ?? []).map(Number)
    expect((r! + g! + b!) / 3).toBeLessThan(100)
    await confirm.getByRole('button', { name: 'Keep the plan' }).click()
    await expect(confirm).toBeHidden()
  })
})

/* ── FBA v3 FW-20: Today (boards F30, F31, F42) ──────────────────────────────────────────────────────────────── */

const views = (page: Page) => page.getByRole('navigation', { name: 'FBA views' })
const exceptionCards = (page: Page) => page.locator('[data-fba-exception]')

async function openToday(page: Page) {
  const response = await page.goto(PAGE)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'FBA', exact: true }).first()).toBeVisible()
  await expect(page.locator('[data-fba-today]')).toBeVisible()
}

test.describe('FBA home, Today @outbound', () => {
  test('lands on Today: six tabs, the v3 header (live note, level, emergency stop), sections in board order', async ({ page }) => {
    const seen = writes(page)
    await openToday(page)
    await expect(views(page).getByRole('link')).toHaveText([/^Today/, /^Shipments/, /^Proposals/, /^SKUs/, /^Rules/, /^Run log/])
    await expect(views(page).getByRole('link', { name: /^Today/ })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText(/^Updated \d{2}:\d{2}/).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Automation: / })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Emergency stop' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Print labels' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New draft' })).toBeVisible()
    const headings = page.locator('[data-fba-today] h2')
    await expect(headings).toHaveText(['Needs you', 'Ran by itself last night', 'FBA cover per market', /^Capacity used/, 'Next run'])
    // The tab's count is the cards drawn (seed: one PENDING card per exception kind).
    const count = Number((await views(page).getByRole('link', { name: /^Today/ }).innerText()).replace(/\D+/g, ''))
    await expect(exceptionCards(page)).toHaveCount(count)
    // The day word follows the clock and the business run time (seed 02:00; the gate DB has 06:30): never a fixed time.
    await expect(page.getByText(/^(Tonight|Today|Tomorrow|\d{1,2} \w{3}) \d{2}:\d{2} · nightly$|No run: /)).toBeVisible()
    expect(seen).toEqual([])
  })

  test('a card: its name opens its exception address; a fix that books asks once naming the € (or waits for the quote) and Cancel sends nothing', async ({ page }) => {
    const seen = writes(page)
    await openToday(page)
    test.skip(await exceptionCards(page).count() === 0, 'no PENDING exception card in this database (seed-fba.mts seeds 14)')
    const first = exceptionCards(page).first()
    const id = await first.getAttribute('data-fba-exception')
    await expect(first.getByRole('link').first()).toHaveAttribute('href', new RegExp(`exception=${id}$`))
    const book = exceptionCards(page).getByRole('button', { name: /book €|^Book now|Approve once/ })
    if (await book.count()) {
      const b = book.first()
      if ((await b.getAttribute('aria-disabled')) === 'true') {
        // Amazon has not quoted the send yet: held with why, never a dialog.
        await expect(b).toHaveAttribute('aria-description', /Get the carrier quote|Owner|Decided/)
      } else {
        await b.click()
        const dialog = page.getByRole('dialog', { name: /^Book .*\?$/ })
        await expect(dialog).toBeVisible()
        await expect(dialog.getByText(/Booking a partnered carrier spends money/)).toBeVisible()
        await dialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(dialog).toBeHidden()
      }
    }
    expect(seen).toEqual([])
  })

  test('last night: the four tiles; a booked send shows its void deadline and Void now asks once naming the €; the night opens in the run log', async ({ page }) => {
    const seen = writes(page)
    await openToday(page)
    const night = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Ran by itself last night' }) })
    await expect(night.getByText('Sends booked')).toBeVisible()
    await expect(night.getByText('Void windows open')).toBeVisible()
    const rows = night.locator('[data-fba-void]')
    if (await rows.count()) {
      await expect(rows.first().getByText(/void free until|no void deadline/)).toBeVisible()
      await rows.first().getByRole('button', { name: /Void now/ }).click()
      const dialog = page.getByRole('dialog', { name: /^Void this / })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText(/Amazon refunds the/)).toBeVisible()
      await dialog.getByRole('button', { name: 'Keep the booking' }).click()
      await expect(dialog).toBeHidden()
    }
    await expect(night.getByRole('link', { name: /^Night of .* in the run log$/ })).toHaveAttribute('href', /view=runs&day=\d{4}-\d{2}-\d{2}/)
    expect(seen).toEqual([])
  })

  test('emergency stop: the header button (or ".") asks once — what stops, what keeps going, who may start again; Cancel sends nothing', async ({ page }) => {
    const seen = writes(page)
    await openToday(page)
    const stop = page.getByRole('button', { name: 'Emergency stop' })
    if ((await stop.getAttribute('aria-disabled')) === 'true') {
      // Already stopped: the Today banner says who pressed it; Start again is the Owner's.
      await expect(page.getByText(/^Emergency stop is on/)).toBeVisible()
      await expect(page.getByRole('button', { name: /Start again/ })).toBeVisible()
    } else {
      for (const open of [() => stop.click(), () => page.keyboard.press('.')]) {
        await open()
        const dialog = page.getByRole('dialog', { name: 'Emergency stop · every FBA automation' })
        await expect(dialog).toBeVisible()
        await expect(dialog.getByText('Stops at once')).toBeVisible()
        await expect(dialog.getByText('Keeps going')).toBeVisible()
        await expect(dialog.getByText('Anyone may stop. Only the Owner can start again.')).toBeVisible()
        await expect(dialog.getByRole('button', { name: /Stop now/ })).toBeVisible()
        await dialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(dialog).toBeHidden()
      }
    }
    expect(seen).toEqual([])
  })

  test('keys: 2 opens Shipments, 1 comes back to Today (the address leaves Today out)', async ({ page }) => {
    await openToday(page)
    await page.keyboard.press('2')
    await expect.poll(() => param(page, 'view')).toBe('shipments')
    await page.keyboard.press('1')
    await expect.poll(() => param(page, 'view')).toBeNull()
    await expect(page.locator('[data-fba-today]')).toBeVisible()
  })

  test('the level menu: Off · Watch · Propose · Auto within limits, each held with why where it may not be picked', async ({ page }) => {
    const seen = writes(page)
    await openToday(page)
    await page.getByRole('button', { name: /^Automation: / }).click()
    for (const name of [/Off/, /Watch/, /Propose/, /Auto within limits/]) await expect(page.getByRole('menuitem', { name }).first()).toBeVisible()
    await page.keyboard.press('Escape')
    expect(seen).toEqual([])
  })

  for (const mode of ['light', 'dark'] as const) {
    test(`1440 ${mode}: follows the theme, nothing scrolls sideways`, async ({ page }) => {
      await theme(page, mode)
      await openToday(page)
      await expectTheme(page, mode)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    })
  }
})

test.describe('FBA home, Today on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  for (const mode of ['light', 'dark'] as const) {
    test(`390 ${mode}: the phone line, one column, 44 px fixes, stop + and ⋯ in the header, nothing scrolls sideways`, async ({ page }) => {
      await theme(page, mode)
      await openToday(page)
      await expectTheme(page, mode)
      await expect(page.getByText(/^\d+ needs? you/)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      for (const name of ['Emergency stop', 'New draft', 'More']) {
        const b = await page.getByRole('button', { name, exact: true }).boundingBox()
        expect(Math.min(b?.width ?? 0, b?.height ?? 0)).toBeGreaterThanOrEqual(44)
      }
      const fix = exceptionCards(page).first().getByRole('button').first()
      if (await fix.count()) expect((await fix.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    })
  }
})

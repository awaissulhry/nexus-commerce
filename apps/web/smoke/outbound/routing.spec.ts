/**
 * Outbound v2 — Warehouse routing: the Rules view (ov2/routing-rules; boards O32WarehouseRouting, O32cRoutingTest) and the
 * Log tab (ov2/routing-log; board O32bRoutingLog). Real clicks on the local stack; every test opens the page by its address.
 * The seed saves no routing decision, so the Log tests that need rows answer the log read with three of their own
 * (`page.route`); one test reads the real log. The seed has no routing rule; the tests add their own (names start with "E2E routing.spec ·") and delete
 * them by the screen's own Delete… before and after, so a failed run leaves nothing behind for the next.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/routing.spec.ts
 */
import type { Locator, Page } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/routing')
/** Unique to this spec: the sweep deletes only rules whose name starts with it. */
const PREFIX = 'E2E routing.spec ·'
const NAME = `${PREFIX} Germany → IT-MAIN`

async function open(page: Page) {
  const response = await page.goto(PAGE)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Warehouse routing' }).first()).toBeVisible()
  // The list has answered: the toolbar counts the rules, or the empty state says there are none.
  await expect(page.getByText(/top to bottom, the first match wins/)).toBeVisible()
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const row = (page: Page, name: string): Locator => page.getByRole('row').filter({ hasText: name })
const editor = (page: Page) => page.getByRole('dialog', { name: /routing rule$/ })

/** Deletes every rule this spec made, by the row menu's Delete… (real clicks). */
async function sweep(page: Page) {
  for (;;) {
    const left = page.getByRole('row').filter({ has: page.getByRole('button', { name: new RegExp(`^${escape(PREFIX)}`) }) })
    if ((await left.count()) === 0) return
    const name = (await left.first().getByRole('button', { name: new RegExp(`^${escape(PREFIX)}`) }).textContent())!.trim()
    await page.getByRole('button', { name: `More for ${name}` }).first().click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    const ask = page.getByRole('dialog', { name: `Delete “${name}”?` })
    await ask.getByRole('button', { name: 'Delete rule' }).click()
    await expect(page.getByText(`“${name}” deleted`)).toBeVisible()
    await expect(row(page, name)).toHaveCount(0)
  }
}

async function addRule(page: Page, fields: { name: string; priority: string; to?: string; channel?: string; note?: string }) {
  await page.getByRole('button', { name: 'New rule' }).first().click()
  const dialog = editor(page)
  await expect(dialog).toHaveAccessibleName('New routing rule')
  await dialog.getByLabel('Name').fill(fields.name)
  await dialog.getByLabel('Priority').fill(fields.priority)
  if (fields.channel) await dialog.getByLabel('Channel').selectOption({ label: fields.channel })
  if (fields.to) await dialog.getByLabel('Ships to').fill(fields.to)
  if (fields.note) await dialog.getByLabel('Note').fill(fields.note)
  await dialog.getByRole('button', { name: 'Save rule' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Routing rule added')).toBeVisible()
  await expect(row(page, fields.name)).toHaveCount(1)
}

test.describe('Warehouse routing @outbound', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async ({ page }) => {
    await open(page)
    await sweep(page)
  })

  test.afterEach(async ({ page }) => {
    await open(page)
    await sweep(page)
  })

  test('New rule: a name is asked for, then the rule is added with its tags, warehouse and switch, as drawn', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Test routing' })).toBeVisible()
    await expect(page.getByText('Amazon FBA and MCF orders are never routed: Amazon ships them.')).toBeVisible()

    await page.getByRole('button', { name: 'New rule' }).first().click()
    const dialog = editor(page)
    await expect(dialog).toHaveAccessibleName('New routing rule')
    await expect(dialog.getByText('Empty fields match every order')).toBeVisible()
    await expect(dialog.getByLabel('Ships from')).toHaveValue(/.+/)
    await dialog.getByRole('button', { name: 'Save rule' }).click()
    await expect(dialog.getByText('Give the rule a name')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()

    await addRule(page, { name: NAME, priority: '1', to: 'de', note: 'E2E note' })
    const r = row(page, NAME)
    await expect(r.getByText('→ DE')).toBeVisible()
    await expect(r.getByText('E2E note')).toBeVisible()
    await expect(r.getByText('IT-MAIN').first()).toBeVisible()
    await expect(page.getByRole('switch', { name: `${NAME} on` })).toHaveAttribute('aria-checked', 'true')
  })

  test('Edit by the name, Esc gives the focus back; Save says it counts for the next orders', async ({ page }) => {
    await addRule(page, { name: NAME, priority: '1', to: 'DE' })
    const edit = row(page, NAME).getByRole('button', { name: 'Edit', exact: true })
    await edit.click()
    await expect(editor(page)).toHaveAccessibleName('Edit routing rule')
    await page.keyboard.press('Escape')
    await expect(editor(page)).toBeHidden()
    await expect(edit).toBeFocused()

    await row(page, NAME).getByRole('button', { name: NAME, exact: true }).click()
    const dialog = editor(page)
    await expect(dialog.getByLabel('Ships to')).toHaveValue('DE')
    await dialog.getByLabel('Channel').selectOption({ label: 'eBay' })
    await dialog.getByRole('button', { name: 'Save rule' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Routing rule saved')).toBeVisible()
    await expect(row(page, NAME).getByText('eBay')).toBeVisible()
  })

  test('the switch pauses a rule by click and switches it on again by Space on the focused row', async ({ page }) => {
    await addRule(page, { name: NAME, priority: '1', to: 'DE' })
    const sw = page.getByRole('switch', { name: `${NAME} on` })
    await sw.click()
    await expect(page.getByText(`“${NAME}” paused`)).toBeVisible()
    await expect(sw).toHaveAttribute('aria-checked', 'false')

    // Keys: focus the row's Priority cell, Space switches it on again.
    await row(page, NAME).locator('[col-id="priority"]').click()
    await page.keyboard.press('Space')
    await expect(page.getByText(`“${NAME}” switched on`)).toBeVisible()
    await expect(sw).toHaveAttribute('aria-checked', 'true')
  })

  test('Test routing: a rule match names the rule; with no rule matching, the scores per warehouse', async ({ page }) => {
    await addRule(page, { name: NAME, priority: '1', to: 'DE' })
    await page.getByRole('button', { name: 'Test routing' }).click()
    const dialog = page.getByRole('dialog', { name: 'Test routing' })
    await expect(dialog.getByText('Fill in where an order comes from and run the test.')).toBeVisible()
    await dialog.getByLabel('Channel').selectOption({ label: 'Shopify' })
    await dialog.getByLabel('Ships to').fill('de')
    await dialog.getByRole('button', { name: 'Run the test' }).click()
    await expect(dialog.getByText(/^Ships from .*\(IT-MAIN\)$/)).toBeVisible()
    await expect(dialog.getByText('Rule match', { exact: true })).toBeVisible()
    await expect(dialog.getByText(NAME)).toBeVisible()

    await dialog.getByLabel('Ships to').fill('FR')
    // A changed input clears the last answer until the test runs again.
    await expect(dialog.getByText('Rule match', { exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Run the test' }).click()
    await expect(dialog.getByText('Scored', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Scored No rule matched')).toBeVisible()
    // The seed's one warehouse, IT-MAIN (Italy, the default): not in France (0), the default (+1), total 1 — it ships.
    await expect(dialog.getByText(/^Ships from .*\(IT-MAIN\)$/)).toBeVisible()
    // Board O32cRoutingTest: the scores in the DS grid.
    const table = dialog.getByRole('region', { name: 'Scores per warehouse' })
    await expect(table.getByRole('columnheader')).toHaveText(['Warehouse', 'Same country', 'Default warehouse', 'Total'])
    const main = table.getByRole('row').filter({ hasText: 'IT-MAIN' })
    await expect(main).toHaveCount(1)
    await expect(main.getByText('Ships from here')).toBeVisible()
    await expect(main.getByRole('gridcell')).toHaveText([/IT-MAIN/, '0', '1', '1'])
    await dialog.getByRole('button', { name: 'Done' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('button', { name: 'Test routing' })).toBeFocused()
  })

  test('Delete… asks first: Keep it changes nothing, Delete rule removes the row', async ({ page }) => {
    await addRule(page, { name: NAME, priority: '1', to: 'DE' })
    await page.getByRole('button', { name: `More for ${NAME}` }).click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    const ask = page.getByRole('dialog', { name: `Delete “${NAME}”?` })
    await expect(ask.getByText('This cannot be undone.')).toBeVisible()
    await ask.getByRole('button', { name: 'Keep it' }).click()
    await expect(ask).toBeHidden()
    await expect(row(page, NAME)).toHaveCount(1)

    await page.getByRole('button', { name: `More for ${NAME}` }).click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    await page.getByRole('dialog', { name: `Delete “${NAME}”?` }).getByRole('button', { name: 'Delete rule' }).click()
    await expect(page.getByText(`“${NAME}” deleted`)).toBeVisible()
    await expect(row(page, NAME)).toHaveCount(0)
    // The focus never falls to the page: the next or previous row's cell, or New rule when no rule is left.
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null)).toBe(true)
  })

  test('old saved state: a rule made elsewhere before the page opens is listed, edited and deleted by clicks', async ({ page }) => {
    // The API's base as the page reaches it (its own list read), then a rule made through it from inside the page's session,
    // as another screen would make it.
    const read = page.waitForResponse((r) => r.request().method() === 'GET' && /\/api\/fulfillment\/routing-rules$/.test(new URL(r.url()).pathname))
    await page.goto(PAGE)
    const url = (await read).url()
    const origin = url.slice(0, url.indexOf('/api/'))
    const list = await read.then((r) => r.json()) as { warehouses: { id: string; isDefault: boolean }[] }
    const wh = list.warehouses.find((w) => w.isDefault) ?? list.warehouses[0]!
    const OLD = `${PREFIX} saved before`
    const status = await page.evaluate(async ({ url, body }) => (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status,
      { url: `${origin}/api/fulfillment/routing-rules`, body: { name: OLD, priority: 2, channel: 'EBAY', marketplace: null, shippingCountry: 'FR', warehouseId: wh.id, isActive: false, notes: null } })
    expect(status).toBe(201)

    await open(page)
    const r = row(page, OLD)
    await expect(r).toHaveCount(1)
    await expect(r.getByText('eBay')).toBeVisible()
    await expect(r.getByText('→ FR')).toBeVisible()
    await expect(page.getByRole('switch', { name: `${OLD} on` })).toHaveAttribute('aria-checked', 'false')
    await r.getByRole('button', { name: 'Edit', exact: true }).click()
    const dialog = editor(page)
    await expect(dialog.getByLabel('Priority')).toHaveValue('2')
    await expect(dialog.getByLabel('Channel')).toHaveValue('EBAY')
    await dialog.getByLabel('Note').fill('Typed then saved')
    await dialog.getByRole('button', { name: 'Save rule' }).click()
    await expect(page.getByText('Routing rule saved')).toBeVisible()
    await expect(row(page, OLD).getByText('Typed then saved')).toBeVisible()
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

test.describe('Warehouse routing on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('nothing scrolls the page sideways and no key hint is shown', async ({ page }) => {
    await open(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect(page.getByRole('button', { name: 'Show the keyboard shortcuts' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Test routing' }).click()
    const box = await page.getByRole('dialog', { name: 'Test routing' }).boundingBox()
    expect(box?.width).toBeLessThanOrEqual(PHONE.width)
  })
})

test.describe('Warehouse routing in dark @outbound', () => {
  test('the Test routing modal follows the dark theme', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await page.getByRole('button', { name: 'Test routing' }).click()
    const dialog = page.getByRole('dialog', { name: 'Test routing' })
    await expect(dialog).toBeVisible()
    const bg = await dialog.evaluate((e) => getComputedStyle(e).backgroundColor)
    const [r, g, b] = (bg.match(/\d+/g) ?? []).map(Number)
    expect((r! + g! + b!) / 3).toBeLessThan(100)
  })
})

// ── Log (board O32bRoutingLog) ─────────────────────────────────────────────────────────────────────────────────────────

/** The API's shape (routing-log-read.service.ts): an order has no address, only its ship-to country; `warehouses` names
 * every warehouse a decision mentions. Rule e2e_d1's rule is deleted (its id shows). */
const LOG = {
  decisions: [
    {
      id: 'e2e_d1', orderId: 'ov2_order_1', warehouseId: 'e2e_wh_main', method: 'rule', ruleId: 'rr_e2e_gone_a1b2c3d4', ruleName: null, scoreSummary: null,
      createdAt: '2026-12-09T06:04:00.000Z', warehouseCode: 'E2E-MAIN', warehouseName: 'E2E main warehouse',
      order: { channel: 'EBAY', marketplace: 'IT', channelOrderId: 'E2E-LOG-1', customerName: 'Carla Esposito', shipsTo: 'IT' },
    },
    {
      id: 'e2e_d2', orderId: 'ov2_order_1', warehouseId: 'e2e_wh_main', method: 'scored', ruleId: null, ruleName: null,
      scoreSummary: { e2e_wh_nord: { proximityScore: 0, stockScore: 0, total: 0 }, e2e_wh_main: { proximityScore: 0, stockScore: 1, total: 1 } },
      createdAt: '2026-12-09T06:03:00.000Z', warehouseCode: 'E2E-MAIN', warehouseName: 'E2E main warehouse',
      order: { channel: 'SHOPIFY', marketplace: null, channelOrderId: 'E2E-LOG-2', customerName: 'Jean Dupont', shipsTo: 'FR' },
    },
    {
      id: 'e2e_d3', orderId: 'ov2_order_1', warehouseId: 'e2e_wh_main', method: 'fallback', ruleId: null, ruleName: null, scoreSummary: null,
      createdAt: '2026-12-09T06:02:00.000Z', warehouseCode: 'E2E-MAIN', warehouseName: 'E2E main warehouse',
      order: { channel: 'AMAZON', marketplace: 'DE', channelOrderId: 'E2E-LOG-3', customerName: 'Hans Müller', shipsTo: 'DE' },
    },
  ],
  warehouses: [
    { id: 'e2e_wh_main', code: 'E2E-MAIN', name: 'E2E main warehouse' },
    { id: 'e2e_wh_nord', code: 'E2E-NORD', name: 'E2E north warehouse' },
  ],
}

async function openLog(page: Page, mock = true) {
  if (mock) await page.route(/\/api\/orders\/routing-log/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LOG) }))
  const response = await page.goto(`${PAGE}?tab=log`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('tab', { name: /^Log/ })).toHaveAttribute('aria-selected', 'true')
}

test.describe('Warehouse routing · Log @outbound', () => {
  test('the flow counts and filters, the Method chip filters, Clear; the other filters are held; the score bar', async ({ page }) => {
    await openLog(page)
    await expect(page.getByText('3 decisions', { exact: true })).toBeVisible()
    await expect(page.getByRole('tab', { name: /^Log/ })).toContainText('3')
    // A deleted rule shows its id; a scored decision names no rule.
    await expect(row(page, 'E2E-LOG-1')).toContainText('Rule …a1b2c3d4 (deleted)')
    await expect(row(page, 'E2E-LOG-1')).toContainText('eBay IT · Carla Esposito')
    await expect(row(page, 'E2E-LOG-2')).toContainText('No rule; best score')
    // Names from the log's own list: the chosen warehouse, and the score as country + default parts (no id tails).
    await expect(row(page, 'E2E-LOG-1')).toContainText('E2E-MAIN · E2E main warehouse')
    await expect(row(page, 'E2E-LOG-2')).toContainText('1 = 0 country + 1 default · E2E-NORD 0')
    await expect(row(page, 'E2E-LOG-2')).toContainText('FR')
    // Board O32bRoutingLog: the header keeps Test routing and New rule on the Log tab.
    await expect(page.getByRole('button', { name: 'New rule' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Test routing' })).toBeVisible()

    // Visual pass (O32 / O32b): "How a warehouse is chosen", counted over the 3 read; a step filters the Log.
    const flow = page.getByRole('region', { name: 'How a warehouse is chosen' })
    await expect(flow).toContainText('in the last 3 decisions (the log keeps 50)')
    await expect(flow).toContainText('not logged yet')
    await flow.getByRole('button', { name: /^Score:/ }).click()
    await expect(page.getByText('1 of the last 3 decisions')).toBeVisible()
    await expect(page).toHaveURL(/[?&]method=scored/)
    await page.reload()
    await expect(page.getByText('1 of the last 3 decisions')).toBeVisible()
    await expect(row(page, 'E2E-LOG-2')).toHaveCount(1)
    await expect(row(page, 'E2E-LOG-1')).toHaveCount(0)
    await page.getByRole('region', { name: 'How a warehouse is chosen' }).getByRole('button', { name: /^Score:/ }).click()
    await expect(page.getByText('3 decisions', { exact: true })).toBeVisible()

    const chips = page.getByRole('group', { name: 'Filters' })
    await chips.getByRole('button', { name: /^Method/ }).click()
    await page.getByRole('option', { name: /^Fallback/ }).click()
    await expect(page).toHaveURL(/[?&]method=fallback/)
    await expect(page.getByText('1 of the last 3 decisions')).toBeVisible()
    await expect(row(page, 'E2E-LOG-3')).toHaveCount(1)
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(page.getByText('3 decisions', { exact: true })).toBeVisible()

    const more = page.getByRole('button', { name: /^Date, channel, warehouse/ })
    await expect(more).toHaveAttribute('aria-disabled', 'true')
    await expect(more).toHaveAttribute('aria-description', 'Coming later: the log read filters by method only.')

    // New rule from the Log tab opens the editor over the Rules tab (where the rule is added and its notice shows).
    await page.getByRole('button', { name: 'New rule' }).click()
    await expect(editor(page)).toHaveAccessibleName('New routing rule')
    await expect(page.getByRole('tab', { name: /^Rules/ })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Escape')
  })

  test('1 and 2 pick a tab; the tab is in the address', async ({ page }) => {
    await openLog(page)
    await page.getByText('3 decisions', { exact: true }).click()
    await page.keyboard.press('1')
    await expect(page).not.toHaveURL(/tab=log/)
    await expect(page.getByRole('tab', { name: /^Rules/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText(/top to bottom, the first match wins/)).toBeVisible()
    await page.keyboard.press('2')
    await expect(page).toHaveURL(/[?&]tab=log/)
    await page.getByRole('tab', { name: /^Rules/ }).click()
    await expect(page).not.toHaveURL(/tab=log/)
  })

  test('the order number opens the order page (O99 O35 ← O32b); Enter opens the popup here, Esc closes it, the Log tab stays', async ({ page }) => {
    await openLog(page)
    await row(page, 'E2E-LOG-2').getByRole('link', { name: 'E2E-LOG-2' }).click()
    await expect(page).toHaveURL(/\/orders\/ov2_order_1$/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/[?&]tab=log/)
    await row(page, 'E2E-LOG-2').locator('[col-id="at"]').click()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]order=ov2_order_1/)
    await expect(page).toHaveURL(/[?&]tab=log/)
    await expect(page.getByRole('dialog').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/order=/)
    await expect(page).toHaveURL(/[?&]tab=log/)
  })

  test('the old pages move here: Routing rules → Rules, Routing log → Log', async ({ page }) => {
    await page.goto(PAGE.replace('/fulfillment/outbound/routing', '/fulfillment/routing-rules'))
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/routing$/)
    await page.goto(PAGE.replace('/fulfillment/outbound/routing', '/fulfillment/routing-log'))
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/routing\?tab=log$/)
    await expect(page.getByRole('tab', { name: /^Log/ })).toHaveAttribute('aria-selected', 'true')
  })

  test('the real log answers in its shape: no address, only the ship-to country; warehouses named', async ({ page }) => {
    const answer = page.waitForResponse((r) => /\/api\/orders\/routing-log/.test(r.url()) && r.request().method() === 'GET')
    await openLog(page, false)
    const body = await (await answer).json() as { decisions: { order: Record<string, unknown> | null }[]; warehouses: unknown }
    expect(Array.isArray(body.decisions)).toBe(true)
    expect(Array.isArray(body.warehouses)).toBe(true)
    for (const d of body.decisions) if (d.order) expect(Object.keys(d.order).sort()).toEqual(['channel', 'channelOrderId', 'customerName', 'marketplace', 'shipsTo'])
    await expect(page.getByText(/^(No decisions logged|\d+ decisions?|\d+ of the last \d+ decisions?)$/)).toBeVisible()
  })
})

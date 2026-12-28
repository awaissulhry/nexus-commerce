/**
 * Outbound v2 — Shipping rules (ov2/rules-list, ov2/rules-editor-test; boards O30ShippingRules, O30bRuleEditor,
 * O30cRuleTest). Real clicks on the local stack.
 *
 * The Outbound seed has no shipping rules: every test lays down the board's seven (RULES0) itself, straight into the
 * local nexus_ov2_test (the harness's admin URL: loopback + a "test" name, or refused), after deleting the business's
 * rules there. `afterAll` deletes them again. The test runs on a seeded order we ship ourselves (#4471, Shopify, €528.80,
 * a white helmet). Looks: 1440 and 390, light and dark (~/nexus-archive/outbound-v2/rules-list/ for the list,
 * ~/nexus-archive/outbound-v2/rules-editor-test/ for the editor and the test).
 *
 *   OUTBOUND_BASE_URL=http://localhost:3201 npx playwright test -c smoke/outbound.config.ts smoke/outbound/shipping-rules.spec.ts
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import type { Locator, Page } from '@playwright/test'
import { adminDatabaseUrl, WORKSPACE } from './_fixtures/env'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/rules')
const LOOKS = join(homedir(), 'nexus-archive', 'outbound-v2', 'rules-list')
const LOOKS_EDITOR = join(homedir(), 'nexus-archive', 'outbound-v2', 'rules-editor-test')
const NO_ADJUST = 'You need the Adjust inventory permission to change the shipping rules.'
const HELMETS = ['XAVIA-HLM-WHT-S', 'XAVIA-HLM-WHT-M', 'XAVIA-HLM-WHT-L', 'XAVIA-HLM-BLK-M']
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000)
// The board's seven rules (O30 RULES0), first match first.
const RULES = [
  { id: 'r1', name: 'Orders over €500', description: 'A person checks big orders before a label is bought', on: true, fired: 14, last: hoursAgo(20), c: { orderTotalCentsMin: 50000 }, a: { holdForReview: true } },
  { id: 'r2', name: 'Outside the EU', description: 'Customs paperwork: we print these labels ourselves', on: true, fired: 9, last: hoursAgo(42), c: { destinationCountry: ['GB', 'US', 'CH', 'NO'] }, a: { preferCarrierCode: 'MANUAL' } },
  { id: 'r3', name: 'Small parcels IT', description: 'Cheapest small-parcel service inside Italy', on: true, fired: 86, last: hoursAgo(1), c: { destinationCountry: ['IT'], orderTotalCentsMax: 10000 }, a: { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'GLS Business Parcel 0-2 kg' } },
  { id: 'r4', name: 'Amazon Prime → Buy Shipping', description: 'Keeps the Prime delivery promise', on: true, fired: 57, last: hoursAgo(2), c: { channel: ['AMAZON'], isPrime: true }, a: { preferCarrierCode: 'AMAZON_BUY_SHIPPING' } },
  { id: 'r5', name: 'Helmets insured', description: 'Carbon helmets go insured and signed for', on: true, fired: 22, last: hoursAgo(30), c: { skuMatch: { mode: 'any', skus: HELMETS } }, a: { requireSignature: true, requireInsurance: true, insuranceCents: 45000 } },
  { id: 'r6', name: 'Three items or more', description: 'Bigger box and a fragile label', on: true, fired: 4, last: hoursAgo(120), c: { itemCountMin: 3 }, a: { packagingId: 'Double-wall box 40 × 30 × 20', addLabel: 'Fragile' } },
  { id: 'r7', name: 'Heavy parcels (over 2 kg)', description: 'BRT up to 3 kg', on: false, fired: 0, last: null, c: { weightGramsMin: 2000 }, a: { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'BRT Express 0-3 kg' } },
] as const

async function db<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminDatabaseUrl() })
  await client.connect()
  try { return await work(client) } finally { await client.end() }
}
const clear = () => db((c) => c.query(`DELETE FROM "ShippingRule" WHERE "workspaceId" = $1`, [WORKSPACE]))
async function seedRules() {
  await db(async (c) => {
    await c.query('BEGIN')
    await c.query(`DELETE FROM "ShippingRule" WHERE "workspaceId" = $1`, [WORKSPACE])
    for (const [i, r] of RULES.entries()) {
      // createdAt one second apart: two rules with one priority (a reorder saved in part) keep one order in every read.
      await c.query(`INSERT INTO "ShippingRule" ("workspaceId", id, name, description, priority, "isActive", conditions, actions, "triggerCount", "lastFiredAt", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + make_interval(secs => $11), now())`,
      [WORKSPACE, `ov2_rule_${r.id}`, r.name, r.description, (i + 1) * 10, r.on, JSON.stringify(r.c), JSON.stringify(r.a), r.fired, r.last, i - 10])
    }
    await c.query('COMMIT')
  })
}
/** One rule's stored JSON, by name. */
const one = (name: string) => db(async (c) => (await c.query(`SELECT id, name, description, priority, "isActive", conditions, actions FROM "ShippingRule" WHERE "workspaceId" = $1 AND name = $2`, [WORKSPACE, name])).rows[0] as
  { id: string; name: string; description: string | null; priority: number; isActive: boolean; conditions: Record<string, unknown>; actions: Record<string, unknown> } | undefined)
const stored = () => db(async (c) => (await c.query(`SELECT id, name, priority, "isActive" FROM "ShippingRule" WHERE "workspaceId" = $1 ORDER BY priority, "createdAt"`, [WORKSPACE])).rows as { id: string; name: string; priority: number; isActive: boolean }[])

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Shipping rules' }).first()).toBeVisible()
}
/** The grid row of a rule, by the name on its link. */
const row = (page: Page, name: string): Locator => page.getByRole('row').filter({ has: page.getByRole('button', { name, exact: true }) })
const rowNames = async (page: Page) => (await page.locator('[role="row"] [col-id="rule"] .nds-btn').allTextContents()).map((t) => t.trim())
const menu = async (page: Page, name: string, item: string) => {
  await page.getByRole('button', { name: `More for ${name}` }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

test.describe('Shipping rules @outbound', () => {
  test.beforeEach(seedRules)
  test.afterAll(clear)

  test('the list: first match wins, chips in the board words, paused hidden until asked, search', async ({ page }) => {
    await open(page)
    // Visual pass (O30): the count moved to the waterfall's line.
    await expect(page.getByText(/7 rules, 6 on · checked top to bottom/)).toBeVisible()
    expect(await rowNames(page)).toEqual(RULES.filter((r) => r.on).map((r) => r.name))
    await expect(row(page, 'Small parcels IT')).toContainText('Ships to IT')
    await expect(row(page, 'Small parcels IT')).toContainText('Total ≤ €100')
    await expect(row(page, 'Small parcels IT')).toContainText('GLS Business Parcel 0-2 kg')
    await expect(row(page, 'Small parcels IT').locator('[col-id="matched"]')).toContainText('86')
    await expect(row(page, 'Small parcels IT')).toContainText(/last Today \d\d:\d\d/)
    await expect(row(page, 'Helmets insured')).toContainText('Any of 4 SKUs')
    await expect(row(page, 'Helmets insured')).toContainText('Insure €450')
    await expect(row(page, 'Helmets insured')).toContainText('Saved, not in use')
    await expect(row(page, 'Orders over €500')).not.toContainText('Saved, not in use')
    // Weight is checked since #3162: no "not checked yet" and no warning banner.
    await expect(page.getByText('Two things rules do not do yet')).toHaveCount(0)

    const paused = page.getByRole('button', { name: /^Show paused/ })
    await expect(paused).toHaveAttribute('aria-pressed', 'false')
    await paused.click()
    await expect(paused).toHaveAttribute('aria-pressed', 'true')
    await expect(row(page, 'Heavy parcels (over 2 kg)')).toContainText('Weight ≥ 2000 g')
    await expect(row(page, 'Heavy parcels (over 2 kg)').locator('[col-id="matched"]')).toContainText('never')
    await expect(row(page, 'Heavy parcels (over 2 kg)').getByRole('switch')).toHaveAttribute('aria-checked', 'false')

    await page.getByRole('searchbox', { name: 'Search rule names' }).fill('helmet')
    expect(await rowNames(page)).toEqual(['Helmets insured'])
    await page.getByRole('searchbox', { name: 'Search rule names' }).fill('zzz')
    await expect(page.getByText('No rule matches the search')).toBeVisible()
  })

  test('the switch pauses a rule and says so; the database holds it', async ({ page }) => {
    await open(page)
    await row(page, 'Helmets insured').getByRole('switch', { name: 'Helmets insured on' }).click()
    await expect(page.getByText('“Helmets insured” paused')).toBeVisible()
    await expect(page.getByText(/7 rules, 5 on · checked top to bottom/)).toBeVisible()
    expect((await stored()).find((r) => r.name === 'Helmets insured')?.isActive).toBe(false)
  })

  test('Move up from the menu and Alt+↓ by key save priorities 10, 20, 30 …', async ({ page }) => {
    await open(page)
    await menu(page, 'Small parcels IT', 'Move up')
    await expect(page.getByText('“Small parcels IT” moved up')).toBeVisible()
    expect((await stored()).map((r) => [r.name, r.priority]).slice(0, 3)).toEqual([['Orders over €500', 10], ['Small parcels IT', 20], ['Outside the EU', 30]])
    // The first rule's Move up says why it cannot.
    await page.getByRole('button', { name: 'More for Orders over €500' }).click()
    await expect(page.getByRole('menuitem', { name: /Move up/ })).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByRole('menuitem', { name: /Move up/ })).toContainText('Already the first rule')
    await page.keyboard.press('Escape')

    await row(page, 'Orders over €500').locator('[col-id="matched"]').click()
    await page.keyboard.press('Alt+ArrowDown')
    await expect(page.getByText('“Orders over €500” moved down')).toBeVisible()
    await expect.poll(async () => (await stored()).slice(0, 2).map((r) => r.name)).toEqual(['Small parcels IT', 'Orders over €500'])
    expect(await rowNames(page).then((n) => n.slice(0, 2))).toEqual(['Small parcels IT', 'Orders over €500'])
  })

  test('Duplicate makes a paused copy right under the original', async ({ page }) => {
    await open(page)
    await menu(page, 'Outside the EU', 'Duplicate (starts paused)')
    await expect(page.getByText('Copied as “Outside the EU (copy)”')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Show paused/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(row(page, 'Outside the EU (copy)').getByRole('switch')).toHaveAttribute('aria-checked', 'false')
    const rules = await stored()
    expect(rules.map((r) => r.name).slice(1, 3)).toEqual(['Outside the EU', 'Outside the EU (copy)'])
    expect(rules.map((r) => r.priority)).toEqual([10, 20, 30, 40, 50, 60, 70, 80])
    expect(rules[2]!.isActive).toBe(false)
  })

  test('Delete asks first: Keep it changes nothing, Delete rule deletes', async ({ page }) => {
    await open(page)
    await menu(page, 'Outside the EU', 'Delete…')
    const dialog = page.getByRole('dialog', { name: 'Delete “Outside the EU”?' })
    await expect(dialog).toContainText('It matched 9 times. This cannot be undone.')
    await dialog.getByRole('button', { name: 'Keep it' }).click()
    await expect(dialog).toBeHidden()
    expect((await stored()).length).toBe(7)
    await menu(page, 'Outside the EU', 'Delete…')
    await page.getByRole('dialog').getByRole('button', { name: 'Delete rule' }).click()
    await expect(page.getByText('“Outside the EU” deleted')).toBeVisible()
    // The focus lands on the next rule's name (the deleted row's menu is gone).
    await expect(row(page, 'Small parcels IT').getByRole('button', { name: 'Small parcels IT', exact: true })).toBeFocused()
    await expect(row(page, 'Outside the EU')).toHaveCount(0)
    expect((await stored()).map((r) => r.name)).not.toContain('Outside the EU')
  })

  test('a reorder refused part way says how much was saved and shows the order Nexus has', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 500/)
    await open(page)
    let patches = 0
    await page.route('**/api/fulfillment/shipping-rules/*', async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue()
      patches += 1
      if (patches === 2) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Invalid `prisma.shippingRule.update()` invocation: boom' }) })
      return route.continue()
    })
    await menu(page, 'Small parcels IT', 'Move up')
    await expect(page.getByText('Part of the new order was saved (1 of 2)')).toBeVisible()
    await expect(page.getByText('The server answered 500. The list shows the order Nexus has now.')).toBeVisible()
    await expect(page.getByText(/prisma|invocation/i)).toHaveCount(0)
    const server = (await stored()).filter((r) => r.isActive).map((r) => r.name)
    await expect.poll(() => rowNames(page)).toEqual(server)
  })

  test('Edit, New rule and Test open from the address; Esc closes and gives the focus back to the opener', async ({ page }) => {
    await open(page)
    const edit = row(page, 'Orders over €500').getByRole('button', { name: 'Edit' })
    await edit.click()
    await expect(page).toHaveURL(/[?&]rule=ov2_rule_r1/)
    const editor = page.getByRole('dialog', { name: 'Edit rule' })
    await expect(editor).toContainText('Changes count for the next shipments created')
    // The focus opens on Name, as in the routing-rule editor and Carriers › Add account.
    await expect(editor.getByLabel('Name')).toBeFocused()
    await expect(editor.getByLabel('Name')).toHaveValue('Orders over €500')
    await expect(editor.getByLabel('Order total from')).toHaveValue('500')
    await page.keyboard.press('Escape')
    await expect(editor).toBeHidden()
    await expect(page).not.toHaveURL(/[?&]rule=/)
    await expect(edit).toBeFocused()

    await row(page, 'Orders over €500').getByRole('button', { name: 'Orders over €500', exact: true }).click()
    await expect(page).toHaveURL(/[?&]rule=ov2_rule_r1/)
    await page.keyboard.press('Escape')

    const newRule = page.getByRole('button', { name: 'New rule' })
    await newRule.click()
    await expect(page).toHaveURL(/[?&]rule=new/)
    await expect(page.getByRole('dialog', { name: 'New rule' })).toContainText('Added at the bottom of the list')
    await page.keyboard.press('Escape')
    await expect(newRule).toBeFocused()

    const testRules = page.getByRole('button', { name: 'Test rules' })
    await testRules.click()
    await expect(page).toHaveURL(/[?&]test=1/)
    await expect(page.getByRole('dialog', { name: 'Test the rules with an order' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(testRules).toBeFocused()
    await menu(page, 'Helmets insured', 'Test with an order')
    await expect(page).toHaveURL(/[?&]test=1/)

    // A link to a rule the list does not hold says so.
    await open(page, '?rule=ov2_rule_gone')
    await expect(page.getByText('That rule is not in the list')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('New rule: the name is needed; a saved rule lands at the bottom with what the form says', async ({ page }) => {
    await open(page, '?rule=new')
    const editor = page.getByRole('dialog', { name: 'New rule' })
    await expect(editor.getByLabel('Name')).toBeFocused()
    await editor.getByRole('button', { name: 'Save rule' }).click()
    await expect(editor.getByText('Give the rule a name')).toBeVisible()
    await expect(editor.getByLabel('Name')).toBeFocused()
    expect((await stored()).length).toBe(7)

    await editor.getByLabel('Name').fill('Small parcels DE')
    await editor.getByRole('checkbox', { name: 'Amazon' }).check()
    await editor.getByLabel('Ships to (country)').fill('de, at')
    await editor.getByLabel('Weight up to').fill('1000')
    await editor.getByLabel('Hazmat').selectOption({ label: 'No hazmat' })
    // Service lists Sendcloud's services only once Sendcloud is the carrier (the live read; the local stack answers its
    // dry-run list).
    const service = editor.getByLabel('Service')
    await expect(service.locator('option')).toHaveText(['Keep the default'])
    await expect(editor.getByText(/^Services are listed for Sendcloud/)).toBeVisible()
    await editor.getByLabel('Carrier').selectOption({ label: 'Sendcloud' })
    await expect(service.locator('option', { hasText: 'GLS 0–3kg Business Parcel' })).toHaveCount(1)
    await expect(service.locator('option').first()).toHaveText('Keep the default')
    await service.selectOption({ label: 'GLS 0–3kg Business Parcel' })
    await editor.getByRole('checkbox', { name: 'Signature on delivery' }).check()
    await editor.getByRole('button', { name: 'Save rule' }).click()
    await expect(page.getByText('Rule added at the bottom')).toBeVisible()
    await expect(editor).toBeHidden()
    const rule = await one('Small parcels DE')
    expect(rule).toMatchObject({
      priority: 80, isActive: true, description: null,
      conditions: { channel: ['AMAZON'], destinationCountry: ['DE', 'AT'], weightGramsMax: 1000, hasHazmat: false },
      actions: { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'GLS 0–3kg Business Parcel', requireSignature: true },
    })
    expect(Object.keys(rule!.conditions).sort()).toEqual(['channel', 'destinationCountry', 'hasHazmat', 'weightGramsMax'])
    await page.getByRole('button', { name: /^Show paused/ }).click()
    expect((await rowNames(page)).at(-1)).toBe('Small parcels DE')
    await expect(row(page, 'Small parcels DE')).toContainText('Weight ≤ 1000 g')
  })

  test('Edit keeps what the form did not touch, keys it has no field for included', async ({ page }) => {
    // Keys the editor has no field for, and a marketplace in lower case: an edit elsewhere must not touch them.
    await db((c) => c.query(`UPDATE "ShippingRule" SET conditions = conditions || '{"orderTag":"VIP","marketplace":["it"]}', actions = actions || '{"labelFormat":"A6"}' WHERE id = 'ov2_rule_r5'`))
    await open(page)
    await row(page, 'Helmets insured').getByRole('button', { name: 'Edit' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit rule' })
    await expect(editor.getByLabel('Insured up to')).toHaveValue('450')
    await expect(editor.getByLabel('SKU list')).toHaveValue(HELMETS.join(', '))
    await editor.getByLabel('Insured up to').fill('500')
    await editor.getByLabel('Description').fill('Carbon helmets: insured to €500')
    await editor.getByRole('button', { name: 'Save rule' }).click()
    await expect(page.getByText('Rule saved')).toBeVisible()
    const rule = await one('Helmets insured')
    expect(rule!.description).toBe('Carbon helmets: insured to €500')
    expect(rule!.conditions).toEqual({ skuMatch: { mode: 'any', skus: HELMETS }, orderTag: 'VIP', marketplace: ['it'] })
    expect(rule!.actions).toEqual({ requireSignature: true, requireInsurance: true, insuranceCents: 50000, labelFormat: 'A6' })
    expect(rule!.priority).toBe(50)
    await expect(row(page, 'Helmets insured')).toContainText('Insure €500')
  })

  test('closing with changes asks first: Keep editing keeps them, Discard changes leaves the rule as it was', async ({ page }) => {
    await open(page)
    const edit = row(page, 'Outside the EU').getByRole('button', { name: 'Edit' })
    await edit.click()
    const editor = page.getByRole('dialog', { name: 'Edit rule' })
    await editor.getByLabel('Name').fill('Outside the EU and UK')
    await page.keyboard.press('Escape')
    const ask = page.getByRole('dialog', { name: 'Discard your changes?' })
    await expect(ask).toContainText('The rule keeps what it had when you opened it.')
    await ask.getByRole('button', { name: 'Keep editing' }).click()
    await expect(ask).toBeHidden()
    await expect(editor.getByLabel('Name')).toHaveValue('Outside the EU and UK')
    await editor.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('dialog', { name: 'Discard your changes?' }).getByRole('button', { name: 'Discard changes' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(edit).toBeFocused()
    expect((await one('Outside the EU'))?.name).toBe('Outside the EU')
  })

  test('a refused save keeps the form and says why: 400, 403, 404, no answer', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 40[034]|ERR_FAILED/)
    await open(page)
    let answer: 'bad' | 'forbidden' | 'gone' | 'none' = 'bad'
    await page.route('**/api/fulfillment/shipping-rules/ov2_rule_r3', async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue()
      if (answer === 'none') return route.abort('failed')
      const [status, error] = answer === 'bad' ? [400, 'name is required'] : answer === 'forbidden' ? [403, 'Forbidden'] : [404, 'This rule no longer exists.']
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error }) })
    })
    await row(page, 'Small parcels IT').getByRole('button', { name: 'Edit' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit rule' })
    await editor.getByLabel('Order total up to').fill('150')
    const save = editor.getByRole('button', { name: 'Save rule' })

    await save.click()
    await expect(editor.getByText('The rule was not saved')).toBeVisible()
    await expect(editor.getByText('name is required Your changes are still here.')).toBeVisible()
    await expect(editor.getByLabel('Order total up to')).toHaveValue('150')

    answer = 'forbidden'
    await save.click()
    await expect(editor.getByText(NO_ADJUST)).toBeVisible()

    answer = 'gone'
    await save.click()
    await expect(editor.getByText('This rule no longer exists')).toBeVisible()
    await expect(editor.getByText('Someone else deleted it, so nothing was saved. The list is read again.')).toBeVisible()

    answer = 'none'
    await save.click()
    await expect(editor.getByText('Nexus did not answer')).toBeVisible()
    await expect(editor.getByText('The change may have been saved. The list is read again: check the rule before you save again.')).toBeVisible()
    // None of them reached Nexus.
    expect((await one('Small parcels IT'))!.conditions).toEqual({ destinationCountry: ['IT'], orderTotalCentsMax: 10000 })
  })

  test('a number the field cannot read holds the save with words; "12,50" is read as 12.50', async ({ page }) => {
    await open(page)
    await row(page, 'Small parcels IT').getByRole('button', { name: 'Edit' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit rule' })
    await editor.getByLabel('Order total up to').fill('abc')
    await editor.getByRole('button', { name: 'Save rule' }).click()
    await expect(editor.getByText('Order total up to: write a number, for example 12.50')).toBeVisible()
    await expect(editor.getByLabel('Order total up to')).toBeFocused()
    expect((await one('Small parcels IT'))!.conditions).toEqual({ destinationCountry: ['IT'], orderTotalCentsMax: 10000 })
    await editor.getByLabel('Order total up to').fill('12,50')
    await editor.getByRole('button', { name: 'Save rule' }).click()
    await expect(page.getByText('Rule saved')).toBeVisible()
    expect((await one('Small parcels IT'))!.conditions).toEqual({ destinationCountry: ['IT'], orderTotalCentsMax: 1250 })
  })

  test('a new rule whose save gets no answer says it may have been added, and the list is read again', async ({ page, fences }) => {
    fences.allowConsoleError(/ERR_FAILED/)
    await open(page)
    await page.route('**/api/fulfillment/shipping-rules', (route) => (route.request().method() === 'POST' ? route.abort('failed') : route.continue()))
    let reads = 0
    page.on('request', (r) => { if (r.method() === 'GET' && /\/api\/fulfillment\/shipping-rules(\?|$)/.test(r.url())) reads += 1 })
    await page.getByRole('button', { name: 'New rule' }).click()
    const editor = page.getByRole('dialog', { name: 'New rule' })
    await editor.getByLabel('Name').fill('Lost answer')
    await editor.getByRole('button', { name: 'Save rule' }).click()
    await expect(editor.getByText('Nexus did not answer')).toBeVisible()
    await expect(editor.getByText('The rule may have been added. The list is read again: check it before you save again.')).toBeVisible()
    // One read just before the save, one after the lost answer.
    await expect.poll(() => reads).toBeGreaterThanOrEqual(2)
    await expect(editor.getByLabel('Name')).toHaveValue('Lost answer')
    expect(await one('Lost answer')).toBeUndefined()
  })

  test('?rule= when the rules did not load: the editor does not open and says why', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 500/)
    await page.route('**/api/fulfillment/shipping-rules', (route) => (route.request().method() === 'GET'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) })
      : route.continue()))
    await page.goto(`${PAGE}?rule=new`)
    await expect(page.getByText('The rules did not load, so the editor cannot open. Try again.')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).not.toHaveURL(/[?&]rule=/)
  })

  test('the test never shows a late answer for another order', async ({ page, fences }) => {
    fences.allowConsoleError(/ERR_ABORTED|ERR_FAILED/)
    let first = true
    await page.route('**/api/fulfillment/shipping-rules/simulate', async (route) => {
      if (!first) return route.continue()
      first = false
      await new Promise((r) => setTimeout(r, 2500))
      return route.continue().catch(() => undefined)
    })
    await open(page, '?test=1')
    const dialog = page.getByRole('dialog', { name: 'Test the rules with an order' })
    await dialog.getByLabel('Order').selectOption({ label: '#4471 · Shopify · €528.80' })
    await dialog.getByRole('button', { name: 'Run the test' }).click()
    // Another order while the first test is on its way.
    await dialog.getByLabel('Order').selectOption({ label: '402-8812345-1102231 · Amazon IT · €228.90' })
    await page.waitForTimeout(3500)
    await expect(dialog.getByText('“Orders over €500” wins')).toHaveCount(0)
    await expect(dialog.getByText('What the test used')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Run the test' }).click()
    await expect(dialog.getByText('What the test used')).toBeVisible()
    await expect(dialog.locator('dl')).toContainText('€228.90')
    await expect(dialog.locator('dl')).not.toContainText('€528.80')
  })

  test('Test the rules with an order: the winner, every rule top to bottom, what the test used', async ({ page }) => {
    await open(page, '?test=1')
    const dialog = page.getByRole('dialog', { name: 'Test the rules with an order' })
    await expect(dialog).toContainText('Pick an order and run the test. Nothing is saved and no shipment is made.')
    await dialog.getByLabel('Order').selectOption({ label: '#4471 · Shopify · €528.80' })
    await dialog.getByRole('button', { name: 'Run the test' }).click()
    await expect(dialog.getByText('“Orders over €500” wins')).toBeVisible()
    await expect(dialog).toContainText('Hold for review')
    await expect(dialog).toContainText('6 rules checked (paused rules are skipped)')
    const trace = dialog.locator('ul li')
    await expect(trace).toHaveCount(6)
    await expect(trace.nth(0)).toContainText('Wins')
    await expect(trace.filter({ hasText: 'Helmets insured' })).toContainText('Would match, but a rule above won')
    await expect(trace.filter({ hasText: 'Small parcels IT' })).toContainText('No match')
    for (const words of ['Channel', 'Shopify', 'Order total', '€528.80', 'XAVIA-HLM-WHT-M', 'Hazmat']) await expect(dialog).toContainText(words)
    await expect(dialog).not.toContainText(/Not passed|Always “no” today/)
    // Another order clears the result; a test saves nothing.
    await dialog.getByLabel('Order').selectOption({ index: 0 })
    await expect(dialog).toContainText('Pick an order and run the test.')
    expect((await stored()).length).toBe(7)
    await dialog.getByRole('button', { name: 'Done' }).click()
    await expect(page).not.toHaveURL(/[?&]test=/)
  })

  test('keys: j / k walk, Enter edits; Re-run is held with its reason', async ({ page }) => {
    await open(page)
    await row(page, 'Orders over €500').locator('[col-id="matched"]').click()
    await page.keyboard.press('j')
    await page.keyboard.press('j')
    await page.keyboard.press('k')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]rule=ov2_rule_r2/)
    await open(page)
    const rerun = page.getByRole('button', { name: /Re-run on open shipments/ })
    // It shows what would change; nothing is written before the press in the window.
    await rerun.click()
    const again = page.getByRole('dialog', { name: 'Re-run the rules on open shipments' })
    await expect(again.getByText('A shipment with a label is never changed.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(again).toHaveCount(0)
    expect((await stored()).length).toBe(7)
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })

  for (const mode of ['light', 'dark'] as const) {
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      test(`look editor and test ${size} ${mode}`, async ({ page }) => {
        mkdirSync(LOOKS_EDITOR, { recursive: true })
        await page.setViewportSize(viewport)
        await theme(page, mode)
        await open(page, '?rule=ov2_rule_r5')
        await expectTheme(page, mode)
        const editor = page.getByRole('dialog', { name: 'Edit rule' })
        await expect(editor.getByLabel('Name')).toHaveValue('Helmets insured')
        await page.screenshot({ path: join(LOOKS_EDITOR, `editor-${size}-${mode}.png`) })
        await editor.getByText('Label extras').scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(LOOKS_EDITOR, `editor-${size}-${mode}-then.png`) })
        await page.keyboard.press('Escape')
        await open(page, '?test=1')
        const dialog = page.getByRole('dialog', { name: 'Test the rules with an order' })
        await dialog.getByLabel('Order').selectOption({ label: '#4471 · Shopify · €528.80' })
        await dialog.getByRole('button', { name: 'Run the test' }).click()
        await expect(dialog.getByText('“Orders over €500” wins')).toBeVisible()
        await page.screenshot({ path: join(LOOKS_EDITOR, `test-${size}-${mode}.png`) })
        await dialog.getByText('What the test used').scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(LOOKS_EDITOR, `test-${size}-${mode}-used.png`) })
      })

      test(`look ${size} ${mode}`, async ({ page }) => {
        mkdirSync(LOOKS, { recursive: true })
        await page.setViewportSize(viewport)
        await theme(page, mode)
        await open(page)
        await expectTheme(page, mode)
        // A phone draws the rules as cards (round 2, L4); the rule's name is its card's title button.
        if (size === '390') await expect(page.locator('.nds-cardlist').getByRole('button', { name: 'Helmets insured', exact: true })).toBeVisible()
        else await expect(row(page, 'Helmets insured')).toBeVisible()
        // No horizontal scroll on the page itself.
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
        await page.screenshot({ path: join(LOOKS, `rules-${size}-${mode}.png`), fullPage: true })
        if (size === '1440') {
          await page.getByRole('button', { name: 'More for Small parcels IT' }).click()
          await expect(page.getByRole('menu')).toBeVisible()
          await page.screenshot({ path: join(LOOKS, `rules-${size}-${mode}-menu.png`) })
          await page.getByRole('menuitem', { name: 'Delete…' }).click()
          await expect(page.getByRole('dialog')).toBeVisible()
          await page.screenshot({ path: join(LOOKS, `rules-${size}-${mode}-delete.png`) })
        }
      })
    }
  }
})

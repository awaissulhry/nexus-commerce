/**
 * Outbound v2 — Shipping rules list (ov2/rules-list; board O30ShippingRules). Real clicks on the local stack.
 *
 * The Outbound seed has no shipping rules: every test lays down the board's seven (RULES0) itself, straight into the
 * local nexus_ov2_test (the harness's admin URL: loopback + a "test" name, or refused), after deleting the business's
 * rules there. `afterAll` deletes them again. Looks: 1440 and 390, light and dark (~/nexus-archive/outbound-v2/rules-list/).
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
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText('7 rules · 6 on')
    expect(await rowNames(page)).toEqual(RULES.filter((r) => r.on).map((r) => r.name))
    await expect(row(page, 'Small parcels IT')).toContainText('Ships to IT')
    await expect(row(page, 'Small parcels IT')).toContainText('Total ≤ €100')
    await expect(row(page, 'Small parcels IT')).toContainText('GLS Business Parcel 0-2 kg')
    await expect(row(page, 'Small parcels IT')).toContainText('86 times')
    await expect(row(page, 'Small parcels IT')).toContainText(/last Today \d\d:\d\d/)
    await expect(row(page, 'Helmets insured')).toContainText('Any of 4 SKUs')
    await expect(row(page, 'Helmets insured')).toContainText('Insure €450')
    await expect(row(page, 'Helmets insured')).toContainText('Saved, not applied yet')
    await expect(row(page, 'Orders over €500')).not.toContainText('Saved, not applied yet')
    // Weight is checked since #3162: no "not checked yet" and no warning banner.
    await expect(page.getByText('Two things rules do not do yet')).toHaveCount(0)

    const paused = page.getByRole('button', { name: /^Show paused/ })
    await expect(paused).toHaveAttribute('aria-pressed', 'false')
    await paused.click()
    await expect(paused).toHaveAttribute('aria-pressed', 'true')
    await expect(row(page, 'Heavy parcels (over 2 kg)')).toContainText('Weight ≥ 2000 g')
    await expect(row(page, 'Heavy parcels (over 2 kg)')).toContainText('Never')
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
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText('7 rules · 5 on')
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

  test('Edit, New rule and Test open from the address (the legacy editor and test until ov2/rules-editor-test)', async ({ page }) => {
    await open(page)
    await row(page, 'Orders over €500').getByRole('button', { name: 'Edit' }).click()
    await expect(page).toHaveURL(/[?&]rule=ov2_rule_r1/)
    await expect(page.getByRole('heading', { name: 'Edit rule' })).toBeVisible()
    await page.keyboard.press('Escape').catch(() => undefined)
    await open(page)
    await row(page, 'Orders over €500').getByRole('button', { name: 'Orders over €500', exact: true }).click()
    await expect(page).toHaveURL(/[?&]rule=ov2_rule_r1/)
    await open(page)
    await page.getByRole('button', { name: 'New rule' }).click()
    await expect(page).toHaveURL(/[?&]rule=new/)
    await expect(page.getByRole('heading', { name: 'New shipping rule' })).toBeVisible()
    await open(page)
    await page.getByRole('button', { name: 'Test rules' }).click()
    await expect(page).toHaveURL(/[?&]test=1/)
    await expect(page.getByText('Rule simulator')).toBeVisible()
    await open(page)
    await menu(page, 'Helmets insured', 'Test with an order')
    await expect(page).toHaveURL(/[?&]test=1/)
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
    await expect(rerun).toHaveAttribute('aria-disabled', 'true')
    await expect(rerun).toHaveAttribute('aria-description', /^Coming later: rules run once/)
    await expect(rerun).not.toHaveAttribute('disabled', /.*/)
    // Held, not disabled: a press reaches it and changes nothing.
    await rerun.click({ force: true })
    expect((await stored()).length).toBe(7)
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })

  for (const mode of ['light', 'dark'] as const) {
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      test(`look ${size} ${mode}`, async ({ page }) => {
        mkdirSync(LOOKS, { recursive: true })
        await page.setViewportSize(viewport)
        await theme(page, mode)
        await open(page)
        await expectTheme(page, mode)
        await expect(row(page, 'Helmets insured')).toBeVisible()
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

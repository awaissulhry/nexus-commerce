/**
 * Outbound v2 — Warehouse routing, the Rules view (ov2/routing-rules; boards O32WarehouseRouting, O32cRoutingTest). Real
 * clicks on the local stack. The route is not on the menu yet (`live: false` until ov2/routing-log): every test opens the
 * page by its address. The seed has no routing rule; the tests add their own (names start with "E2E routing") and delete
 * them by the screen's own Delete… before and after, so a failed run leaves nothing behind for the next.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/routing.spec.ts
 */
import type { Locator, Page } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/routing')
const PREFIX = 'E2E routing'
const NAME = `${PREFIX} Germany → IT-MAIN`

async function open(page: Page) {
  const response = await page.goto(PAGE)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Warehouse routing' }).first()).toBeVisible()
  // The list has answered: the toolbar counts the rules, or the empty state says there are none.
  await expect(page.getByText(/top to bottom, the first match wins/).or(page.getByText('No routing rules'))).toBeVisible()
}

const row = (page: Page, name: string): Locator => page.locator('.ag-center-cols-container [role="row"]').filter({ hasText: name })
const editor = (page: Page) => page.getByRole('dialog', { name: /routing rule$/ })

/** Deletes every rule this spec made, by the row menu's Delete… (real clicks). */
async function sweep(page: Page) {
  for (;;) {
    const left = page.locator('.ag-center-cols-container [role="row"]').filter({ hasText: PREFIX })
    if ((await left.count()) === 0) return
    const name = (await left.first().getByRole('button', { name: new RegExp(`^${PREFIX}`) }).textContent())!.trim()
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
    const edit = row(page, NAME).getByRole('button', { name: 'Edit' })
    await edit.click()
    await expect(editor(page)).toHaveAccessibleName('Edit routing rule')
    await page.keyboard.press('Escape')
    await expect(editor(page)).toBeHidden()
    await expect(edit).toBeFocused()

    await row(page, NAME).getByRole('button', { name: NAME }).click()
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
    await expect(dialog.getByText('No rule matched')).toBeVisible()
    const table = dialog.getByRole('table', { name: 'Scores per warehouse' })
    await expect(table.getByRole('columnheader')).toHaveText(['Warehouse', 'Same country', 'Default warehouse', 'Total'])
    await expect(table.getByRole('row').filter({ hasText: 'IT-MAIN' })).toHaveCount(1)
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

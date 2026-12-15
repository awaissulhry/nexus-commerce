/**
 * Table rules (look/TABLE-RULES.md), Replenishment: a product's tick takes its sizes, a size's tick takes that size, and a
 * draft holds each ticked product ONCE: the parent only, one child, both, with a filter on. By supplier the same with its
 * lines. Nothing is written: the test answers the draft request itself.
 *
 *   ISR2_BASE_URL=http://localhost:3213 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page replenishment \
 *     -c smoke/supply/supply.config.ts smoke/supply/table-ticks.spec.ts
 */
import type { Locator, Page } from '@playwright/test'
import { PHONE, expect, replenishment, test } from '../_area/test'

type Row = { productId: string; sku: string; parentId: string | null }

const row = (page: Page, id: string) => page.locator(`.ag-row[row-id="${id}"]`)
// A row without a tick keeps a hidden, disabled box in the page: that is "no box".
const box = (page: Page, id: string) => row(page, id).locator('input[type="checkbox"]:not([disabled])').first()
const chevron = (page: Page, id: string) => row(page, id).locator('button[aria-expanded]').first()
const rowIds = (page: Page, under = '.ag-row') => page.locator(under).evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('row-id') ?? ''))].filter(Boolean))

/** Every draft request of the page, answered here: it never reaches the API. */
async function drafts(page: Page) {
  const sent: string[][] = []
  await page.route('**/api/fulfillment/replenishment/bulk-draft-po', async (route) => {
    sent.push((route.request().postDataJSON() as { items: { productId: string }[] }).items.map((i) => i.productId))
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Test answer. Nothing was made.' }) })
  })
  return sent
}

async function create(page: Page, open: Locator) {
  await open.click()
  const dialog = page.getByRole('dialog')
  const title = (await dialog.getByRole('heading').first().innerText()).trim()
  await dialog.getByRole('button', { name: /^(Create|Draft) \d/ }).click()
  await expect(dialog).toHaveCount(0)
  return title
}

async function openSuggestions(page: Page, query = '') {
  const read = page.waitForResponse((r) => /\/api\/fulfillment\/replenishment$/.test(new URL(r.url()).pathname) && r.ok())
  await page.goto(replenishment(query))
  const { suggestions } = (await (await read).json()) as { suggestions: Row[] }
  await expect(page.locator('.ag-row[row-id^="family:"]').first()).toBeVisible()
  const drawn = new Set(await rowIds(page))
  const families = [...drawn].filter((id) => id.startsWith('family:')).map((id) => ({
    id, sizes: suggestions.filter((r) => `family:${r.parentId}` === id && drawn.has(r.productId)).map((r) => r.productId),
  }))
  return families.filter((f) => f.sizes.length >= 2)
}

const once = (ids: string[]) => expect(new Set(ids).size, 'each product once').toBe(ids.length)

test.describe('Replenishment tables: ticks @supply', () => {
  test.beforeEach(({ fences }) => { fences.allowConsoleError(/409/) })

  for (const query of ['', '?supply=OUT,CRITICAL,LOW']) {
    test(`Suggestions${query ? ', a filter on' : ''}: parent only, child only, both, a child taken out`, async ({ page }) => {
      const sent = await drafts(page)
      const [family] = await openSuggestions(page, query)
      const { id, sizes } = family!
      const button = page.getByRole('button', { name: /^Draft POs · \d+$/ })

      await box(page, id).click() // parent only
      for (const c of sizes) await expect(box(page, c)).toBeChecked()
      expect(await create(page, button)).toContain(`for ${sizes.length} ticked`)
      once(sent.at(-1)!)
      for (const p of sent.at(-1)!) expect(sizes).toContain(p)

      await box(page, sizes[0]!).click() // a child taken out: it is not ordered
      await expect(box(page, id)).not.toBeChecked()
      await expect(button).toHaveText(new RegExp(`· ${sizes.length - 1}$`))
      await create(page, button)
      expect(sent.at(-1)!).not.toContain(sizes[0])

      await box(page, sizes[0]!).click() // all children = the parent
      await expect(box(page, id)).toBeChecked()
      await expect(button).toHaveText(new RegExp(`· ${sizes.length}$`))
      await box(page, id).click()
      await expect(button).toHaveCount(0)

      await box(page, sizes[1]!).click() // child only
      await expect(button).toHaveText(/· 1$/)
    })
  }

  test('By supplier: supplier only, one line, both, a line taken out', async ({ page }) => {
    const sent = await drafts(page)
    await page.goto(replenishment('/by-supplier'))
    await expect(page.locator('.ag-row').first()).toBeVisible()
    let id = '', lines: string[] = []
    for (const s of await rowIds(page)) { // the first supplier with two lines that can go
      if (!(await chevron(page, s).count()) || !(await box(page, s).count())) continue
      const before = new Set(await rowIds(page))
      await chevron(page, s).click()
      await expect(chevron(page, s)).toHaveAttribute('aria-expanded', 'true')
      const opened = (await rowIds(page)).filter((r) => !before.has(r))
      lines = []
      for (const l of opened) if (await box(page, l).count()) lines.push(l)
      if (lines.length >= 2) { id = s; break }
      await chevron(page, s).click()
    }
    expect(id, 'a supplier with two lines that can go').not.toBe('')
    const button = page.getByRole('button', { name: /^Draft POs \(\d+\)$/ })

    await box(page, id).click()
    for (const l of lines) await expect(box(page, l)).toBeChecked()
    await create(page, button)
    once(sent.at(-1)!)
    expect([...sent.at(-1)!].sort()).toEqual([...lines].sort())

    await box(page, lines[0]!).click()
    await expect(box(page, id)).not.toBeChecked()
    await create(page, button)
    expect([...sent.at(-1)!].sort()).toEqual(lines.slice(1).sort())

    await box(page, lines[0]!).click()
    await expect(box(page, id)).toBeChecked()
    await box(page, id).click()
    await expect(button).toHaveCount(0)
    await box(page, lines[1]!).click()
    await create(page, button)
    expect(sent.at(-1)).toEqual([lines[1]])
  })

  test('Made in house: ticked SKUs go in one request; a SKU with an open work order has no box', async ({ page }) => {
    const sent = await drafts(page)
    await page.goto(replenishment('/by-supplier?view=in-house'))
    const grid = page.locator('.ag-root-wrapper').first()
    await expect(grid.locator('.ag-row').first()).toBeVisible()
    const boxes = grid.locator('.ag-row input[type="checkbox"]:visible')
    test.skip(!(await boxes.count()), 'every SKU to make has an open work order in this seed')
    await boxes.first().click()
    expect(await create(page, page.getByRole('button', { name: /^Work orders · 1$/ }))).toBe('Work orders for 1 ticked SKU')
    expect(sent.at(-1)).toHaveLength(1)
  })

  test('Supply desk: the box stands on the product, not on its sizes; the chevron never opens the window', async ({ page }) => {
    await page.goto(replenishment('/supply-desk'))
    const family = page.locator('.ag-row[row-id^="family:"]').first()
    await expect(family).toBeVisible()
    const id = (await family.getAttribute('row-id'))!
    const before = await rowIds(page)
    await chevron(page, id).click()
    await expect(chevron(page, id)).toHaveAttribute('aria-expanded', 'false')
    expect(new URL(page.url()).searchParams.get('sku')).toBeNull()
    const sizes = before.filter((r) => !r.startsWith('family:'))
    await chevron(page, id).click()
    await box(page, id).click()
    await expect(page.getByText(/[2-9]\d* .*(ticked|selected)/).first()).toBeVisible()
    expect(sizes.length).toBeGreaterThan(1)
  })

  test('Reorder settings: a product\'s tick and its pencil take all its sizes', async ({ page }) => {
    await page.goto(replenishment('/rules?tab=reorder'))
    const family = page.locator('[row-id^="family:"]').first()
    await expect(family).toBeVisible()
    const id = (await family.getAttribute('row-id'))!
    const n = Number((await row(page, id).getByText(/^\d+ sizes$/).first().innerText()).split(' ')[0])
    await box(page, id).click()
    await expect(page.getByRole('button', { name: `Edit ${n}…` })).toBeVisible()
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await row(page, id).getByRole('button', { name: new RegExp(`^Edit the ${n} sizes`) }).click()
    await expect(page.getByRole('dialog').getByText(new RegExp(`\\b${n}\\b`)).first()).toBeVisible()
  })

  for (const [name, path] of [['Suggestions', ''], ['By supplier', '/by-supplier'], ['Made in house', '/by-supplier?view=in-house'], ['Supply desk', '/supply-desk'], ['Reorder settings', '/rules?tab=reorder']] as const) {
    test(`${name} on a phone: no sideways scroll`, async ({ page }) => {
      await page.setViewportSize(PHONE)
      await page.goto(replenishment(path))
      await expect(page.locator('main').getByRole('heading').first()).toBeVisible()
      await page.waitForTimeout(2500)
      expect(await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(0)
    })
  }
})

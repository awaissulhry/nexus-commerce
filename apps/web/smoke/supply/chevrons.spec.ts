/**
 * Every fulfilment table with a chevron (walk finding W2: a family opened and could not close, because the icon was
 * swapped during the click and the row's own click toggled it again). Read only: no test writes.
 *
 * For each table of TABLES: real mouse clicks on the middle of the icon (open, close, open, close), the same with Enter on
 * the chevron, then a filter, a sort (where the page has one) and one live refresh. After each step: `aria-expanded`, the
 * child rows, and no window. On a phone the cards' fold button gets the same clicks.
 * The last block names the tables that have no chevron on purpose (look/TABLE-RULES.md); a new one belongs in TABLES.
 * The Outbound pick list has a chevron of its own: smoke/outbound/pick.spec.ts and pick-pack-look.spec.ts.
 *
 *   zsh $GATE_STACK e2e --tree <worktree> --page stock -c smoke/supply/supply.config.ts chevrons
 */
import type { Locator, Page } from '@playwright/test'
import { WORKSPACE } from '../_area/env'
import { PHONE, expect, inbound, replenishment, stock, test } from '../_area/test'

const fba = (query: string) => `/w/${WORKSPACE}/fulfillment/outbound/fba${query}`

interface Table {
  name: string
  path: string
  /** The list's read: a live refresh asks it again. */
  read: RegExp
  /** Families start open (Push health: its status filter is on, and a filter opens every family). */
  startsOpen?: boolean
  /** Words for the page's search that keep some rows and drop others. */
  search?: string
  /** `chip` = the page's Sort chip; else the column whose header sorts. Left out: the page has no sort. */
  sort?: 'chip' | { column: string }
  /** More than the counted lines stand under the row (a supplier's foot, a run's SKU lines). */
  more?: boolean
  /** The page keeps the open row in this key of the address. */
  openKey?: string
  before?: (page: Page) => Promise<void>
}

const TABLES: Table[] = [
  { name: 'Stock › Overview', path: stock(''), read: /\/stock\/products$/, search: 'AIREON Jet Helmet', sort: 'chip' },
  // Page 1 only, newest first: a line of TR-000128, the newest transfer in the seed.
  { name: 'Stock › Movements', path: stock('/movements'), read: /\/stock\/movements$/, search: 'MOSS Mesh Vest' },
  { name: 'Stock › Movements, as of a date', path: stock('/movements?asOf=2026-12-14'), read: /\/stock\/locations$/, search: 'AIREON Jet Helmet' },
  { name: 'Stock › Transfers', path: stock('/transfers'), read: /\/stock\/transfer-orders$/, search: 'TR-000131' },
  { name: 'Stock › Counts', path: stock('/counts'), read: /\/cycle-counts$/, search: 'Auto count' },
  { name: 'Stock › Sync, by product', path: stock('/sync-control'), read: /\/sync-control\/products$/, search: 'AIREON Hi-Vis Vest' },
  { name: 'Stock › Sync, Push health', path: stock('/sync-control?tab=push'), read: /\/control-tower$/, startsOpen: true, before: onePushFamily },
  { name: 'Inbound › Arrivals', path: inbound(''), read: /\/fulfillment\/inbound$/, search: 'PO-2026-0418', sort: 'chip' },
  { name: 'Replenishment › Suggestions', path: replenishment('?pageSize=100'), read: /\/fulfillment\/replenishment$/, startsOpen: true, search: 'GALE Touring Jacket', sort: 'chip' },
  { name: 'Replenishment › By supplier', path: replenishment('/by-supplier'), read: /\/fulfillment\/replenishment$/, search: 'Shenzhen', more: true, openKey: 'supplier' },
  { name: 'Replenishment › Supply desk', path: replenishment('/supply-desk'), read: /\/fulfillment\/supply$/, startsOpen: true, search: 'AIREON Jet Helmet', sort: 'chip' },
  { name: 'Replenishment › Reorder settings', path: replenishment('/rules?tab=reorder'), read: /\/fulfillment\/replenishment$/, startsOpen: true, search: 'AIREON', sort: { column: 'point' } },
  { name: 'FBA › Proposals', path: fba('?view=proposals'), read: /\/inbound\/automation\//, startsOpen: true, more: true, openKey: 'proposal' },
  { name: 'FBA › Run log', path: fba('?view=runs'), read: /\/inbound\/automation\//, more: true, openKey: 'run' },
]

/** The seed has no family with two push problems: the test puts the rows it reads under one parent. Nothing is written. */
async function onePushFamily(page: Page) {
  await page.route(/\/control-tower(\?|$)/, async (route) => {
    const answer = await route.fetch({ headers: fresh(route.request().headers()) })
    const body = await answer.json() as { rows: Record<string, unknown>[] }
    expect(body.rows.length, 'Push health has two rows to put together').toBeGreaterThan(1)
    body.rows = body.rows.map((r) => ({ ...r, isParent: false, parentId: 'spec-parent', parentSku: 'SPEC-FAMILY', parentName: 'Spec family' }))
    await route.fulfill({ response: answer, json: body })
  })
}

/** Without the stored tag the server answers in full, so a refresh really gives the page new rows. */
const fresh = (headers: Record<string, string>) => Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== 'if-none-match'))

type State = { open: boolean; children: number; lines: number }

/** One row's chevron: `state` is what the screen shows, `lines` the number its own words promise. */
function parentRow(page: Page, id: string) {
  const button = page.locator(`.ag-row[row-id=${JSON.stringify(id)}] button.nds-cell-expand`)
  const state = (): Promise<State | null> => page.evaluate((rowId) => {
    const parts = [...document.querySelectorAll<HTMLElement>(`.ag-row[row-id=${JSON.stringify(rowId)}]`)]
    const chevron = parts.map((r) => r.querySelector('button.nds-cell-expand')).find(Boolean)
    if (!chevron) return null
    const kids = new Set([...parts[0]!.closest('.ag-root')!.querySelectorAll<HTMLElement>('.ag-row.nds-grid-kid')]
      .filter((r) => !r.querySelector('.nds-grid-noterow')).map((r) => Number(r.getAttribute('row-index'))))
    let children = 0
    for (let i = Number(parts[0]!.getAttribute('row-index')) + 1; kids.has(i); i++) children++
    return {
      open: chevron.getAttribute('aria-expanded') === 'true',
      children,
      lines: Number(/^(?:Show|Hide) the (\d+) /.exec(chevron.getAttribute('aria-label') ?? '')?.[1] ?? NaN),
    }
  }, id)
  return { button, state }
}

/** The row is open with its lines under it, or closed with none; it stays so; and no window opened. */
async function expectRow(page: Page, table: Table, id: string, open: boolean, when: string) {
  const { state } = parentRow(page, id)
  const right = (s: State | null) => !!s && s.open === open && (open ? (table.more ? s.children >= s.lines : s.children === s.lines) : s.children === 0)
  await expect.poll(async () => { const s = await state(); return right(s) || s }, { message: `${table.name}, ${when}: ${open ? 'open with its lines' : 'closed'}` }).toBe(true)
  await page.waitForTimeout(250)
  expect(right(await state()), `${table.name}, ${when}: it stays ${open ? 'open' : 'closed'}`).toBe(true)
  await expect(page.getByRole('dialog'), `${table.name}, ${when}: no window`).toHaveCount(0)
}

async function press(page: Page, button: Locator) {
  await button.scrollIntoViewIfNeeded()
  const icon = (await button.locator('svg').boundingBox())!
  await page.mouse.move(icon.x + icon.width / 2, icon.y + icon.height / 2)
  await page.mouse.down()
  await page.mouse.up()
}

const address = (page: Page, table: Table) => {
  const url = new URL(page.url())
  if (table.openKey) url.searchParams.delete(table.openKey)
  return url.href
}

/** The page with its rows; gives the id of the first row that has a chevron. */
async function openTable(page: Page, table: Table): Promise<string> {
  await table.before?.(page)
  expect((await page.goto(table.path))?.status()).toBe(200)
  const first = page.locator('main .ag-row:has(button.nds-cell-expand)').first()
  await expect(first, `${table.name}: a row with a chevron`).toBeVisible()
  return (await first.getAttribute('row-id'))!
}

/** Brings the row to open or closed with a click when it is not there yet. */
async function bring(page: Page, table: Table, id: string, open: boolean) {
  const { button, state } = parentRow(page, id)
  if ((await state())?.open !== open) await press(page, button)
  await expectRow(page, table, id, open, 'made ready')
}

/** The top rows, in order. */
const order = (page: Page) => page.evaluate(() => [...new Map([...document.querySelectorAll('main .ag-row:has(button.nds-cell-expand)')]
  .map((r) => [Number(r.getAttribute('row-index')), r.getAttribute('row-id')!])).entries()].sort((a, b) => a[0] - b[0]).map(([, id]) => id))

async function filter(page: Page, words: string) {
  const first = words.split(' ')[0]!
  const other = await page.locator('main .ag-row:has(button.nds-cell-expand)').evaluateAll(
    (all, w) => all.find((r) => !r.textContent!.includes(w))?.getAttribute('row-id'), first)
  expect(other, `a row that "${words}" drops`).toBeTruthy()
  await page.locator('main input[type="search"]').locator('visible=true').last().fill(words)
  await expect(page.locator(`.ag-row[row-id=${JSON.stringify(other)}]`), `"${words}" drops ${other}`).toHaveCount(0)
}

async function sort(page: Page, by: NonNullable<Table['sort']>) {
  const before = (await order(page)).join()
  if (by === 'chip') {
    await page.locator('main').getByRole('button', { name: /^Sort/ }).first().click()
    await page.getByRole('option', { selected: false }).last().click()
    await expect(page.getByRole('option')).toHaveCount(0)
  } else {
    await page.locator(`main .ag-header-cell[col-id="${by.column}"]`).first().click()
  }
  await expect.poll(async () => (await order(page)).join(), { message: 'the sort changed the order' }).not.toBe(before)
}

/** The page asks its list again, as when a person comes back to the tab, and gets a full answer. */
async function refresh(page: Page, table: Table) {
  const again = page.waitForResponse((r) => r.request().method() === 'GET' && table.read.test(new URL(r.url()).pathname) && r.status() === 200)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await (await again).finished()
  await page.waitForTimeout(500)
}

test.describe('Every chevron opens and closes @supply', () => {
  for (const table of TABLES) {
    test(`${table.name}: the mouse on the icon, then Enter`, async ({ page }) => {
      const id = await openTable(page, table)
      const { button } = parentRow(page, id)
      await expectRow(page, table, id, !!table.startsOpen, 'at the start')
      const url = address(page, table)

      let open = !!table.startsOpen
      for (const n of [1, 2, 3, 4]) {
        open = !open
        await press(page, button)
        await expectRow(page, table, id, open, `click ${n}`)
      }
      await button.focus()
      for (const n of [1, 2, 3, 4]) {
        open = !open
        await page.keyboard.press('Enter')
        await expectRow(page, table, id, open, `Enter ${n}`)
        await expect(button, `${table.name}, Enter ${n}: the chevron keeps the focus`).toBeFocused()
      }
      expect(address(page, table), 'the address opens nothing else').toBe(url)
    })

    test(`${table.name}: a closed row stays closed and an open one open after a refresh and a sort, a closed one after a filter`, async ({ page }) => {
      // Tall: every row of the page is drawn, also after a sort.
      await page.setViewportSize({ width: 1440, height: 3000 })
      await page.route(/\/api\//, (route) => (route.request().method() === 'GET' ? route.continue({ headers: fresh(route.request().headers()) }) : route.fallback()))
      let id = await openTable(page, table)
      if (table.search) {
        const match = page.locator('main .ag-row:has(button.nds-cell-expand)').filter({ hasText: table.search }).first()
        await expect(match).toBeVisible()
        id = (await match.getAttribute('row-id'))!
      }
      const both = async (when: string, step: () => Promise<void>) => {
        for (const open of [false, true]) {
          await bring(page, table, id, open)
          await step()
          await expectRow(page, table, id, open, `${when}, was ${open ? 'open' : 'closed'}`)
        }
      }
      await both('after a refresh', () => refresh(page, table))
      if (table.sort) await both('after a sort', () => sort(page, table.sort!))
      if (table.search) {
        await bring(page, table, id, false)
        await filter(page, table.search)
        await expectRow(page, table, id, false, 'after a filter')
        await bring(page, table, id, true)
        await bring(page, table, id, false)
      }
    })

    test(`${table.name}: the cards fold on a phone`, async ({ page }) => {
      await page.setViewportSize(PHONE)
      await table.before?.(page)
      expect((await page.goto(table.path))?.status()).toBe(200)
      const card = page.locator('main .nds-cardlist-card:has(.nds-cardlist-fold)').first()
      const fold = card.locator('.nds-cardlist-fold')
      await expect(fold, `${table.name}: a card with a fold`).toBeVisible()
      const lines = Number(/^(\d+) /.exec((await fold.getAttribute('aria-label'))!)![1])
      const children = () => card.evaluate((li) => {
        let n = 0
        for (let e = li.nextElementSibling; e && /is-child|nds-cardlist-note/.test(e.className); e = e.nextElementSibling) if (e.classList.contains('is-child')) n++
        return n
      })
      const expectCard = async (open: boolean, when: string) => {
        await expect(fold, when).toHaveAttribute('aria-expanded', String(open))
        if (!open) await expect.poll(children, { message: when }).toBe(0)
        else if (table.more) await expect.poll(children, { message: when }).toBeGreaterThanOrEqual(lines)
        else await expect.poll(children, { message: when }).toBe(lines)
        await page.waitForTimeout(250)
        await expect(fold, `${when}, it stays`).toHaveAttribute('aria-expanded', String(open))
        await expect(page.getByRole('dialog'), `${when}: no window`).toHaveCount(0)
      }
      let open = !!table.startsOpen
      await expectCard(open, 'at the start')
      for (const n of [1, 2, 3, 4]) { open = !open; await press(page, fold); await expectCard(open, `tap ${n}`) }
      await fold.focus()
      for (const n of [1, 2]) { open = !open; await page.keyboard.press('Enter'); await expectCard(open, `Enter ${n}`) }
    })
  }
})

/** One row = one SKU, or one setting: nothing stands under it. */
const NO_CHEVRON: [name: string, path: string, window?: 'window'][] = [
  ['Stock › Sync, Drift', stock('/sync-control?tab=drift')],
  ['Stock › Sync, by listing', stock('/sync-control?view=listings')],
  ['Inbound › QC, On hold', inbound('/qc')],
  ['Inbound › QC, Failed', inbound('/qc?show=failed')],
  ['Inbound › QC, Decided', inbound('/qc?show=decided')],
  ['Inbound › Problems', inbound('/problems')],
  ['Inbound › Problems, Closed', inbound('/problems?status=closed')],
  ['Replenishment › Made in house', replenishment('/by-supplier?view=in-house')],
  ['Inbound › the lines in the shipment window', inbound('?shipment=isr2_in_ship_po_2026_0418&tab=lines'), 'window'],
]

test.describe('No chevron on purpose: nothing stands under the row @supply', () => {
  for (const [name, path, window] of NO_CHEVRON) {
    test(name, async ({ page }) => {
      expect((await page.goto(path))?.status()).toBe(200)
      const root = window ? page.getByRole('dialog') : page.locator('main')
      await expect(window ? root.getByText(/received/i).first() : root.locator('.ag-row').first()).toBeVisible()
      await page.waitForTimeout(500)
      await expect(root.locator('button.nds-cell-expand'), 'no chevron').toHaveCount(0)
      await expect(root.locator('.nds-cell-expand-slot'), 'and no empty place for one').toHaveCount(0)
    })
  }
})

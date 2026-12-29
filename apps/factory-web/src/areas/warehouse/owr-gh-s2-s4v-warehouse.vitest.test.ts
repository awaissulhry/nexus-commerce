import { readFileSync } from 'node:fs'
import type { ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { renderView } from '../../lib/record-thread/parts/testing'
import { designScreen as lotScreen } from './lots/record/fixtures'

/**
 * owr-gh-s2-s4v-warehouse (glitch hunt 2026-12-07, lead 43's visual review of BASE's crawler shots; S4's warehouse rows, given to S2,
 * and S2's own V12-P13 Kit row). What the shots showed on the warehouse pages, at 1440 and 390 px:
 *   V12-P01/P28 Stock — "SEED-LIN-W36 · Seed …" four times (which is which?), "On hold: Quality che…", "In transit to pl…".
 *   V12-P02 Counts — Scope "A1-CNT-01 · Count bay and u…".
 *   V12-P03 a count — "SEED-LIN-W36 · Seed warehou…", "Warehouse tea…", "Frozen: its moves wa…"; a found line's State cell of 3
 *           lines in a 2-line row (the "Differs" chip on the row's top rule, "1 unit scanned" on its bottom one).
 *   V12-P06 Locations — "Quarantine sh…", "Seed workshop P2 (our stock th…"; the pinned ⋯ over Inside.
 *   V12-P08 Lots & traceability — almost every text cut, the header "Wor…"; the documents tile "—" for the owner, "0" for the planner.
 *   V12-P09 a lot — the hold's reason cut on one line.
 *   V12-P11 Movements — "SEED-LIN-W39 · S…", "SEED-HIDE-00…", "PROTO-HIDE-…".
 *   V12-P12 Our warehouses at 390 — "SH-" / "0042".
 *   V12-P13 Picking & kits — the second Kit chip cut: "Partly" + "Check".
 *   V12-P29 Transfers — "Expected arri…", "SEED-DDT-…", "Between two comp…" beside the room of Lines and Differences.
 *   V12-P30 a transfer — "Available at…" while Colour and Hide held a "—".
 * No DOM here (environment node): widths, classes and props are pinned in the source; the lot's hold is drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The minWidth of each column def between two markers (`colId: 'x' … minWidth: n` on one line). */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const start = text.indexOf(from)
  expect(start, from).toBeGreaterThanOrEqual(0)
  const block = text.slice(start, text.indexOf(to, start) + to.length)
  return Object.fromEntries([...block.matchAll(/colId: '([a-zA-Z]+)'[^\n]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}
const sum = (widths: Record<string, number>, leave: readonly string[] = []): number => Object.entries(widths).reduce((total, [id, width]) => (leave.includes(id) ? total : total + width), 0)
/** The table's card at 1440 px: 1,312 px between its outer borders (the shots), less its two 1 px borders and the 43 px box column. */
const ROOM_1440 = 1312 - 2 - 43
/** N12 (2026-12-17): the ⋯ is the design system's actionsColumn, last, pinned right; a ⋯ alone is 56 px (28 + 2 × 14 padding). */
const ACTIONS_MENU = 56
/** The column def's line. */
const columnLine = (text: string, colId: string): string => text.split('\n').find((line) => line.includes(`colId: '${colId}'`)) ?? ''

describe('owr-gh-s2-s4v-warehouse — the wrapping cell of the warehouse lists', () => {
  it('a grown cell keeps 4 px off its rules; a first line that wraps, and every second line of a grown cell, wrap whole words', () => {
    const css = source('../_shared/stock/stock.css')
    expect(css).toMatch(/\.fw-stock-cell\.fw-stock-grow \{\n {2}padding-block: var\(--nds-space-4\);\n\}/)
    expect(css).toMatch(/\.fw-stock-wrap,\n\.fw-stock-grow > \.fw-stock-sub \{\n {2}white-space: normal;\n {2}overflow-wrap: break-word;\n\}/)
    // The one-line kinds are as they were.
    expect(css).toMatch(/\.fw-stock-ellipsis \{\n {2}overflow: hidden;\n {2}text-overflow: ellipsis;\n {2}white-space: nowrap;\n\}/)
    expect(css).toMatch(/\.fw-stock-sub \{[^}]*white-space: nowrap;\n\}/)
  })
})

describe('owr-gh-s2-s4v-warehouse — Stock, Counts, a count (V12-P01/P28, P02, P03)', () => {
  it('Stock: the material, the quality hold and the place wrap and the row grows; the widths stay (the table has none to give)', () => {
    const view = source('./stock/view/StockView.tsx')
    for (const id of ['material', 'quality', 'location']) expect(columnLine(view, id), id).toContain('autoHeight: true')
    for (const id of ['lot', 'onHand', 'inTransit', 'reserved', 'held', 'available']) expect(columnLine(view, id), id).not.toContain('autoHeight')
    expect(minWidths(view, "{ colId: 'material'", 'cellRenderer: AvailableCell }')).toEqual({ material: 190, lot: 165, quality: 160, location: 120, onHand: 155, inTransit: 110, reserved: 120, held: 125, available: 125 })
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow">\n          <span className="fw-stock-wrap" title={`${data.item.code} · ${data.item.name}`}>')
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow">\n          <span className="fw-stk-pills">')
    // The place's code keeps one line (a code never breaks at its hyphen); its name under it wraps.
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow">\n          <span className="fw-stock-ellipsis">{data.location.code}</span>')
  })

  it('Counts: the scope wraps and the row grows; Kind keeps its 140', () => {
    const view = source('./counts/list/view/CountsListView.tsx')
    expect(columnLine(view, 'scope')).toContain('minWidth: 220, flex: 1.7, autoHeight: true, cellRenderer: ScopeCell')
    expect(columnLine(view, 'kind')).toContain('minWidth: 140')
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow" title={scope}>\n          <span className="fw-stock-wrap">{scope}</span>')
  })

  it('a count: the material, the team and the state wrap and the row grows to a found line\'s three lines; the widths stay', () => {
    const view = source('./counts/record/view/LinesTab.tsx')
    for (const id of ['material', 'by', 'state']) expect(columnLine(view, id), id).toContain('autoHeight: true')
    expect(minWidths(view, "{ colId: 'seq'", 'actionsColumn<CountLine>({')).toEqual({ seq: 70, place: 140, material: 190, tag: 130, expected: 110, unit: 90, by: 140, state: 160 })
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow" title={`${data.item.code} · ${data.item.name}`}>\n          <span className="fw-stock-wrap">')
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow" title={value.countTeam ?? undefined}>\n          <span className="fw-stock-wrap">')
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow">\n          <span>\n            <Pill tone={save?.state === \'failed\'')
  })
})

describe('owr-gh-s2-s4v-warehouse — Locations (V12-P06)', () => {
  it('the place\'s name and its kind wrap and the row grows; the columns fit the card at 1440, so the pinned ⋯ covers nothing', () => {
    const view = source('./locations/list/view/LocationsView.tsx')
    const widths = minWidths(view, "{ colId: 'place'", 'actionsColumn<PlaceRow>({')
    expect(widths).toEqual({ place: 220, code: 130, kind: 130, status: 150, defaults: 140, label: 130, stock: 180, inside: 120 })
    expect(sum(widths) + ACTIONS_MENU).toBeLessThanOrEqual(ROOM_1440)
    expect(columnLine(view, 'place')).toContain('autoHeight: true')
    expect(columnLine(view, 'kind')).toContain('wrapText: true, autoHeight: true')
    expect(view).toContain('<Link className="fw-stock-link fw-stock-wrap" href={recordHref(data.location)}>')
    expect(source('./locations/locations.css')).toMatch(/\.fw-lc-place \{[^}]*padding-block: var\(--nds-space-4\);\n\}/)
  })
})

describe('owr-gh-s2-s4v-warehouse — Lots & traceability and a lot (V12-P08, P09)', () => {
  it('the list: whole codes and a whole "Work orders", the texts wrap; the room is moved, never added', () => {
    const view = source('./lots/list/view/LotsListView.tsx')
    const widths = minWidths(view, "{ colId: 'lot'", 'actionsColumn<LotRow>({')
    expect(widths).toEqual({ lot: 135, material: 170, supplier: 120, received: 140, quality: 130, crVi: 115, evidence: 120, onHand: 135, issued: 120, lifecycle: 130 })
    // The first nine columns end where they ended before (1,185 px): the same columns are seen beside the pinned Actions.
    expect(sum(widths, ['lifecycle'])).toBe(120 + 170 + 140 + 120 + 160 + 115 + 120 + 150 + 90)
    // 16 mono characters at ~6.6 px ("PROTO-LOT-KAN-01") + the 2 × 14 px padding; "Work orders" with its menu.
    expect(widths.lot).toBeGreaterThanOrEqual(Math.ceil(16 * 6.6) + 28)
    for (const id of ['material', 'supplier', 'received', 'quality']) expect(columnLine(view, id), id).toContain('autoHeight: true')
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow" title={`${main}\\n${sub}`}>\n          <span className="fw-stock-wrap">{main}</span>')
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow">\n          <span className="fw-stock-wrap" title={data.supplier?.name ?? undefined}>')
  })

  it('the documents tile reads its count on a view with no rows too (the counts are the site\'s): never "—" beside another view\'s "0"', () => {
    const page = source('./lots/list/LotsPage.tsx')
    const empty = page.slice(page.indexOf('if (ids.length === 0) {'), page.indexOf('const page = await listLotsDepth(api, { ids,'))
    expect(empty).toContain('if (keep) return')
    expect(empty).toContain('setFacts({})')
    expect(empty).toContain("setDepthCounts((await listLotsDepth(api, { view: 'ALL', siteId, f, limit: 1 })).counts)")
    // The same read the live refresh makes.
    expect(page).toContain("listLotsDepth(api, { view: 'ALL', siteId, f, limit: 1 })\n      .then((page) => setDepthCounts(page.counts))")
  })

  it('a lot: the hold\'s reason is drawn whole, its own line wrapping under the hold', () => {
    const view = lotScreen.view as ComponentType<{ model: unknown }>
    const html = renderView(view, lotScreen.cases.find((item) => item.id === 'quality-tab')!.model)
    expect(html).toContain('<span class="fw-stock-sub fw-wl-note">Venature da verificare con la conceria</span>')
    expect(source('./lots/shared/warehouse-lots.css')).toMatch(/\.fw-stock-sub\.fw-wl-note\.fw-wl-note \{\n {2}white-space: normal;\n {2}overflow-wrap: break-word;\n\}/)
  })
})

describe('owr-gh-s2-s4v-warehouse — Movements, Our warehouses, Picking & kits (V12-P11, P12, P13)', () => {
  it('Movements: "Lot · hide" holds a whole code, the material wraps; the owner\'s columns take the room they took', () => {
    const view = source('./moves/view/MovesView.tsx')
    const widths = minWidths(view, "{ colId: 'when'", 'actionsColumn<LedgerRow>({')
    expect(widths).toEqual({ when: 155, reason: 140, material: 135, lot: 160, route: 130, quantity: 105, balance: 100, document: 150, posted: 115, value: 100 })
    // The owner (with Value, no running balance): 1,190 px of data columns, as before (1,270 with the old 80 px ⋯); the ⋯ beside
    // them is the design system's actionsColumn now (N12, 2026-12-17): it measures itself.
    expect(sum(widths, ['balance'])).toBe(1270 - 80)
    // "PROTO-LOT-KAN-01": 16 characters at ~8.1 px + the padding.
    expect(widths.lot).toBeGreaterThanOrEqual(Math.ceil(16 * 8.1) + 28)
    expect(columnLine(view, 'material')).toContain('autoHeight: true')
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow">\n          <span className="fw-stock-wrap" title={`${data.item.code} · ${data.item.name}`}>')
  })

  it('Our warehouses: the shipment\'s number goes to the next line whole', () => {
    const css = source('./ready-to-ship/ready-to-ship.css')
    expect(css).toContain('.fw-ows-bs a { white-space: nowrap; }')
    expect(source('./our-warehouses/view/OurWarehousesView.tsx')).toMatch(/<Link className="fw-ows-bs" href=\{shipmentHref\}>\s*\{row\.number\}\s*<\/Link>/)
  })

  it('Picking & kits: the kit\'s chips wrap and the row grows; the widths stay (Style keeps its room)', () => {
    const view = source('./picking/list/view/PickingListView.tsx')
    expect(columnLine(view, 'kit')).toContain("minWidth: 120, flex: 0.8, autoHeight: true, cellRenderer: KitCell")
    expect(view).toContain('<span className="fw-stock-cell fw-stock-grow">\n          <span className="fw-pk-chips">\n            <KitPill status={data.kit.status} />')
    expect(view).not.toContain("{' '}\n                <Tag tone=\"success\"")
    expect(source('./picking/picking.css')).toMatch(/\.fw-pk-chips \{\n {2}display: flex;\n {2}flex-wrap: wrap;\n {2}align-items: center;\n {2}gap: var\(--nds-space-4\);\n {2}min-width: 0;\n\}/)
  })
})

describe('owr-gh-s2-s4v-warehouse — Transfers and a transfer (V12-P29, P30)', () => {
  it('Transfers: a whole header, a whole DDT number, "Between two companies" wraps; the columns fit the card at 1440', () => {
    const view = source('./transfers/list/view/TransfersListView.tsx')
    const widths = minWidths(view, "{ colId: 'number'", 'actionsColumn<TransferRow>({')
    expect(widths).toEqual({ number: 150, from: 150, to: 150, status: 140, lines: 80, shipOn: 110, expectedOn: 150, ddt: 140, differences: 120 })
    expect(sum(widths) + ACTIONS_MENU).toBeLessThanOrEqual(ROOM_1440)
    for (const id of ['shipOn', 'expectedOn']) expect(columnLine(view, id), id).toContain('wrapHeaderText: true, autoHeaderHeight: true')
    expect(columnLine(view, 'number')).toContain('autoHeight: true')
    expect(view).toContain('<span className="fw-trf-cell is-grow">\n          <Link className="fw-trf-link fw-trf-code" href={href(data)}>')
    const css = source('./transfers/transfers.css')
    expect(css).toMatch(/\.fw-trf-cell\.is-grow \{\n {2}padding-block: var\(--nds-space-4\);\n\}/)
    expect(css).toMatch(/\.fw-trf-cell\.is-grow > \.fw-trf-hint \{\n {2}white-space: normal;\n {2}overflow-wrap: break-word;\n\}/)
  })

  it('a transfer: "Available at source" whole (the Italian wraps), the lot code whole; the columns fit the card at 1440', () => {
    const view = source('./transfers/record/view/LinesTab.tsx')
    const widths = minWidths(view, "{ colId: 'seq'", 'actionsColumn<LineView>({')
    expect(widths).toEqual({ seq: 64, material: 180, colour: 100, lot: 160, hide: 120, quantity: 150, available: 170, picked: 130, state: 120 })
    expect(sum(widths) + ACTIONS_MENU).toBeLessThanOrEqual(ROOM_1440)
    expect(columnLine(view, 'available')).toContain('wrapHeaderText: true, autoHeaderHeight: true')
  })
})

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { Department } from '../../../../lib/department/model'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { BasketCard } from '../../../../lib/production/baskets-board'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { asBoardCard } from '../../../production/baskets/BasketWindowHost'
import { LINE_BLK, LINE_RED, order } from '../_demo/fixtures'
import { abilitiesOf } from '../model'
import { base } from './fixtures'
import { ORDER_FLOW_NS } from './flow-words'
import { CONFIRMED_READ, ready } from './overview/fixtures'
import { linesProgressOf, lineWhereOf } from './overview/lines-progress'
import { kindWordsFor, lineLabelsOf } from '../../../../lib/order-lines/line-label' // owr-a-f15b (W10)
import type { OrderRecordModel } from './record-model'
import { FlowProgressCard } from './view/overview/FlowProgressCard'
import { BasketRows } from './view/production/FlowProduction'
import { WorkOrdersSection } from './view/production/WorkOrdersSection'

/**
 * owr-ord-fin1 (finish audit OFFICE-ORDERS rows 4, 7, 9; the prototype order-workflow-2026-11-25) — the office order page as P draws it:
 *   row 4  Overview › "Progress by line" in production (rec.js:103, :71): pic · Piece · Where it is · Basket · Worker, "N lines, N pieces.",
 *          All lines — no stage counts
 *   row 7  Production › Baskets (rec.js:450-453): the code and "Move or give…" / "Open" open the office basket window (office.js:173-179),
 *          the Baskets board's own — never the work order's page
 *   row 9  the Baskets head has only "Print again…" (rec.js:443, :448): no "Make work orders" on the real page (it stays in the Lines'
 *          More ▾, each line's ⋯ and the band's ⋯ — owr-buildc-f6 row 19: no longer in Linked records on the real page)
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const CUT = { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'dept-2' } as unknown as Department
const SEW = { no: 3, tone: 'pink', icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'dept-3' } as unknown as Department
const card = (over: Partial<BasketCard> & { readonly bundleId: string }): BasketCard => ({ code: `BN-${over.bundleId}`, state: 'WAITING', progress: { done: 0, total: 6 }, late: null, worker: null, ...over }) as BasketCard
type Flow = NonNullable<OrderRecordModel['flow']>
/** owr-a-f15b (F15 W10): the demo order's lines as the order read now says them — each style's kind (both lines are jackets). */
const jackets = <L extends { readonly style: { readonly code: string; readonly name: string } | null }>(lines: readonly L[]): L[] => lines.map((line) => ({ ...line, style: line.style ? { ...line.style, productType: 'JACKET' as const } : null }) as L)

describe('owr-ord-fin1 row 4: "Progress by line" — where each line is, its basket, its worker (prototype rec.js:48-51, :71)', () => {
  const progress = (shipped: number, ordered = 3, closedShort = 0) => ({ progress: { ordered, shipped, closedShort } }) as unknown as Parameters<typeof lineWhereOf>[0]
  it('where: the department of the basket furthest behind; Ready to ship when none is left; the life with no basket; shipped first', () => {
    const behind = { card: card({ bundleId: '1', progress: { done: 1, total: 6 } }), dept: SEW }
    const ahead = { card: card({ bundleId: '2', progress: { done: 4, total: 6 } }), dept: CUT }
    expect(lineWhereOf(progress(0), [ahead, behind])).toEqual({ kind: 'dept', dept: SEW })
    expect(lineWhereOf(progress(0), [{ card: card({ bundleId: '3' }), dept: null }])).toEqual({ kind: 'ready' })
    expect(lineWhereOf(progress(0), [])).toEqual({ kind: 'life' })
    expect(lineWhereOf(progress(1), [behind])).toEqual({ kind: 'partlyShipped', shipped: 1, total: 3 })
    expect(lineWhereOf(progress(2, 3, 1), [behind])).toEqual({ kind: 'shipped' })
  })

  it('one row a goods line: its baskets found by the card\'s order line; the first one\'s code and worker; "N lines, N pieces"', () => {
    const value = order('IN_PRODUCTION')
    const baskets = [
      { card: card({ bundleId: 'a', code: 'B-0401', salesOrderLineId: LINE_BLK, worker: { name: 'Omar Khan' }, progress: { done: 2, total: 6 } }), dept: CUT },
      { card: card({ bundleId: 'b', code: 'B-0402', salesOrderLineId: LINE_BLK, progress: { done: 1, total: 6 } }), dept: SEW },
      { card: card({ bundleId: 'c', code: 'B-0999', salesOrderLineId: 'another-order-line' }), dept: SEW },
    ]
    const fee = { ...value.lines[0]!, id: 'fee-line', feeKind: 'SHIPPING', quantity: 1 }
    const out = linesProgressOf([...value.lines, fee], baskets)
    expect(out.lines).toBe(2)
    expect(out.pieces).toBe(value.lines.reduce((sum, line) => sum + line.quantity, 0))
    expect(out.rows.map((row) => [row.id, row.basket, row.worker, row.where.kind])).toEqual([
      [LINE_BLK, 'B-0401', 'Omar Khan', 'dept'],
      [LINE_RED, null, null, 'life'],
    ])
    expect(out.rows[0]!.where).toEqual({ kind: 'dept', dept: SEW })
    // owr-a-f15b (pin moved; F15 W10, P rec.js:72 lineLabel): with the order's line labels a row says "<kind> <n>"; a fee never counts;
    // without them (an older answer: no kind) the words it said before
    expect(out.rows[0]!.name).toBe('Giacca pelle demo · Nero')
    const typed = [...jackets(value.lines), fee]
    const named = linesProgressOf(typed, baskets, lineLabelsOf(typed, kindWordsFor('en', 'office')))
    expect(named.rows.map((row) => row.name)).toEqual(['Jacket 1', 'Jacket 2'])
    expect(linesProgressOf(typed, baskets, lineLabelsOf(typed, kindWordsFor('it', 'office'))).rows.map((row) => row.name)).toEqual(['Giacca 1', 'Giacca 2'])
  })

  it('the card: its mark, the answer, All lines, pic · Piece · Where it is · Basket · Worker; no stage counts; in it + en', () => {
    // owr-a-f15b (pin moved; F15 W10): the lines name their kind (the order read's style.productType) — a row says "Jacket 1"
    const plain = order('IN_PRODUCTION')
    const value = { ...plain, lines: jackets(plain.lines) }
    const flow = { legs: null, baskets: [{ card: card({ bundleId: 'a', code: 'B-0401', salesOrderLineId: LINE_BLK, worker: { name: 'Omar Khan' } }), dept: CUT }] } as unknown as Flow
    const model = { ...base('sales', value, { tab: 'overview', production: ready() }).record, flow }
    const pieces = value.lines.reduce((sum, line) => sum + line.quantity, 0)
    const en = render(createElement(FlowProgressCard, { order: value, model }), 'en')
    const text = textOf(en)
    for (const words of ['Progress by line', `2 lines, ${pieces} pieces.`, 'All lines', 'Piece', 'Where it is', 'Basket', 'Worker', 'Jacket 1', 'Jacket 2', 'B-0401', 'Omar Khan', 'Cutting', 'In production']) expect(text, words).toContain(words)
    expect(text).not.toContain('Giacca pelle demo · Nero')
    expect(en).toContain('fw-sec-tile fw-sec-tone-orange')
    expect(en).toContain('fw-flow-lw is-more')
    expect(en).toContain('?tab=lines')
    for (const gone of ['Pieces as of', 'Ordered', 'Sewn', 'Packed']) expect(text, gone).not.toContain(gone)
    const it_ = textOf(render(createElement(FlowProgressCard, { order: value, model }), 'it'))
    for (const words of ['Avanzamento per riga', `2 righe, ${pieces} capi.`, 'Tutte le righe', 'Cesto', 'Operaio', 'Giacca 1', 'Giacca 2']) expect(it_, words).toContain(words)
  })

  it('the Overview draws it in production on the real page; the words are in every catalogue', () => {
    expect(read('areas/sales/orders/record/view/OverviewTab.tsx')).toContain("{life === 'IN_PRODUCTION' ? <FlowProgressCard order={order} model={model} /> : null}")
    for (const locale of LOCALES) for (const key of ['owr.progress.lines_one', 'owr.progress.lines_other', 'owr.progress.answer', 'owr.info.progress', 'owr.baskets.moveOrGive']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

describe('owr-ord-fin1 row 7: a basket row opens the office basket window (prototype rec.js:450-453, office.js:173-179)', () => {
  const baskets = [{ card: card({ bundleId: 'a', code: 'B-0401' }), dept: CUT }]
  it('the code is a button and the row\'s last button says "Move or give…" (who may move or give) or "Open"; no work order page', () => {
    const moving = render(createElement(BasketRows, { baskets, mayMove: true, onOpen: () => undefined }), 'en')
    expect(textOf(moving)).toContain('Move or give…')
    expect(moving).toMatch(/<button[^>]*>B-0401<\/button>/)
    expect(moving).not.toContain('href=')
    const reading = render(createElement(BasketRows, { baskets, mayMove: false, onOpen: () => undefined }), 'en')
    expect(textOf(reading)).toContain('Open')
    expect(textOf(reading)).not.toContain('Move or give…')
    expect(textOf(render(createElement(BasketRows, { baskets, mayMove: true, onOpen: () => undefined }), 'it'))).toContain('Sposta o assegna…')
    // owr-a-f15b (pin moved; F15 W10, P rec.js:43 pieceName): the Piece is the basket's order line's name ("Jacket 1"); none given: the card's label
    const labelled = [{ card: card({ bundleId: 'a', code: 'B-0401', label: 'Giacca pelle demo', salesOrderLineId: LINE_RED }), dept: CUT }]
    const pieceOf = (entry: BasketCard) => (entry.salesOrderLineId === LINE_RED ? 'Jacket 2' : null)
    expect(textOf(render(createElement(BasketRows, { baskets: labelled, mayMove: false, onOpen: () => undefined, pieceOf }), 'en'))).toContain('Jacket 2')
    expect(textOf(render(createElement(BasketRows, { baskets: labelled, mayMove: false, onOpen: () => undefined, pieceOf }), 'en'))).not.toContain('Giacca pelle demo')
    expect(textOf(render(createElement(BasketRows, { baskets: labelled, mayMove: false, onOpen: () => undefined }), 'en'))).toContain('Giacca pelle demo')
  })

  it('"Move or give…" for who may move a basket or give it to a worker; sales reads', () => {
    for (const right of ['production.baskets.move', 'production.baskets.route', 'production.dispatch.manage']) expect(abilitiesOf(['orders.view', right]).moveBaskets, right).toBe(true)
    expect(abilitiesOf(['orders.view', 'orders.manage', 'workorders.view']).moveBaskets).toBe(false)
  })

  it('the order page\'s basket (the same board answer) is the window\'s card; a basket with no code opens nothing', () => {
    const raw = { ...card({ bundleId: 'a', code: 'B-0401' }), customer: { code: 'C-01', name: 'Moto Rossi' }, step: { operationId: 'op-1', department: null }, flags: { problem: null }, salesOrderId: 'order-1' }
    expect(asBoardCard(raw)).toMatchObject({ bundleId: 'a', code: 'B-0401', salesOrderId: 'order-1', customer: { name: 'Moto Rossi' } })
    expect(asBoardCard({ bundleId: 'a', code: null })).toBeNull()
  })

  it('ONE window: the Baskets board and the order page mount the same host; the window itself only there', () => {
    const files: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx$/.test(name) && !/\.test\./.test(name)) files.push(path)
      }
    }
    walk(SRC)
    const mounting = (tag: string) => files.filter((file) => new RegExp(`<${tag}[\\s/>]`).test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file).split(sep).join('/')).sort()
    // owr-a-f8b (pin moved; row 26): the order page's ONE window moved up from Work orders into the Production tab's own provider
    // (view/production/basket-window.tsx) — Production now's "Open the problem" and a Baskets row open it
    expect(mounting('BasketWindowHost')).toEqual(['areas/production/baskets/BasketsBoardPage.tsx', 'areas/sales/orders/record/view/production/basket-window.tsx'])
    expect(mounting('BasketWindow')).toEqual(['areas/production/baskets/BasketWindowHost.tsx'])
    const section = read('areas/sales/orders/record/view/production/basket-window.tsx')
    expect(section).toContain('onChanged={() => actions?.flow?.onBaskets?.()}')
    expect(section).toContain('people={model.flow?.basketPeople ?? []}')
    expect(section).not.toContain('workOrderHref={(id) =>')
    expect(read('areas/sales/orders/record/view/ProductionTab.tsx')).toContain('<BasketWindowProvider model={model} actions={actions}>')
  })
})

describe('owr-ord-fin1 row 9: the Baskets head has no "Make work orders" on the real page (prototype rec.js:443, :448)', () => {
  const value = order('CONFIRMED')
  const owner = (flow: Flow | null) => ({ ...base('owner', value, { tab: 'production', production: ready(CONFIRMED_READ) }).record, flow })
  it('with the flow\'s reads (the real page) no Make work orders in the section; the older face keeps it', () => {
    const real = textOf(render(createElement(WorkOrdersSection, { order: value, model: owner({ legs: null, baskets: [] } as unknown as Flow) }), 'en'))
    expect(real).toContain('Baskets')
    expect(real).not.toContain('Make work orders')
    const older = textOf(render(createElement(WorkOrdersSection, { order: value, model: owner(null) }), 'en'))
    expect(older).toContain('Make work orders')
  })
  // owr-buildc-f6 (row 19, pin moved): the real page's Linked records draw no door — the make door is the band's ⋯ and each line's ⋯
  // (owr-s4-f7c-more: on the real page the Lines' More ▾ only for a reader on the read table — the planner; owr-s4-f7c-more.vitest).
  it('the same dialog stays in the band\'s ⋯ (in production) and each line\'s ⋯ (the planner: the Lines tab\'s button)', () => {
    expect(read('areas/sales/orders/record/view/production/WorkOrdersSection.tsx')).toContain('const showMake = !model.flow && mayMake && model.can.makeWorkOrders')
    expect(read('areas/sales/orders/record/line-moves.ts')).toContain("push('make', 'pieces', held, target.lineIds, short?.lineId ?? open[0]?.id ?? first)")
    // owr-buildc-lk1 (pin moved): the real page draws the ONE Linked row (no door cell); only the older face's list has the builder's doors.
    expect(read('areas/sales/orders/record/view/overview/LinkedCard.tsx')).toContain('doors={row.door ? <DoorView door={row.door} model={model} actions={actions} /> : null}')
    expect(read('areas/sales/orders/record/view/OrderRecordView.tsx')).toContain("...(makeInMenu(order, linesNotInProduction(order)) ? [{ id: 'make', label: t('bandMenu.makeWorkOrders')")
    // The Lines tab: the planner (no line to change) has it as a button of its own under the grid; who changes lines in each line's ⋯.
    expect(read('areas/sales/orders/record/view/LinesTab.tsx')).toContain('!can.manage && can.makeWorkOrders && MAKE_STATUSES.includes(order.status)')
    expect(read('areas/sales/orders/record/view/LinesTab.tsx')).toContain('onClick={() => actions?.makeWorkOrders?.onOpen?.()}')
  })
})

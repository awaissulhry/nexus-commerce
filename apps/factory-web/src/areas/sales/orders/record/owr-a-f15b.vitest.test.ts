import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { kindWordsFor, lineLabelsOf } from '../../../../lib/order-lines/line-label'
import { LINE_BLK, LINE_RED, order } from '../_demo/fixtures'
import { orderLineSchema, type Order } from '../api'
import { pieceRowsOf } from './shipments/look'
import { basketsOf, type OrderBasketsBoard } from '../../../../lib/production/baskets-board'
import { nowSentenceOf, readyOfBaskets } from './production/flow-now'

/**
 * owr-a-f15b (F15 W10; prototype rec.js:61 `lineLabel`, "Race suit 1") — the office order page names a line by its kind and its place among
 * the order's goods lines at: Progress by line (FlowProgressCard, owr-ord-fin1), Where it is now's lines (WhereCard), Baskets › Piece and
 * the Baskets answer (WorkOrdersSection), Route of each line (ProductionTab → S4's part, line.vitest), Shipments › Where every garment is
 * (look.ts). A line whose kind is not known keeps the words it said before. Materials, What we make it to, Lines, Changes, the health
 * sentence and the older faces keep theirs (not F15).
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const typed = (value: Order): Order => ({ ...value, lines: value.lines.map((line) => ({ ...line, style: line.style ? { ...line.style, productType: 'JACKET' as const } : null })) })

describe('owr-a-f15b: the order read\'s line carries its style\'s kind', () => {
  const raw = (style: unknown) => ({ ...order('IN_PRODUCTION').lines[0]!, style })
  it('style.productType parsed; a kind this web does not know reads as none; an older answer without it parses as before', () => {
    expect(orderLineSchema.parse(raw({ code: 'RS-01', name: 'Made-up race suit', productType: 'SUIT' })).style).toEqual({ code: 'RS-01', name: 'Made-up race suit', productType: 'SUIT' })
    expect(orderLineSchema.parse(raw({ code: 'RS-01', name: 'Made-up race suit', productType: 'CAPE' })).style?.productType).toBeNull()
    expect(orderLineSchema.parse(raw({ code: 'RS-01', name: 'Made-up race suit' })).style?.productType ?? null).toBeNull()
    expect(orderLineSchema.parse(raw(null)).style).toBeNull()
  })
})

describe('owr-a-f15b: Shipments › Where every garment is names a piece row by its line (P ship.js:34 → rec.js:61)', () => {
  const cells = [
    { lineId: LINE_BLK, size: '50', buckets: { ready: 2, making: 1, closed: 0, planned: 0 } },
    { lineId: LINE_RED, size: '52', buckets: { ready: 0, making: 3, closed: 0, planned: 0 } },
  ]
  it('with the order\'s labels: "Jacket 1" · "Jacket 2"; without them (no kind known): the style code · colour as before', () => {
    const value = typed(order('IN_PRODUCTION'))
    const shown = { ...value, chain: { ...value.chain, shipments: [] } }
    const where = { mode: 'counted' as const, split: true }
    const labelled = pieceRowsOf(shown, where, cells, null, null, lineLabelsOf(shown.lines, kindWordsFor('en', 'office')))
    expect(labelled.map((row) => [row.part, row.label, row.size])).toEqual([
      ['ready', 'Jacket 1', '50'],
      ['making', 'Jacket 1', '50'],
      ['making', 'Jacket 2', '52'],
    ])
    expect(pieceRowsOf(shown, where, cells, null, null, lineLabelsOf(shown.lines, kindWordsFor('it', 'office'))).map((row) => row.label)).toEqual(['Giacca 1', 'Giacca 1', 'Giacca 2'])
    const before = pieceRowsOf(shown, where, cells, null, null)
    expect(before.map((row) => row.label)).toEqual(['DEMO-JKT-01 · Nero', 'DEMO-JKT-01 · Nero', 'DEMO-JKT-01 · Rosso'])
  })
})

describe('owr-a-f15b: each named place reads the ONE helper (lib/order-lines/line-label)', () => {
  it('Where it is now\'s lines, the Baskets\' Piece and answer, the Route, Shipments — the label first, the old words when none', () => {
    const where = read('areas/sales/orders/record/view/overview/WhereCard.tsx')
    expect(where).toContain('const labels = useLineLabels(order.lines)')
    expect(where).toContain("name: labels.get(line.id) ?? [line.style?.name ?? line.description ?? line.kind, line.colourway?.name].filter(Boolean).join(' · ')")
    const baskets = read('areas/sales/orders/record/view/production/WorkOrdersSection.tsx')
    expect(baskets).toContain('const labels = useLineLabels(order.lines)')
    expect(baskets).toContain('card.salesOrderLineId ? (labels.get(card.salesOrderLineId) ?? null) : null')
    expect(baskets).toContain("lines: order.lines.filter((line) => !line.feeKind && !line.takenOut /* s2-lines-tabs (R6) */).map((line) => labels.get(line.id) ?? [line.style?.name ?? line.description ?? line.kind, line.colourway?.name].filter(Boolean).join(' · '))")
    expect(read('areas/sales/orders/record/view/overview/FlowProgressCard.tsx')).toContain('linesProgressOf(order.lines, model.flow.baskets, labels)')
    expect(read('areas/sales/orders/record/view/ProductionTab.tsx')).toContain('<RouteOfEachLinePart companyId={order.companyId} orderId={order.id} lineLabels={lineLabels} />')
    expect(read('areas/products/_shared/parts/RouteOfEachLinePart.tsx')).toContain("lineRowsOf(answer, looks, fixed, (no) => sayDept('unknown', { no }), lineLabels)")
    expect(read('areas/sales/orders/record/shipments/view/WhereSection.tsx')).toContain('atWarehouse, received, labels)')
  })

  it('the places F15 leaves (Materials, What we make it to, the health sentence) do not read it', () => {
    for (const path of ['areas/sales/orders/record/production/materials.ts', 'areas/sales/orders/record/view/production/MakeToSection.tsx', 'areas/sales/orders/record/production/now.ts']) expect(read(path), path).not.toContain('order-lines/line-label')
  })
})

// owr-a-f15b (F15, S2's yes; PR 1's gap): a basket at an outside step (S5's board `elsewhere`) is not ready.
describe('a basket at an outside step is never ready (basketsOf · Production now · Ready k of n)', () => {
  const card = (bundleId: string, done: number) => ({ bundleId, progress: { done, total: 6 } })
  const board = { columns: [], elsewhere: [card('B-OUT', 3)], readyToShip: [card('B-RDY', 6)] } as unknown as OrderBasketsBoard

  it('basketsOf marks the outside ones; a ready one stays unmarked', () => {
    expect(basketsOf(board, 'en').map((entry) => [entry.card.bundleId, entry.dept, entry.outside === true])).toEqual([
      ['B-OUT', null, true],
      ['B-RDY', null, false],
    ])
  })

  it('only outside (and ready) baskets: no "Every piece is ready." — no sentence; Ready counts only the ready one', () => {
    const baskets = basketsOf(board, 'en')
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets, locale: 'en' })).toEqual({ kind: 'none' })
    expect(readyOfBaskets(baskets)).toEqual({ ready: 1, of: 2 })
    // every basket ready: as before
    const ready = basketsOf({ ...board, elsewhere: [] } as unknown as OrderBasketsBoard, 'en')
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: ready, locale: 'en' })).toEqual({ kind: 'waitsRelease' })
    expect(nowSentenceOf({ status: 'READY', baskets: ready, locale: 'en' })).toEqual({ kind: 'allReady' })
  })
})

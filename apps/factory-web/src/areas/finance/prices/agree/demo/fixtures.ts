import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import type { PriceLine, PriceOrder } from '../../../../../lib/prices-sheet/schema'
import { WithMessages } from '../../../../../record-panels/i18n'
import { inShell, PREFIX } from '../../../_demo/fixtures'
import { PricesTopView, type PricesTab } from '../../top/PricesTopView'
import { rowKey, rowsOf } from '../model'
import { AgreeView, type AgreeModel } from '../view/AgreeView'

/** Do we agree? Every name, number and price is made up. */
type Source = PriceLine['factory']['source']
const line = (lineId: string, product: string, material: string | null, pieces: number, theirs: string | null, ours: string | null, source: Source = 'AGREED', agreed: string | null = ours): PriceLine => ({
  lineId,
  seq: 10,
  product,
  material,
  pieces,
  own: { price: theirs, total: null, editable: false, why: null, version: 1 },
  factory: { price: ours, total: null, source: ours === null ? null : source, agreed, step: null, version: 3 },
  equal: theirs === null || ours === null ? null : Number(theirs) === Number(ours) ? 'EQUAL' : 'NOT_EQUAL',
  diff: null,
  picture: null,
  where: null,
})
const order = (id: string, kind: PriceOrder['kind'], number: string, life: string, customer: string, lines: PriceLine[]): PriceOrder => ({ kind, id, number, subject: '', life, version: 1, customer: { id: `c-${customer}`, code: 'DEMO', name: customer }, picture: null, lines, totals: { pieces: 0, own: null, factory: null, compared: 0, unequal: 0, open: 0, diff: '0' } })
export const ORDERS: PriceOrder[] = [
  order('o1', 'ORDER', 'DEMO-SO-0109', 'CONFIRMED', 'Demo Moto Club', [line('l1', 'Jacket', 'Cowhide', 2, '190', '210', 'HAND', '210'), line('l2', 'Gloves', 'Kangaroo', 12, '45', '45')]),
  order('o2', 'ORDER', 'DEMO-SO-0107', 'IN_PRODUCTION', 'Demo Racing', [line('l3', 'Race suit', 'Kangaroo', 1, '480', '500', 'HAND', '520'), line('l4', 'Race suit', null, 1, '500', null), line('l5', 'Race suit', 'Cowhide', 1, '560', '560')]),
  order('o3', 'SENT', 'DEMO-RQ-0021', 'SENT', 'Demo Riders', [line('l6', 'Race suit', 'Cowhide', 1, null, null)]),
  order('o4', 'ORDER', 'DEMO-SO-0088', 'SHIPPED', 'Demo Track Days', [line('l7', 'Hoodie', 'Cotton', 48, '27', '28', 'LIST', null), line('l8', 'T-shirt', 'Cotton', 48, null, '14', 'LIST', null)]),
]
const EQUAL = [ORDERS[0]!, ORDERS[1]!].map((entry) => ({ ...entry, lines: entry.lines.filter((one) => one.equal === 'EQUAL') }))
export const topOf = (tab: PricesTab, prices = true) => createElement(WithMessages, { namespaces: ['finance-prices'], children: createElement(PricesTopView, { prefix: PREFIX, tab, notEqual: prices ? 3 : null, tabs: { agree: prices, agreed: prices, lists: true } }) })
const base: AgreeModel = { prefix: PREFIX, rows: rowsOf({ orders: ORDERS }), failed: false, cut: null, show: 'all', query: '', filtered: false, mayChange: true, picked: new Set(), busy: new Set() }
function AgreeDesign({ model }: { model: Partial<AgreeModel> }) {
  return inShell('/finance/prices-by-customer', createElement(AgreeView, { model: { ...base, ...model }, top: topOf('agree') }))
}

export const designScreen = defineDesignScreen<Partial<AgreeModel>>({
  screen: 'SCR-151P',
  title: 'Do we agree? Their price beside ours, what is not equal on top',
  view: AgreeDesign,
  cases: [
    { id: 'lines', label: 'Lines in their groups', note: 'What is not equal stands on top; an order past ready keeps its price.', model: {} },
    { id: 'picked', label: 'Two lines picked', note: 'The foot takes their price on both.', model: { picked: new Set([rowKey(ORDERS[0]!, ORDERS[0]!.lines[0]!), rowKey(ORDERS[1]!, ORDERS[1]!.lines[0]!)]) } },
    { id: 'going', label: 'Their price on its way, line after line', note: 'The foot says how far it is.', model: { far: { at: 2, all: 3 }, picked: new Set([rowKey(ORDERS[0]!, ORDERS[0]!.lines[0]!), rowKey(ORDERS[1]!, ORDERS[1]!.lines[0]!)]) } },
    { id: 'equal', label: 'All prices are equal', note: 'The sentence, and the equal lines.', model: { rows: rowsOf({ orders: EQUAL }) } },
    { id: 'reader', label: 'Reads only', note: 'No field, no button; one sentence says who changes it.', model: { mayChange: false } },
    { id: 'reading', label: 'Reading', note: 'No number before there is one.', model: { rows: null } },
    { id: 'failed', label: 'Could not be read', note: 'Try again.', model: { rows: null, failed: true } },
  ],
})

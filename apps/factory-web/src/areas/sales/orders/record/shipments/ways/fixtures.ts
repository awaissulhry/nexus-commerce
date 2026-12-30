import { defineDesignScreen } from '../../../../../../lib/design/design-screen'
import { waysOf, type TogetherRow, type WarehouseChoice } from './model'
import { ShipWaysView, type ShipWaysViewModel } from './view/ShipWaysView'

/**
 * owb-ss3 step 3.1 (look-matched in owb-ss-lm1b) — the window "Ship the whole order" in the design index (`/design/SCR-owb-ship-ways`): the three ways, together
 * with the customer's other ready orders (one may, one may not), to our warehouse first, made (Open it in Warehouse to pack and send),
 * no other order ready, nothing ready, a role that does not plan. Made-up data only (Brand Alpha, example numbers).
 */

const ROWS: readonly TogetherRow[] = [
  { salesOrderId: 'so-2', number: 'SO-2026-0102', customerRef: 'PO-ALPHA-13', pieces: 4, held: null },
  { salesOrderId: 'so-3', number: 'SO-2026-0103', customerRef: null, pieces: 2, held: { key: 'shipOrders.cannotJoin', ns: 'depth' } },
]
const WAREHOUSES: readonly WarehouseChoice[] = [
  { siteId: 'wh-1', name: 'Milan warehouse', city: 'Milan' },
  { siteId: 'wh-2', name: 'Lisbon warehouse', city: 'Lisbon' },
]
const NONE_HELD = { ALONE: null, TOGETHER: null, OUR_WAREHOUSE: null }
const base: ShipWaysViewModel = {
  open: true,
  state: 'ready',
  readProblem: null,
  order: { id: 'so-1', number: 'SO-2026-0101', title: 'Club jacket', customer: 'Brand Alpha', pieces: 12 },
  ways: waysOf({ rows: ROWS, warehouses: WAREHOUSES }),
  rows: ROWS,
  warehouses: WAREHOUSES,
  choice: { way: null, ticked: ['so-2'], siteId: 'wh-1' },
  held: NONE_HELD,
  busy: false,
  writeProblem: null,
  made: null,
}

export const designScreen = defineDesignScreen<ShipWaysViewModel>({
  screen: 'SCR-owb-ship-ways',
  title: 'Ship the whole order — alone · together · to our warehouse first (owb-ss3)',
  view: ShipWaysView,
  cases: [
    { id: 'choose', label: 'The three ways (office.js "How do you ship it?")', model: base, note: 'A press on a way makes the shipment at once; with two warehouses, the one it goes to is pressed under the ways.' },
    { id: 'together', label: 'Making it: together with SO-2026-0102', model: { ...base, choice: { ...base.choice, way: 'TOGETHER' }, busy: true, held: { ALONE: { key: 'ways.held.busy' }, TOGETHER: null, OUR_WAREHOUSE: { key: 'ways.held.busy' } } }, note: 'The pressed way is marked; the others wait.' },
    { id: 'warehouse', label: 'One warehouse of our own', model: { ...base, warehouses: [WAREHOUSES[0]!], ways: waysOf({ rows: ROWS, warehouses: [WAREHOUSES[0]!] }) }, note: 'No pick: “To our warehouse first” goes to the only one.' },
    { id: 'where-none', label: 'Where does it go? The customer has no delivery address yet', model: { ...base, where: { choices: [], mayAdd: true, failed: null } }, note: 'Asked in the place of the ways, for the way that was pressed; "Pack…" on Shipping asks the same.' },
    { id: 'where-several', label: 'Where does it go? One of several', model: { ...base, where: { choices: [{ id: 'a', name: 'Shop', line: 'Via Esempio 1, 20100 Milano, IT' }, { id: 'b', name: null, line: 'Seed Street 2, 8001 Zürich, CH' }], mayAdd: true, failed: null } } },
    { id: 'where-no-right', label: 'Where does it go? A role that does not read the customer’s addresses', model: { ...base, where: { choices: null, mayAdd: false, failed: 'NO_RIGHT' } } },
    { id: 'where-lost', label: 'Where does it go? The addresses did not come', model: { ...base, where: { choices: null, mayAdd: true, failed: 'LOST' } } },
    { id: 'made', label: 'Made: a draft', model: { ...base, state: 'made', made: { number: 'SH-2026-0044', href: '/w/DEMO/warehouse/shipments/sh-44', way: 'ALONE' } }, note: 'Close, and Open it in Warehouse to pack and send.' },
    { id: 'alone-only', label: 'No other order ready, no warehouse of our own', model: { ...base, rows: [], warehouses: [], ways: waysOf({ rows: [], warehouses: [] }), held: { ALONE: null, TOGETHER: { key: 'ways.together.none' }, OUR_WAREHOUSE: { key: 'ways.warehouse.none' } } } },
    { id: 'nothing', label: 'Nothing of this order is ready', model: { ...base, order: { id: 'so-1', number: 'SO-2026-0101', title: 'Club jacket', customer: 'Brand Alpha', pieces: 0 }, held: { ALONE: { key: 'ways.held.nothing' }, TOGETHER: { key: 'ways.held.nothing' }, OUR_WAREHOUSE: { key: 'ways.held.nothing' } } } },
    { id: 'no-right', label: 'A role that does not plan shipments', model: { ...base, held: { ALONE: { key: 'ways.held.noRight' }, TOGETHER: { key: 'ways.held.noRight' }, OUR_WAREHOUSE: { key: 'ways.held.noRight' } } } },
  ],
})

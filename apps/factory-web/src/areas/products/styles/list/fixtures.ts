import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { CAN, GRAINS, PREFIX, ROWS } from '../demo/fixtures'
import type { StylesListViewModel, TypeChip } from './list-model'
import { StylesListView } from './view/StylesListView'

/**
 * SCR-040 Styles — made-up data only (PLAN §3.1): an invented factory's nine styles (jackets, trousers, gloves, a suit,
 * a vest; one archived, two drafts). Cases per role: the Owner and the product office (create, archive), the production
 * manager (makes BOM and routing; the list is the same), sales (reads; New style held with its reason).
 */

const open = ROWS.filter((row) => row.status !== 'ARCHIVED')
/** owr-s4-f1 (finish row 1): the factory's own product types, as the prototype's (core.js:201 KIND_WORD) — made-up ids. */
const typeId = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const TYPES: readonly TypeChip[] = [
  { id: typeId(1), name: 'Race suit', productType: 'SUIT' },
  { id: typeId(2), name: 'Jacket', productType: 'JACKET' },
  { id: typeId(3), name: 'Gloves', productType: 'GLOVES' },
  { id: typeId(4), name: 'Hoodie', productType: 'OTHER' },
  { id: typeId(5), name: 'T-shirt', productType: 'OTHER' },
  { id: typeId(6), name: 'Molded part', productType: 'OTHER' },
]
const base: StylesListViewModel = {
  prefix: PREFIX,
  can: CAN.owner,
  grains: GRAINS.owner,
  filters: { view: 'open', q: '', type: '', ppe: '', f: '' },
  types: TYPES,
  rows: { items: open, more: false, count: open.length, problem: null },
  tiles: { open: 8, orders: 2, drafts: 2, waiting: 2, active: 6, archived: 1 },
  updates: 0,
  busy: false,
  notice: null,
}

const NOT_SAID = open.slice(0, 3).map((row, index) => ({ ...row, ppeCategory: index === 2 ? ('NOT_PPE' as const) : ('CATEGORY_II' as const), protectionSaid: false, ppeStandard: null, ppeClass: null }))

const SAID_NO = open.slice(0, 2).map((row) => ({ ...row, ppeCategory: 'NOT_PPE' as const, protectionSaid: true, unsureNo: true as const, ppeStandard: null, ppeClass: null }))

export const designScreen = defineDesignScreen<StylesListViewModel>({
  screen: 'SCR-040',
  title: 'Products',
  view: StylesListView,
  cases: [
    { id: 'owner', label: 'Owner: the open styles', model: base, note: 'Tiles = saved filters; the code is a real link; Version shows "Rev 2 released · Rev 3 draft"; "Ready to make" counts what each style still lacks.' },
    { id: 'product', label: 'Product office', model: { ...base, can: CAN.product, grains: GRAINS.product }, note: 'The same list: creates, archives, exports. No price or margin grain: no money column.' },
    { id: 'production', label: 'Production manager', model: { ...base, can: CAN.production, grains: GRAINS.production }, note: 'No money anywhere on the list: no agreed price, no margin column.' },
    { id: 'sales', label: 'Sales (reads)', model: { ...base, can: CAN.sales, grains: GRAINS.sales }, note: 'New product… held with its reason; Archive N held in the selection bar. The agreed price (price grain) and the margin (margin grain).' },
    { id: 'prices', label: 'owb-pd4: agreed price and margin', model: base, note: 'The agreed price range over every customer (price grain) and the margin from the kept cost, or "rough standard of its kind" (margin grain); "No agreed price" and "—" when none.' },
    { id: 'designer', label: 'owb-pd4: the designer', model: { ...base, can: CAN.designer, grains: GRAINS.production }, note: 'New product (product.drafts.edit); no Duplicate, no Archive; no money columns.' },
    { id: 'phone', label: 'W2a: phone card list', model: { ...base, phone: true }, note: 'owb-pd-lm1: below 720 px (375 px: no sideways scroll) each row is a card — box, picture, name and code, then Type │ Status, Version │ Sizes, Protection │ Orders, Agreed price │ Margin with their grains; the chips above wrap.' },
    { id: 'phone-empty', label: 'W2a: phone, nothing matches', model: { ...base, phone: true, filters: { view: 'open', q: '', type: TYPES[5]!.id, ppe: '', f: '' }, rows: { items: [], more: false, count: 0, problem: null } } },
    { id: 'phone-error', label: 'W2a: phone, could not load', model: { ...base, phone: true, rows: { items: null, more: false, count: null, problem: 'problem.read.unavailable' } } },
    { id: 'selected', label: 'Two rows selected', model: { ...base, selected: [ROWS[1]!.id, ROWS[3]!.id] }, note: 'owb-pd-wf1: the bulk bar comes above the table; owr-s4-11: Export the list (CSV) and Archive as the design, then Set season and Add to project (kept); the header box is mixed.' },
    { id: 'not-said', label: 'Nobody said yet if they protect: three ticked', model: { ...base, filters: { ...base.filters, f: 'ppe:NOT_SAID' }, rows: { items: NOT_SAID, more: false, count: NOT_SAID.length, problem: null }, selected: NOT_SAID.map((row) => row.id) }, note: '"Do these 3 protect the rider?" opens the window with their names: one answer for all that are ticked.' },
    { id: 'said-no', label: 'Said no without a reason, but it can protect: two ticked', model: { ...base, filters: { ...base.filters, f: 'ppe:NO_CAN_PROTECT' }, rows: { items: SAID_NO, more: false, count: SAID_NO.length, problem: null }, selected: SAID_NO.map((row) => row.id) }, note: 'The same press as for the ones nobody spoke about: a "no" asks its reason now, a "yes" asks nothing.' },
    { id: 'selected-held', label: 'Selection with an archived style', model: { ...base, filters: { ...base.filters, view: 'all' }, rows: { items: ROWS, more: false, count: ROWS.length, problem: null }, selected: [ROWS[2]!.id, ROWS[8]!.id] }, note: 'Archive is held: one of them is archived already.' },
    { id: 'tile-waiting', label: 'Chip: ready for release', model: { ...base, filters: { ...base.filters, view: 'waiting' }, rows: { items: ROWS.filter((row) => row.draftRevision !== null && row.status !== 'ARCHIVED'), more: false, count: 3, problem: null } }, note: 'The pressed tile is the saved filter; its chip shows in the filter row.' },
    { id: 'filtered', label: 'Filtered: gloves', model: { ...base, filters: { view: 'open', q: '', type: TYPES[2]!.id, ppe: '', f: '' }, rows: { items: open.filter((row) => row.productType === 'GLOVES'), more: false, count: open.filter((row) => row.productType === 'GLOVES').length, problem: null } } },
    { id: 'many', label: 'More than a page', model: { ...base, rows: { items: open, more: true, count: 134, problem: null } }, note: 'owb-pd-wf1: the head counts 134; Show more under the table (the keys are in the head\'s ⓘ).' },
    { id: 'updates', label: 'Live changes waiting', model: { ...base, updates: 3 }, note: 'Rows never move under the cursor: "3 updates · Show".' },
    { id: 'notice', label: 'After archiving two', model: { ...base, notice: { key: 'notice.archivedMany', tone: 'success', params: { count: 2 } } } },
    { id: 'orders', label: 'Chip: new from orders', model: { ...base, filters: { ...base.filters, view: 'orders' }, rows: { items: ROWS.filter((row) => row.status === 'DRAFT'), more: false, count: 2, problem: null } }, note: 'The empty drafts that an order or the portal made: each row fills itself ("Fill it…") from a product like it.' },
    { id: 'orders-none', label: 'Chip: new from orders, none', model: { ...base, filters: { ...base.filters, view: 'orders' }, rows: { items: [], more: false, count: 0, problem: null } } },
    { id: 'no-match', label: 'Nothing matches', model: { ...base, filters: { view: 'open', q: '', type: TYPES[5]!.id, ppe: '', f: '' }, rows: { items: [], more: false, count: 0, problem: null } } },
    { id: 'empty', label: 'No styles yet', model: { ...base, rows: { items: [], more: false, count: 0, problem: null }, tiles: { drafts: 0, waiting: 0, active: 0, archived: 0 } } },
    { id: 'empty-sales', label: 'No styles yet (sales)', model: { ...base, can: CAN.sales, rows: { items: [], more: false, count: 0, problem: null }, tiles: { drafts: 0, waiting: 0, active: 0, archived: 0 } } },
    { id: 'loading', label: 'Loading', model: { ...base, rows: { items: null, more: false, count: null, problem: null }, tiles: { drafts: null, waiting: null, active: null, archived: null } } },
    { id: 'error', label: 'Could not load', model: { ...base, rows: { items: null, more: false, count: null, problem: 'problem.read.unavailable' }, tiles: { drafts: null, waiting: null, active: null, archived: null } }, note: 'Never drawn as an empty list; the tiles say "—", not 0.' },
    { id: 'no-permission', label: 'No access', model: { ...base, can: { ...CAN.sales, view: false }, rows: { items: null, more: false, count: null, problem: 'problem.read.forbidden' }, tiles: {} } },
  ],
})

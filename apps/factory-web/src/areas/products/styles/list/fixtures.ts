import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { BRANDS, CAN, COMPANY_ID, GRAINS, PREFIX, ROWS, SCALES, SIZES } from '../demo/fixtures'
import type { NewStyleDraft, StylesListViewModel, TypeChip } from './list-model'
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
  tiles: { open: 8, drafts: 2, waiting: 2, active: 6, archived: 1 },
  updates: 0,
  newStyle: null,
  busy: false,
  notice: null,
}

const draft: NewStyleDraft = {
  companyId: COMPANY_ID,
  name: '',
  productType: 'JACKET',
  productTypeProfileId: TYPES[1]!.id,
  season: '',
  brandPartyId: null,
  range: { sizeScaleId: SCALES[0]!.id, sizes: [], baseSize: null },
  ppe: { ppeCategory: 'CATEGORY_II', ppeStandard: null, ppeClass: null },
  mtmAllowed: false,
}
const filled: NewStyleDraft = {
  ...draft,
  name: 'Giacca Adventure Demo',
  season: 'SS28',
  brandPartyId: BRANDS[0]!.id,
  range: { sizeScaleId: SCALES[0]!.id, sizes: SIZES.slice(0, 6), baseSize: '52' },
  ppe: { ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-3:2020', ppeClass: 'AA' },
}
const newStyle = (value: NewStyleDraft, extra: Partial<NonNullable<StylesListViewModel['newStyle']>> = {}): StylesListViewModel['newStyle'] => ({
  draft: value,
  scales: SCALES,
  brands: BRANDS,
  busy: false,
  problem: null,
  refused: [],
  ...extra,
})

export const designScreen = defineDesignScreen<StylesListViewModel>({
  screen: 'SCR-040',
  title: 'Products',
  view: StylesListView,
  cases: [
    { id: 'owner', label: 'Owner: the open styles', model: base, note: 'Tiles = saved filters; the code is a real link; Revision shows "Rev 2 released · Rev 3 draft"; "Ready to make" counts what each style still lacks.' },
    { id: 'product', label: 'Product office', model: { ...base, can: CAN.product, grains: GRAINS.product }, note: 'The same list: creates, archives, exports. No price or margin grain: no money column.' },
    { id: 'production', label: 'Production manager', model: { ...base, can: CAN.production, grains: GRAINS.production }, note: 'No money anywhere on the list: no agreed price, no margin column.' },
    { id: 'sales', label: 'Sales (reads)', model: { ...base, can: CAN.sales, grains: GRAINS.sales }, note: 'New product… held with its reason; Archive N held in the selection bar. The agreed price (price grain) and the margin (margin grain).' },
    { id: 'prices', label: 'owb-pd4: agreed price and margin', model: base, note: 'The agreed price range over every customer (price grain) and the margin from the kept cost, or "rough standard of its kind" (margin grain); "No agreed price" and "—" when none.' },
    { id: 'designer', label: 'owb-pd4: the designer', model: { ...base, can: CAN.designer, grains: GRAINS.production }, note: 'New product (product.drafts.edit); no Duplicate, no Archive; no money columns.' },
    { id: 'phone', label: 'W2a: phone card list', model: { ...base, phone: true }, note: 'owb-pd-lm1: below 720 px (375 px: no sideways scroll) each row is a card — box, picture, name and code, then Type │ Status, Revision │ Sizes, Protection │ Orders, Agreed price │ Margin with their grains; the chips above wrap.' },
    { id: 'phone-empty', label: 'W2a: phone, nothing matches', model: { ...base, phone: true, filters: { view: 'open', q: '', type: TYPES[5]!.id, ppe: '', f: '' }, rows: { items: [], more: false, count: 0, problem: null } } },
    { id: 'phone-error', label: 'W2a: phone, could not load', model: { ...base, phone: true, rows: { items: null, more: false, count: null, problem: 'problem.read.unavailable' } } },
    { id: 'selected', label: 'Two rows selected', model: { ...base, selected: [ROWS[1]!.id, ROWS[3]!.id] }, note: 'owb-pd-wf1: the bulk bar comes above the table; owr-s4-11: Export the list (CSV) and Archive as the design, then Set season and Add to project (kept); the header box is mixed.' },
    { id: 'selected-held', label: 'Selection with an archived style', model: { ...base, filters: { ...base.filters, view: 'all' }, rows: { items: ROWS, more: false, count: ROWS.length, problem: null }, selected: [ROWS[2]!.id, ROWS[8]!.id] }, note: 'Archive is held: one of them is archived already.' },
    { id: 'tile-waiting', label: 'Chip: ready for release', model: { ...base, filters: { ...base.filters, view: 'waiting' }, rows: { items: ROWS.filter((row) => row.draftRevision !== null && row.status !== 'ARCHIVED'), more: false, count: 3, problem: null } }, note: 'The pressed tile is the saved filter; its chip shows in the filter row.' },
    { id: 'filtered', label: 'Filtered: gloves', model: { ...base, filters: { view: 'open', q: '', type: TYPES[2]!.id, ppe: '', f: '' }, rows: { items: open.filter((row) => row.productType === 'GLOVES'), more: false, count: open.filter((row) => row.productType === 'GLOVES').length, problem: null } } },
    { id: 'many', label: 'More than a page', model: { ...base, rows: { items: open, more: true, count: 134, problem: null } }, note: 'owb-pd-wf1: the head counts 134; Show more under the table (the keys are in the head\'s ⓘ).' },
    { id: 'updates', label: 'Live changes waiting', model: { ...base, updates: 3 }, note: 'Rows never move under the cursor: "3 updates · Show".' },
    { id: 'notice', label: 'After archiving two', model: { ...base, notice: { key: 'notice.archivedMany', tone: 'success', params: { count: 2 } } } },
    { id: 'new-style', label: 'A new product', model: { ...base, newStyle: newStyle(draft) }, note: 'owb-pd-lm1 + owb-pd-wf1 (prototype productModal): its name, the type and who it is for as chips — nothing else (no Code field, no "start from" foot); "Make the draft" held until a name is typed; ⌘↵ makes it.' },
    { id: 'new-style-filled', label: 'A new product, filled', model: { ...base, newStyle: newStyle(filled) }, note: 'owb-pd-wf1: the code is made from the name (GIACCA-ADVENTURE-DEMO; taken, the next try -2 … -9); Product facts › Change gives it another.' },
    { id: 'new-style-gloves', label: 'New style: gloves', model: { ...base, newStyle: newStyle({ ...filled, name: 'Guanto Estivo Demo', productType: 'GLOVES', productTypeProfileId: TYPES[2]!.id, range: { sizeScaleId: SCALES[1]!.id, sizes: ['S', 'M', 'L', 'XL'], baseSize: 'L' }, ppe: { ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 13594:2015', ppeClass: '1KP' } }) }, note: 'Gloves are offered EN 13594 only, with its levels.' },
    { id: 'new-style-refused', label: 'A new product: the name refused', model: { ...base, newStyle: newStyle(filled, { problem: 'problem.write.invalid', refused: ['name'] }) }, note: 'owb-pd-wf1: the window has no Code field, so a refusal it can show is about what it asks (a taken code is tried again by itself).' },
    { id: 'no-match', label: 'Nothing matches', model: { ...base, filters: { view: 'open', q: '', type: TYPES[5]!.id, ppe: '', f: '' }, rows: { items: [], more: false, count: 0, problem: null } } },
    { id: 'empty', label: 'No styles yet', model: { ...base, rows: { items: [], more: false, count: 0, problem: null }, tiles: { drafts: 0, waiting: 0, active: 0, archived: 0 } } },
    { id: 'empty-sales', label: 'No styles yet (sales)', model: { ...base, can: CAN.sales, rows: { items: [], more: false, count: 0, problem: null }, tiles: { drafts: 0, waiting: 0, active: 0, archived: 0 } } },
    { id: 'loading', label: 'Loading', model: { ...base, rows: { items: null, more: false, count: null, problem: null }, tiles: { drafts: null, waiting: null, active: null, archived: null } } },
    { id: 'error', label: 'Could not load', model: { ...base, rows: { items: null, more: false, count: null, problem: 'problem.read.unavailable' }, tiles: { drafts: null, waiting: null, active: null, archived: null } }, note: 'Never drawn as an empty list; the tiles say "—", not 0.' },
    { id: 'no-permission', label: 'No access', model: { ...base, can: { ...CAN.sales, view: false }, rows: { items: null, more: false, count: null, problem: 'problem.read.forbidden' }, tiles: {} } },
  ],
})

import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { ARCHIVED_DETAIL, BASE_DETAIL, DETAIL, DETAIL_IN_FORCE_ONLY, GROUP_DETAIL, inShell, recordModel, STYLE_DETAIL, V1, V1_ENTRIES, V2, v1Prices, type PriceListRole } from '../_demo/fixtures'
// B-W2b-343: Breaks & surcharges, Valid from–to.
import { breaksModel, MINIMUMS, RULES, RULES_V1, V2_DATED } from '../_demo/fixtures'
import { emptyBreak, emptyMinimum, emptySurcharge } from '../depth/model'
import { onList } from '../model'
import type { PriceListRecordModel } from './record-model'
import { PriceListRecordView } from './view/PriceListRecordView'
// ---- B-TH-258: the list's thread docked beside every tab (notes only: no party) ----
import { designDockedThread } from '../../../_shared/record-frame/fixtures'

/**
 * SCR-106 — a price list record (design sales.pricelists "Record: Price list"; B-W2a-49) with made-up data only: a
 * customer list whose version 1 is in force (it ends on 20 November) with version 2 as a draft (+4 % on the jackets, a
 * glove added). Every tab — Prices (autosave per cell on the draft; standard cost with the cost grain, margin % with the
 * margin grain, under the floor toned; Raise by % reviewed before it is written), Customers, Versions (changed rows,
 * activate, compare) — every dialog, the read-only reasons, and the states. Roles: Owner (cost and margin; keeps the list),
 * Finance (reads), Read-only (no money), Planner (no access). B-CP-011 (the money wall, Owner O1): Sales holds no grain and no
 * pricelists.manage — one "Seen as Sales" case (prices-sales); every case that shows or keeps prices is the Owner's.
 * B-TH-258: on RecordFrame — the band in the shell's row, the list's thread docked beside every tab (notes only: a list prices
 * many customers), Activity's tools in the thread's "⋯"; one third beside the wide grids (Prices, Breaks & surcharges) under
 * 1600 px.
 */

interface RecordCase {
  role: PriceListRole
  record: PriceListRecordModel
  /** B-TH-258: a person who reads no threads (no dock, no Thread button). */
  noThread?: boolean
}

const recordCase = (role: PriceListRole, over: Partial<PriceListRecordModel> = {}): RecordCase => ({ role, record: recordModel(role, over) })

function PriceListDesign({ model }: { model: RecordCase }) {
  const list = model.record.list.status === 'ready' ? model.record.list.value : DETAIL
  const thread = model.record.can.threads && !model.noThread ? designDockedThread({ recordType: 'PriceList', record: list.code, party: null }) : null
  return inShell(`/sales/price-lists/${list.id}`, createElement(PriceListRecordView, { model: model.record, thread }), model.role)
}

const ids = (n: number) => recordModel('owner').prices.answer!.entries.slice(0, n).map((entry) => entry.id)

export const designScreen = defineDesignScreen<RecordCase>({
  screen: 'SCR-106-record',
  title: 'Price list (record)',
  view: PriceListDesign,
  cases: [
    { id: 'prices-draft', label: 'Prices: the draft version 2, typed in place (Owner: cost and margin)', model: recordCase('owner'), note: 'Each price saves when its cell is left; JKT-DEMO-02 is under the margin floor.' },
    // B-CP-011 (the money wall, Owner O1; follow-up 20): the ONE "Seen as Sales" case of the record — the real Sales role.
    { id: 'prices-sales', label: 'Seen as Sales (no price grain since the money wall, Owner O1): no price, no margin, no cost; the list kept by a price holder', model: recordCase('sales') },
    {
      id: 'prices-in-force',
      label: 'Prices: version 1 in force — its prices stay; Make next version',
      model: recordCase('owner', { list: { status: 'ready', value: DETAIL_IN_FORCE_ONLY }, versionId: V1.id, prices: v1Prices('owner') }),
    },
    { id: 'prices-v1-with-draft', label: 'Prices: version 1 picked while a draft waits ("Go to the draft")', model: recordCase('owner', { versionId: V1.id, prices: v1Prices('owner') }) },
    { id: 'prices-saving', label: 'A price saving, another refused', model: recordCase('owner', { cells: { [ids(2)[0]!]: 'saving', [ids(2)[1]!]: 'failed' }, notice: { tone: 'warning', words: { key: 'prices.invalid', params: { style: 'JKT-DEMO-01' } } } }) },
    // Who keeps the lists of some customers alone: the reason stands at every button before the press.
    { id: 'held-house', label: 'Kept to some customers: the list of the house, held with why (it may be given)', model: recordCase('owner', { list: { status: 'ready', value: BASE_DETAIL }, can: onList(recordModel('owner').can, { changeHeld: 'EVERY_CUSTOMER', giveHeld: null }) }) },
    { id: 'held-others', label: 'Kept to some customers: a list that others share, held with why', model: recordCase('owner', { can: onList(recordModel('owner').can, { changeHeld: 'NOT_THEIRS', giveHeld: 'NOT_THEIRS' }) }) },
    { id: 'prices-search', label: 'Prices: searched a style', model: recordCase('owner', { q: 'GLV' }) },
    { id: 'prices-selected', label: 'Three prices selected: Raise 3 by %, Remove 3', model: recordCase('owner', { selectedPrices: ids(3) }) },
    { id: 'raise', label: 'Raise 3 by 4 %: each price now → new, with its new margin (Owner)', model: recordCase('owner', { selectedPrices: ids(3), dialog: { kind: 'raise', pct: '4' } }) },
    { id: 'raise-invalid', label: 'Raise by %: not a percent (held with the reason)', model: recordCase('owner', { selectedPrices: ids(2), dialog: { kind: 'raise', pct: '-120' } }) },
    { id: 'remove', label: 'Remove 2 prices (they fall back to the base list)', model: recordCase('owner', { selectedPrices: ids(2), dialog: { kind: 'removePrices' } }) },
    { id: 'add-search', label: 'Add a price: search a style', model: recordCase('owner', { dialog: { kind: 'addPrice' } }) },
    {
      id: 'add-chosen',
      label: 'Add a price: a style picked, one colourway, the price typed',
      model: recordCase('owner', { dialog: { kind: 'addPrice' }, stylePick: { query: 'VST', results: [], problem: null, chosen: STYLE_DETAIL, colourwayId: STYLE_DETAIL.colourways[1]!.id, price: '189,00' } }),
    },
    { id: 'prices-no-money', label: 'Prices: a role without selling prices (Read-only)', model: recordCase('readOnly') },
    { id: 'prices-empty', label: 'Prices: a new draft with none yet', model: recordCase('owner', { prices: { answer: { version: V2, entries: [] }, problem: null, loading: false } }) },
    { id: 'prices-error', label: "Prices couldn't be read (the record stays usable)", model: recordCase('owner', { prices: { answer: null, problem: 'problem.read.unavailable', loading: false } }) },
    { id: 'customers', label: 'Customers: who gets this list', model: recordCase('owner', { tab: 'customers' }) },
    { id: 'customers-group', label: 'Customers of a group list, two selected: Remove 2', model: recordCase('owner', { tab: 'customers', list: { status: 'ready', value: GROUP_DETAIL }, selectedCustomers: GROUP_DETAIL.customers.slice(0, 2).map((customer) => customer.id) }) },
    { id: 'customers-add', label: 'Add customers: two picked', model: recordCase('owner', { tab: 'customers', onlyWith: 'Officina Demo S.r.l.', dialog: { kind: 'addCustomers' }, customerPick: { ...recordModel('owner').customerPick, picked: [recordModel('owner').customerPick.results![1]!.id, recordModel('owner').customerPick.results![2]!.id] } }) },
    // B-W2b-16: the customers' "From" (the column above) and the day chosen when adding.
    { id: 'customers-add-from', label: 'Add customers from an earlier day (the "From" the history keeps)', model: recordCase('owner', { tab: 'customers', dialog: { kind: 'addCustomers' }, customerPick: { ...recordModel('owner').customerPick, from: '2026-10-15', picked: [recordModel('owner').customerPick.results![1]!.id] } }) },
    { id: 'customers-add-later', label: 'Add customers from a later day: held (today or earlier)', model: recordCase('owner', { tab: 'customers', dialog: { kind: 'addCustomers' }, customerPick: { ...recordModel('owner').customerPick, from: '2026-12-01', picked: [recordModel('owner').customerPick.results![1]!.id] } }) },
    { id: 'customers-add-same-day', label: 'Add customers refused: a customer whose list changed today already (one list per day)', model: recordCase('owner', { tab: 'customers', dialog: { kind: 'addCustomers' }, dialogProblem: { key: 'customers.refusedDay' }, customerPick: { ...recordModel('owner').customerPick, picked: [recordModel('owner').customerPick.results![1]!.id] } }) },
    { id: 'customers-base', label: 'Customers of the base list: none needed; lists falling back to it', model: recordCase('owner', { tab: 'customers', list: { status: 'ready', value: BASE_DETAIL } }) },
    { id: 'customers-finance', label: 'Customers: Finance reads (Add held with the reason)', model: recordCase('finance', { tab: 'customers' }) },
    { id: 'versions', label: 'Versions: v2 draft, v1 in force; changed rows', model: recordCase('owner', { tab: 'versions' }) },
    { id: 'activate', label: 'Activate version 2 from 21 Nov: version 1 ends on 20 Nov', model: recordCase('owner', { tab: 'versions', dialog: { kind: 'activate', validFrom: '2026-11-21', validTo: '' } }) },
    { id: 'activate-past', label: 'Activate refused before the click: back in time', model: recordCase('owner', { tab: 'versions', dialog: { kind: 'activate', validFrom: '2026-10-01', validTo: '' } }) },
    {
      id: 'activate-later',
      label: 'Activate held: a later version would be cut away',
      model: recordCase('owner', {
        tab: 'versions',
        list: { status: 'ready', value: { ...DETAIL, versions: [V2, { ...V1, validFrom: '2026-12-01', validTo: null }] } },
        dialog: { kind: 'activate', validFrom: '2026-11-21', validTo: '' },
      }),
    },
    { id: 'compare', label: 'Compare version 1 → version 2: 4 rows changed', model: recordCase('owner', { tab: 'versions', dialog: { kind: 'compare' } }) },
    { id: 'compare-loading', label: 'Compare: reading', model: recordCase('owner', { tab: 'versions', dialog: { kind: 'compare' }, compare: { beforeId: V1.id, afterId: V2.id, answer: null, problem: null, loading: true } }) },
    // ---- B-TH-258: the docked thread (Activity gone: its tools in the thread's "⋯") ----
    {
      id: 'thread-docked',
      label: 'The list’s thread docked beside Customers (40 %): notes only; its “⋯” holds Add task, Ask a partner to approve, Share, Followers, Remind me',
      model: recordCase('owner', { tab: 'customers' }),
      note: 'A price list prices many customers: its thread takes office notes only (no mail, no “Reply to”). On Prices and Breaks & surcharges the thread takes one third under 1600 px; ⌘J hides it.',
    },
    { id: 'thread-prices', label: 'Prices with the thread: one third under 1600 px (the grid needs the room)', model: recordCase('owner') },
    { id: 'no-thread', label: 'A role that reads no threads: no dock, no Thread button', model: { ...recordCase('finance', { tab: 'versions' }), noThread: true } },
    { id: 'archive', label: 'Archive (a list that prices nobody)', model: recordCase('owner', { list: { status: 'ready', value: { ...DETAIL, customers: [] } }, dialog: { kind: 'archive' } }) },
    { id: 'archived', label: 'Archived: read only until reactivated', model: recordCase('owner', { list: { status: 'ready', value: ARCHIVED_DETAIL }, versionId: ARCHIVED_DETAIL.versions[0]!.id, prices: { answer: { version: ARCHIVED_DETAIL.versions[0]!, entries: V1_ENTRIES }, problem: null, loading: false } }) },
    { id: 'activated', label: 'After Activate: what it ended, in words', model: recordCase('owner', { notice: { tone: 'success', words: { key: 'activate.doneEnded', params: { revision: 2, from: '21 nov 2026', ended: 1, to: '20 nov 2026' } } } }) },
    { id: 'changed', label: 'Changed by someone else while a dialog was open', model: recordCase('owner', { changedAt: '2026-10-30T08:50:00.000Z' }) },
    { id: 'finance', label: 'Finance: reads the prices and versions (no changes)', model: recordCase('finance', { versionId: V1.id, prices: v1Prices('finance') }) },
    { id: 'keys', label: 'The keys (?)', model: recordCase('owner', { dialog: { kind: 'help' } }) },
    { id: 'loading', label: 'Loading', model: recordCase('owner', { list: { status: 'loading' } }) },
    { id: 'not-found', label: 'Not found', model: recordCase('owner', { list: { status: 'not_found' } }) },
    { id: 'error', label: "The list couldn't be read", model: recordCase('owner', { list: { status: 'error', problem: 'problem.read.unavailable' } }) },
    { id: 'no-permission', label: 'Planner: no pricelists.view', model: recordCase('planner', { list: { status: 'forbidden' } }) },
    // ---- B-W2b-343: Breaks & surcharges, Valid from–to ----------------------------------------------------------------
    { id: 'breaks', label: 'Breaks & surcharges: the draft version 2 (Owner)', model: recordCase('owner', { tab: 'breaks' }), note: "Quantity breaks (a price's own, or a discount on every price), size surcharges as SizeColumns (every style, one style, a style's own), the minimums, the discount on documents." },
    { id: 'breaks-sales', label: 'Breaks & surcharges: the Owner changes the draft (B-CP-011: Sales holds no grain, a price holder keeps the rules)', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner') }) },
    { id: 'breaks-selected', label: 'Two breaks selected: Remove 2; a minimum selected: Archive 1', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { selectedBreaks: RULES.breaks.slice(0, 2).map((row) => row.id), selectedMinimums: [MINIMUMS[0]!.id] }) }) },
    { id: 'breaks-saving', label: 'A break saving, a surcharge refused (said in words)', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { cells: { [`${RULES.breaks[0]!.id}:unitPrice`]: 'saving' }, notice: { tone: 'warning', words: { key: 'breaks.held.lower', params: { price: '436,80 €' } } } }) }) },
    { id: 'breaks-in-force', label: 'Version 1 in force: its rules read only, said why', model: recordCase('owner', { tab: 'breaks', versionId: V1.id, prices: v1Prices('owner'), breaks: breaksModel('owner', { version: V1, rules: { status: 'ready', value: RULES_V1 }, held: { key: 'held.activeHasDraft', params: { revision: 1 } } }) }) },
    { id: 'breaks-no-price', label: 'A role without selling prices: the rules held with the reason', model: recordCase('readOnly', { tab: 'breaks', breaks: breaksModel('readOnly') }) },
    { id: 'breaks-empty', label: 'A new draft without breaks or surcharges', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { rules: { status: 'ready', value: { ...RULES, breaks: [], sizeSurcharges: [], styleSurcharges: [] } }, minimums: { status: 'ready', value: [] } }) }) },
    { id: 'breaks-loading', label: 'Breaks & surcharges while read', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { rules: { status: 'loading' }, minimums: { status: 'loading' } }) }) },
    { id: 'breaks-error', label: "The rules couldn't be read (the record stays usable)", model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { rules: { status: 'error', problem: 'problem.read.unavailable' } }) }) },
    { id: 'add-break', label: 'Add a break: JKT-DEMO-01 from 20 pieces at 420', model: recordCase('owner', { tab: 'breaks', dialog: { kind: 'addBreak', draft: { entryId: RULES.breaks[0]!.entryId!, minQuantity: '20', kind: 'PRICE', value: '420' } } }) },
    { id: 'add-break-held', label: 'Add a break held: a break must lower the price', model: recordCase('owner', { tab: 'breaks', dialog: { kind: 'addBreak', draft: { entryId: RULES.breaks[0]!.entryId!, minQuantity: '30', kind: 'PRICE', value: '440' } } }) },
    { id: 'add-break-every', label: 'Add a break on every price (a discount)', model: recordCase('owner', { tab: 'breaks', dialog: { kind: 'addBreak', draft: { ...emptyBreak(), minQuantity: '200', value: '5' } } }) },
    { id: 'remove-breaks', label: 'Remove 2 breaks', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { selectedBreaks: RULES.breaks.slice(0, 2).map((row) => row.id) }), dialog: { kind: 'removeBreaks' } }) },
    { id: 'add-surcharge', label: 'Add a surcharge: sizes 60, 62 + 30 € for every style', model: recordCase('owner', { tab: 'breaks', dialog: { kind: 'addSurcharge', draft: { ...emptySurcharge(), sizes: '60, 62', value: '30' } } }) },
    // B-W2b-380 (XF6:03): the minimums edited in place, each cell saved alone.
    { id: 'minimums-edit', label: 'Minimums edited in place: the minimum, per, below it, the surcharge, the note', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { minimumEdit: { cells: {}, notice: null } }) }), note: 'Each cell saves alone with the minimum’s version; an archived minimum is read only (reactivate it first).' },
    { id: 'minimums-saving', label: 'A minimum saving, another refused (someone else changed it: read again)', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { minimumEdit: { cells: { [`${MINIMUMS[0]!.id}:minQuantity`]: 'saving', [`${MINIMUMS[1]!.id}:surcharge`]: 'failed' }, notice: { tone: 'danger', words: { key: 'minimums.refused.moved' } } } }) }) },
    { id: 'minimums-typed-held', label: 'Small-run surcharge chosen without its amount: said before any call', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { minimumEdit: { cells: {}, notice: { tone: 'warning', words: { key: 'minimums.problem.surchargeFirst' } } } }) }) },
    { id: 'minimums-saved', label: 'A minimum saved (receipt)', model: recordCase('owner', { tab: 'breaks', breaks: breaksModel('owner', { minimumEdit: { cells: {}, notice: { tone: 'success', words: { key: 'minimums.saved' } } } }) }) },
    { id: 'minimums-read-only', label: 'Finance: sees the minimums, may not change them (each cell says why)', model: recordCase('finance', { tab: 'breaks', breaks: breaksModel('finance') }) },
    { id: 'add-minimum', label: 'New minimum: a material, 30 pcs per colourway, warn', model: recordCase('owner', { tab: 'breaks', dialog: { kind: 'addMinimum', draft: { ...emptyMinimum(), subject: 'MATERIAL', itemId: '', minQuantity: '30', per: 'COLOURWAY' } } }) },
    { id: 'add-minimum-surcharge', label: 'New minimum: vests per order, small-run surcharge', model: recordCase('owner', { tab: 'breaks', dialog: { kind: 'addMinimum', draft: { ...emptyMinimum(), subject: 'PRODUCT_TYPE', productType: 'VEST', minQuantity: '10', per: 'ORDER', action: 'SURCHARGE', surcharge: '8' } } }) },
    { id: 'add-minimum-twin', label: 'New minimum held: an active twin exists', model: recordCase('owner', { tab: 'breaks', dialog: { kind: 'addMinimum', draft: { ...emptyMinimum(), styleId: MINIMUMS[0]!.styleId!, minQuantity: '8', per: 'LINE' } } }) },
    { id: 'prices-dated', label: 'Prices › Valid from–to: GLV-DEMO-01 priced by season', model: recordCase('owner', { prices: { answer: { version: V2, entries: V2_DATED }, problem: null, loading: false } }), note: 'A dated price is written with its days (the dated prices); the others autosave per cell as before.' },
    { id: 'days', label: "A price's days: a new first day (its own breaks go with the old row)", model: recordCase('owner', { prices: { answer: { version: V2, entries: V2_DATED }, problem: null, loading: false }, dialog: { kind: 'days', entryId: V2_DATED.find((row) => row.validTo === '2027-02-28')!.id, validFrom: '2026-12-01', validTo: '2027-02-28', price: '69,50' } }) },
    { id: 'days-overlap', label: "A price's days held: they meet the next season's price", model: recordCase('owner', { prices: { answer: { version: V2, entries: V2_DATED }, problem: null, loading: false }, dialog: { kind: 'days', entryId: V2_DATED.find((row) => row.validTo === '2027-02-28')!.id, validFrom: '2026-11-21', validTo: '2027-03-15', price: '69,50' } }) },
    { id: 'add-dated', label: 'Add a price with days of its own', model: recordCase('owner', { dialog: { kind: 'addPrice' }, stylePick: { query: 'VST', results: [], problem: null, chosen: STYLE_DETAIL, colourwayId: '', price: '189,00', validFrom: '2027-03-01', validTo: '' } }) },
  ],
})

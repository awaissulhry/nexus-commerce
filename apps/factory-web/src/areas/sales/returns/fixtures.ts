import { createElement, useEffect, useMemo, useState } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { ColumnId, SheetCase, SheetLine, SheetRead, Tab } from '../../../lib/returns-grid'
import { localActs, OFFICE_READ } from '../../../lib/returns-grid/fixtures'
import { FINAL_HELD, HELD } from '../../../lib/returns-grid/refusals'
import type { RepairRow } from './api'
import { canFor, CUSTOMER, CUSTOMERS, inShell, NOW, PEOPLE, PREFIX, REPAIR_COUNTS, REPAIR_ROWS, RETURN_COUNTS, RMA_INSPECTED, TODAY, type RoleCase } from './demo/fixtures'
import { OUTCOMES_INSPECTED } from './depth/demo/fixtures'
import { finishOptionsOf } from './depth/model'
import { BLANK_REPAIR, type ReturnsCan } from './model'
import { RETURNS_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { valuesIn } from '../../../list-frame/filters/model'
import { barMoved, hiddenAfter, HOME, movedTo, repairCaseOf, repairsIn, returnsBar, shownRead, type ListAddress, type SheetRepairs, type SheetView } from './sheet'
import type { CloseModel, NewRepairModel, Notice, ReturnsListModel } from './view-model'
import { ReturnsMessages, useWords } from './view/parts'
import { ReturnsShut, ReturnsView } from './view/ReturnsView'

/**
 * Design cases of Sales › Returns & repairs (SCR-111) on THE RETURNS SHEET (s4, N28): the sheet with its tiles, tabs, chips and the
 * repairs as read-only lines; the notices; New repair and Close return; each state the design names (loading, empty, filtered, error,
 * no permission, offline, held with its reason) and the role cases. Made-up data only (demo/fixtures.ts and the sheet's own). The
 * sheet's cells and windows are reviewed on its own screen (SCR-returns-grid), the window "New return or claim" with it.
 */

interface DesignModel {
  readonly role: RoleCase
  /** The page without its sheet: the design makes that from `returns` and `repairs`, as the page does. */
  readonly list: Omit<ReturnsListModel, 'sheet'>
  /** Null: not read. */
  readonly returns: SheetRead | null
  readonly repairs: readonly RepairRow[]
  /** Why a read failed (a key). */
  readonly problem?: string
  /** The returns a filter names, where a case wants others than `NAMED`. */
  readonly named?: readonly string[]
}

// ---- the returns: the sheet's own made-up read, with one late and one closed ------------------------------------------------------

const late = { words: { en: 'Goods late: due by 12/12/2026.', it: 'Merce in ritardo: attesa entro il 12/12/2026.' }, yours: false }
const RETURNS: readonly SheetCase[] = OFFICE_READ.cases
  .filter((item) => item.kind === 'RETURN')
  .map((item) => ({
    ...item,
    // The sheet's "Moto Demo" is this area's customer, so one customer's link shows its returns and its repairs.
    ...(item.customer?.code === CUSTOMER.code ? { customer: { ...item.customer, id: CUSTOMER.id } } : {}),
    ...(item.status.code === 'AUTHORISED' ? { late: true, next: late } : {}),
    href: `${PREFIX}/sales/returns/${item.id}`,
  }))
const RECEIVED = RETURNS.find((item) => item.status.code === 'RECEIVED')!
const CLOSED: SheetCase = {
  ...RECEIVED,
  key: 'RETURN:r31',
  id: 'r31',
  number: 'R-2026-0031',
  href: `${PREFIX}/sales/returns/r31`,
  status: { code: 'CLOSED', words: { en: 'Closed', it: 'Chiuso' }, tone: 'neutral' },
  next: null,
  lines: RECEIVED.lines.map((line) => ({ ...line, id: `${line.id}-closed`, may: { change: FINAL_HELD.CLOSED, takeOut: FINAL_HELD.CLOSED, putBack: FINAL_HELD.CLOSED, amount: FINAL_HELD.CLOSED, photos: FINAL_HELD.CLOSED } })),
  may: { addRows: FINAL_HELD.CLOSED, addPhotos: FINAL_HELD.CLOSED, cancel: FINAL_HELD.CLOSED },
}
/** What the server names for the three views. */
const NAMED: Readonly<Record<SheetView, readonly string[]>> = { toInspect: [RECEIVED.id], replacement: [RECEIVED.id], arrivedLate: [RECEIVED.id] }

/** N33: what the server keeps of a case for the bar's states, Late and kind (the rest is the API's own test). */
function keptByBar(term: string, item: SheetCase): boolean {
  const asked = (key: string) => valuesIn(RETURNS_FILTERS, term, key)
  const [states, kinds] = [asked('status'), asked('kind')]
  const kind = item.kind === 'REPAIR' ? (item.lines[0]?.reason.code ?? 'REPAIR') : 'RETURN'
  return (states.length === 0 || states.includes(item.status.code)) && (kinds.length === 0 || kinds.includes(kind)) && (!term.includes('due:late') || (item.kind === 'RETURN' && item.late))
}

const inTab = (tab: Tab, item: SheetCase): boolean =>
  tab === 'ALL' ? true : tab === 'CLOSED' ? item.status.code === 'CLOSED' : item.status.code !== 'CLOSED' && (tab === 'ASKED' ? item.status.code === 'REQUESTED' : tab === 'NOT_EQUAL' ? item.lines.some((line) => line.money?.match === 'NOT_EQUAL') : true)

/** The returns as a role reads them: the money wall, and each held cell with its reason. */
function returnsFor(can: ReturnsCan, cases: readonly SheetCase[] = [...RETURNS, CLOSED]): SheetRead {
  const lineOf = (line: SheetLine): SheetLine => ({
    ...line,
    money: can.price ? line.money : null,
    may: {
      ...line.may,
      ...(can.manage ? {} : { change: HELD.manage, takeOut: HELD.manage, putBack: HELD.manage }),
      ...(can.price ? (can.decide ? {} : { amount: HELD.decide }) : { amount: HELD.price }),
    },
  })
  const seen = cases.map((item): SheetCase => ({ ...item, lines: item.lines.map(lineOf), out: item.out.map(lineOf), may: can.manage ? item.may : { ...item.may, addRows: HELD.manage, cancel: HELD.manage } }))
  return {
    ...OFFICE_READ,
    tab: 'OPEN',
    tabs: OFFICE_READ.tabs.filter((tab) => can.price || tab.id !== 'NOT_EQUAL').map((tab) => ({ id: tab.id, count: seen.filter((item) => inTab(tab.id, item)).length })),
    cases: seen,
    seesPrices: can.price,
    mayRequest: can.manage ? null : HELD.manage,
  }
}

const says = (q: string, words: readonly (string | null | undefined)[]): boolean => words.some((word) => word?.toLowerCase().includes(q.trim().toLowerCase()))
const found = (q: string, item: SheetCase): boolean => says(q, [item.number, item.yourRef, item.customer?.name, ...item.lines.map((line) => line.item.description)])

// ---- the page's model ------------------------------------------------------------------------------------------------------------------

const address = (patch: Partial<ListAddress> = {}): ListAddress => ({ ...HOME, ...patch })
const NOTICES: Notice[] = [
  { id: 'late:1', tone: 'warning', words: { key: 'notice.late', params: { count: 1 } }, href: `${PREFIX}/sales/returns?view=late`, linkWords: { key: 'notice.lateLink' } },
  { id: 'check:1', tone: 'warning', words: { key: 'notice.toCheck', params: { count: 1 } } },
  { id: 'decide:1', tone: 'info', words: { key: 'notice.toDecide', params: { count: 1 } } },
]
const COUNTED: ReturnsListModel['counts'] = { returns: RETURN_COUNTS, repairs: REPAIR_COUNTS, arrivedLate: 1 }
const NOT_COUNTED: ReturnsListModel['counts'] = { returns: null, repairs: null, arrivedLate: null }

function page(role: RoleCase, over: Partial<DesignModel['list']> = {}, data: Partial<Omit<DesignModel, 'role' | 'list'>> = {}): DesignModel {
  const can = canFor(role)
  return {
    role,
    returns: returnsFor(can),
    repairs: can.repairsView ? REPAIR_ROWS : [],
    ...data,
    list: {
      prefix: PREFIX,
      can,
      address: address(),
      q: over.address?.q ?? '',
      hidden: new Set<ColumnId>(),
      counts: can.repairsView ? COUNTED : { ...COUNTED, repairs: null },
      offline: false,
      notices: can.repairsView ? NOTICES : [{ id: 'noRepairs', tone: 'info', words: { key: 'notice.noRepairs' } }],
      receipt: null,
      newReturn: { isOpen: false, element: null },
      newRepair: null,
      close: null,
      ...over,
    },
  }
}

export function newRepairModel(over: Partial<NewRepairModel> = {}): NewRepairModel {
  return { draft: BLANK_REPAIR, fromLine: null, customers: { items: CUSTOMERS, problem: null }, preview: null, previewing: false, showProblems: false, busy: false, problem: null, today: TODAY, ...over }
}

const FINISH_OPTIONS = finishOptionsOf(OUTCOMES_INSPECTED, RMA_INSPECTED)
const closeModel = (over: Partial<CloseModel> = {}): CloseModel => ({ number: 'RMA-DEMO-0003', reason: '', note: '', busy: false, problem: null, warnings: null, options: FINISH_OPTIONS, ...over })

/** The page with its own address, sheet and dialog drafts (tiles, tabs, chips, cells, menus and the dialogs' fields work in review). */
function PageDesign({ model }: { model: DesignModel }) {
  const t = useWords()
  const [list, setList] = useState(model.list)
  const [returns, setReturns] = useState(model.returns)
  useEffect(() => {
    setList(model.list)
    setReturns(model.returns)
  }, [model])
  const acts = useMemo(() => {
    let now = model.returns ?? returnsFor(model.list.can, [])
    return localActs(
      () => now,
      (change) => {
        now = change(now)
        setReturns(now)
      },
    )
  }, [model])
  const { view, tab, party } = list.address
  const term = returnsBar.term(list.address)
  const q = list.q
  const repairs = useMemo<SheetRepairs>(() => {
    const people = new Map(PEOPLE.map((person) => [person.id, person.name]))
    const rows = model.repairs.filter((row) => (party === null || row.party.id === party) && keptByBar(term, repairCaseOf(row, { prefix: PREFIX, people: new Map(), t })) && (q.trim() === '' || says(q, [row.number, row.party.legalName, row.serial]))).map((row) => ({ closed: row.stage === 'SHIPPED' || row.stage === 'CANCELLED', item: repairCaseOf(row, { prefix: PREFIX, people, t }) }))
    return { open: rows.filter((row) => !row.closed).map((row) => row.item), closed: rows.filter((row) => row.closed).map((row) => row.item), truncated: false }
  }, [model.repairs, party, term, q, t])
  const read = useMemo(() => {
    if (returns === null) return null
    const cases = [...returns.cases.filter((item) => inTab(tab, item) && (party === null || item.customer?.id === party) && keptByBar(term, item) && (q.trim() === '' || found(q, item))), ...repairsIn(tab, repairs)]
    return shownRead({ ...returns, tab, cases }, { view, named: view === null ? null : { ids: model.named ?? NAMED[view], truncated: false }, q, repairs })
  }, [returns, tab, view, party, term, q, repairs, model.named])
  return createElement(ReturnsView, {
    model: { ...list, sheet: { read, loading: returns === null && model.problem === undefined, reloading: false, problem: model.problem ?? null, acts, flashKeys: [], offline: list.offline } },
    actions: {
      onAddress: (patch) => setList((current) => ({ ...current, address: movedTo(current.address, patch) })),
      onBar: (next) => setList((current) => ({ ...current, address: barMoved(current.address, next) })),
      onQ: (text) => setList((current) => ({ ...current, q: text })),
      onCopy: () => setList((current) => ({ ...current, receipt: { tone: 'success', words: { key: 'done.copied' } } })),
      onCustomise: (column, shown) => setList((current) => ({ ...current, hidden: hiddenAfter(current.hidden, column, shown) })),
      onNewRepair: () => setList((current) => ({ ...current, newRepair: newRepairModel() })),
      onNewRepairDraft: (patch) => setList((current) => (current.newRepair ? { ...current, newRepair: { ...current.newRepair, draft: { ...current.newRepair.draft, ...patch } } } : current)),
      onNewRepairSubmit: () => setList((current) => (current.newRepair ? { ...current, newRepair: { ...current.newRepair, showProblems: true } } : current)),
      onNewRepairClose: () => setList((current) => ({ ...current, newRepair: null })),
      onClose: (item) => setList((current) => ({ ...current, close: closeModel({ number: item.number }) })),
      onCloseDraft: (patch) => setList((current) => (current.close ? { ...current, close: { ...current.close, ...patch } } : current)),
      onCloseDismiss: () => setList((current) => ({ ...current, close: null })),
      onDismissNotice: (id) => setList((current) => ({ ...current, notices: current.notices.filter((notice) => notice.id !== id) })),
      onDismissReceipt: () => setList((current) => ({ ...current, receipt: null })),
    },
  })
}

function ReturnsDesign({ model }: { model: DesignModel }) {
  return inShell('/sales/returns', model.list.can.view ? createElement(ReturnsMessages, null, createElement(PageDesign, { model })) : createElement(ReturnsShut), model.role)
}

const HIDDEN_CUSTOMER = '0190f0e2-7701-7000-8000-00000000ffff'

export const designScreen = defineDesignScreen<DesignModel>({
  screen: 'SCR-111',
  title: 'Returns & repairs (the returns sheet, tiles, notices, New repair, Close)',
  view: ReturnsDesign,
  cases: [
    {
      id: 'owner',
      label: 'Owner: open returns with their rows and both amounts, the repairs as read-only lines, the five tiles, the notices',
      model: page('owner'),
      note: 'One notice at a time (the most serious), the rest behind "2 more notices". A tile opens its tab or its filter; a case’s ⋯ holds Open in a new tab, Mark received, Make a repair, Close the return…, Copy number.',
    },
    // F-CP-148 (follow-up 5): the Sales worker sees no price (Owner O1): amounts are a price holder's.
    { id: 'sales', label: 'Sales worker: opens returns and repairs; no amounts, no "Amounts differ" tile or tab', model: page('sales') },
    { id: 'warehouse', label: 'Warehouse: receives; New return held with its reason; no prices', model: page('warehouse') },
    { id: 'inspector', label: 'Quality inspector: sees, grades; no prices', model: page('inspector') },
    { id: 'finance', label: 'Finance: reads both; the amounts', model: page('finance') },
    { id: 'read-only', label: 'Read-only: sees, changes nothing (each step held with the permission)', model: page('readOnly') },
    { id: 'no-permission', label: 'No permission: which one and who grants it', model: page('none') },
    { id: 'tile-asked', label: 'Tile pressed: asked by the customer, to authorise (its tab)', model: page('owner', { address: address({ tab: 'ASKED' }) }) },
    { id: 'tile-waiting', label: 'Tile pressed: waiting for goods, returns and repairs (the two states in the filter bar)', model: page('owner', { address: address({ f: 'status:AUTHORISED,AWAITING_GOODS' }) }) },
    { id: 'tile-to-inspect', label: 'Tile pressed: received, to inspect', model: page('owner', { address: address({ view: 'toInspect' }) }) },
    { id: 'tile-not-equal', label: 'Tile pressed: amounts differ, to agree (its tab)', model: page('owner', { address: address({ tab: 'NOT_EQUAL' }) }) },
    { id: 'old-link-in-repair', label: 'An old link (?view=inRepair): the repairs in progress, said in the filter bar', model: page('owner', { address: address({ f: 'status:IN_REPAIR' }) }) },
    { id: 'old-link-late', label: 'The notice’s link: the returns whose goods are late (Goods due by: Late, in the filter bar)', model: page('owner', { address: address({ f: 'due:late' }) }) },
    { id: 'n33-bar-none', label: 'N33: the filter bar finds no case: "No rows with these filters" and Clear filters', model: page('owner', { address: address({ tab: 'ALL', f: 'status:REJECTED' }) }) },
    { id: 'rows-all', label: 'All: the closed ones too', model: page('owner', { address: address({ tab: 'ALL' }) }) },
    { id: 'filtered', label: 'Find: no case matches', model: page('owner', { address: address({ q: 'zzz' }) }) },
    { id: 'empty', label: 'First day: no returns and repairs', model: page('owner', { notices: [], counts: { returns: { waiting: 0, late: 0, toInspect: 0, toDecide: 0, replacement: 0, open: 0, asked: 0 }, repairs: { awaiting: 0, received: 0, inRepair: 0, toCheck: 0, toShip: 0, open: 0 }, arrivedLate: 0 } }, { returns: returnsFor(canFor('owner'), []), repairs: [] }) },
    { id: 'loading', label: 'Loading: the tiles say "—" until they are counted', model: page('owner', { counts: NOT_COUNTED, notices: [] }, { returns: null, repairs: [] }) },
    { id: 'error', label: "The API didn't answer (never drawn as an empty list); tiles say '—'", model: page('owner', { counts: NOT_COUNTED, notices: [] }, { returns: null, repairs: [], problem: 'list.failed' }) },
    { id: 'repairs-failed', label: 'Only the repairs could not be read: the returns stand, and the line says so', model: page('owner', {}, { repairs: [], problem: 'list.repairsFailed' }) },
    { id: 'offline', label: 'Offline: the last copy, writes held', model: page('owner', { offline: true }) },
    { id: 'new-repair', label: 'New repair (blank)', model: page('owner', { newRepair: newRepairModel() }) },
    {
      id: 'new-repair-found',
      label: 'New repair: a scanned serial found our garment and its other repair',
      model: page('owner', {
        newRepair: newRepairModel({
          draft: { ...BLANK_REPAIR, serial: 'S-DEMO-000431', partyId: CUSTOMER.id, problem: 'Elbow seam open (made-up).', received: true, inboundDdtNumber: 'C-DDT-DEMO-12' },
          preview: { ok: true, problems: [], warnings: [], draft: { partyId: CUSTOMER.id, kind: 'REPAIR', stage: 'RECEIVED', serial: 'S-DEMO-000431', styleId: null, size: '52', problem: 'Elbow seam open (made-up).', safetyCheckRequired: true }, garment: { madeOn: '2026-09-02', workOrderNumber: 'WO-DEMO-0142', batchNumber: 'B-DEMO-0142', forThisCustomer: true }, history: [{ id: REPAIR_ROWS[0]!.id, number: 'REP-DEMO-0009', stage: 'SHIPPED', createdAt: NOW }] },
        }),
      }),
    },
    { id: 'new-repair-problems', label: 'New repair: pressed with the customer and the problem missing', model: page('owner', { newRepair: newRepairModel({ showProblems: true }) }) },
    { id: 'close', label: 'Close return: the finish reason', model: page('owner', { close: closeModel() }) },
    { id: 'close-done', label: 'Close return: closed, with a thing to look at', model: page('owner', { close: closeModel({ reason: 'COMPLETED', warnings: 1 }) }) },
    // ---- B-W2b-352 --------------------------------------------------------------------------------------------------------
    { id: 'w2b-352-late-view', label: 'W2b: the tile "Arrived after the deadline" pressed — only the returns that arrived late; its chip', model: page('owner', { address: address({ view: 'arrivedLate' }) }), note: 'The fifth tile counts the open returns whose first receipt came after their deadline (GET /sales/returns/arrived-late).' },
    { id: 'w2b-352-late-none', label: 'W2b: the tile pressed, none arrived late', model: page('owner', { address: address({ view: 'arrivedLate' }), counts: { ...COUNTED, arrivedLate: 0 } }, { named: [] }) },
    { id: 'w2b-352-late-unknown', label: "W2b: the late count couldn't be read: the tile says '—'", model: page('owner', { counts: { ...COUNTED, arrivedLate: null } }) },
    { id: 'w2b-352-close-reasons', label: 'W2b: Close from the list — the suggested reason picked, the reasons that do not fit held with why', model: page('owner', { close: closeModel({ reason: 'COMPLETED' }) }) },
    { id: 'w2b-352-close-other', label: 'W2b: Close with Other and no words (held: say why)', model: page('owner', { close: closeModel({ reason: 'OTHER' }) }) },
    { id: 'w2b-352-close-reading', label: 'W2b: Close from the list while the reasons are read', model: page('owner', { close: closeModel({ options: null, pending: null }) }) },
    // ── B-TH-201 (SHEET-G11): Sales › Reports' "Open the list" lands here with ?party=<id> ──
    { id: 'th-201-customer', label: 'TH-0 · One customer’s returns and repairs (Sales › Reports › Open the list: ?party=…): the Customer of the filter bar, which clears it', model: page('owner', { address: address({ tab: 'ALL', party: CUSTOMER.id }) }) },
    { id: 'th-201-customer-hidden', label: 'TH-0 · A link to a customer the person may not open: no row, and the filter bar names no one (W27)', model: page('sales', { address: address({ tab: 'ALL', party: HIDDEN_CUSTOMER }) }) },
    // ── end B-TH-201 ──
  ],
})

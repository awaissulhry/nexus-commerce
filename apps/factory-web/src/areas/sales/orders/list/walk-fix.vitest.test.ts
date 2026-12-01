import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import type { BrandRequest } from '../../../home/approvals/requests/api'
import type { RequestReviewModel } from '../../../home/approvals/requests/model'
import { requestsDoorOf, reviewNamed, workEntry } from '../../customers/record/use-customer-work'
import { WAITING_SET, WORK_CARD_EDGES, WORK_JOIN_AT, WORK_JOINS, WORK_MIN, WORK_MORE, WORK_PAD, WORK_PLAIN_HEADS, WORK_ROOM_JOINED, WORK_ROOMS, WORK_SETS, WORK_TICK, WORK_WHERE_ROOM, workEmptyOf, workFixedOf, workJoinedOf, workLaterOf, workPreset, workRoomOf, workRoomOfJoined, workSetOf } from '../../customers/record/view/WorkTab'
import type { OrderRow, OrderStatus } from '../api'
import { SORT_CHOICES } from '../model'
import { manyHeld, noYesAsked, rowStepsOf } from './commands/model'
import { replyManyLabel } from './reply-many'
import { BAR_PROMOTED, BAR_PX, barOf, barPartPx, barPx, promotedFit, type BarCan, type BarPart, type BarRow } from './sheet/bar'
import { tailWhole } from './sheet/parts'
import { shipFirstOf, shipHeld, shipRowHeld, shipRowOffered, type ShipRow } from './sheet/ship'
import { urgencyHeld } from './sheet/urgency'
import { customerRefused } from './use-orders-sheet'
import { builtInActive, builtInViewsOf, DEPOSIT_FULL_FROM, depositExtraOf, depositRoomy, MTM_VIEW, oneStop, rowWidthOf, SEARCH_SHORT_BELOW, waitingColumnsOf, withPreset } from './view/OrdersListView'

/**
 * cw fx5 — the WALK FIX WAVE of the customer page's Work tab (design/customer-work-2026-11-22/30-walk.md, gaps W-1 … W-33; the
 * lead's decision per gap in build/briefs/cw-walkfix.md). One test per fix that can have one: the pure rules here, the drawn cells
 * in cells.vitest, the windows' own rules beside them. Made-up orders and customers only.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: (typeof LOCALES)[number], ns: string) => createTranslator(locale, messagesFor(locale, [ns])[ns]!)
const ALPHA = '11111111-1111-4111-8111-111111111111'
const BETA = '22222222-2222-4222-8222-222222222222'

// ============================================================ A. things that do not do what they say ============================================================

describe('walk W-1: "Requests to answer N" opens what it counts', () => {
  const request = (id: string, askedAt: string, over: Record<string, unknown> = {}): BrandRequest =>
    ({ id, askedAt, waitingOn: 'US', may: { accept: false, refuse: false, counter: false }, batchId: null, kind: 'CHANGE', party: { id: ALPHA }, ...over }) as unknown as BrandRequest

  it('the door lists EVERY request that waits on us, oldest first — also those this reader may not decide (S24: readable without the right)', () => {
    const list = requestsDoorOf([request('r2', '2026-11-21T10:00:00Z'), request('r1', '2026-11-20T10:00:00Z'), request('r3', '2026-11-22T10:00:00Z', { may: { accept: true, refuse: true, counter: true } })])
    expect(list.ids).toEqual(['r1', 'r2', 'r3'])
    expect(list.batches).toEqual([])
  })
  it('a request that waits on the customer (a counter-offer) is not the chip\'s and not the door\'s; a batch of two is ONE entry', () => {
    const list = requestsDoorOf([request('r1', '2026-11-20T10:00:00Z', { batchId: 'b1' }), request('r2', '2026-11-20T11:00:00Z', { batchId: 'b1' }), request('r3', '2026-11-19T10:00:00Z', { waitingOn: 'CUSTOMER' })])
    expect(list.ids).toEqual(['b1'])
    expect(list.batches).toEqual(['b1'])
    expect(requestsDoorOf([])).toEqual({ ids: [], batches: [] })
  })
  it('the tab hands that list to the review window (it walks "Request 1 of 2 · Next ›") and the chip is a door whenever the list has an entry', () => {
    const tab = read('../../customers/record/view/WorkTab.tsx')
    expect(tab).toContain('const list = useMemo(() => requestsDoorOf(requests?.items ?? []), [requests])')
    expect(tab).toContain('useRequestReviewDoor({ ids: list.ids, batches: list.batches, onChanged: work.reload })')
    expect(tab).toContain('requestsHref: firstRequest ? door.hrefOf(firstRequest) : null,')
  })
})

describe('walk W-21, W-10: an act or a door without its right is not drawn', () => {
  it('the row\'s "Confirm or refuse…" needs the right to decide a yes', () => {
    const row = { status: 'PENDING_APPROVAL' as OrderStatus, deposit: { state: 'NOT_NEEDED', dueDate: null } } as Pick<OrderRow, 'status' | 'deposit'>
    const can = { manage: false, close: false, makeWorkOrders: false }
    expect(rowStepsOf(row, can, false)).toEqual([])
    expect(rowStepsOf(row, can, true)).toEqual([{ command: 'confirm', held: null }])
    expect(rowStepsOf(row, can)).toEqual([{ command: 'confirm', held: null }]) // a caller that says nothing keeps the step (the order page's own menu)
  })
  it('"Replies waiting on us ›" is a door only for a reader who may open the page it leads to; the count stays', () => {
    const tab = read('../../customers/record/view/WorkTab.tsx')
    expect(tab).toMatch(/repliesHref: mayIncoming \? `\$\{prefix\}\/sales\/incoming\?tile=CUSTOMER_REPLIES&party=\$\{encodeURIComponent\(party\.id\)\}` : null,/)
    expect(tab).toContain('mayIncoming = false')
    expect(read('../../customers/record/CustomerRecord.tsx')).toMatch(/mayIncoming=\{session\.permissions\.includes\('sales\.inquiries\.view'\)/)
    // The page behind the door asks for exactly that right.
    expect(read('../../nav.ts')).toContain('sales.inquiries.view')
  })
})

describe('cl-walk W-14: a failed read never reads like a wall', () => {
  const error = (kind: ApiError['kind'], status: number) => new ApiError(kind, status, kind, 'x', 'r')
  it('only a refused customer (not found, out of reach) is "not available"; 429, 5xx and the network are faults', () => {
    expect(customerRefused(error('not_found', 404))).toBe(true)
    expect(customerRefused(error('forbidden', 403))).toBe(true)
    for (const [kind, status] of [['rate_limited', 429], ['unavailable', 503], ['internal', 500], ['contract', 200]] as const) expect(customerRefused(error(kind, status)), kind).toBe(false)
    expect(customerRefused(new Error('offline'))).toBe(false)
    expect(customerRefused(null)).toBe(false)
  })
  it('the sheet says the wall only for a refusal, and on a customer\'s own page asks nothing for the name the page already holds', () => {
    const hook = read('./use-orders-sheet.ts')
    expect(hook).toContain("setLooked(customerRefused(error) ? { id: party, name: null } : null)")
    expect(hook).toContain('const hostNames = !!host.locked?.party && !!host.customerName')
    expect(hook).toMatch(/if \(!party \|\| hostNames \|\| nameInRows/)
    // The requests on entry: no switcher list on a page locked to one customer; the host's own board is not read a second time.
    expect(hook).toContain('const switcherShown = !host.locked?.party')
    expect(hook).toMatch(/const boardFromHost = host\.board !== undefined && !!host\.locked\?\.party && q === ''/)
    expect(hook).toContain('if (boardFromHost) return')
    const tab = read('../../customers/record/view/WorkTab.tsx')
    expect(tab).toContain('customerName: party.name')
    expect(tab).toMatch(/work\.reads\.board\.status === 'off' \? \{\} : \{ board:/)
    // The other two hosts give neither: they keep their own reads.
    for (const page of ['./OrdersPage.tsx', '../../mtm/MtmPage.tsx']) expect(read(page), page).not.toMatch(/customerName:|board: /)
  })
})

describe('walk W-11, W-17, W-29: a view is named by its own name and an empty door says its own sentence', () => {
  const t = (key: string) => key
  const s = (key: string) => key
  const model = { customer: { id: ALPHA, name: 'Seed Racing' }, locked: { party: true }, views: ['all', 'IN_PRODUCTION', 'late'], hostViews: null, viewCounts: null } as unknown as Parameters<typeof builtInViewsOf>[0]

  it('the view the address shows is always one of the items: `rows=open` and `rows=deposit` are named, never "Columns"', () => {
    expect(builtInViewsOf(model, t, s).map((view) => view.id)).toEqual(['all', 'IN_PRODUCTION', 'late'])
    expect(builtInViewsOf(model, t, s, String, 'open').map((view) => [view.id, view.label])).toEqual([['all', 'rows.all'], ['IN_PRODUCTION', 'rows.IN_PRODUCTION'], ['late', 'rows.late'], ['open', 'rows.open']])
    expect(builtInViewsOf(model, t, s, String, 'deposit').at(-1)).toEqual({ id: 'deposit', label: 'rows.deposit' })
    // A view the host already offers is not listed twice; no view shown: nothing added.
    expect(builtInViewsOf(model, t, s, String, 'late').map((view) => view.id)).toEqual(['all', 'IN_PRODUCTION', 'late'])
    expect(builtInViewsOf(model, t, s, String, null).map((view) => view.id)).toEqual(['all', 'IN_PRODUCTION', 'late'])
    expect(builtInActive({ rows: 'open', kind: null, waiting: null, hostViews: null } as unknown as Parameters<typeof builtInActive>[0])).toBe('open')
    expect(read('./view/OrdersListView.tsx')).toContain('builtInActive(model) /* cw fx5: the view shown is always named */), active: builtInActive(model),')
  })
  it('walk W-27: the made-to-measure view has its word in both languages (the menu showed the raw key "view.mtm")', () => {
    for (const locale of LOCALES) {
      const sheet = words(locale, 'orders-sheet')
      const all = builtInViewsOf({ ...model, views: null, locked: null } as unknown as Parameters<typeof builtInViewsOf>[0], words(locale, 'orders'), sheet)
      const mtm = all.find((view) => view.id === MTM_VIEW)
      expect(mtm?.label, locale).toBe(locale === 'en' ? 'Made to measure' : 'Su misura')
      for (const view of all) expect(view.label, `${locale} ${view.id}`).not.toMatch(/^(view|views|rows)\./)
    }
    expect(read('./view/OrdersListView.tsx')).not.toContain("s('view.mtm')")
  })
  it('"Showing:" names the view really shown — Waiting on us, not "Open"', () => {
    expect(read('./view/OrdersListView.tsx')).toContain("view: model.waiting === 'us' && model.rows === 'open' ? s('views.waitingUs')")
  })
  it('a priority door and the Waiting for deposit view with nothing behind them say their own sentence + Show all orders', () => {
    for (const locale of LOCALES) {
      const p = words(locale, 'parties')
      const level = words(locale, 'sales-orders-depth')('priority.level.URGENT')
      const open = workEmptyOf('open', null, 'Seed Racing', p, '/all', { priority: level })
      expect(open, locale).toMatchObject({ link: { href: '/all' }, always: true })
      expect(open?.title, locale).toBe(locale === 'en' ? 'No open order of Seed Racing has priority Top now.' : 'Nessun ordine aperto di Seed Racing ha priorità Massima ora.')
      expect(workEmptyOf('all', null, 'Seed Racing', p, '/all', { priority: level })?.title, locale).toBe(locale === 'en' ? 'No order of Seed Racing has priority Top.' : 'Nessun ordine di Seed Racing ha priorità Massima.')
      expect(workEmptyOf('deposit', null, 'Seed Racing', p, '/all')?.title, locale).toBe(locale === 'en' ? 'No order of Seed Racing waits for a deposit now.' : 'Nessun ordine di Seed Racing aspetta un acconto ora.')
      expect(workEmptyOf('deposit', null, 'Seed Racing', p, '/all')?.link, locale).toEqual({ href: '/all', label: p('customers.work.showAll') })
    }
    const p = words('en', 'parties')
    // Something else narrows the sheet too (a search, a brand): the sheet's own "No orders match" stands.
    expect(workEmptyOf('open', null, 'Seed Racing', p, '/all', { priority: 'Top', plain: false })).toBeNull()
    expect(workEmptyOf('deposit', null, 'Seed Racing', p, '/all', { plain: false })).toBeNull()
    // The doors that had their sentence keep it.
    expect(workEmptyOf('all', null, 'Seed Racing', p, '/all', { phase: 'READY' })?.title).toBe('No order of Seed Racing is ready to ship now.')
    expect(workEmptyOf('open', 'us', 'Seed Racing', p, '/all')?.title).toBe('No order of Seed Racing waits on us now.')
  })
})

describe('walk W-25: a wrong `phase` is dropped by the entry\'s one write', () => {
  const BASE = '/sales/customers/p1'
  it('`phase=FOO` leaves the address in the same write that names the tab\'s default view; a real phase stays', () => {
    const wrong = workEntry(BASE, 'p1', new URLSearchParams('tab=work&phase=FOO'))
    expect(wrong).not.toBeNull()
    expect(wrong).not.toContain('phase=')
    expect(wrong).toContain('rows=all')
    const right = workEntry(BASE, 'p1', new URLSearchParams('tab=work&phase=IN_PRODUCTION'))
    expect(right ?? `${BASE}?tab=work&phase=IN_PRODUCTION`).toContain('phase=IN_PRODUCTION')
  })
})

describe('walk W-28: "Create shipment…" on a row by the fact, not the status', () => {
  const part = (readyNow: number | undefined, stage: string | null = null) => ({ stage, stageSince: null, health: null, waitingOn: null, since: null, held: false, supervisorMark: 'NOT_SET', openRequests: 0, openIssues: 0, withheld: [], ...(readyNow === undefined ? {} : { readyNow }) }) as NonNullable<ShipRow['production']>
  const row = (n: number, status: OrderStatus, readyNow?: number, stage: string | null = null): ShipRow => ({ id: `o${n}`, number: `SEED-SO-000${n}`, customerRef: null, partyId: ALPHA, partyName: 'Seed Racing', status, units: 4, shippedUnits: 0, production: part(readyNow, stage) })

  it('a confirmed order with a released garment offers the step, free; nothing ready outside the shipping states: not drawn', () => {
    const confirmed = row(3, 'CONFIRMED', 1)
    expect(shipRowOffered(confirmed)).toBe(true)
    expect(shipRowHeld(confirmed)).toBe(false)
    expect(shipRowOffered(row(1, 'CONFIRMED', 0))).toBe(false)
    expect(shipRowOffered(row(1, 'PENDING_APPROVAL'))).toBe(false)
    // An order that stands at a stage of the floor and has not ended: drawn, held with the existing words while nothing is ready.
    const staged = row(4, 'CONFIRMED', 0, 'SEWING')
    expect([shipRowOffered(staged), shipRowHeld(staged)]).toEqual([true, true])
    for (const status of ['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'] as const) expect(shipRowOffered(row(5, status, 0, 'SEWING')), status).toBe(false)
  })
  it('"Ship N together…" runs by the same fact: a confirmed order that knows it has garments ready is not "nothing ready", and leads the window', () => {
    expect(shipHeld([row(3, 'CONFIRMED', 1)], null)).toBeNull()
    expect(shipHeld([row(1, 'CONFIRMED', 0), row(2, 'CONFIRMED')], null)).toEqual({ key: 'ship.nothing', params: { count: 2 } })
    expect(shipFirstOf([row(1, 'IN_PRODUCTION', 0), row(3, 'CONFIRMED', 1)])).toBe('o3')
  })
})

// ============================================================ B. the ship window and the links ============================================================

describe('walk W-2, W-24: the New shipment window carries its own styles; the doors are the app\'s quiet link', () => {
  it('Warehouse\'s window imports the stylesheet its classes live in (one additive line; Warehouse and the order page load the same file)', () => {
    const dialog = read('../../../warehouse/shipments/list/view/NewShipmentDialog.tsx')
    expect(dialog).toContain("import '../../shipments.css'")
    const css = read('../../../warehouse/shipments/shipments.css')
    for (const name of ['.fw-sh-fields', '.fw-sh-h3', '.fw-sh-fieldset', '.fw-sh-dialog']) expect(css, name).toContain(name)
    for (const name of ['fw-sh-fields', 'fw-sh-dialog']) expect(dialog, name).toContain(name)
  })
  it('"Portal settings ›" and the existing-draft door: link colour, no underline until hover, a focus ring (tokens only)', () => {
    // owr-s2-32 step 4b (pin moved): the customer Work tab's foot line went (no place in the design) — its door with it; the draft door stays.
    for (const [file, selector] of [['./view/ship-together.css', '.fw-sst-hint a']] as const) {
      const css = read(file)
      expect(css, file).toMatch(new RegExp(`${selector.replace('.', '\\.')}[^{]*\\{[^}]*color: var\\(--nds-text-link\\);[^}]*text-decoration: none;`))
      expect(css, file).toMatch(/a:hover[^{]*\{\s*text-decoration: underline;/)
      expect(css, file).toMatch(/a:focus-visible[^{]*\{\s*outline: 2px solid var\(--nds-primary\);/)
      expect(css, file).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
    }
  })
})

// ============================================================ C. the row and its columns ============================================================

describe('walk W-5, W-6, W-7, W-16: the row keeps its words in the four rooms (863 / 1183 / 1312 / 1792 px of sheet)', () => {
  const TICK = 43 // the grid engine's own select column (the design drew 40)
  const MORE = 48
  const fixed = (ids: readonly string[]) => TICK + MORE + ids.filter((id) => id !== 'whereItIs').reduce((sum, id) => sum + WORK_MIN[id]!, 0)

  it('the narrow fixed columns stand at the design\'s widths and Where it is gets 275 px beside the thread (it had 232)', () => {
    expect(WORK_MIN).toMatchObject({ picture: 58, promised: 98, newMessages: 44 })
    expect(863 - fixed(WORK_SETS.base)).toBe(275)
    // Each wider room leaves Where it is more than the three chips of the walked seed need with the closer chips (about 263 px + the cell's 14).
    expect(1183 - fixed(WORK_SETS.wide)).toBeGreaterThanOrEqual(281)
    expect(1312 - fixed(WORK_SETS.wider)).toBeGreaterThanOrEqual(281)
    expect(1792 - fixed(WORK_SETS.widest)).toBeGreaterThanOrEqual(281)
    // The Waiting on us / Late set beside the thread fits too.
    expect(863 - fixed(WAITING_SET)).toBeGreaterThanOrEqual(WORK_MIN.whereItIs!)
  })
  it('the ⋯ column: 48 px for its 44 px button, no padding, its header word not drawn (it stays the column\'s name) — on every host', () => {
    const view = read('./view/OrdersListView.tsx')
    expect(view).toMatch(/colId: 'more', headerName: t\('col\.more'\), minWidth: 48, maxWidth: 48, pinned: 'right',[^}]*cellClass: 'fw-sheet-more', headerClass: 'fw-sheet-more'/)
    const css = read('./sheet/chips.css')
    expect(css).toMatch(/\.fw-so \.ag-cell\.fw-sheet-more,\s*\.fw-so \.ag-header-cell\.fw-sheet-more \{\s*padding-left: 0;\s*padding-right: 0;/)
    expect(css).toMatch(/\.fw-so \.ag-header-cell\.fw-sheet-more \.ag-header-cell-text \{[^}]*clip-path: inset\(50%\);/)
    // Sales › Orders keeps its own ten columns: the 16 px the column gave back are not counted as room for one more.
    expect(rowWidthOf([{ colId: 'number', minWidth: 144 }, { colId: 'more', minWidth: 48 }])).toBe(43 + 144 + 64)
  })
  it('the host\'s own cell padding, plain headers and two-line headers reach the columns (the sheet\'s own css, never the grid\'s)', () => {
    const preset = workPreset('all', null, false, 'base')
    expect(preset).toMatchObject({ pad: WORK_PAD, plainHeads: WORK_PLAIN_HEADS, wrapHeads: true, dense: true })
    expect(WORK_PAD).toEqual({ picture: 'tight', whereItIs: 'snug', promised: 'snug', deposit: 'snug', orderDate: 'snug' })
    expect(withPreset({ colId: 'whereItIs', headerName: 'Where it is', minWidth: 150 }, preset, false)).toMatchObject({ cellClass: 'fw-sheet-snug', headerClass: 'fw-sheet-snug fw-sheet-hwrap', wrapHeaderText: true })
    expect(withPreset({ colId: 'promised', headerName: 'Promised', minWidth: 108 }, preset, false)).toMatchObject({ minWidth: 98, maxWidth: 98, cellClass: 'fw-sheet-snug', suppressHeaderMenuButton: true })
    expect(withPreset({ colId: 'picture', headerName: 'Picture', minWidth: 76, maxWidth: 76 }, preset, false)).toMatchObject({ minWidth: 58, maxWidth: 58, cellClass: 'fw-sheet-tight', headerClass: 'fw-sheet-tight fw-sheet-hwrap' })
    // A column with a class of its own keeps it; a column the host gives no padding gets only the header's wrap.
    expect(withPreset({ colId: 'newMessages', headerName: 'New messages', cellClass: 'fw-sheet-tight', headerClass: 'fw-sheet-tight' }, preset, false)).toMatchObject({ cellClass: 'fw-sheet-tight', headerClass: 'fw-sheet-tight fw-sheet-hwrap', suppressHeaderMenuButton: true })
    const urgency = withPreset({ colId: 'customerUrgency', headerName: 'Customer urgency', minWidth: 120 }, preset, false)
    expect(urgency).toMatchObject({ headerClass: 'fw-sheet-hwrap', wrapHeaderText: true })
    expect(urgency.cellClass).toBeUndefined()
    expect(urgency.suppressHeaderMenuButton).toBeUndefined() // its menu stays: the header wraps to two lines instead
    // No preset (Sales › Orders, Made to measure): the column as the sheet built it.
    const own = { colId: 'promised', headerName: 'Promised', minWidth: 108 }
    expect(withPreset(own, null, false)).toBe(own)
    const css = read('./sheet/chips.css')
    // Under the sheet's own root: stronger than the grid's own cell padding rule whatever the order the styles load in.
    expect(css).toMatch(/\.fw-so \.ag-cell\.fw-sheet-snug,\s*\.fw-so \.ag-header-cell\.fw-sheet-snug \{\s*padding-left: var\(--nds-space-6\);\s*padding-right: var\(--nds-space-6\);/)
    expect(css).toMatch(/\.fw-so \.ag-cell\.fw-sheet-tight,\s*\.fw-so \.ag-header-cell\.fw-sheet-tight \{\s*padding-left: var\(--nds-space-4\);/)
    expect(css).toMatch(/\.fw-so \.ag-header-cell\.fw-sheet-hwrap \.ag-header-cell-comp-wrapper,\s*\.fw-so \.ag-header-cell\.fw-sheet-hwrap \.ag-header-cell-text \{\s*white-space: normal;/)
  })
  it('words wrap inside their cell on a word\'s edge instead of being cut; a time at the end stays whole', () => {
    expect(tailWhole('Waiting on customer · 16 d', '16 d')).toBe('Waiting on customer · 16 d')
    expect(tailWhole('Tocca al cliente · 3 g', '3 g')).toBe('Tocca al cliente · 3 g')
    expect(tailWhole('Waiting on customer', null)).toBe('Waiting on customer')
    expect(tailWhole('Asked production · now', '16 d')).toBe('Asked production · now') // not its tail: untouched
    const css = read('./sheet/chips.css')
    // pg-w1: the wrapping words moved verbatim to the shared cells' css (Promised, a shared cell, draws them).
    expect(read('../../../../lib/order-cells/order-cells.css')).toMatch(/\.fw-sheet-wraps,[^{]*\{\s*white-space: normal;/)
    expect(css).toMatch(/\.fw-sheet-sub\.fw-sheet-wraps \{[^}]*-webkit-line-clamp: 2;/)
    const view = read('./view/OrdersListView.tsx')
    // "No promise" / "Nessuna data promessa", the PO line ("Senza ordine del cliente") and "nothing requested".
    const promise = read('../../../../lib/order-cells/view/PromiseCell.tsx')
    expect(promise).toMatch(/<span className="fw-sheet-wraps is-quiet">\s*<DoorCell door=\{cell\.door\} t=\{t\}>\s*\{words\.orders\('list\.noPromise'\)\}\s*<\/DoorCell>\s*<\/span>/)
    expect(view).toContain("data ? <SharedPromiseCell cell={{ face: 'office', day: data.promiseDate ? day(data.promiseDate) : null, door: linesDoor(prefix, data, true), lateDays: whereShown ? null : data.daysLate }} t={s} /> : null")
    expect(view.match(/<span className="fw-sheet-sub fw-sheet-wraps">\{data\.customerRef \? t\('list\.customerRef'/g)?.length).toBe(2)
    expect(view).toMatch(/<span className="fw-sheet-sub fw-sheet-wraps">\{data\.requestedDate \?/)
    expect(read('./sheet/parts.tsx').match(/<span className="fw-sheet-wraps">/g)?.length).toBe(3) // the three Waiting on forms that end with a time
  })
})

describe('walk W-12: the Deposit pill says the truth', () => {
  it('an extra deposit still open on an order whose own deposit is not open: its day, and whether it passed', () => {
    expect(depositExtraOf({ state: 'NOT_NEEDED', extraOpenDue: '2026-11-25' }, '2026-11-23')).toEqual({ due: '2026-11-25', overdue: false })
    expect(depositExtraOf({ state: 'PAID', extraOpenDue: '2026-11-20' }, '2026-11-23')).toEqual({ due: '2026-11-20', overdue: true })
    // An OPEN deposit shows its own pill and day; none: nothing.
    expect(depositExtraOf({ state: 'OPEN', extraOpenDue: '2026-11-25' }, '2026-11-23')).toBeNull()
    expect(depositExtraOf({ state: 'NOT_NEEDED', extraOpenDue: null }, '2026-11-23')).toBeNull()
    expect(depositExtraOf({ state: 'NOT_NEEDED' }, '2026-11-23')).toBeNull()
  })
  it('the pill reads "Extra deposit open" over the open deposit\'s own "due …" line — never "Not needed" over a second line', () => {
    const view = read('./view/OrdersListView.tsx')
    expect(view).toContain(`<Pill tone={extra.overdue ? 'danger' : 'warning'} className="fw-sheet-dep-extra" title={s('stop.depositExtra')}>`)
    expect(view).toContain("{t(extra.overdue ? 'list.depositOverdue' : 'list.depositDue', { date: day(extra.due) })}")
    expect(view).not.toContain("s('deposit.extra'")
    for (const locale of LOCALES) {
      expect(words(locale, 'orders-sheet')('stop.depositExtra'), locale).toBe(locale === 'en' ? 'Extra deposit open' : 'Acconto aggiuntivo aperto')
      expect(words(locale, 'orders')('list.depositDue', { date: '25/11/2026' }), locale).toContain('25/11/2026')
    }
    expect(read('./sheet/chips.css')).toMatch(/\.fw-sheet-wraps \.nds-pill\.fw-sheet-dep-extra \{\s*white-space: normal;/)
  })
})

// ============================================================ D. the names and the bar ============================================================

describe('walk W-8: one customer, one name', () => {
  it('a sentence that ends with a name ending in a full stop adds no second one', () => {
    expect(oneStop('None of the 2 is urgent for Seed Customer One S.r.l..')).toBe('None of the 2 is urgent for Seed Customer One S.r.l.')
    expect(oneStop('None of the 2 is urgent for Seed Racing.')).toBe('None of the 2 is urgent for Seed Racing.')
    expect(oneStop('Reply to Seed Racing on 3…')).toBe('Reply to Seed Racing on 3…')
    expect(oneStop('Wait...')).toBe('Wait...')
    expect(oneStop('')).toBe('')
  })
  it('the bar\'s words name the customer the rows are handed with: on a customer\'s own page the page\'s name', () => {
    const picked = [{ partyId: ALPHA, partyName: 'Seed Customer One S.r.l.' }, { partyId: ALPHA, partyName: 'Seed Customer One S.r.l.' }]
    const named = picked.map((row) => ({ ...row, partyName: 'Seed Racing' }))
    expect(replyManyLabel(picked)).toEqual({ key: 'bulk.reply', params: { customer: 'Seed Customer One S.r.l.', count: 2 } })
    expect(replyManyLabel(named)).toEqual({ key: 'bulk.reply', params: { customer: 'Seed Racing', count: 2 } })
    const urgent = [{ id: 'o1', number: 'SEED-SO-0001', customerRef: null, partyId: ALPHA, partyName: 'Seed Racing', customerUrgencyState: null }] as unknown as Parameters<typeof urgencyHeld>[1]
    expect(urgencyHeld('regular', urgent, { locked: ALPHA, urgencyOff: true })).toEqual({ key: 'urgency.held.off', params: { customer: 'Seed Racing' } })
  })
  it('the sheet hands every word the host\'s own name on a page of one customer; the other hosts keep each row\'s name', () => {
    const view = read('./view/OrdersListView.tsx')
    expect(view).toContain('const lockedName = model.locked?.party ? (model.customer?.name ?? null) : null')
    expect(view).toContain('const picked = (items ?? []).filter((row) => selected.includes(row.id)).map(named)')
    expect(view).toContain('rows={(items ?? []).map(named)')
    expect(view).toContain("oneStop(s('urgency.held.off', { customer: lockedNameNow() ?? data.partyName }))")
    expect(view).toContain('<WaitingOnCell row={lockedNameNow() ? { ...data, partyName: lockedNameNow()! } : data')
    const hook = read('./use-orders-sheet.ts')
    expect(hook).toContain('(hostNames ? host.customerName : null) ?? nameInSwitcher ?? nameInRows')
  })
})

describe('walk W-9, W-4, W-14: the bar keeps WORDS on every button, on one line (30-walk §6.4, §6.5)', () => {
  const part = (label: string, menu = false): BarPart => (menu ? { label, menu } : { label })
  const REST = [part('Export 3'), part('More', true), part('Clear selection')]
  const MANAGER = [part('Ask', true), part('Reply to Seed Racing on 3…'), part('Assign supervisor…')]
  const WAREHOUSE = [part('Ship 3 together…'), part('Ask', true), part('Reply to Seed Racing on 3…')]

  it('the measure: a button is its icon and padding + its characters; the whole bar a little generous (971 px measured, 992 here)', () => {
    expect(barPartPx(part('Ask', true))).toBe(Math.round(BAR_PX.button + 3 * BAR_PX.char + BAR_PX.chevron))
    const legal = [part('Ask', true), part('Reply to Seed Customer One S.r.l. on 3…'), part('Assign supervisor…')]
    const whole = barPx('3 selected', legal, REST)
    expect(whole).toBeGreaterThanOrEqual(971)
    expect(whole).toBeLessThanOrEqual(1010)
  })
  it('beside the thread (863 px) the last promoted act moves into More ▾ before any button loses its words; with room all three stay', () => {
    expect(promotedFit(863, '3 selected', MANAGER, REST)).toBe(2)
    expect(promotedFit(863, '3 selected', WAREHOUSE, REST)).toBe(2)
    for (const room of [1183, 1312, 1792]) expect(promotedFit(room, '3 selected', MANAGER, REST), String(room)).toBe(3)
    // Italian, the same rule (walk §6.5).
    const italian = [part('Chiedi', true), part('Rispondi a Seed Racing su 3…'), part('Assegna supervisore…')]
    const rest = [part('Esporta 3'), part('Altro', true), part('Deseleziona tutto')]
    expect(promotedFit(863, '3 selezionati', italian, rest)).toBe(2)
    expect(promotedFit(1183, '3 selezionati', italian, rest)).toBe(3)
    // Never fewer than one; not measured yet (the server's draw): every act.
    expect(promotedFit(300, '3 selected', MANAGER, REST)).toBe(1)
    expect(promotedFit(null, '3 selected', MANAGER, REST)).toBe(3)
    expect(promotedFit(863, '1 selected', [part('Ask', true)], REST)).toBe(1)
  })
  it('the phone: at most two promoted acts on ONE line of the bar (then Export N and More ▾ on the next); a long name leaves one', () => {
    expect(promotedFit(343, '3 selected', MANAGER, REST, true)).toBe(2)
    expect(promotedFit(343, '3 selected', [part('Ask', true), part('Reply to Seed Customer One S.r.l. on 3…'), part('Assign supervisor…')], REST, true)).toBe(1)
    expect(promotedFit(null, '3 selected', MANAGER, REST, true)).toBe(2)
  })
  it('the act that does not fit is the FIRST of More ▾, in the one order of the acts; the default is three', () => {
    const can: BarCan = { ship: false, urgency: true, manage: false, close: false, decide: true, post: true, supervisor: true, task: true, todo: false, invoices: false }
    const rows = [1, 2, 3].map((n) => ({ id: `o${n}`, number: `SEED-SO-000${n}`, customerRef: null, partyId: ALPHA, partyName: 'Seed Racing', companyId: 'c1', status: 'IN_PRODUCTION', units: 4, shippedUnits: 0, production: null, customerUrgencyState: null })) as unknown as BarRow[]
    const three = barOf(can, rows, { locked: ALPHA })
    const two = barOf(can, rows, { locked: ALPHA }, 2)
    expect(three.promoted.map((act) => act.id)).toEqual(['ask', 'reply', 'assign'])
    expect(two.promoted.map((act) => act.id)).toEqual(['ask', 'reply'])
    expect(two.more.map((act) => act.id)).toEqual(['assign', ...three.more.map((act) => act.id)])
    expect(barOf(can, rows, { locked: ALPHA }, 9).promoted).toHaveLength(BAR_PROMOTED)
    expect(barOf(can, rows, { locked: ALPHA }, 0).promoted).toHaveLength(1)
    const view = read('./view/OrdersListView.tsx')
    expect(view).toContain('const bar = barOf(...barArgs, barFit)')
    expect(view).toMatch(/const barFit = promotedFit\(barRoom, lists\('selected', \{ count: picked\.length \}\)/)
  })
})

describe('walk W-3, W-20, W-22, W-23: the menus and the windows of the bar', () => {
  it('W-3: on the phone More ▾ hangs from its left edge (it opened off the screen); the desktop keeps the right', () => {
    expect(read('./view/OrdersListView.tsx')).toContain("align={phone ? 'left' : 'right'}")
  })
  it('W-20: the Sort button shows ▾ and each pair of the Sort list stands together', () => {
    expect(read('./view/OrdersListView.tsx')).toMatch(/<span className="fw-lt-trigger">\{sortWords\}<\/span> <ChevronDown size=\{13\} aria-hidden \/>/)
    const order = SORT_CHOICES.map((choice) => choice.word)
    for (const [first, second] of [['customer', 'customerBack'], ['brand', 'brandBack'], ['promise', 'promiseBack'], ['daysLate', 'daysLateBack'], ['ordered', 'orderedBack']]) expect(order.indexOf(second!) - order.indexOf(first!), first).toBe(1)
    expect(order.slice(0, 2)).toEqual(['urgent', 'newest'])
    expect(new Set(order).size).toBe(order.length)
  })
  it('W-22: "Confirm N…" is held with its reason when nobody was asked for the yes of any ticked order; the window never opens on "Runs on 0"', () => {
    const can = { manage: false, close: false }
    const waits = (list: OrderRow['waits'], status: OrderStatus = 'PENDING_APPROVAL') => ({ status, waits: list })
    expect(manyHeld('confirm', [waits(['NO_REQUEST', 'CREDIT_HOLD'])], can)).toMatchObject({ key: 'commands.noneAsked', params: { count: 1 } })
    expect(manyHeld('confirm', [waits(['NO_REQUEST']), waits(['NO_REQUEST']), waits(null, 'CONFIRMED')], can)).toMatchObject({ key: 'commands.noneAsked', params: { count: 3 } })
    // One of them has a yes asked: the window opens and says which it runs on.
    expect(manyHeld('confirm', [waits(['NO_REQUEST']), waits(['REQUEST_PENDING'])], can)).toBeNull()
    // A row that does not say why it waits never holds (the window says it then).
    expect(manyHeld('confirm', [waits(null)], can)).toBeNull()
    expect(manyHeld('confirm', [{ status: 'PENDING_APPROVAL' }], can)).toBeNull()
    expect(manyHeld('confirm', [waits([])], can)).toBeNull()
    // None waits for a yes at all: the state's own words, as before.
    expect(manyHeld('confirm', [waits(null, 'CONFIRMED')], can)).toMatchObject({ key: 'bulk.noneInState' })
    expect([noYesAsked({ waits: ['NO_REQUEST'] }), noYesAsked({ waits: ['REQUEST_PENDING', 'NO_REQUEST'] }), noYesAsked({})]).toEqual([true, false, false])
    for (const locale of LOCALES) for (const count of [1, 3]) expect(words(locale, 'orders-sheet')('commands.noneAsked', { count }), `${locale} ${count}`).not.toMatch(/commands\.noneAsked|\{count\}/)
    expect(words('en', 'orders-sheet')('commands.noneAsked', { count: 3 })).toContain('3')
  })
  it('W-22: the preview prints "Not on N: why is beside it" once (its heading says it); the receipt keeps the list\'s own heading', () => {
    const dialog = read('./commands/view/OrderCommandManyDialog.tsx')
    expect(dialog).toContain("{heading && <p className=\"fw-cmd-heading\">{s('commands.notOn', { count: preview.notOn.length })}</p>}")
    expect(dialog).toContain('{notOnOf(false)}')
    expect(dialog).toContain('{notOnOf(true)}')
    expect(dialog.match(/notOnOf\((true|false)\)/g)).toEqual(['notOnOf(true)', 'notOnOf(false)'])
  })
  it('W-23: in a room below 480 px the search field says its short words; its name stays whole', () => {
    expect(SEARCH_SHORT_BELOW).toBe(480)
    expect([words('en', 'orders-sheet')('searchShort'), words('it', 'orders-sheet')('searchShort')]).toEqual(['Search orders', 'Cerca ordini'])
    const view = read('./view/OrdersListView.tsx')
    expect(view).toContain("aria-label={model.searchLabel ?? t('list.search')")
  })
})

// ============================================================ E. the phone, the foot, the windows ============================================================

describe('walk W-15, W-26, W-32: the foot, the "Waiting for <customer>" window, the phone\'s door to the work orders', () => {
  // owr-s2-32 step 4b (pin moved; S2's answer, the Owner 11-29): the foot line under the customer's Work sheet went — no place in the design.
  it('W-15: no foot line under the customer\'s Work sheet (the design\'s card ends with its rows)', () => {
    expect(() => read('../../customers/record/view/work-foot.css')).toThrow()
    expect(read('../../customers/record/view/WorkTab.tsx')).not.toContain('WorkFoot')
  })
  it('W-26: the window is the wide one — the portal\'s requests card fits with "Asked by" on screen and the date whole', () => {
    expect(read('../../customers/record/view/WaitingForCustomerDialog.tsx')).toContain(`<Modal open onClose={onClose} size="xl" title={t('customers.work.window.customerTitle', { customer: party.name })}>`)
  })
  it('W-32: "Work orders of <customer> ›" is the last line of the groups\' window (on the phone the notes line is folded away)', () => {
    const band = read('../../customers/record/view/WorkBand.tsx')
    // F-CQ-B: the window is the customer page's ONE band part's; the Work band hands it its lines (`windowNotes`), the door last.
    const win = band.slice(band.indexOf('const windowNotes = ('), band.indexOf('const failedWords'))
    expect(win.indexOf("t('customers.work.band.beforeNote')")).toBeGreaterThan(0)
    expect(win.indexOf('href={model.workOrdersHref}')).toBeGreaterThan(win.indexOf("t('customers.work.band.beforeNote')"))
    expect(win).toContain("{t('customers.band.workOrders', { customer })}")
    // pg-w1: the Work band hands its window lines to the ONE groups band (office face), which gives them to the band's window.
    expect(band).toContain('window: windowNotes },')
    expect(read('../../../../lib/order-groups/view/GroupsBand.tsx')).toContain('window: { title: all, notes: office ? model.officeFacts?.window : customerWindow')
    // The phone (the band's own room < 720): the notes line folds away; the window says it.
    expect(read('../../../../lib/customer-band/customer-band.css')).toMatch(/@container fw-cb \(max-width: 719px\) \{\s*\.fw-cb-groups,\s*\.fw-cb-notes,/)
    for (const locale of LOCALES) expect(words(locale, 'parties')('customers.band.workOrders', { customer: 'Seed Racing' }), locale).toContain('Seed Racing')
  })
})

describe('walk W-31: Customise says which ticked columns wait for a wider sheet', () => {
  it('the dialog\'s own counter counts every ticked column; the host\'s set adds how many of them are not on screen in this room', () => {
    expect(waitingColumnsOf(workPreset('all', null, false, 'base'))).toBe(7) // Waiting on · Deposit · Shipped · Priority · Pieces · Ordered · Supervisor
    expect(waitingColumnsOf(workPreset('all', null, false, 'wide'))).toBe(5)
    expect(waitingColumnsOf(workPreset('all', null, false, 'widest'))).toBe(0)
    expect(waitingColumnsOf(null)).toBe(0)
    for (const locale of LOCALES) {
      for (const count of [1, 7]) {
        const line = words(locale, 'orders-sheet')('customise.waits', { count })
        expect(line, `${locale} ${count}`).toMatch(new RegExp(`^${count} `))
        expect(line, `${locale} ${count}`).not.toMatch(/customise\.waits|\{count\}/)
      }
    }
    // Through the frame's own option (no change in the frame); nothing for a host without such columns.
    expect(read('./view/OrdersListView.tsx')).toContain("customiseAbout={waitingColumnsOf(model.preset ?? null) > 0 ? <p>{s('customise.waits', { count: waitingColumnsOf(model.preset ?? null) })}</p> : undefined}")
  })
})

describe('the sheet has three hosts: what this wave gives the customer\'s page alone stays there', () => {
  it('Sales › Orders and Made to measure give no preset padding, no host name, no host board', () => {
    for (const page of ['./OrdersPage.tsx', '../../mtm/MtmPage.tsx']) expect(read(page), page).not.toMatch(/WORK_PAD|plainHeads|wrapHeads|customerName/)
  })
  it('a row of another customer still holds the acts that take one customer (the name rule changes no wall)', () => {
    const rows = [{ partyId: ALPHA, partyName: 'Seed Racing' }, { partyId: BETA, partyName: 'Brand Beta' }]
    expect(replyManyLabel(rows)).toEqual({ key: 'bulk.replyAny', params: { count: 2 } })
  })
})

// ============================================================ cw fx6 — the last round, from the re-walk (31-rewalk.md) ============================================================

describe('re-walk W-8: one name in every window opened from the customer\'s own page', () => {
  it('the rows a window is opened with carry the host\'s name of the customer (Reply to N, Ask production / Note, Assign supervisor, the urgency and shipment windows)', () => {
    const hook = read('./use-orders-sheet.ts')
    expect(hook).toContain('const name = hostNames ? host.customerName : null')
    expect(hook).toContain('return name ? rows.map((row) => ({ ...row, partyName: name })) : rows')
    // Every window takes its rows from that one function.
    for (const open of ['replyMany.open(pickedRows(ids)', 'ship.open(pickedRows(ids))', 'assign.open(supervisorTargetsOf(pickedRows(ids)))', 'note.open(noteTargetsOf(pickedRows(ids))', 'urgencyDialogOf(act, pickedRows(ids))', 'commandMany.open(command, pickedRows(ids))']) expect(hook, open).toContain(open)
    expect(read('./use-reply-many.ts')).toContain('const customer = { id: targets[0]!.partyId, name: targets[0]!.partyName }') // the Reply window's title, lines and button
  })
  it('the peek card and Warehouse\'s own lines of the shipment window say it too; Warehouse and the order page give no name (as before)', () => {
    const view = read('./view/OrdersListView.tsx')
    expect(view).toContain("[s('peek.who'), (lockedNameNow() ?? data.partyName) || '—'")
    expect(view).toContain('customerName={lockedName')
    expect(read('./view/ShipTogether.tsx')).toContain('customer={customerName} />')
    const dialog = read('../../../warehouse/shipments/list/view/NewShipmentDialog.tsx')
    expect(dialog.match(/customer: customer \?\? order\.party\.legalName/g)?.length).toBe(4)
    expect(dialog).toContain('<TogetherStep order={order} model={model} actions={actions} customer={customer} />')
    expect(read('../../../warehouse/shipments/list/view/ShipmentsListView.tsx')).toContain('{model.create && <NewShipmentDialog model={model.create} can={model.can} actions={actions} />}')
  })
  it('the review window names the customer as the page does — one request, a batch; nothing read yet or no name: the model as it is', () => {
    const request = (id: string) => ({ id, party: { id: ALPHA, code: 'SEED', name: 'Seed Customer One S.r.l.' } })
    const one = { as: 'request', id: 'r1', record: { status: 'ready', value: { asOf: 'x', request: request('r1'), counterApproval: null, batch: [] } }, impact: { status: 'loading' } } as unknown as RequestReviewModel
    const named = reviewNamed(one, 'Seed Racing')
    expect(named?.as === 'request' && named.record.status === 'ready' ? named.record.value.request.party : null).toEqual({ id: ALPHA, code: 'SEED', name: 'Seed Racing' })
    expect(one.as === 'request' && one.record.status === 'ready' ? one.record.value.request.party.name : null).toBe('Seed Customer One S.r.l.') // the read itself is untouched
    const batch = { as: 'batch', id: 'b1', batch: { status: 'ready', value: [request('r1'), request('r2')] } } as unknown as RequestReviewModel
    const both = reviewNamed(batch, 'Seed Racing')
    expect(both?.as === 'batch' && both.batch.status === 'ready' ? both.batch.value.map((entry) => entry.party.name) : null).toEqual(['Seed Racing', 'Seed Racing'])
    const reading = { as: 'request', id: 'r1', record: { status: 'loading' }, impact: { status: 'loading' } } as unknown as RequestReviewModel
    expect(reviewNamed(reading, 'Seed Racing')).toBe(reading)
    expect(reviewNamed(one, null)).toBe(one)
    expect(reviewNamed(null, 'Seed Racing')).toBeNull()
    expect(reviewNamed(undefined, 'Seed Racing')).toBeUndefined()
    expect(read('../../customers/record/view/WorkTab.tsx')).toContain('review: reviewNamed(door.window.review, party.name)')
  })
})

describe('re-walk W-22: "Confirm N…" is held for every reason the bulk Confirm cannot decide', () => {
  const can = { manage: false, close: false }
  const row = (waits: OrderRow['waits'], status: OrderStatus = 'PENDING_APPROVAL') => ({ status, waits })
  it('an order that only says why it waits (credit, measurements) has no asked yes either: held, the window never opens on "Runs on 0"', () => {
    expect(manyHeld('confirm', [row(['CREDIT_HOLD'])], can)).toMatchObject({ key: 'commands.noneAsked', params: { count: 1 } }) // SEED-SO-W39-01
    expect(manyHeld('confirm', [row(['MEASUREMENTS']), row(['NO_REQUEST'])], can)).toMatchObject({ key: 'commands.noneAsked', params: { count: 2 } })
    expect([noYesAsked({ waits: ['CREDIT_HOLD'] }), noYesAsked({ waits: ['MEASUREMENTS'] }), noYesAsked({ waits: ['NO_REQUEST'] })]).toEqual([true, true, true])
  })
  it('an asked yes opens the window (whatever else the order waits for); a row that gives no reason never holds', () => {
    expect(manyHeld('confirm', [row(['REQUEST_PENDING', 'CREDIT_HOLD'])], can)).toBeNull()
    expect(manyHeld('confirm', [row(['CREDIT_HOLD']), row(['REQUEST_PENDING'])], can)).toBeNull()
    expect(manyHeld('confirm', [row([])], can)).toBeNull()
    expect(manyHeld('confirm', [row(null)], can)).toBeNull()
    expect(manyHeld('confirm', [{ status: 'PENDING_APPROVAL' }], can)).toBeNull()
    expect([noYesAsked({ waits: ['REQUEST_PENDING', 'CREDIT_HOLD'] }), noYesAsked({ waits: [] }), noYesAsked({ waits: null }), noYesAsked({})]).toEqual([false, false, false, false])
  })
})

describe('re-walk R-2, R-5: no cell taller than its row, no pill on three lines', () => {
  it('R-2: a Deposit column without the room says the open deposit\'s short word; the whole words stay its tooltip and what a screen reader hears', () => {
    expect(DEPOSIT_FULL_FROM).toBe(130)
    expect(depositRoomy(workPreset('all', null, false, 'wide'))).toBe(true) // the Work tab gives Deposit 136
    expect(depositRoomy(null)).toBe(false) // Sales › Orders, Made to measure (112 px)
    expect(depositRoomy({ shown: [], min: { deposit: 112 } })).toBe(false)
    const view = read('./view/OrdersListView.tsx')
    expect(view).toContain("{depositRoomy(model.preset ?? null) ? (")
    expect(view).toContain(`<span aria-hidden="true">{t('deposit.OPEN')}</span>`)
    expect(view).toContain(`<span className="nds-vh">{s('stop.depositExtra')}</span>`)
    for (const locale of LOCALES) expect(words(locale, 'orders')('deposit.OPEN'), locale).toBe(locale === 'en' ? 'Open' : 'Aperto')
    // Sales › Orders keeps its own widths (no column pushed off at 1312): the fix is in the words, not in the room.
    expect(view).toMatch(/LIST_MIN: Readonly<Record<string, number>> = \{[^}]*deposit: 112,/)
  })
  it('R-5: Ordered holds its second line on ONE line (144 px with the closer padding); the set still fits where each room starts', () => {
    expect(WORK_MIN.orderDate).toBe(144)
    expect(WORK_PAD.orderDate).toBe('snug')
    const need = (ids: readonly string[]) => 43 + 48 + ids.reduce((sum, id) => sum + WORK_MIN[id]!, 0)
    // cw fx7 (third look N-1): each set fits with room to spare where its room starts (WORK_ROOMS, summed — the test below).
    for (const room of ['wide', 'wider', 'widest'] as const) expect(need(WORK_SETS[room]), room).toBeLessThanOrEqual(WORK_ROOMS[room] - 2)
    expect(need(WORK_SETS.base)).toBeLessThanOrEqual(863)
    // At 1792 (1920, the thread closed) Where it is keeps more than the three chips of the walked seed need (263 px + the cell's 14).
    expect(1792 - (need(WORK_SETS.widest) - WORK_MIN.whereItIs!)).toBeGreaterThanOrEqual(281)
    // Beside the thread nothing moved: Where it is is still 275 px.
    expect(863 - (need(WORK_SETS.base) - WORK_MIN.whereItIs!)).toBe(275)
  })
})

describe('re-walk R-3, R-4, item 7, follow-up 8', () => {
  it('R-3: the phone card is ONE block under the number — the picture at the left, the chips in one flow, "Promised" with the pieces line', () => {
    const view = read('./view/OrdersListView.tsx')
    expect(view).toContain("picture: { role: 'hidden' as const },")
    expect(view).toContain("promised: { role: 'hidden' as const },")
    // pg-w1: the block is the shared phone card (lib/order-cells OrderCard): its frame there, the Work card's lines here, in order.
    const block = view.slice(view.indexOf('<OrderCard'), view.indexOf('// eslint-disable-next-line react-hooks/exhaustive-deps -- the draws read the latest model'))
    const order = ['picture={picture(row)}', "t('list.customerRef'", "where(row, 'chips')", 'urgency(row)', "t('col.promised')", "where(row, 'pieces')"].map((part) => block.indexOf(part))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order) // nothing left out, in the picture's order
    const card = read('../../../../lib/order-cells/view/OrderCard.tsx')
    const frame = ['<span className="fw-sheet-card">', 'fw-sheet-card-pic', 'fw-sheet-card-lines', '{sub}', 'fw-sheet-card-chips', 'fw-sheet-card-promise'].map((part) => card.indexOf(part))
    expect(frame.every((at) => at >= 0)).toBe(true)
    expect([...frame].sort((a, b) => a - b)).toEqual(frame)
    const css = read('../../../../lib/order-cells/order-cells.css')
    expect(css).toMatch(/\.fw-sheet-card-chips > \.fw-sheet-wi\.is-card,\s*\.fw-sheet-card-chips > \.fw-sheet-urg \{\s*display: contents;/)
    expect(css).toMatch(/\.fw-sheet-card \{[^}]*align-items: flex-start;/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })
  it('R-4: a failed read of the groups says so once (F-CQ-B: in the strip\'s place), with the retry the chips use', () => {
    const band = read('../../customers/record/view/WorkBand.tsx')
    // F-CQ-B: the ONE band part draws the host's `failed` words in the strip's place, once; the Work band hands it the chips' words.
    // pg-w1: the groups band (both faces) says them with the same words and the host's retry; the Work band's retry reads the board ('late').
    const failed = band.slice(band.indexOf("const failedWords = t('customers.work.tile.failed')"), band.indexOf('const state = '))
    expect(failed).toContain("const onRetry = actions?.onRetry ? { onRetry: () => actions.onRetry?.('late') } : {}")
    expect(band).toContain('actions={{ ...(actions?.onGroup ? { onGroup } : {}), ...onRetry }}')
    const groups = read('../../../../lib/order-groups/view/GroupsBand.tsx')
    const said = groups.slice(groups.indexOf("const failedWords = parties('customers.work.tile.failed')"), groups.indexOf('const chips = '))
    expect(said).toContain('onClick={() => actions.onRetry?.()}')
    expect(groups.match(/\bfailed,$/gm)?.length).toBe(1) // handed to the band frame once
    expect(band).toContain("const state = model.failed || picture.state === 'failed' ? 'failed'")
    expect(band.match(/model\.failed/g)?.length).toBe(1) // once
    const part = read('../../../../lib/customer-band/CustomerBand.tsx')
    expect(part).toContain("model.state === 'failed' ? (")
    expect(part.match(/\{model\.failed\}/g)?.length).toBe(1) // said once
    expect(read('../../customers/record/view/WorkTab.tsx')).toContain("failed: work.reads.board.status === 'failed',")
    // 'late' is fed by the board read: its retry reads the board again.
    expect(read('../../customers/record/use-customer-work.ts')).toMatch(/\} else readers\.board\(\)/)
    expect([words('en', 'parties')('customers.work.tile.failed'), words('it', 'parties')('customers.work.tile.failed')]).toEqual(["Couldn't be read · Try again", 'Lettura non riuscita · Riprova'])
  })
  it('item 7: the Reply window on ORDERS of a customer with no portal shows the reason only — no box, no to-do tick', () => {
    const dialog = read('./view/ReplyManyDialog.tsx')
    expect(dialog).toMatch(/const box = model\.portal !== 'off'\n/)
    expect(dialog).toContain('const todo = box ? (model.todo ?? null) : null')
    expect(dialog).toContain("{model.portal === 'off' && <Banner tone=\"warning\" title={s(replyKey(model.recordType, 'portalOff'), { customer })} />}")
    for (const locale of LOCALES) expect(words(locale, 'orders-sheet')('reply.portalOff', { customer: 'Seed Racing' }), locale).toContain('Seed Racing')
  })
  it('follow-up 8: the picture leads — Customise names Number as the row\'s name', () => {
    expect(read('./view/OrdersListView.tsx')).toMatch(/colId: 'picture',[^}]*cellRenderer: PictureColumn, context: \{ leading: true \} \}/)
    expect(read('../../../../list-frame/tools/model.ts')).toContain('contextOf(column).leading !== true')
  })
})

// ============================================================ cw fx7 — the third look (31-rewalk.md "Third look") ============================================================

describe('third look N-1: adding columns never takes "Where it is" under the 275 px it has beside the thread', () => {
  const ROOMS = ['wide', 'wider', 'widest'] as const
  it('each room starts at its set\'s fixed widths + 275 (+ the card\'s two edges): summed from the widths, never typed', () => {
    expect([WORK_WHERE_ROOM, WORK_TICK, WORK_MORE, WORK_CARD_EDGES]).toEqual([275, 43, 48, 2])
    // The sums by hand: the tick box + the set's columns without Where it is + ⋯.
    expect(workFixedOf(WORK_SETS.base)).toBe(43 + 58 + 150 + 98 + 147 + 44 + 48)
    expect(workFixedOf(WORK_SETS.wide)).toBe(588 + 178 + 136)
    expect(workFixedOf(WORK_SETS.wider)).toBe(902 + 104)
    expect(workFixedOf(WORK_SETS.widest)).toBe(1006 + 112 + 96 + 144 + 130)
    for (const room of ROOMS) expect(WORK_ROOMS[room], room).toBe(workFixedOf(WORK_SETS[room]) + 275 + 2)
    expect(WORK_ROOMS).toEqual({ wide: 1179, wider: 1283, widest: 1765 })
    // The sheet's own ⋯ width is the one summed here.
    expect(read('./view/OrdersListView.tsx')).toContain(`colId: 'more', headerName: t('col.more'), minWidth: ${WORK_MORE}, maxWidth: ${WORK_MORE},`)
  })
  it('in every room, at every width, "Where it is" has 275 px or more (the grid is the room less the card\'s edges)', () => {
    const whereAt = (width: number) => width - WORK_CARD_EDGES - workFixedOf(workSetOf(workJoinedOf(width))) // cw fx8: the columns join one at a time
    expect(whereAt(865)).toBe(275) // beside the thread at 1440: the measure every room keeps
    for (let width = 865; width <= 2400; width += 1) if (whereAt(width) < WORK_WHERE_ROOM) throw new Error(`a room of ${width} px leaves Where it is ${whereAt(width)} px`)
    // Where a room starts it has exactly the 275; one px less and the smaller set stays (with more room than that).
    for (const room of ROOMS) {
      expect(whereAt(WORK_ROOMS[room]), room).toBe(275)
      expect(whereAt(WORK_ROOMS[room] - 1), room).toBeGreaterThan(275)
    }
    // The room the third look measured (a sheet of about 1704 px, the thread closed at about 1830): it had 214 px with thirteen
    // columns. cw fx8: twelve now (all but Supervisor), and 346 px.
    expect(workRoomOf(1706)).toBe('wider')
    expect([workJoinedOf(1706), whereAt(1706)]).toEqual([6, 346])
  })
  it('the measured rooms land in the same sets as before: 6 · 8 · 9 · 13 columns, and Where it is 275 · 281 · 306 · 304 px', () => {
    expect([343, 865, 1185, 1314, 1794].map((width) => workRoomOf(width))).toEqual(['base', 'base', 'wide', 'wider', 'widest'])
    expect([865, 1185, 1314, 1794].map((width) => WORK_SETS[workRoomOf(width)].length)).toEqual([6, 8, 9, 13])
    expect([865, 1185, 1314, 1794].map((width) => width - WORK_CARD_EDGES - workFixedOf(WORK_SETS[workRoomOf(width)]))).toEqual([275, 281, 306, 304])
    expect(WORK_MIN.whereItIs).toBe(220) // its floor is back (it had been lowered to make the widest set fit at 1700)
    expect(WORK_MIN.orderDate).toBe(144) // Ordered keeps its two lines
  })
})

describe('third look R-3, item 3: the Thread door in the card\'s top row; nothing said that cannot be done', () => {
  it('R-3: the door is the list frame\'s own card door again (the top row, beside ⋯) on every host — no line of the card is only for it', () => {
    const view = read('./view/OrdersListView.tsx')
    expect(view).toContain("cardDoor: model.active.cardDoor && actions?.onCardThread ? { column: 'newMessages', label: model.active.cardDoor, onOpen: (row) => actions?.onCardThread?.(row) } : null,")
    expect(view).not.toMatch(/fw-sheet-card-door|cardDoorLabel/)
    for (const css of ['./sheet/chips.css', '../../../../lib/order-cells/order-cells.css']) expect(read(css), css).not.toContain('fw-sheet-card-door')
    // The frame puts that door in the card's top row (its `aside`), and ⋯ in its actions.
    const frame = read('../../../../list-frame/ListFrame.tsx')
    expect(frame).toContain("{ [door.column]: { role: 'aside' as const, draw: (row: T) => <CardDoor label={door.label} onOpen={() => door.onOpen(row)} /> } }")
    // The rest of the card is as it was: one block under the number, the picture at its left.
    expect(view).toContain("picture: { role: 'hidden' as const },")
    expect(view).toContain('picture={picture(row)}')
    expect(read('../../../../lib/order-cells/view/OrderCard.tsx')).toContain('<span className="fw-sheet-card-pic">{picture}</span>')
  })
  it('item 3: on orders with no portal the window draws the reason alone; quotes and requests keep their lines', () => {
    const dialog = read('./view/ReplyManyDialog.tsx')
    expect(dialog).toContain("const lines = box || (!!model.recordType && model.recordType !== 'SalesOrder')")
    expect(dialog).toContain('{lines && language && (')
    expect(dialog).toMatch(/\{lines && \(\n\s*<div className="fw-srm-orders">/)
  })
})

// ============================================================ cw fx8 — the fourth look: no dead space ============================================================

describe('fourth look: the extra columns join ONE AT A TIME, each as soon as the room holds it', () => {
  // owr-s2-29 (pin moved; prototype rec.js ordersGrid "WHAT · Subject"): Subject in Customer urgency's place, at its width (147): every sum below stays.
  const BASE = ['picture', 'number', 'subject', 'whereItIs', 'promised', 'newMessages']
  const setAt = (width: number) => workSetOf(workJoinedOf(width))
  const whereAt = (width: number) => width - WORK_CARD_EDGES - workFixedOf(setAt(width))

  it('the order they join in is the design\'s, and each joins at the fixed widths of the set WITH it + 275 + the card\'s 2 px', () => {
    expect(WORK_JOINS).toEqual(['waitingOn', 'deposit', 'shipped', 'priority', 'units', 'orderDate', 'supervisor'])
    expect(workSetOf(0)).toEqual(BASE)
    expect(workSetOf(1)).toEqual([...BASE, 'waitingOn'])
    expect(workSetOf(7)).toEqual([...WORK_SETS.widest])
    expect([workSetOf(-1), workSetOf(99)]).toEqual([BASE, [...WORK_SETS.widest]])
    // The sums by hand: 588 px for the base set's fixed columns, then each column's own width; + 275 + 2.
    const widths = [178, 136, 104, 112, 96, 144, 130]
    expect(WORK_JOINS.map((id) => WORK_MIN[id])).toEqual(widths)
    let fixed = 588
    const byHand = widths.map((width) => (fixed += width) + 275 + 2)
    expect(WORK_JOIN_AT).toEqual(byHand)
    expect(WORK_JOIN_AT).toEqual([1043, 1179, 1283, 1395, 1491, 1635, 1765])
    WORK_JOINS.forEach((_, index) => expect(WORK_JOIN_AT[index], WORK_JOINS[index]).toBe(workFixedOf(workSetOf(index + 1)) + WORK_WHERE_ROOM + WORK_CARD_EDGES))
  })

  it('every room from 865 to 2400 px: "Where it is" ≥ 275; its spare width < the next column\'s (≤ 180) until the last has joined; columns only ever join', () => {
    let before = workJoinedOf(865)
    let widest = 0
    for (let width = 865; width <= 2400; width += 1) {
      const joined = workJoinedOf(width)
      const where = whereAt(width)
      if (where < WORK_WHERE_ROOM) throw new Error(`a room of ${width} px leaves Where it is ${where} px`)
      if (joined < before) throw new Error(`a room of ${width} px drops a column (${before} → ${joined})`)
      if (joined - before > 1) throw new Error(`a room of ${width} px adds ${joined - before} columns at once`)
      const next = WORK_JOINS[joined]
      if (next) {
        const spare = where - WORK_WHERE_ROOM
        if (spare >= WORK_MIN[next]!) throw new Error(`a room of ${width} px holds ${spare} px spare while ${next} (${WORK_MIN[next]} px) waits`)
        widest = Math.max(widest, spare)
      }
      before = joined
    }
    expect(widest).toBeLessThanOrEqual(180) // the widest column that waits is Waiting on: 178 px
    expect(widest).toBe(177)
    expect(before).toBe(7) // all seven have joined by the end
    // A room only adds: the set of a width is always inside the set of a wider one.
    for (const [narrow, wide] of [[865, 1043], [1043, 1179], [1283, 1395], [1491, 1635], [1635, 1765]] as const) for (const id of setAt(narrow)) expect(setAt(wide), `${narrow} → ${wide}: ${id}`).toContain(id)
    expect([workJoinedOf(null), workJoinedOf(undefined), workJoinedOf(343)]).toEqual([0, 0, 0])
  })

  it('the four measured rooms come out exactly as before: 6 · 8 · 9 · 13 columns and 275 · 281 · 306 · 304 px', () => {
    expect([865, 1185, 1314, 1794].map((width) => setAt(width).length)).toEqual([6, 8, 9, 13])
    expect([865, 1185, 1314, 1794].map(whereAt)).toEqual([275, 281, 306, 304])
    expect([865, 1185, 1314, 1794].map((width) => [...setAt(width)])).toEqual([[...WORK_SETS.base], [...WORK_SETS.wide], [...WORK_SETS.wider], [...WORK_SETS.widest]])
    // The four rooms by name are four of the steps: where each starts is where its last column joins.
    expect(WORK_ROOM_JOINED).toEqual({ base: 0, wide: 2, wider: 3, widest: 7 })
    for (const room of ['wide', 'wider', 'widest'] as const) expect(WORK_ROOMS[room], room).toBe(WORK_JOIN_AT[WORK_ROOM_JOINED[room] - 1])
    expect([0, 1, 2, 3, 4, 6, 7].map(workRoomOfJoined)).toEqual(['base', 'base', 'wide', 'wider', 'wider', 'wider', 'widest'])
    expect([343, 865, 1185, 1314, 1794].map((width) => workRoomOf(width))).toEqual(['base', 'base', 'wide', 'wider', 'widest'])
  })

  it('the rooms between them fill up: a 16-inch laptop (a 1728 px window) no longer leaves hundreds of px inside "Where it is"', () => {
    // The thread open: a sheet of about 1057 px — Waiting on has joined (it had six columns and 467 px there).
    expect([...setAt(1057)]).toEqual([...BASE, 'waitingOn'])
    expect(whereAt(1057)).toBe(289)
    // The thread closed: about 1602 px — eleven columns (it had nine and about 594 px).
    expect(setAt(1602).length).toBe(11)
    expect([...setAt(1602)].slice(-5)).toEqual(['waitingOn', 'deposit', 'shipped', 'priority', 'units'])
    expect(whereAt(1602)).toBe(386)
    // Just under a set's old start: 1178 px held 588 px, 1764 px held 756.
    expect([whereAt(1178), whereAt(1764)]).toEqual([410, 404])
  })

  it('the tab hands the sheet the number joined; a view\'s preset follows it, and Customise says one thing of a column that waits', () => {
    const one = workPreset('all', null, false, 1)
    expect(one.shown).toEqual([...BASE, 'waitingOn'])
    expect(one.later).toEqual({ deposit: 'wider', shipped: 'wider', priority: 'wider', units: 'wider', orderDate: 'wider', supervisor: 'wider' })
    expect(workPreset('all', null, false, 7).later).toEqual({})
    expect(workLaterOf(workSetOf(5))).toEqual({ orderDate: 'wider', supervisor: 'wider' })
    // A measured room by name is the same preset as its number (one object: the sheet rebuilds its columns only on a real change).
    expect(workPreset('all', null, false, 'wide')).toBe(workPreset('all', null, false, 2))
    expect(workPreset('all', null, false, 'widest')).toBe(workPreset('all', null, false, 7))
    expect(workPreset('all', null, false, 'base')).toBe(workPreset('all', null, false, 0))
    expect(workPreset('all', null, false, 3.9)).toBe(workPreset('all', null, false, 3))
    expect(workPreset('all', null, false, 99)).toBe(workPreset('all', null, false, 7))
    // Waiting on us / Late swap Waiting on in only while NO column has joined: the first to join IS Waiting on.
    expect(workPreset('open', 'us', false, 0).shown).toEqual([...WAITING_SET])
    expect(workPreset('late', null, false, 0).shown).toEqual([...WAITING_SET])
    expect(workPreset('open', 'us', false, 1).shown).toEqual([...BASE, 'waitingOn'])
    const tab = read('../../customers/record/view/WorkTab.tsx')
    // pg-w1: the measure moved into the shared lib part; the tab hands it its own thresholds (workJoinedOf).
    expect(tab).toContain('const { ref, value: joined } = useRoomWidth(workJoinedOf, 0)')
    expect(read('../../../../lib/order-cells/use-room-width.ts')).toContain('const measure = () => setValue(of(node.getBoundingClientRect().width))')
    expect(tab).toContain('return { ref, room: workRoomOfJoined(joined), joined }')
    expect(tab).toContain('workRoom.joined /* F-CW-103; cw fx8: the columns join one at a time */),')
    // The Money columns and the sheet's own `wide` flag still read the measured room by name (their own rule, left as it is).
    expect(tab).toContain("wide: columnSet === 'money' ? workRoom.room !== 'base' : workRoom.room === 'widest',")
    for (const locale of LOCALES) expect(words(locale, 'orders-sheet')('customise.wider', { column: 'X' }), locale).toMatch(/^X · /)
  })
})

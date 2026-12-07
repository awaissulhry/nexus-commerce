import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { DEMO_COMPANIES } from '../../../../shell/design-data'
import type { PartyRow, QuoteListRow, QuoteOrder } from '../api'
import { NO_FILTERS, type QuoteTile, type TileCount } from '../model'
import { CAN, GRAINS, PARTY, PEOPLE, PREFIX } from '../record/fixtures'
import { duplicateOf } from '../duplicate/model'
import type { NewQuoteModel, QuotesListViewModel } from './list-model'
import { QuotesListView } from './view/QuotesListView'
// TH-6 part B (B-TH-257 follow-up): the Picture column's made-up small previews (Incoming's demo garments).
import { DEMO_PICTURES } from '../../inquiries/demo/fixtures'

/**
 * SCR-034 Quotes — made-up data only (PLAN §3.1): invented customers and numbers. Each case is one state the Owner
 * reviews: the list per role (the Owner and Finance see every money column; Sales sees prices and margin %), a tile
 * pressed, filters that match nothing, the New quote dialog, loading, an error, empty, and a role without quotes.
 */

const at = (day: number, hour: number) => new Date(Date.UTC(2026, 9, day, hour)).toISOString()
const id = (n: number) => `0190f0e2-9999-7000-8000-0000000001${String(n).padStart(2, '0')}`
const CUSTOMERS = ['Squadra Corse Fittizia S.r.l.', 'Moto Club Esempio', 'Negozio Demo Due S.n.c.', 'Mario Esempio', 'Concessionaria Fittizia Tre S.p.A.']

function row(n: number, extra: Partial<QuoteListRow>): QuoteListRow {
  return {
    id: id(n),
    number: `Q-2026-01${String(n).padStart(2, '0')}`,
    companyId: DEMO_COMPANIES[0].id,
    partyId: `0190f0e2-6666-7000-8000-00000000000${n % 5}`,
    partyName: CUSTOMERS[n % 5]!,
    customerRef: n % 2 === 0 ? `RFQ-00${n}` : null,
    status: 'DRAFT',
    revision: 1,
    lineCount: 2,
    units: 14,
    currency: 'EUR',
    netAmount: 624000,
    grossAmount: 761280,
    marginPct: '34.5357',
    marginFloorBreached: false,
    approval: null,
    validUntil: '2026-11-28',
    promiseDate: '2027-02-15',
    createdById: PEOPLE.sales,
    updatedAt: at(29 - (n % 5), 9 + n),
    version: 3,
    ...extra,
  }
}

export const ROWS: QuoteListRow[] = [
  row(42, {}),
  row(41, { status: 'PENDING_APPROVAL', approval: 'PENDING', marginPct: '18.9490', marginFloorBreached: true, netAmount: 504000, grossAmount: 614880 }),
  row(40, { status: 'SENT', revision: 2, approval: 'APPROVED', validUntil: '2026-11-03', units: 40, lineCount: 4, netAmount: 1824000, grossAmount: 2225280 }),
  row(39, { status: 'SENT', validUntil: '2026-11-25', createdById: PEOPLE.owner }),
  row(38, { status: 'ACCEPTED', units: 120, lineCount: 6, netAmount: 5400000, grossAmount: 6588000, marginPct: '29.1000' }),
  row(37, { status: 'DECLINED', marginPct: '31.0000' }),
  row(36, { status: 'APPROVED', approval: 'APPROVED', marginPct: '17.5000', marginFloorBreached: true }),
  row(35, { status: 'CANCELLED' }),
]

// ---- B-TH-257 (X-SAL-QUO-LIST.grid-F03, F07, F08): made from requests, the accepted rows' orders, the reader's own new messages.
const SOURCED: QuoteListRow[] = ROWS.map((entry): QuoteListRow =>
  entry.id === id(42)
    ? { ...entry, madeFrom: { inquiryId: '0190f0e2-5151-7000-8000-000000000042', number: 'INQ-2026-0042' }, order: null }
    : entry.id === id(38)
      ? { ...entry, madeFrom: { inquiryId: '0190f0e2-5151-7000-8000-000000000038', number: 'INQ-2026-0038' }, order: { state: 'MADE', id: '0190f0e2-4444-7000-8000-000000000088', number: 'SO-2026-0088', status: 'CONFIRMED', reason: null, words: null } }
      : entry.id === id(39)
        ? { ...entry, status: 'ACCEPTED', order: { state: 'WAITS', id: null, number: null, status: null, reason: 'NOT_MADE', words: 'Order waits.' } }
        : entry,
)
const UNREAD = { [id(42)]: { newCount: 2, lastAt: '2026-10-29T09:42:00.000Z' }, [id(40)]: { newCount: 140, lastAt: '2026-10-27T16:05:00.000Z' } }
// ---- end B-TH-257

// ---- TH-6 part B (B-TH-257 follow-up; grid-F01): each row's first style and its picture — a small preview (42), "+2" with the
// style's placeholder for a reader without its file (38), no line yet (35); the rest name a style without a main picture.
const style = (n: number, code: string, name: string) => ({ styleId: `0190f0e2-5900-7000-8000-0000000000${String(n).padStart(2, '0')}`, styleCode: code, styleName: name })
const PICTURED: QuoteListRow[] = SOURCED.map((entry): QuoteListRow =>
  entry.id === id(42)
    ? { ...entry, picture: { ...style(1, 'DEMO-JKT-01', 'Giacca moto Demo'), fileId: '0190f0e2-5361-7000-8000-000000000042', contentType: 'image/jpeg', small: true }, styleCount: 1 }
    : entry.id === id(38)
      ? { ...entry, picture: { ...style(2, 'DEMO-PNT-02', 'Pantaloni Demo'), fileId: null, contentType: null, small: false }, styleCount: 3 }
      : entry.id === id(35)
        ? { ...entry, picture: null, styleCount: 0 }
        : { ...entry, picture: { ...style(3, 'DEMO-GLV-03', 'Guanti Demo'), fileId: null, contentType: null, small: false }, styleCount: 1 },
)
const QUOTE_PICTURES: Readonly<Record<string, string>> = { [id(42)]: Object.values(DEMO_PICTURES)[0] ?? '' }
// ---- end TH-6 part B

const priceOnly = (rows: QuoteListRow[]) => rows.map(({ marginPct: _m, marginFloorBreached: _b, ...rest }) => rest as QuoteListRow)

const TILES: Record<QuoteTile, TileCount> = {
  myDrafts: { count: 3, more: false },
  waiting: { count: 1, more: false },
  sent: { count: 2, more: false },
  expiring: { count: 1, more: false },
  accepted: { count: 4, more: false, values: [{ currency: 'EUR', amount: 9120000 }] },
}
const UNKNOWN: Record<QuoteTile, TileCount> = { myDrafts: { count: null, more: false }, waiting: { count: null, more: false }, sent: { count: null, more: false }, expiring: { count: null, more: false }, accepted: { count: null, more: false } }

const RESULTS: PartyRow[] = [
  { id: PARTY.id, code: PARTY.code, legalName: PARTY.legalName, tradeName: PARTY.tradeName, status: 'ACTIVE', country: 'IT', taxMode: 'IT_B2B', vatNumber: 'IT00000000000', city: 'Milano', vies: { state: 'NOT_APPLICABLE' } },
  { id: '0190f0e2-6666-7000-8000-000000000002', code: 'C-DEMO-02', legalName: 'Rennteam Beispiel GmbH', tradeName: null, status: 'ACTIVE', country: 'DE', taxMode: 'EU_B2B', vatNumber: 'DE000000000', city: 'München', vies: { state: 'EXPIRED' } },
  { id: '0190f0e2-6666-7000-8000-000000000003', code: 'C-DEMO-03', legalName: 'Negozio Bloccato Demo', tradeName: null, status: 'BLOCKED', country: 'IT', taxMode: 'IT_B2B', vatNumber: 'IT00000000001', city: 'Torino', vies: { state: 'NOT_APPLICABLE' } },
]

const NEW: NewQuoteModel = { companies: DEMO_COMPANIES, companyId: DEMO_COMPANIES[0].id, results: RESULTS, searchProblem: null, party: null, partyProblem: null, contactId: '', customerRef: '', number: 'Q-2026-0143', busy: false, problem: null }

function model(overrides: Partial<QuotesListViewModel> = {}): QuotesListViewModel {
  return {
    prefix: PREFIX,
    me: PEOPLE.sales,
    grains: GRAINS.owner,
    can: { ...CAN.owner },
    filters: NO_FILTERS,
    rows: { items: ROWS, more: true, problem: null },
    tiles: TILES,
    asOf: at(29, 10),
    today: '2026-10-29',
    updates: 0,
    newQuote: null,
    notice: null,
    // F-CQ-201: the bar's rights (the Owner's: every act; a case of another role gives its own).
    barRights: { can: { ...CAN.owner }, grains: GRAINS.owner, tasks: true, orders: true, threads: true, customerTasks: true /* F-CQ-304 */ },
    ...overrides,
  }
}

// ---- cq T (customer page › Quotes & incoming, 15-steps T.1): the builder the customer tab's gallery mounts the list with; the chips
// cell's every kind (the state and who it waits on, the one fact that matters now, what the customer sees), made-up rows.
export const quotesListModel = model
const order = (state: 'MADE' | 'WAITS', reason: QuoteOrder['reason'], number: string | null = null): QuoteOrder => ({ state, id: number ? id(90) : null, number, status: number ? 'CONFIRMED' : null, reason, words: null })
export const CHIP_ROWS: QuoteListRow[] = [
  row(50, { status: 'DRAFT', approval: 'REJECTED', marginPct: '12.0000', marginFloorBreached: true }),
  row(51, { status: 'DRAFT', revision: 2, customerHolds: { revision: 1 } }),
  row(52, { status: 'PENDING_APPROVAL', approval: 'PENDING' }),
  row(53, { status: 'APPROVED', approval: 'APPROVED' }),
  row(54, { status: 'SENT', sentAt: at(27, 10), validUntil: '2026-10-31' }),
  row(55, { status: 'SENT', sentAt: at(20, 10), validUntil: '2026-10-28' }),
  row(56, { status: 'SENT', sentAt: at(15, 10), validUntil: '2026-11-30', reminderSentAt: at(25, 9) }),
  row(57, { status: 'ACCEPTED', order: order('MADE', null, 'SO-2026-0150') }),
  row(58, { status: 'ACCEPTED', versionId: id(78), order: order('WAITS', 'PO_NUMBER_REQUIRED') }),
  row(59, { status: 'ACCEPTED', versionId: id(79), order: order('WAITS', 'ACCOUNT_ON_HOLD') }),
  row(60, { status: 'DECLINED' }),
  row(61, { status: 'EXPIRED', validUntil: '2026-10-20' }),
]
// ---- end cq T

export const designScreen = defineDesignScreen<QuotesListViewModel>({
  screen: 'SCR-034',
  title: 'Quotes: the list, tiles, filters and New quote',
  view: QuotesListView,
  cases: [
    { id: 'owner', label: 'Owner · every quote, every money column', model: model(), note: 'Tiles are saved filters; the number is a real link; ⋯ opens, opens in a new tab or previews the PDF; "Show more" reads the next page.' },
    { id: 'sales', label: 'Sales · prices and margin %', model: model({ grains: GRAINS.sales, can: CAN.sales }), note: 'S2: margin % and "under the floor", never a cost.' },
    { id: 'finance', label: 'Finance · approves, does not make quotes', model: model({ grains: GRAINS.finance, can: CAN.finance }), note: 'New quote is held with the reason.' },
    { id: 'price-only', label: 'A role with prices only', model: model({ grains: GRAINS.priceOnly, can: CAN.viewer, rows: { items: priceOnly(ROWS), more: false, problem: null } }) },
    { id: 'selected', label: 'Rows selected: the bar, 3 + More ▾', model: model({ selected: [id(42), id(39)], focusRow: 0 }), note: 'F-CQ-201 / F-CQ-304: Ask about 2… (the reply window with the to-do tick ON) · Add task to 2… · Cancel 2 quotes, then More ▾ (Ask for approval on 1…, Make the orders for 0 held in words, Send a new link to 1…) and the frame\'s Export 2; x ticks the focused row, shift-click a range.' },
    { id: 'selected-held', label: 'Ticked rows an act runs on only in part', model: model({ selected: [id(42), id(38)] }), note: 'F-CQ-201: an accepted quote is ticked — Cancel counts only the open one (Cancel 1 quote); its window says why the other is not on. An act none of the ticked rows takes is held with words.' },
    { id: 'selected-finance', label: 'Finance ticks rows: only its own acts are drawn', model: model({ grains: GRAINS.finance, can: { ...CAN.finance }, barRights: { can: { ...CAN.finance }, grains: GRAINS.finance, tasks: true, orders: false, threads: true, customerTasks: false }, selected: [id(42), id(39)] }), note: 'F-CQ-201 / F-CQ-304: no Cancel, no Ask for approval, no Make the orders (no right: not drawn, never held); Reply to … on 2… (no tick: Finance does not make the customer\'s to-dos), Add task to 2… and Export 2.' },
    { id: 'selected-viewer', label: 'A role that reads and changes none', model: model({ can: { ...CAN.viewer }, barRights: { can: { ...CAN.viewer }, grains: GRAINS.owner, tasks: false, orders: false, threads: false, customerTasks: false }, selected: [id(42)] }), note: 'F-CQ-201: no act is drawn — the bar says the role changes none (Export stays the frame\'s, with its own right).' },
    // ---- cq T (15-steps T.1): Sort ▾ Most urgent first; the chips cell of every kind
    { id: 'sort-urgent', label: 'Sort ▾ Most urgent first (the server\'s order)', model: model({ filters: { ...NO_FILTERS, sort: 'urgent' } }), note: 'cq T: Sort ▾ says "Most urgent first"; its title says the rule (what waits on us, then on the customer, then closed). Open Sort ▾: Newest first, Valid until soonest.' },
    { id: 'chips', label: 'The chips cell "Where it is": every kind of quote', model: model({ rows: { items: CHIP_ROWS, more: false, problem: null }, readsOrders: true }), note: 'cq T: approval rejected; r2 while the customer holds r1; waiting for approval; approved, ready to send; sent, ends in 2 days; sent, offer ended; reminded; accepted with its order (a link with orders.view); accepted, the order waits for the PO number; the order waits: account on hold; declined; expired. No amount in any chip.' },
    // ---- end cq T
    { id: 'tile-waiting', label: 'Tile pressed: Waiting for approval', model: model({ filters: { ...NO_FILTERS, status: 'PENDING_APPROVAL' }, rows: { items: ROWS.filter((item) => item.status === 'PENDING_APPROVAL'), more: false, problem: null } }), note: 'The tile is pressed and its chip is in the filter row (one filter model); Clear all.' },
    { id: 'expiring', label: 'Tile pressed: Expiring in 7 days', model: model({ filters: { ...NO_FILTERS, status: 'SENT', expiring: true }, rows: { items: ROWS.filter((item) => item.status === 'SENT'), more: false, problem: null } }) },
    { id: 'updates', label: 'Live: 3 updates waiting', model: model({ updates: 3 }), note: 'Rows never move under the cursor: "3 updates · Show" reads them.' },
    { id: 'no-match', label: 'Filters match nothing', model: model({ filters: { ...NO_FILTERS, q: 'RFQ-9999', mine: true }, rows: { items: [], more: false, problem: null } }) },
    { id: 'empty', label: 'No quotes yet', model: model({ rows: { items: [], more: false, problem: null }, tiles: { ...TILES, myDrafts: { count: 0, more: false }, waiting: { count: 0, more: false }, sent: { count: 0, more: false }, expiring: { count: 0, more: false }, accepted: { count: 0, more: false, values: [] } } }) },
    { id: 'new-quote', label: 'New quote: customer search', model: model({ grains: GRAINS.sales, can: CAN.sales, newQuote: NEW }), note: 'Customers by name, code or VAT; blocked and VIES warnings shown; the number it will get, before Create.' },
    { id: 'new-quote-picked', label: 'New quote: customer picked', model: model({ grains: GRAINS.sales, can: CAN.sales, newQuote: { ...NEW, party: PARTY, contactId: PARTY.contacts[0]!.id, customerRef: 'RFQ-0042' } }), note: 'The orders contact is pre-picked; ⌘↵ creates the draft and opens its Lines tab.' },
    { id: 'new-quote-blocked', label: 'New quote: a blocked customer (held)', model: model({ newQuote: { ...NEW, party: { ...PARTY, status: 'BLOCKED', legalName: 'Negozio Bloccato Demo', tradeName: null } } }) },
    // B-W2a-49 (SAL-155): New quote › Start from a past quote; row ⋯ Duplicate.
    {
      id: 'new-quote-past',
      label: 'W2a: New quote — start from a past quote of this customer',
      model: model({ grains: GRAINS.sales, can: CAN.sales, newQuote: { ...NEW, party: PARTY, contactId: PARTY.contacts[0]!.id, startFrom: 'past', past: { query: '', results: ROWS.slice(0, 4), problem: null, chosenId: ROWS[1]!.id, done: null } } }),
      note: 'Its lines are copied for this customer with its own terms and list prices; ⌘↵ creates the copy.',
    },
    { id: 'new-quote-past-pick', label: 'W2a: New quote — past quote not picked yet (Create held)', model: model({ grains: GRAINS.sales, can: CAN.sales, newQuote: { ...NEW, party: PARTY, startFrom: 'past', past: { query: '', results: null, problem: null, chosenId: '', done: null } } }) },
    {
      id: 'new-quote-past-done',
      label: 'W2a: New quote from a past quote — what the copy left out',
      model: model({
        grains: GRAINS.sales,
        can: CAN.sales,
        newQuote: {
          ...NEW,
          party: PARTY,
          startFrom: 'past',
          past: { query: '', results: ROWS.slice(0, 4), problem: null, chosenId: ROWS[1]!.id, done: { quoteId: id(60), number: 'Q-2026-0160', lines: 2, dropped: [{ seq: 30, size: '58', reason: 'Size 58 is no longer offered in this colourway.' }, { seq: 40, size: null, reason: 'Made-to-measure comes later: the unit is not copied.' }], warnings: [] } },
        },
      }),
    },
    { id: 'duplicate', label: 'W2a: Duplicate (row ⋯) — for the same customer', model: model({ grains: GRAINS.sales, can: CAN.sales, duplicate: duplicateOf({ id: ROWS[0]!.id, number: ROWS[0]!.number, partyId: ROWS[0]!.partyId, partyName: ROWS[0]!.partyName, revision: 1, versions: [] }) }), note: 'A new draft with its own number from today; sends, links and approvals are not copied.' },
    {
      id: 'duplicate-other',
      label: 'W2a: Duplicate — for another customer',
      model: model({ grains: GRAINS.sales, can: CAN.sales, duplicate: { ...duplicateOf({ id: ROWS[0]!.id, number: ROWS[0]!.number, partyId: ROWS[0]!.partyId, partyName: ROWS[0]!.partyName, revision: 1, versions: [] }), target: 'other', results: RESULTS } }),
    },
    {
      id: 'duplicate-done',
      label: 'W2a: Duplicated — a warning about the price basis',
      model: model({ grains: GRAINS.sales, can: CAN.sales, duplicate: { ...duplicateOf({ id: ROWS[0]!.id, number: ROWS[0]!.number, partyId: ROWS[0]!.partyId, partyName: ROWS[0]!.partyName, revision: 1, versions: [] }), done: { quoteId: id(61), number: 'Q-2026-0161', lines: 2, dropped: [], warnings: ['The source was priced without VAT; this customer buys with VAT included: check the prices kept as typed.'] } } }),
    },
    // B-TH-257: New messages (threads.read), "from INQ-…" and an accepted row's order.
    { id: 'th-257-sources', label: 'TH-6 · Sales · Picture, New messages, "from INQ-…", an accepted row’s order or "Order waits"', model: model({ grains: GRAINS.sales, can: CAN.sales, rows: { items: PICTURED, more: false, problem: null }, unread: UNREAD, readsRequests: true, readsOrders: true, demoPictures: QUOTE_PICTURES }), note: 'Picture: the first style’s small preview (never the original; "+2" for more styles; the placeholder without a file or files.read) opens it large. New messages counts only messages you have not read on that quote (99+ above 99); the cell opens the quote with the thread at the first new one. "from INQ-…" opens the request; an accepted quote names its order, or says the order waits.' },
    { id: 'th-257-no-threads', label: 'TH-6 · A role without threads.read: no New messages column', model: model({ grains: GRAINS.sales, can: CAN.sales, rows: { items: SOURCED, more: false, problem: null }, unread: null, readsRequests: false, readsOrders: false }) },
    { id: 'loading', label: 'Loading', model: model({ rows: { items: null, more: false, problem: null }, tiles: UNKNOWN, asOf: null }), note: 'Unknown counts show "—", never 0.' },
    { id: 'error', label: 'Error', model: model({ rows: { items: null, more: false, problem: 'problem.read.unavailable' }, tiles: UNKNOWN }) },
    { id: 'no-permission', label: 'No permission (direct address)', model: model({ rows: { items: null, more: false, problem: 'problem.read.forbidden' }, tiles: UNKNOWN, can: CAN.viewer }), note: 'The page is absent from the navigation; a direct address says the role does not allow it.' },
  ],
})

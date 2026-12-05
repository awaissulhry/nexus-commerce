import { createElement, type ReactNode } from 'react'
import { permissionCheck } from '../../../../lib/session/session'
import { DEMO_COMPANIES, DEMO_TAG, DEMO_USER, OWNER_PERMISSIONS, rolePermissions } from '../../../../shell/design-data'
import { officeNavFor } from '../../../../shell/nav/office-nav'
import { OfficeShellView, type OfficeShellViewModel } from '../../../../shell/office/view/OfficeShellView'
import type { PartyDetail, StyleDetail, StyleRow, VersionsAnswer } from '../../quotes/api'
import type { Amendment, AmendmentsAnswer, AmendPreview, CancelCheck, DepositRequest, ManualPreview, Order, OrderBoard, OrderLine, OrderRow, OrderStatus, OrderWorkOrder, Progress, Schedule, SdiStatus, Settlement } from '../api'
import { abilitiesOf, type OrderAbilities } from '../model'

/**
 * Made-up sales orders for the design cases of SCR-038 and SCR-039 (B-W1-25 part 2): an invented company, customers
 * ("Moto Demo S.r.l.", "Esempio Racing S.p.A.", "Squadra Fittizia S.r.l."), style "DEMO-JKT-01", people ("Sara
 * Vendite", "Fiona Conti") and numbers; every figure worked out by hand (8 × 450 + 6 × 440 = 6,240.00 net, VAT 22 %
 * 1,372.80, gross 7,612.80, deposit 30 % of the gross 2,283.84). Nothing here is a real company, person, order or
 * number. Design-only (a fixtures file: only fixtures and tests import it); it exports no `designScreen`, so the design
 * index skips it.
 */

export const PREFIX = '/w/DEMO'
export const TODAY = '2026-10-29'
export const at = (day: number, hour: number, minute = 0, month = 10) => new Date(Date.UTC(2026, month - 1, day, hour, minute)).toISOString()
const uid = (block: string, n: number) => `0190f0e2-${block}-7000-8000-${String(n).padStart(12, '0')}`
export const COMPANY = DEMO_COMPANIES[0].id

// ---- roles ---------------------------------------------------------------------------------------------------------------------

const COMMON = ['home.view', 'threads.read', 'threads.post', 'files.read', 'files.upload']
export const ROLES = {
  owner: [...OWNER_PERMISSIONS, ...COMMON, 'quotes.view', 'quotes.manage', 'orders.view', 'orders.manage', 'orders.close', 'payments.view', 'payments.record', 'invoices.view', 'invoices.manage', 'invoices.issue', 'workorders.view', 'workorders.manage', 'workorders.hold' /* owr-s2-27: the owner holds every right (template every()) — Put on hold… */, 'shipping.manage', 'money.price', 'money.cost', 'money.margin', 'email.send'],
  // B-CP-011 (the money wall, Owner O1; follow-up 17): Sales is the real Sales role — the template's permissions and no grain (no
  // money.price, no money.margin). A case that shows prices is the Owner's or Finance's; "Seen as Sales" shows none.
  sales: rolePermissions('sales'),
  finance: [...COMMON, 'parties.view', 'quotes.view', 'orders.view', 'orders.close', 'payments.view', 'payments.record', 'invoices.view', 'invoices.manage', 'invoices.issue', 'money.price', 'money.cost', 'money.margin', 'email.send'],
  /** The production manager follows orders read-only (no money) and makes their work orders. */
  manager: [...COMMON, 'orders.view', 'workorders.view', 'workorders.manage', 'workorders.release'],
} as const
export type Role = keyof typeof ROLES
export const canOf = (role: Role): OrderAbilities => abilitiesOf(ROLES[role])

/** The Office shell around a page at this address (the role's navigation). */
export function inShell(path: string, page: ReactNode, role: Role = 'sales'): ReactNode {
  const shell: OfficeShellViewModel = {
    nav: officeNavFor(permissionCheck(ROLES[role])),
    path,
    switcher: { companies: DEMO_COMPANIES, company: 'DEMO', sites: [], site: null, path },
    user: { displayName: DEMO_USER.displayName, email: DEMO_USER.email },
    tenantTag: DEMO_TAG,
    banners: [],
  }
  return createElement(OfficeShellView, { model: shell }, page)
}

/** What an API answer holds for a role: money fields only with their grains (absent, never zero). */
export function forRole<T>(value: T, role: Role): T {
  const can = canOf(role)
  const drop = new Set<string>([
    ...(can.price ? [] : ['unitPrice', 'netAmount', 'vatAmount', 'grossAmount', 'amount', 'paidAmount', 'grossTotal', 'openAmount', 'invoicedAmount', 'creditedAmount', 'balanceDueAmount']),
    // F-CP-140: the price check of a list row (the API's B-CP-018: the price grain only — absent, never zero, never "Equal").
    ...(can.price ? [] : ['brandPrice', 'priceMatch', 'priceDiff', 'priceNotEqualLines']),
    // F-OM T.1: the Money lane's price-grain fields (B-OM-001 … 020), dropped as the API drops them.
    ...(can.price ? [] : ['priceAccepted', 'paid', 'paidSoFar', 'coveredByInvoices', 'stillOpen', 'refundDueAmount', 'writtenOffAmount', 'share', 'openShare', 'gross', 'credited', 'deductedNet', 'short', /* F-OM-fx3: B-OM-024 */ 'tolerance']),
    ...(can.cost ? [] : ['unitCost', 'costAmount']),
    ...(can.margin ? [] : ['marginPct']),
  ])
  const walk = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(walk)
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).filter(([key]) => !drop.has(key)).map(([key, inner]) => [key, walk(inner)]))
    return item
  }
  return walk(value) as T
}

// ---- the list ------------------------------------------------------------------------------------------------------------------

const PARTIES = [
  { id: uid('6666', 1), name: 'Moto Demo S.r.l.' },
  { id: uid('6666', 2), name: 'Esempio Racing S.p.A.' },
  { id: uid('6666', 3), name: 'Squadra Fittizia S.r.l.' },
]

const row = (n: number, status: OrderStatus, extra: Partial<OrderRow> = {}): OrderRow => ({
  id: uid('5151', n),
  number: `SO-2026-${String(n).padStart(4, '0')}`,
  companyId: COMPANY,
  partyId: PARTIES[n % 3]!.id,
  partyName: PARTIES[n % 3]!.name,
  customerRef: n % 2 === 0 ? `PO-ESEMPIO-${n}` : null,
  status,
  deposit: { state: 'PAID', dueDate: null },
  lineCount: 2,
  units: 14,
  shippedUnits: 0,
  orderDate: '2026-10-12',
  requestedDate: '2026-12-10',
  promiseDate: '2026-12-15',
  daysLate: status === 'SHIPPED' || status === 'CLOSED' || status === 'CANCELLED' ? null : 0,
  currency: 'EUR',
  netAmount: 624000,
  grossAmount: 761280,
  quote: { id: uid('4141', n), number: `Q-2026-${String(n + 100).padStart(4, '0')}`, versionId: uid('4242', n), revision: 1 },
  version: 3,
  updatedAt: at(29, 8, 10),
  ...sheetOf(n, status),
  ...extra,
})

// ── B-TH-225 (TH-1a, picture 23): the sheet's Picture, Brand, Invoiced and doors, made up ──
const STYLES = [
  { code: 'JK-2207', name: 'Giacca touring' },
  { code: 'PT-1102', name: 'Pantalone moto' },
  { code: 'GL-0408', name: 'Guanto estivo' },
]
function sheetOf(n: number, status: OrderStatus): Pick<OrderRow, 'picture' | 'styleCount' | 'brands' | 'invoiced' | 'doors'> {
  const party = PARTIES[n % 3]!
  const style = STYLES[n % 3]!
  const shipped = status === 'SHIPPED' || status === 'CLOSED' || status === 'PARTLY_SHIPPED'
  const invoiced = status === 'CLOSED' ? 'ALL' : status === 'SHIPPED' ? 'PART' : 'NONE'
  return {
    picture: n % 5 === 0 ? null : { styleId: uid('7777', n), styleCode: style.code, styleName: style.name, fileId: n % 4 === 0 ? null : uid('8888', n), contentType: 'image/jpeg', small: n % 4 !== 0 },
    styleCount: n % 3 === 0 ? 3 : 1,
    // Own collection, the customer's own label, two labels on one order.
    brands: n % 4 === 0 ? [{ partyId: null, name: null, own: true }] : n % 7 === 0 ? [{ partyId: party.id, name: party.name.replace(/ S\.r\.l\.| S\.p\.A\./, ''), own: false }, { partyId: null, name: null, own: true }] : [{ partyId: party.id, name: party.name.replace(/ S\.r\.l\.| S\.p\.A\./, ''), own: false }],
    invoiced: { state: invoiced, pieces: invoiced === 'ALL' ? '14' : invoiced === 'PART' ? '6' : '0', toInvoice: 14, amount: invoiced === 'ALL' ? 624000 : invoiced === 'PART' ? 267400 : 0 },
    doors: {
      quote: { id: uid('4141', n), versionId: uid('4242', n) },
      depositInvoice: n % 2 === 0 ? { id: uid('2121', n), number: `FA-2026-${String(n).padStart(5, '0')}` } : null,
      deliveryNotes: shipped ? { count: status === 'PARTLY_SHIPPED' ? 2 : 1, only: status === 'PARTLY_SHIPPED' ? null : { id: uid('9191', n), number: `DDT-2026-${String(n).padStart(4, '0')}` }, shipmentId: status === 'PARTLY_SHIPPED' ? null : uid('9292', n) } : { count: 0, only: null, shipmentId: null },
      invoices: invoiced === 'NONE' ? { count: 0, only: null } : invoiced === 'ALL' ? { count: 2, only: null } : { count: 1, only: { id: uid('2323', n), number: `FT-2026-${String(n).padStart(5, '0')}`, docType: 'TD01' } },
    },
  }
}
// ── end B-TH-225 ──

export const LIST_ROWS: OrderRow[] = [
  row(88, 'CONFIRMED', { deposit: { state: 'OPEN', dueDate: '2026-11-04' }, orderDate: '2026-10-28' }),
  row(87, 'CONFIRMED', { deposit: { state: 'OPEN', dueDate: '2026-10-26' }, units: 30, netAmount: 1260000, grossAmount: 1537200, promiseDate: '2026-12-01' }),
  row(86, 'CONFIRMED', { deposit: { state: 'NOT_NEEDED', dueDate: null }, units: 6, lineCount: 1, netAmount: 270000, grossAmount: 329400 }),
  row(84, 'IN_PRODUCTION', { units: 64, lineCount: 4, netAmount: 2880000, grossAmount: 3513600, promiseDate: '2026-11-20' }),
  row(83, 'IN_PRODUCTION', { promiseDate: '2026-10-24', daysLate: 5 }),
  row(81, 'READY', { units: 20, netAmount: 900000, grossAmount: 1098000, promiseDate: '2026-11-05' }),
  row(79, 'PARTLY_SHIPPED', { units: 40, shippedUnits: 24, netAmount: 1800000, grossAmount: 2196000, promiseDate: '2026-10-20', daysLate: 9 }),
  row(76, 'SHIPPED', { shippedUnits: 14, promiseDate: '2026-10-15' }),
  row(71, 'CLOSED', { shippedUnits: 14, promiseDate: '2026-09-30' }),
  row(70, 'CANCELLED', { deposit: { state: 'NOT_NEEDED', dueDate: null }, customerRef: null }),
]
export const OPEN_ROWS = LIST_ROWS.filter((entry) => ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'].includes(entry.status))

export const BOARD: OrderBoard = {
  byStatus: [
    { status: 'CONFIRMED', count: 3 },
    { status: 'IN_PRODUCTION', count: 2 },
    { status: 'READY', count: 1 },
    { status: 'PARTLY_SHIPPED', count: 1 },
    { status: 'SHIPPED', count: 1 },
    { status: 'CLOSED', count: 12 },
    { status: 'CANCELLED', count: 1 },
  ],
  lanes: ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED'],
  tiles: [
    { key: 'late', count: 2, filter: { late: 'true' } },
    { key: 'waitingForApproval', count: 0, filter: { status: 'PENDING_APPROVAL' } }, // F-SA-214
    { key: 'waitingForDeposit', count: 2, filter: { deposit: 'OPEN' } },
    { key: 'inProduction', count: 2, filter: { status: 'IN_PRODUCTION' } },
    { key: 'readyToShip', count: 1, filter: { status: 'READY' } },
    { key: 'waitingForCustomer', count: 1, filter: { reaccept: 'true' } }, // B-W2b-323
  ],
  asOf: at(29, 9, 42),
}

// ---- the record ----------------------------------------------------------------------------------------------------------------

export const ORDER_ID = uid('5151', 88)
const QUOTE_ID = uid('4141', 88)
const VERSION_ID = uid('4242', 88)
export const DEPOSIT_ID = uid('3131', 1)
export const TD02_ID = uid('2121', 1)
export const PEOPLE = { sales: uid('3333', 11), finance: uid('3333', 12) }

const progress = (ordered: number, made: Partial<Progress> = {}): Progress => ({ ordered, inWorkOrders: 0, made: null, released: 0, shipped: 0, invoiced: '0', toShip: ordered, closedShort: 0, ...made })

type Stage = 'new' | 'production' | 'partly' | 'shipped'

/** A size's progress at a stage of the order (in work orders → released → shipped). */
function sizeAt(quantity: number, stage: Stage): Progress {
  if (stage === 'new') return progress(quantity)
  if (stage === 'production') return progress(quantity, { inWorkOrders: quantity, released: Math.floor(quantity / 2) })
  if (stage === 'partly') {
    const shipped = Math.ceil(quantity / 2)
    return progress(quantity, { inWorkOrders: quantity, released: quantity, shipped, toShip: quantity - shipped, invoiced: String(shipped) })
  }
  return progress(quantity, { inWorkOrders: quantity, released: quantity, shipped: quantity, toShip: 0, invoiced: String(quantity) })
}

function line(seq: number, colour: { id: string; code: string; name: string }, sizes: Array<[string, number]>, price: string, stage: Stage, extra: Partial<OrderLine> = {}): OrderLine {
  const quantity = sizes.reduce((sum, [, n]) => sum + n, 0)
  const net = Math.round(Number(price) * 100) * quantity
  const rows = sizes.map(([size, n]) => ({ size, quantity: n, unitPrice: null, progress: sizeAt(n, stage) }))
  const total = rows.reduce<Progress>(
    (sum, entry) => ({
      ordered: sum.ordered + entry.progress.ordered,
      inWorkOrders: sum.inWorkOrders + entry.progress.inWorkOrders,
      made: null,
      released: sum.released + entry.progress.released,
      shipped: sum.shipped + entry.progress.shipped,
      invoiced: String(Number(sum.invoiced) + Number(entry.progress.invoiced)),
      toShip: sum.toShip + entry.progress.toShip,
      closedShort: sum.closedShort + entry.progress.closedShort,
    }),
    progress(0, { toShip: 0 }),
  )
  return {
    id: uid('7171', seq),
    seq,
    kind: 'SIZE_GRID',
    styleId: uid('7777', 1),
    style: { code: 'DEMO-JKT-01', name: 'Giacca pelle demo' },
    styleRevisionId: uid('7878', 3),
    styleRevision: { revision: 3, status: 'RELEASED' },
    colourwayId: colour.id,
    colourway: { code: colour.code, name: colour.name },
    measurementProfileId: null,
    baseSize: null,
    description: null,
    note: null,
    quantity,
    unitPrice: price,
    netAmount: net,
    vatRatePct: '22.00',
    vatNature: null,
    vatAmount: Math.round(net * 0.22),
    unitCost: price === '450' ? '291.2' : '286.4',
    costAmount: Math.round((price === '450' ? 291.2 : 286.4) * 100) * quantity,
    requestedDate: null,
    promiseDate: null,
    priority: null,
    siteId: null,
    closedShort: null,
    version: 1,
    sizes: rows,
    progress: total,
    ...extra,
  }
}

export const BLK = { id: uid('7979', 1), code: 'BLK', name: 'Nero' }
const RED = { id: uid('7979', 2), code: 'RED', name: 'Rosso' }

export function deposit(over: Partial<DepositRequest> = {}): DepositRequest {
  return {
    id: DEPOSIT_ID,
    quoteVersionId: VERSION_ID,
    orderId: ORDER_ID,
    kind: 'ACCONTO',
    depositPct: '30',
    currency: 'EUR',
    amount: 228384,
    dueDate: '2026-11-04',
    fiscalDocument: 'TD02',
    fiscalRule: 'DEPOSIT_IT_GOODS',
    status: 'OPEN',
    paidAt: null,
    createdAt: at(28, 15),
    paidAmount: 0,
    link: null,
    stepKind: 'DEPOSIT',
    version: 1,
    ...over,
  }
}

export const SENT_LINK = { sentAt: at(28, 16, 5), to: 'acquisti@moto-demo.example.com', expiresAt: at(27, 16, 5, 11), state: 'LIVE' as const }
export const PAID = deposit({ status: 'PAID', paidAt: at(29, 9, 12), paidAmount: 228384, link: SENT_LINK })
export const TD02 = { id: TD02_ID, number: 'FA-2026-00031', docType: 'TD02', status: 'ISSUED', issueDate: '2026-10-29', depositRequestId: DEPOSIT_ID }

const actionsFor = (status: OrderStatus, settled: boolean): Order['actions'] => {
  const actions: Order['actions'] = []
  if (status !== 'CLOSED' && status !== 'CANCELLED') actions.push({ action: 'changePromise', allowed: true, needsReason: true, held: null })
  if (status === 'IN_PRODUCTION') actions.push({ action: 'markReady', allowed: true, needsReason: true, held: null })
  // F-OO-110 (B-OO-003): a waiting order is cancelled too — the API's orderActions lists it (CANCEL_STATUSES), so the design cases do.
  if (status === 'CONFIRMED' || status === 'IN_PRODUCTION' || status === 'READY' || status === 'PENDING_APPROVAL') actions.push({ action: 'cancel', allowed: true, needsReason: true, held: null })
  if (status === 'SHIPPED' || status === 'DELIVERED') actions.push({ action: 'close', allowed: true, needsReason: !settled, held: settled ? null : 'Not settled.' }) // F-SA-201: as the API
  return actions
}

const STAGE: Record<OrderStatus, Stage> = { CONFIRMED: 'new', IN_PRODUCTION: 'production', READY: 'production', PARTLY_SHIPPED: 'partly', SHIPPED: 'shipped', CLOSED: 'shipped', CANCELLED: 'new', PENDING_APPROVAL: 'new', DELIVERED: 'shipped' }

/** SO-2026-0088 for Moto Demo S.r.l. at a state, with the parts of its chain that state has. */
export function order(status: OrderStatus = 'CONFIRMED', over: Partial<Order> & { settled?: boolean } = {}): Order {
  const { settled = false, ...rest } = over
  const stage = STAGE[status]
  const lines = [line(10, BLK, [['48', 2], ['50', 2], ['52', 2], ['54', 2]], '450', stage), line(20, RED, [['50', 2], ['52', 2], ['54', 2]], '440', stage, status === 'CONFIRMED' ? {} : { promiseDate: '2026-12-22' })]
  const sum = (pick: (entry: Progress) => number) => lines.reduce((total, entry) => total + pick(entry.progress), 0)
  const shippedLater = stage === 'partly' || stage === 'shipped'
  return {
    id: ORDER_ID,
    number: 'SO-2026-0088',
    companyId: COMPANY,
    partyId: PARTIES[1]!.id,
    party: { code: 'MOTO-DEMO', legalName: 'Moto Demo S.r.l.' },
    customerRef: 'PO-ESEMPIO-88',
    status,
    orderDate: '2026-10-28',
    currency: 'EUR',
    language: 'it',
    taxMode: 'IT_B2B',
    priceBasis: 'NET',
    paymentTerms: 'Bonifico 30 gg d.f.',
    requestedDate: '2026-12-10',
    promiseDate: '2026-12-15',
    originalPromiseDate: status === 'CONFIRMED' ? '2026-12-15' : '2026-12-08',
    daysLate: status === 'SHIPPED' || status === 'CLOSED' || status === 'CANCELLED' ? null : 0,
    priority: 0,
    noWithdrawal: false,
    depositRequired: true,
    netAmount: 624000,
    vatAmount: 137280,
    grossAmount: 761280,
    costAmount: 404800,
    marginPct: '35.1282',
    cancelReason: status === 'CANCELLED' ? 'Il cliente ha ritirato l’ordine prima della produzione.' : null,
    closedAt: status === 'CLOSED' ? at(29, 11) : null,
    version: 4,
    createdAt: at(28, 15),
    updatedAt: at(29, 9, 12),
    createdById: null,
    lines,
    progress: { ordered: sum((entry) => entry.ordered), inWorkOrders: sum((entry) => entry.inWorkOrders), made: null, released: sum((entry) => entry.released), shipped: sum((entry) => entry.shipped), invoiced: String(sum((entry) => Number(entry.invoiced))), toShip: sum((entry) => entry.toShip), closedShort: sum((entry) => entry.closedShort) },
    chain: {
      quote: { id: QUOTE_ID, number: 'Q-2026-0188', versionId: VERSION_ID, revision: 2 },
      depositRequests: [status === 'CONFIRMED' ? deposit() : PAID],
      workOrders:
        stage === 'new'
          ? []
          : [
              { id: uid('9191', 21), number: 'WO-00021', status: stage === 'production' ? 'IN_PROGRESS' : 'COMPLETED', siteId: uid('2222', 1), releasedAt: at(30, 8) },
              { id: uid('9191', 22), number: 'WO-00022', status: stage === 'production' ? 'RELEASED' : 'COMPLETED', siteId: uid('2222', 1), releasedAt: at(30, 9) },
            ],
      shipments: shippedLater
        ? [
            { id: uid('8181', 1), number: 'SH-2026-0041', status: 'DELIVERED', shippedAt: at(12, 10, 0, 11), deliveredAt: at(14, 11, 0, 11) },
            ...(stage === 'shipped' ? [{ id: uid('8181', 2), number: 'SH-2026-0047', status: 'SHIPPED', shippedAt: at(20, 10, 0, 11), deliveredAt: null }] : []),
          ]
        : [],
      invoices: [
        ...(status === 'CONFIRMED' ? [] : [TD02]),
        ...(shippedLater ? [{ id: uid('2121', 2), number: 'FA-2026-00052', docType: 'TD01', status: 'DELIVERED', issueDate: '2026-11-12', depositRequestId: null }] : []),
      ],
    },
    promiseHistory:
      status === 'CONFIRMED'
        ? []
        : [
            { at: at(30, 14), actorId: PEOPLE.sales, from: '2026-12-15', to: '2026-12-22', lineIds: [uid('7171', 20)], reason: 'Il rosso chiede un secondo bagno di colore.' },
            { at: at(29, 10), actorId: PEOPLE.sales, from: '2026-12-08', to: '2026-12-15', lineIds: [], reason: 'La pelle nera arriva una settimana dopo.' },
          ],
    people: [
      { id: PEOPLE.sales, name: 'Sara Vendite' },
      { id: PEOPLE.finance, name: 'Fiona Conti' },
    ],
    settlement: { settled, missing: settled ? [] : status === 'SHIPPED' || status === 'DELIVERED' ? [{ code: 'BALANCE_DUE', message: '' }, { code: 'AT_SDI', message: '' }] : [{ code: 'NOT_SHIPPED', message: '' }, { code: 'NO_INVOICE', message: '' }], source: 'invoicing' },
    actions: actionsFor(status, settled),
    paymentTermsId: uid('6565', 1),
    reapprovalNeededAt: null,
    dailyActions: dailyFor(status, shippedLater),
    amendments: { count: 0, latestRevision: null, latestAt: null },
    locked: true,
    ...rest,
  }
}

/** The API's daily actions by state (B-W2a-30 dailyActions; the screens say their own words). */
function dailyFor(status: OrderStatus, _shipped: boolean): Order['dailyActions'] {
  const amend = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY'].includes(status) // owr-ov-a39a48 (BLOCKS A39): a waiting order too
  const close = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'].includes(status) && status !== 'SHIPPED'
  return [
    { action: 'amend', allowed: amend, held: amend ? null : 'Shipped.' },
    { action: 'closeLines', allowed: close, held: close ? null : 'State.' },
    { action: 'reopenLines', allowed: false, held: 'No line is closed short.' },
    { action: 'copyAsQuote', allowed: true, held: null },
  ]
}

export const WORK_ORDERS: OrderWorkOrder[] = [
  { id: uid('9191', 21), number: 'WO-00021', status: 'IN_PROGRESS', styleCode: 'DEMO-JKT-01', styleName: 'Giacca pelle demo', colourways: ['BLK'], siteCode: 'STAB-N', pieces: 8, progress: { cut: 8, bundled: 8, sewn: 5, finished: 2 }, dueDate: '2026-12-05', daysLate: 0 },
  { id: uid('9191', 22), number: 'WO-00022', status: 'RELEASED', styleCode: 'DEMO-JKT-01', styleName: 'Giacca pelle demo', colourways: ['RED'], siteCode: 'STAB-N', pieces: 6, progress: { cut: 0, bundled: 0, sewn: 0, finished: 0 }, dueDate: '2026-12-12', daysLate: 0 },
]

export function sdi(code: SdiStatus['state']['code'], action: SdiStatus['state']['next']['action'], canSend = false): SdiStatus {
  return { invoiceId: TD02_ID, number: TD02.number, issueDate: TD02.issueDate, invoiceStatus: code === 'NOT_SENT' ? 'ISSUED' : code === 'DELIVERED' ? 'DELIVERED' : 'SENT', version: 2, state: { code, next: { action } }, canSend, sends: [] }
}

export const SETTLEMENT_OPEN: Settlement = { settled: false, gaps: ['NOT_SHIPPED', 'NO_INVOICE'], invoices: [{ id: TD02_ID, docType: 'TD02', number: TD02.number, status: 'ISSUED', grossTotal: 228384, paidAmount: 228384, openAmount: 0 }], invoicedAmount: 0, creditedAmount: 0, paidAmount: 0, balanceDueAmount: 0 }
export const SETTLEMENT_SHIPPED: Settlement = {
  settled: false,
  gaps: ['BALANCE_DUE'],
  invoices: [
    { id: TD02_ID, docType: 'TD02', number: TD02.number, status: 'DELIVERED', grossTotal: 228384, paidAmount: 228384, openAmount: 0 },
    { id: uid('2121', 2), docType: 'TD01', number: 'FA-2026-00052', status: 'DELIVERED', grossTotal: 532896, paidAmount: 0, openAmount: 532896 },
  ],
  invoicedAmount: 761280,
  creditedAmount: 0,
  paidAmount: 228384,
  balanceDueAmount: 532896,
}

export const VERSIONS: VersionsAnswer = {
  people: [{ id: PEOPLE.sales, name: 'Sara Vendite' }],
  versions: [
    {
      id: VERSION_ID,
      revision: 2,
      documentNumber: 'Q-2026-0188/2',
      status: 'ACCEPTED',
      currency: 'EUR',
      netAmount: 624000,
      grossAmount: 761280,
      depositAmount: 228384,
      validUntil: '2026-11-27',
      firmOffer: false,
      changeNote: null,
      createdAt: at(26, 9),
      createdById: PEOPLE.sales,
      sentAt: at(27, 10),
      sentById: PEOPLE.sales,
      closedAt: at(28, 15),
      decisionNote: null,
      documentSha256: '3f6c0e8a2b9d41c7a5e0f1d2c3b4a59687e6d5c4b3a2918f7e6d5c4b3a291807',
      termsVersion: 'CGV-2026-01',
      document: { fileId: uid('1919', 1), name: 'Q-2026-0188-v2.pdf', sha256: '3f6c0e8a2b9d41c7a5e0f1d2c3b4a59687e6d5c4b3a2918f7e6d5c4b3a291807', sizeBytes: 182_311, status: 'AVAILABLE' },
      links: [],
      acceptance: { id: uid('1818', 1), channel: 'LINK', signerName: 'Anna Esempio', emailCheck: 'MATCHED', documentSha256: '3f6c0e8a2b9d41c7a5e0f1d2c3b4a59687e6d5c4b3a2918f7e6d5c4b3a291807', documentMatches: true, termsVersion: 'CGV-2026-01', noWithdrawalAccepted: false, acceptedAt: at(28, 15) },
      deposit: null,
    },
  ],
}

// ---- B-W2a-50: the order every day (amendments, the schedule, the cancel's impact, a typed New order) ------------------------

export const LINE_BLK = uid('7171', 10)
export const LINE_RED = uid('7171', 20)
export const STYLE_ID = uid('7777', 1)
export const BRN = { id: uid('7979', 3), code: 'BRN', name: 'Marrone' }

/** DEMO-JKT-01 as the style record answers it: its size range, three colourways (brown offers 48–54 only). */
export const STYLE: StyleDetail = {
  id: STYLE_ID,
  code: 'DEMO-JKT-01',
  name: 'Giacca pelle demo',
  season: 'AI-26',
  sizes: ['46', '48', '50', '52', '54', '56'],
  ppeClass: 'AA',
  ppeCategory: 'II',
  mtmAllowed: false,
  status: 'ACTIVE',
  revisionState: 'RELEASED',
  colourways: [
    { id: BLK.id, code: BLK.code, name: BLK.name, colour: { hex: '#1f1f1f' }, status: 'ACTIVE', offeredSizes: ['46', '48', '50', '52', '54', '56'] },
    { id: RED.id, code: RED.code, name: RED.name, colour: { hex: '#a3201c' }, status: 'ACTIVE', offeredSizes: ['46', '48', '50', '52', '54', '56'] },
    { id: BRN.id, code: BRN.code, name: BRN.name, colour: { hex: '#6b4226' }, status: 'ACTIVE', offeredSizes: ['48', '50', '52', '54'] },
  ],
  matrix: { sizes: ['46', '48', '50', '52', '54', '56'].map((code) => ({ code, label: code })) },
}

export const STYLE_ROWS: StyleRow[] = [
  { id: STYLE_ID, code: 'DEMO-JKT-01', name: 'Giacca pelle demo', season: 'AI-26', sizes: STYLE.sizes, ppeClass: 'AA', ppeCategory: 'II', mtmAllowed: false, status: 'ACTIVE', revisionState: 'RELEASED' },
  { id: uid('7777', 2), code: 'DEMO-PNT-02', name: 'Pantalone pelle demo', season: 'AI-26', sizes: ['46', '48', '50', '52'], ppeClass: 'AA', ppeCategory: 'II', mtmAllowed: false, status: 'ACTIVE', revisionState: 'DRAFT' },
]

const snapLine = (id: string, seq: number, colourwayId: string, sizes: Array<[string, number]>, price: string) => {
  const quantity = sizes.reduce((sum, [, n]) => sum + n, 0)
  return { id, seq, styleId: STYLE_ID, colourwayId, quantity, unitPrice: price, netAmount: Math.round(Number(price) * 100) * quantity, closedShortQuantity: null, sizes: sizes.map(([size, n]) => ({ size, quantity: n, unitPrice: null })) }
}
const BLK_SIZES: Array<[string, number]> = [['48', 2], ['50', 2], ['52', 2], ['54', 2]]
const RED_SIZES: Array<[string, number]> = [['50', 2], ['52', 2], ['54', 2]]

/** Revision 1: two more black jackets in 50 and 52 (net 6,240.00 → 7,140.00: the customer accepts again). */
const AMENDMENT_1: Amendment = {
  id: uid('6161', 1),
  revision: 1,
  reason: 'Il cliente aggiunge due giacche nere nelle taglie centrali.',
  createdAt: at(30, 11, 5),
  createdById: PEOPLE.sales,
  createdBy: 'Sara Vendite',
  reacceptance: 'NEEDED',
  diff: {
    lines: [{ change: 'CHANGED', lineId: LINE_BLK, seq: 10, styleId: STYLE_ID, colourwayId: BLK.id, piecesBefore: 8, piecesAfter: 10, sizes: [{ size: '50', before: 2, after: 3 }, { size: '52', before: 2, after: 3 }], priceChanged: false, textChanged: false }],
    header: [],
    prices: [{ lineId: LINE_BLK, unitPrice: null, netBefore: 360000, netAfter: 450000 }],
    netAmountBefore: 624000,
    netAmountAfter: 714000,
    grossAmountBefore: 761280,
    grossAmountAfter: 871080,
    reacceptanceNeeded: true,
  },
  before: { header: { customerRef: 'PO-ESEMPIO-88', requestedDate: '2026-12-10', netAmount: 624000, grossAmount: 761280 }, lines: [snapLine(LINE_BLK, 10, BLK.id, BLK_SIZES, '450'), snapLine(LINE_RED, 20, RED.id, RED_SIZES, '440')] },
  after: { header: { customerRef: 'PO-ESEMPIO-88', requestedDate: '2026-12-10', netAmount: 714000, grossAmount: 871080 }, lines: [snapLine(LINE_BLK, 10, BLK.id, [['48', 2], ['50', 3], ['52', 3], ['54', 2]], '450'), snapLine(LINE_RED, 20, RED.id, RED_SIZES, '440')] },
}

/** Revision 2: the customer PO number corrected (no money change: nothing to accept again). */
const AMENDMENT_2: Amendment = {
  id: uid('6161', 2),
  revision: 2,
  reason: 'Numero d’ordine del cliente corretto.',
  createdAt: at(30, 15, 40),
  createdById: PEOPLE.sales,
  createdBy: 'Sara Vendite',
  reacceptance: 'NOT_NEEDED',
  diff: { lines: [], header: [{ field: 'customerRef', before: 'PO-ESEMPIO-88', after: 'PO-ESEMPIO-88B' }], prices: [], netAmountBefore: 714000, netAmountAfter: 714000, grossAmountBefore: 871080, grossAmountAfter: 871080, reacceptanceNeeded: false },
  before: AMENDMENT_1.after,
  after: { ...AMENDMENT_1.after!, header: { ...AMENDMENT_1.after!.header, customerRef: 'PO-ESEMPIO-88B' } },
}

export const AMENDMENTS: AmendmentsAnswer = { orderId: ORDER_ID, number: 'SO-2026-0088', reapprovalNeededAt: at(30, 11, 5), amendments: [AMENDMENT_1, AMENDMENT_2] }
export const NO_AMENDMENTS: AmendmentsAnswer = { orderId: ORDER_ID, number: 'SO-2026-0088', reapprovalNeededAt: null, amendments: [] }
export const AMENDED_SUMMARY: Order['amendments'] = { count: 2, latestRevision: 2, latestAt: at(30, 15, 40) }

/** The review of a draft: black 50 and 52 one more each, a brown colour added (net 6,240.00 → 8,040.00). */
export const AMEND_PREVIEW: AmendPreview = {
  ok: true,
  revision: 1,
  version: 4,
  problems: [],
  diff: {
    lines: [
      { change: 'CHANGED', lineId: LINE_BLK, seq: 10, styleId: STYLE_ID, colourwayId: BLK.id, piecesBefore: 8, piecesAfter: 10, sizes: [{ size: '50', before: 2, after: 3 }, { size: '52', before: 2, after: 3 }], priceChanged: false, textChanged: false },
      { change: 'ADDED', lineId: uid('7171', 30), seq: 30, styleId: STYLE_ID, colourwayId: BRN.id, piecesBefore: 0, piecesAfter: 4, sizes: [{ size: '50', before: 0, after: 2 }, { size: '52', before: 0, after: 2 }], priceChanged: true, textChanged: false },
    ],
    header: [],
    prices: [
      { lineId: LINE_BLK, unitPrice: null, netBefore: 360000, netAfter: 450000 },
      { lineId: uid('7171', 30), unitPrice: { before: null, after: '450' }, netBefore: 0, netAfter: 180000 },
    ],
    netAmountBefore: 624000,
    netAmountAfter: 894000,
    grossAmountBefore: 761280,
    grossAmountAfter: 1090680,
    reacceptanceNeeded: true,
  },
  workOrders: null, // F-OP-106: no extra pieces, no work order yet (a confirmed order)
}

/** The same review refused by the API: a size of a line under what its work orders make (said by place, in words). */
export const AMEND_PREVIEW_PROBLEMS: AmendPreview = { ok: false, revision: 1, version: 4, problems: [{ path: 'body/lines/0/sizes', message: 'x' }, { path: 'body/lines', message: 'x' }], diff: null, workOrders: null }

export const SCHEDULE: Schedule = {
  orderId: ORDER_ID,
  number: 'SO-2026-0088',
  currency: 'EUR',
  grossAmount: 761280,
  steps: [
    { id: uid('6262', 1), seq: 1, kind: 'DEPOSIT', label: 'Deposit on the order', sharePct: '30', amount: 228384, dueDate: '2026-11-04', depositRequestId: DEPOSIT_ID, status: 'PAID', paidAt: at(29, 9, 12), statusNote: null, version: 2 },
    { id: uid('6262', 2), seq: 2, kind: 'BEFORE_SHIPPING', label: 'Before shipping', sharePct: '70', amount: 532896, dueDate: '2026-12-10', depositRequestId: null, status: 'OPEN', paidAt: null, statusNote: null, version: 1 },
  ],
  cancelled: [],
  openAmount: 532896,
  paidAmount: 228384,
}
export const SCHEDULE_OPEN: Schedule = { ...SCHEDULE, steps: SCHEDULE.steps.map((step) => (step.kind === 'DEPOSIT' ? { ...step, status: 'OPEN' as const, paidAt: null } : step)), openAmount: 761280, paidAmount: 0 }
export const SCHEDULE_OVERDUE: Schedule = { ...SCHEDULE_OPEN, steps: SCHEDULE_OPEN.steps.map((step) => (step.kind === 'DEPOSIT' ? { ...step, dueDate: '2026-10-26' } : step)) }
export const SCHEDULE_REMADE: Schedule = { ...SCHEDULE, cancelled: [{ ...SCHEDULE.steps[1]!, id: uid('6262', 9), status: 'CANCELLED', statusNote: 'Remade by amendment 1.' }] }
export const SCHEDULE_NONE: Schedule = { orderId: ORDER_ID, number: 'SO-2026-0088', currency: 'EUR', grossAmount: 761280, steps: [], cancelled: [], openAmount: 0, paidAmount: 0 }

const WO_21 = { type: 'WorkOrder', id: uid('9191', 21), number: 'WO-00021' }
const WO_22 = { type: 'WorkOrder', id: uid('9191', 22), number: 'WO-00022' }

/** An order in production: the cancel changes its open steps and leaves its work orders, leather and stock behind. */
export const CANCEL_CHECK: CancelCheck = {
  orderId: ORDER_ID,
  number: 'SO-2026-0088',
  status: 'IN_PRODUCTION',
  version: 4,
  impact: {
    cancellable: true,
    blocks: [],
    touches: [{ code: 'PAYMENT_STEPS_CANCELLED', message: 'x', refs: [{ type: 'SalesOrderMilestone', id: uid('6262', 2), number: null }], amount: 532896 }],
    leavesBehind: [
      { code: 'WORK_ORDERS_OPEN', message: 'x', refs: [WO_21, WO_22], amount: null },
      { code: 'LEATHER_CUT', message: 'x', refs: [WO_21], amount: null },
      { code: 'STOCK_RESERVED', message: 'x', refs: [{ type: 'Reservation', id: uid('6363', 1), number: null }, { type: 'Reservation', id: uid('6363', 2), number: null }], amount: null },
      { code: 'DEPOSIT_PAID', message: 'x', refs: [{ type: 'DepositRequest', id: DEPOSIT_ID, number: null }, { type: 'Invoice', id: TD02_ID, number: TD02.number }], amount: 228384 },
    ],
  },
  leatherCut: [{ workOrderId: WO_21.id, number: WO_21.number, hides: 3, area: '61.5' }],
  // F-OP-107 (B-OP-013): no extra pieces, no plan read (the design cases add their own).
  workOrders: null,
}

/** An order the cancel stops at: a draft work order, a shipment being packed, an invoice issued. */
export const CANCEL_BLOCKED: CancelCheck = {
  ...CANCEL_CHECK,
  status: 'READY',
  impact: {
    cancellable: false,
    blocks: [
      { code: 'DRAFT_WORK_ORDERS', message: 'x', refs: [{ type: 'WorkOrder', id: uid('9191', 23), number: 'WO-00023' }], amount: null },
      { code: 'SHIPMENT_IN_PREPARATION', message: 'x', refs: [{ type: 'Shipment', id: uid('8181', 3), number: 'SH-2026-0052' }], amount: null },
      { code: 'INVOICE_ISSUED', message: 'x', refs: [{ type: 'Invoice', id: uid('2121', 3), number: 'FA-2026-00060' }], amount: null },
    ],
    touches: [],
    leavesBehind: CANCEL_CHECK.impact.leavesBehind.slice(0, 1),
  },
}

/** A new confirmed order: its deposit request is OPEN and the order may still be cancelled at once. */
export const CANCEL_CONFIRMED: CancelCheck = {
  ...CANCEL_CHECK,
  status: 'CONFIRMED',
  impact: { cancellable: true, blocks: [], touches: [{ code: 'DEPOSITS_CANCELLED', message: 'x', refs: [{ type: 'DepositRequest', id: DEPOSIT_ID, number: null }], amount: 228384 }], leavesBehind: [] },
  leatherCut: [],
}

/** Moto Demo S.r.l. as the party record answers it (a typed order's customer). */
export const PARTY: PartyDetail = {
  id: PARTIES[1]!.id,
  code: 'MOTO-DEMO',
  legalName: 'Moto Demo S.r.l.',
  tradeName: 'Moto Demo',
  status: 'ACTIVE',
  country: 'IT',
  taxMode: 'IT_B2B',
  vatNumber: 'IT00000000000',
  city: 'Bologna',
  vies: { state: 'NOT_APPLICABLE' },
  paymentTerms: 'Acconto 30 % all’ordine, saldo prima della spedizione',
  addresses: [],
  contacts: [{ id: uid('6464', 1), name: 'Anna Esempio', email: 'acquisti@moto-demo.example.com', roles: ['ORDERS'], status: 'ACTIVE' }],
  taxIdentities: [{ id: uid('6767', 1), taxMode: 'IT_B2B', vatNumber: 'IT00000000000', fiscalCode: null, sdiRecipientCode: '0000000', pec: null, current: true }],
  warnings: [],
}

export const PARTY_ROWS = [
  { id: PARTY.id, code: PARTY.code, legalName: PARTY.legalName, tradeName: PARTY.tradeName, status: 'ACTIVE', country: 'IT', taxMode: 'IT_B2B', vatNumber: PARTY.vatNumber, city: PARTY.city, vies: { state: 'NOT_APPLICABLE' } },
  { id: PARTIES[2]!.id, code: 'SQUADRA-FITT', legalName: 'Squadra Fittizia S.r.l.', tradeName: null, status: 'ACTIVE', country: 'DE', taxMode: 'EU_B2B', vatNumber: 'DE000000000', city: 'München', vies: { state: 'EXPIRED' } },
  { id: PARTIES[0]!.id, code: 'ESEMPIO-RAC', legalName: 'Esempio Racing S.p.A.', tradeName: null, status: 'BLOCKED', country: 'IT', taxMode: 'IT_B2B', vatNumber: 'IT11111111111', city: 'Modena', vies: { state: 'NOT_APPLICABLE' } },
]

/** A typed order priced: black 8 at the list price 450, brown 4 typed at 430 (net 5,320.00; deposit 30 %). */
export const MANUAL_PREVIEW: ManualPreview = {
  ok: true,
  number: 'SO-2026-0089',
  problems: [],
  order: {
    currency: 'EUR',
    taxMode: 'IT_B2B',
    priceBasis: 'NET',
    language: 'it',
    contactId: uid('6464', 1),
    paymentTermsId: uid('6565', 1),
    paymentTerms: 'Acconto 30 % all’ordine, saldo prima della spedizione',
    depositPct: '30',
    depositAmount: 194712,
    netAmount: 532000,
    vatAmount: 117040,
    grossAmount: 649040,
    costAmount: 347040,
    lines: [
      { seq: 10, styleId: STYLE_ID, colourwayId: BLK.id, styleRevisionId: uid('7878', 3), description: null, quantity: 8, sizes: BLK_SIZES.map(([size, quantity]) => ({ size, quantity, unitPrice: null })), unitPrice: '450', netAmount: 360000, vatAmount: 79200, vatRatePct: '22.00', vatNature: null, costAmount: 232960 },
      { seq: 20, styleId: STYLE_ID, colourwayId: BRN.id, styleRevisionId: uid('7878', 3), description: null, quantity: 4, sizes: [{ size: '50', quantity: 2, unitPrice: null }, { size: '52', quantity: 2, unitPrice: null }], unitPrice: '430', netAmount: 172000, vatAmount: 37840, vatRatePct: '22.00', vatNature: null, costAmount: 114080 },
    ],
    schedule: [
      { seq: 1, kind: 'DEPOSIT', sharePct: '30', amount: 194712, dueDate: null },
      { seq: 2, kind: 'BEFORE_SHIPPING', sharePct: '70', amount: 454328, dueDate: '2026-12-08' },
    ],
  },
}

/** The same typed order refused: no price list prices brown, and the customer has no delivery address. */
export const MANUAL_PROBLEMS: ManualPreview = { ok: false, number: 'SO-2026-0089', problems: [{ path: 'body/lines/1/unitPrice', message: 'x' }, { path: 'body/shipToAddressId', message: 'x' }], order: null }

/** The amendments as a role reads them: without the price grain the snapshots and every price are absent (sizes stay). */
export function amendmentsFor(role: Role): AmendmentsAnswer {
  if (canOf(role).price) return AMENDMENTS
  return {
    ...AMENDMENTS,
    amendments: AMENDMENTS.amendments.map((entry) => ({ id: entry.id, revision: entry.revision, reason: entry.reason, createdAt: entry.createdAt, createdById: entry.createdById, createdBy: entry.createdBy, reacceptance: entry.reacceptance, diff: { lines: entry.diff.lines, header: entry.diff.header, reacceptanceNeeded: entry.diff.reacceptanceNeeded } })),
  }
}

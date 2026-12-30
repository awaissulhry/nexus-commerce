import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { listOrders, type ListOrdersQuery } from '../../../modules/purchasing/orders'
import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { PURCHASE_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { barTerm, defineExportSource } from '../source'

/**
 * Purchasing › Purchase orders (SCR-058, `/purchasing/orders`): the export of the list as the screen shows it. The
 * address is the list's own (apps/factory-web areas/purchasing/orders model.ts orderViewOf): `?view=drafts|waiting|
 * late|proposed|confirmed|partly|received|declined|cancelled|pastConfirmBy|dueThisWeek|deliveryLate|supplierReplies|all`, or the
 * API's own `?status= ?waitingOver48h= ?pastConfirmBy= ?due= ?supplierReplies=` (Home › Today's links), N33's filter bar (`?f=`) and
 * `?q=`; nothing: every order. "Confirmed later than needed" holds lines, not orders: refused in words (its rows are exported on the
 * screen). Read through the module's listOrders (purchasing.view, its companies, sites and suppliers). The value is the cost grain:
 * absent from the file without it.
 */

type Row = Awaited<ReturnType<typeof listOrders>>['orders'][number] & { readonly siteCode: string | null }
type Status = NonNullable<ListOrdersQuery['status']>

const VIEW_STATUS: Readonly<Record<string, Status>> = Object.freeze({
  drafts: 'DRAFT',
  waiting: 'SENT',
  proposed: 'CHANGES_PROPOSED',
  confirmed: 'CONFIRMED',
  partly: 'PARTLY_RECEIVED',
  received: 'RECEIVED',
  declined: 'DECLINED',
  cancelled: 'CANCELLED',
})
/** The saved rows that are no single state (the tiles' own rules, worked out by the list's read). */
const BESIDE: Readonly<Record<'late' | 'pastConfirmBy' | 'dueThisWeek' | 'deliveryLate' | 'supplierReplies', Partial<ListOrdersQuery>>> = {
  late: { status: 'SENT', waitingOver48h: true },
  pastConfirmBy: { pastConfirmBy: true },
  dueThisWeek: { due: 'THIS_WEEK' },
  deliveryLate: { due: 'LATE' },
  supplierReplies: { supplierReplies: true },
}
const STATUSES = new Set<string>(Object.values(VIEW_STATUS))

export const purchaseOrders = defineExportSource<Omit<ListOrdersQuery, 'cursor' | 'limit'>, Row>({
  listKey: 'purchasing.orders',
  permission: PURCHASING_VIEW,
  query(address) {
    const q = address.get('q')?.trim().slice(0, 60) || undefined
    const f = barTerm(address, PURCHASE_ORDER_FILTERS)
    const view = address.get('view') ?? ''
    if (view === 'confirmedLate') throw new ValidationError('"Confirmed later than needed" shows lines, not orders: pick its rows on the page and export them there.', [{ path: 'query/view', ...inWords('This view has no file of its own.', 'Questa vista non ha un file suo.') }], '«Confermato più tardi del necessario» mostra righe, non ordini: scegli le righe nella pagina ed esportale da lì.')
    if (Object.hasOwn(BESIDE, view)) return { ...BESIDE[view as keyof typeof BESIDE], q, f }
    if (Object.hasOwn(VIEW_STATUS, view)) return { status: VIEW_STATUS[view], q, f }
    if (view !== '') return { q, f }
    // The API's own words of an older link (Home › Today), as the screen reads them.
    if (address.get('waitingOver48h') === 'true') return { ...BESIDE.late, q, f }
    if (address.get('pastConfirmBy') === 'true') return { ...BESIDE.pastConfirmBy, q, f }
    if (address.get('due') === 'THIS_WEEK') return { ...BESIDE.dueThisWeek, q, f }
    if (address.get('due') === 'LATE') return { ...BESIDE.deliveryLate, q, f }
    if (address.get('supplierReplies') === 'true') return { ...BESIDE.supplierReplies, q, f }
    const status = address.get('status')
    return status && STATUSES.has(status) ? { status: status as Status, q, f } : { q, f }
  },
  async read(caller, query, cursor, limit) {
    const page = await listOrders(caller, { ...query, cursor: cursor ?? undefined, limit })
    const siteIds = [...new Set(page.orders.map((row) => row.siteId))]
    const sites = new Map(siteIds.length === 0 ? [] : (await caller.withClient((client) => client.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, code: true } }))).map((site) => [site.id, site.code]))
    return { rows: page.orders.map((row) => ({ ...row, siteCode: sites.get(row.siteId) ?? null })), next: page.nextCursor }
  },
  columns: {
    number: { value: (row) => row.number },
    supplier: { value: (row) => row.supplierName },
    status: { value: (row, words) => words(`status.${row.status}`) },
    confirmation: { value: (row) => (row.confirmedAt ? { at: row.confirmedAt } : row.declinedAt ? { at: row.declinedAt } : row.sentAt ? { at: row.sentAt } : null) },
    dates: { value: (row) => (row.earliestNeedDate ? { day: row.earliestNeedDate } : null) },
    lines: { value: (row) => row.lineCount },
    value: { grain: 'cost', value: (row) => ({ minor: Number(row.netAmount), currency: row.currency }) },
    site: { value: (row) => row.siteCode },
  },
  words: {
    it: {
      'status.DRAFT': 'Bozza',
      'status.PENDING_APPROVAL': 'In attesa di approvazione',
      'status.SENT': 'Inviato',
      'status.CHANGES_PROPOSED': 'Modifiche proposte',
      'status.CONFIRMED': 'Confermato',
      'status.DECLINED': 'Rifiutato',
      'status.PARTLY_RECEIVED': 'Ricevuto in parte',
      'status.RECEIVED': 'Ricevuto',
      'status.CLOSED': 'Chiuso',
      'status.CANCELLED': 'Annullato',
    },
    en: {
      'status.DRAFT': 'Draft',
      'status.PENDING_APPROVAL': 'Waiting for a yes',
      'status.SENT': 'Sent',
      'status.CHANGES_PROPOSED': 'Changes proposed',
      'status.CONFIRMED': 'Confirmed',
      'status.DECLINED': 'Declined',
      'status.PARTLY_RECEIVED': 'Partly received',
      'status.RECEIVED': 'Received',
      'status.CLOSED': 'Closed',
      'status.CANCELLED': 'Cancelled',
    },
  },
})

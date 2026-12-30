import { PRODUCT_CHANGES_VIEW } from '@nexus/factory-domain/product/changes/permissions'
import type { OrderRow, RequestRow } from '@nexus/factory-domain/product/changes/contracts'
import { CHANGE_KINDS, CHANGE_ROWS, changeListsOf, changeRowId, type ChangeRows } from '@nexus/factory-domain/product/changes/screens'
import type { WaitingView } from '@nexus/factory-domain/product/minutes/contracts'
import { listOrders } from '../../../modules/product/changes/orders'
import { listRequests } from '../../../modules/product/changes/requests'
import { listWaiting } from '../../../modules/product/minutes/versions'
import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { CHANGE_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { readTerm, type ChoiceAsk } from '@nexus/factory-domain/views/filters/spec'
import { barTermWith, defineExportSource } from '../source'

/**
 * Products › Development › Changes & versions (`/products/changes`, the list of SCR-117; B-W2b-244 on B-W2b-226's and
 * B-W2b-215's reads): change requests, change orders and the SMV changes waiting as the list shows them, through the modules'
 * own reads (product.changes.view over each record's company; the SMV changes only as far as the person reads operations,
 * product.routing.view). The address is the page's: `?tile=` (the saved rows; the tiles are four of them; a file asked before
 * 2026-12 said `?rows=`), `?kind=`, `?style=`, `?q=` and (N33) the filter bar's `?f=`; `?view=released` is another list (no file). The columns are the list's; who raised or wrote it is said as the list
 * says it ("You" / "A colleague": no name in a list). No money.
 */

type Source = 'OFFICE' | 'FLOOR' | 'CUSTOMER' | 'SAMPLE' | 'SUPPLIER'
type Smv = WaitingView['versions'][number]
type Row =
  | { readonly kind: 'request'; readonly request: RequestRow; readonly me: string | null }
  | { readonly kind: 'order'; readonly order: OrderRow; readonly me: string | null }
  | { readonly kind: 'smv'; readonly smv: Smv; readonly me: string | null }

interface Query {
  readonly rows: ChangeRows
  readonly q?: string
  readonly f: string | undefined
}

/** The three lists are merged by their day, so each is read whole; more of one kind than this is refused in words. */
const FILE_ROWS = 5_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const WORDS = {
  it: {
    'kind.request': 'Richiesta di modifica',
    'kind.order': 'Ordine di modifica',
    'kind.smv': 'Modifica del tempo standard',
    'request.OPEN': 'Da valutare',
    'request.IN_REVIEW': 'In valutazione',
    'request.ACCEPTED': 'Accettata',
    'request.REJECTED': 'Respinta',
    'request.DONE': 'Fatta',
    'order.DRAFT': 'Bozza',
    'order.SUBMITTED': 'In approvazione',
    'order.APPROVED': 'Approvato',
    'order.REJECTED': 'Respinto',
    'order.RELEASED': 'Rilasciato',
    'order.CANCELLED': 'Annullato',
    'smv.PROPOSED': 'In approvazione',
    'source.OFFICE': 'Ufficio',
    'source.FLOOR': 'Reparto',
    'source.CUSTOMER': 'Cliente',
    'source.SAMPLE': 'Campionatura',
    'source.SUPPLIER': 'Fornitore',
    'priority.LOW': 'Bassa',
    'priority.NORMAL': 'Normale',
    'priority.HIGH': 'Alta',
    'priority.URGENT': 'Urgente',
    'effect.NEXT_ORDER': 'Dal prossimo ordine',
    'effect.AT_ONCE': 'Subito',
    me: 'Tu',
    other: 'Un collega',
    floorUnnumbered: 'Dal reparto (senza numero)',
    of: 'di',
  },
  en: {
    'kind.request': 'Change request',
    'kind.order': 'Change order',
    'kind.smv': 'SMV change',
    'request.OPEN': 'To triage',
    'request.IN_REVIEW': 'In review',
    'request.ACCEPTED': 'Accepted',
    'request.REJECTED': 'Rejected',
    'request.DONE': 'Done',
    'order.DRAFT': 'Draft',
    'order.SUBMITTED': 'Waiting for approval',
    'order.APPROVED': 'Approved',
    'order.REJECTED': 'Rejected',
    'order.RELEASED': 'Released',
    'order.CANCELLED': 'Cancelled',
    'smv.PROPOSED': 'Waiting for approval',
    'source.OFFICE': 'Office',
    'source.FLOOR': 'Floor',
    'source.CUSTOMER': 'Customer',
    'source.SAMPLE': 'Sample round',
    'source.SUPPLIER': 'Supplier',
    'priority.LOW': 'Low',
    'priority.NORMAL': 'Normal',
    'priority.HIGH': 'High',
    'priority.URGENT': 'Urgent',
    'effect.NEXT_ORDER': 'From the next order',
    'effect.AT_ONCE': 'At once',
    me: 'You',
    other: 'A colleague',
    floorUnnumbered: 'From the floor (no number yet)',
    of: 'of',
  },
} as const

const person = (id: string | null, me: string | null, words: (code: string) => string): string | null => (id === null ? null : words(id === me ? 'me' : 'other'))
const raisedBy = (row: RequestRow, me: string | null, words: (code: string) => string): string =>
  [words(`source.${row.source as Source}`), row.party?.name ?? null, row.source === 'OFFICE' ? person(row.createdById, me, words) : null].filter(Boolean).join(' · ')

export const productChanges = defineExportSource<Query, Row>({
  listKey: 'products.changes',
  permission: PRODUCT_CHANGES_VIEW,
  query(address) {
    const rows = address.get('tile') ?? address.get('rows') ?? ''
    const kind = address.get('kind') ?? ''
    const style = address.get('style') ?? address.get('styleId')
    const q = (address.get('q') ?? '').trim().slice(0, 100)
    return {
      rows: (CHANGE_ROWS as readonly string[]).includes(rows) ? (rows as ChangeRows) : 'ALL',
      ...(q ? { q } : {}),
      f: barTermWith(address, CHANGE_FILTERS, { kind: (CHANGE_KINDS as readonly string[]).includes(kind) ? kind : undefined, product: style && UUID.test(style) ? style : undefined }),
    }
  },
  async read(caller, query, cursor) {
    if (cursor !== null) return { rows: [], next: null }
    const me = caller.factoryContext && caller.factoryContext.audience === 'office' ? caller.factoryContext.actorId : null
    const lists = changeListsOf(query.rows, (readTerm(CHANGE_FILTERS, query.f, () => true).asks.get('kind') as ChoiceAsk | undefined)?.values ?? [])
    const filters = { ...(query.q ? { q: query.q } : {}), f: query.f, limit: FILE_ROWS }
    const requests = lists.requests ? await listRequests(caller, { ...lists.requests, ...filters }) : { rows: [], complete: true }
    const orders = lists.orders ? await listOrders(caller, { ...lists.orders, ...filters }) : { rows: [], complete: true }
    const smv = lists.smv ? await listWaiting(caller, { ...filters, ...(lists.smv === 'mine' ? { mine: true } : {}) }) : { versions: [], count: 0 }
    if (!requests.complete || !orders.complete || smv.count > smv.versions.length) {
      throw new ValidationError(`More than ${FILE_ROWS} changes of one kind: filter the list first.`, [{ path: 'query', ...inWords('Narrow the list by its days, its products or its customers.', 'Restringi l’elenco con i giorni, i prodotti o i clienti.') }], `Ci sono più di ${FILE_ROWS} modifiche di un tipo: prima filtra l’elenco.`)
    }
    const rows: Row[] = [
      ...requests.rows.map((request) => ({ kind: 'request' as const, request, me })),
      ...orders.rows.map((order) => ({ kind: 'order' as const, order, me })),
      ...smv.versions.map((one) => ({ kind: 'smv' as const, smv: one, me })),
    ]
    const at = (row: Row): string => (row.kind === 'request' ? row.request.createdAt : row.kind === 'order' ? row.order.createdAt : row.smv.proposal.proposedAt)
    if (query.rows !== 'TO_TRIAGE') rows.sort((a, b) => at(b).localeCompare(at(a)))
    return { rows, next: null }
  },
  idOf: (row) => changeRowId(row.kind, row.kind === 'request' ? row.request.id : row.kind === 'order' ? row.order.id : row.smv.proposal.id),
  columns: {
    number: {
      value: (row, words) =>
        row.kind === 'request' ? (row.request.number ?? words('floorUnnumbered')) : row.kind === 'order' ? row.order.number : `${row.smv.operation.code} v${row.smv.proposal.number}`,
    },
    kind: { value: (row, words) => words(`kind.${row.kind}`) },
    title: {
      value: (row) =>
        row.kind === 'request' ? row.request.title : row.kind === 'order' ? row.order.title : `${row.smv.operation.name}: ${row.smv.operation.standardMinutes} → ${row.smv.proposal.standardMinutes}`,
    },
    styles: { value: (row) => (row.kind === 'request' ? row.request.style.code : row.kind === 'order' ? row.order.style.code : row.smv.operation.code) },
    raisedBy: {
      value: (row, words) => (row.kind === 'request' ? raisedBy(row.request, row.me, words) : row.kind === 'order' ? person(row.order.authorId, row.me, words) : person(row.smv.proposal.proposedBy.id, row.me, words)),
    },
    reason: { value: (row) => (row.kind === 'request' ? row.request.reason : row.kind === 'order' ? row.order.reason : row.smv.proposal.reason) },
    status: { value: (row, words) => (row.kind === 'request' ? words(`request.${row.request.status}`) : row.kind === 'order' ? words(`order.${row.order.status}`) : words('smv.PROPOSED')) },
    approvals: { value: (row, words) => (row.kind === 'order' && row.order.approvals.required > 0 ? `${row.order.approvals.approved} ${words('of')} ${row.order.approvals.required}` : row.kind === 'smv' ? `0 ${words('of')} 1` : null) },
    effective: {
      value: (row, words) =>
        row.kind === 'order' ? (row.order.effect === 'DATE' ? row.order.effectiveDate : words(`effect.${row.order.effect}`)) : row.kind === 'smv' ? row.smv.proposal.effectiveFrom : null,
    },
    priority: { value: (row, words) => (row.kind === 'request' ? words(`priority.${row.request.priority}`) : row.kind === 'order' ? words(`priority.${row.order.priority}`) : null) },
  },
  words: WORDS,
})

import type { ReactNode } from 'react'
import type { MenuItemDef } from '@nexus/ui/components'
import type { InvoiceRow, Queue, QueueCustomer, QueueDdt, QueueShipment } from '../../_shared/api'
import type { Deferred, DeferredGroup, ReturnCredit } from '../daily/api'
import { ddtDeadline, type ShippedView } from '../daily/model'
import type { LiveState } from '../../_shared/hooks'
import type { FinanceAbilities, Phrase } from '../../_shared/model'
// N33: the filter bars above the two lists.
import { SHIPPED_FILTERS, SHIPPED_VALUES, type ShippedFacts } from '@nexus/factory-domain/views/filters/lists/finance'
import { readTerm, rowTest } from '@nexus/factory-domain/views/filters/spec'

/** SCR-080 — the invoices page's view model (InvoicesListView draws it and fetches nothing). */
export interface InvoicesListModel {
  /** `/w/<company>`. */
  prefix: string
  can: FinanceAbilities
  /** Today in the site's zone (YYYY-MM-DD): overdue words. */
  today: string
  /** N33: what the two filter bars show — every invoice (a pressed tile is its status), the goods shipped and not invoiced. */
  filter?: string
  shippedFilter?: string
  list: { items: InvoiceRow[] | null; more: boolean; problem: string | null }
  /** The tiles' counts (each read with a limit of 200); null while unread or when the read failed ("—"). */
  tiles: { drafts: number | null; atSdi: number | null; rejected: number | null; notDelivered: number | null } | null
  /** Shipped, not invoiced: the DDTs per customer; null value while it loads. */
  queue: { value: Queue | null; problem: string | null }
  /** B-W2a-80: the deferred invoices due by the 15th (the tile, its saved filter, the month's deferred invoice); null: unread or failed. */
  deferred?: Deferred | null
  /** B-W2a-80: "Shipped, not invoiced" rows — every DDT, or those a deferred invoice takes (`?shipped=deferred`). */
  shippedView?: ShippedView
  /** B-W2a-80: a customer return's credit notes (`?return=<id>`, from the return's inspection): what it would credit now. */
  returnCredit?: { value: ReturnCredit | null; problem: string | null }
  /** The rejected invoices for the banner, with SDI's deadline to send them again (read per invoice). */
  rejected: Array<{ id: string; number: string | null; partyName: string; deadline: string | null; overdue: boolean }>
  /** When the rows were read (ISO). */
  asOf: string | null
  live: LiveState
  /** Live changes waiting behind "N updates · Show" (rows never move under the cursor). */
  updates: number
  notice: { tone: 'success' | 'warning' | 'danger' | 'info'; words: Phrase } | null
  /** "Invoice shipped goods" with the DDTs it starts from (none: the person picks); B-W2a-80: a month's deferred invoice, a return's credit notes. */
  dialog: { kind: 'fromDdts'; ddtIds: string[]; partyId: string | null } | { kind: 'deferred'; group: DeferredGroup } | { kind: 'returnCredit'; returnId: string } | null
  dialogProblem: Phrase | null
  busy: boolean
  /** Design cases: the starting selections, the focused row, the keys panel, what the dialog holds. */
  selected?: string[]
  shippedSelected?: string[]
  focusRow?: number
  helpOpen?: boolean
  draftType?: 'TD01' | 'TD24'
}

export interface InvoicesListActions {
  /** N33: a filter bar's new term (a tile picks its status in the first one). */
  onFilter?: (term: string) => void
  onShippedFilter?: (term: string) => void
  onMore?: () => void
  onRetry?: () => void
  onRetryQueue?: () => void
  onShowUpdates?: () => void
  onOpen?: (id: string) => void
  onExport?: (ids: string[]) => void
  onDialog?: (dialog: InvoicesListModel['dialog']) => void
  onCreateFromDdts?: (input: { ddtIds: string[]; docType: 'TD01' | 'TD24' }) => void
  /** B-W2b-GB02 (G148): the immediate invoice of a shipment that left without a DDT. */
  onCreateFromShipment?: (shipmentId: string) => void
  /** B-W2a-80: the shipped list's saved filter, a month's deferred invoice, a return's credit notes. */
  onShippedView?: (view: ShippedView) => void
  onCreateDeferred?: (group: DeferredGroup) => void
  onRetryReturnCredit?: () => void
  onCreateReturnCredit?: (lineIds: string[] | null) => void
  onDismissNotice?: () => void
}

/** B-W2b-417: the in-depth parts the page hands the view (each its own container): the test-mode banner, New ▾, the ⋯ items (Monthly invoice run, Stamp duty this quarter) and their dialogs. */
export interface InvoicesDepthSlots {
  banner?: ReactNode
  newMenu?: ReactNode
  more?: MenuItemDef[]
  dialogs?: ReactNode
}

// ---- N33: "Shipped, not invoiced", read whole, filtered here (its Export file runs the same test) ---------------------------------

/** One DDT row of "Shipped, not invoiced", with its customer (the rows are grouped by customer: sorted, named). */
export interface ShippedRow extends QueueDdt {
  customer: QueueCustomer
  monthDeadline: QueueCustomer['months'][number]['deadline']
}
/** A shipment that left without a DDT, with its customer (B-W2b-GB02, G148). */
export interface ShipmentRow extends QueueShipment {
  readonly customer: QueueCustomer
}

export const ddtRowsOf = (queue: Queue | null): ShippedRow[] | null =>
  queue?.customers.flatMap((customer) => customer.ddts.map((ddt) => ({ ...ddt, customer, monthDeadline: customer.months.find((month) => month.ddtIds.includes(ddt.ddtId))?.deadline ?? null }))) ?? null
export const shipmentRowsOf = (queue: Queue | null): ShipmentRow[] => (queue?.customers ?? []).flatMap((customer) => (customer.shipments ?? []).map((shipment) => ({ ...shipment, customer })))

const ddtFacts = (row: ShippedRow): ShippedFacts => ({ partyId: row.partyId, orders: row.orders, shippedOn: row.date, deadline: ddtDeadline(row, row.monthDeadline) })
const shipmentFacts = (row: ShipmentRow): ShippedFacts => ({ partyId: row.partyId, orders: row.orders, shippedOn: row.shippedOn, deadline: row.deadline })

/** The rows of both lists of shipped goods the bar leaves. */
export function shippedUnder(queue: Queue | null, term: string, today: string): { ddts: ShippedRow[] | null; shipments: ShipmentRow[] } {
  const passes = rowTest<typeof SHIPPED_FILTERS, ShippedFacts>(SHIPPED_FILTERS, readTerm(SHIPPED_FILTERS, term, () => true).asks, SHIPPED_VALUES, today)
  return { ddts: ddtRowsOf(queue)?.filter((row) => passes(ddtFacts(row))) ?? null, shipments: shipmentRowsOf(queue).filter((row) => passes(shipmentFacts(row))) }
}
// ---- end N33

// ── B-TH-244 (threads plan TH-4, ORD-G06; feature SHEET.overall-F07): the From-DDTs dialog opened with its DDTs chosen ──
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * `?new=1` opens "Invoice shipped goods"; with `&ddts=<id,id>` (Sales › Orders' "Invoice shipped goods for N": one draft per
 * customer and company) the DDTs come chosen and `&party=<id>` names their customer. Ids that are not ids are left out; at most 100
 * (the API's limit). Null: the address opens no such dialog.
 */
export function fromDdtsOfAddress(params: { get(name: string): string | null } | null): { kind: 'fromDdts'; ddtIds: string[]; partyId: string | null } | null {
  if (params?.get('new') !== '1') return null
  const ddtIds = [...new Set((params.get('ddts') ?? '').split(',').map((part) => part.trim().toLowerCase()).filter((part) => UUID.test(part)))].slice(0, 100)
  const party = params.get('party')?.trim().toLowerCase() ?? ''
  return { kind: 'fromDdts', ddtIds, partyId: UUID.test(party) ? party : null }
}
// ── end B-TH-244 ──

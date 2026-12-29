import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { SHIPMENT_STATUSES, type ShipmentStatus } from '@nexus/factory-domain/shipping/shipments'
import { listShipments, type ListShipmentsQuery } from '../../../modules/shipping/shipments/shipments'
import { SHIPMENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { queueShipmentIds } from '../../../modules/shipping/queue/queue'
import { barTermWith, defineExportSource, dayOfRow } from '../source'

/**
 * Warehouse › Shipments (SCR-066, `/warehouse/shipments`): the export of the list as the screen shows it. The address is
 * the list's own (apps/factory-web areas/warehouse/shipments model.ts rowsFromAddress / rowsQuery / listAddress):
 * `?rows=today|atRisk|open|DRAFT|PACKED|SHIPPED|DELIVERED|RETURNED|CANCELLED|evidence|exceptions|all` (nothing: Ship today),
 * `?q=`, `?f=` (N33: the filter bar), and one carrier or site as `?carrier=` (own van `SENDER`, the customer `RECIPIENT`, `none`
 * without one) and `?site=`. N33 repairs: the site was forgotten; Ship today, At risk and Exceptions gave every open shipment, and now
 * the ones those grids show (each shipment once). Read through the module's listShipments (shipping.view, its companies,
 * sites and customers), a page at a time. Freight charged is the price grain: absent without it. "When" writes the day
 * a shipment left or was cancelled; today's cut-off countdown of an open shipment is the screen's only. Tracking lists
 * the first parcels' numbers (the list reads at most three per shipment); B-OS-023: then the numbers typed by hand.
 */

type Row = Awaited<ReturnType<typeof listShipments>>['shipments'][number]
/** `grid`: a grid worked out in code, whose shipments are found first. */
type Query = Omit<ListShipmentsQuery, 'cursor' | 'limit' | 'ids'> & { readonly grid?: 'today' | 'atRisk' }
const isStatus = (value: string): value is ShipmentStatus => (SHIPMENT_STATUSES as readonly string[]).includes(value)

export const shipments = defineExportSource<Query, Row>({
  listKey: 'warehouse.shipments',
  permission: SHIPPING_VIEW,
  query(address) {
    const rows = address.get('rows') ?? 'today'
    const q = address.get('q')?.trim().slice(0, 80) || undefined
    const f = barTermWith(address, SHIPMENT_FILTERS, { carrier: address.get('carrier'), site: address.get('site') }) // N33
    // A search looks at every shipment of the view, as the page's search grid does; without one, the view's own rows.
    const terms = { q, ...(f ? { f } : {}) }
    if (rows === 'all') return terms
    if (rows === 'evidence') return { ...terms, evidence: 'open' }
    if (rows === 'open') return { ...terms, open: 'true' }
    if (rows === 'exceptions') return { ...terms, problem: true }
    if (isStatus(rows)) return { ...terms, status: rows }
    return { ...terms, grid: rows === 'atRisk' ? 'atRisk' : 'today' }
  },
  async read(caller, query, cursor, limit) {
    const { grid, ...filter } = query
    const ids = grid ? await queueShipmentIds(caller, grid, query.f) : undefined
    const page = await listShipments(caller, { ...filter, ids, cursor: cursor ?? undefined, limit })
    return { rows: page.shipments, next: page.nextCursor }
  },
  columns: {
    number: { value: (row) => row.number },
    status: { value: (row, words) => words(`status.${row.status}`) },
    customer: { value: (row) => row.partyName || null },
    shipTo: { value: (row) => [row.shipTo.city, row.shipTo.country].filter((part): part is string => !!part).join(' · ') || null },
    carrier: {
      value: (row, words) => {
        if (row.transportBy === 'SENDER') return words('transport.SENDER')
        if (row.transportBy === 'RECIPIENT') return words('transport.RECIPIENT')
        return row.carrierName ?? row.carrierCode ?? words('transport.noCarrier')
      },
    },
    parcels: { value: (row) => row.parcels },
    weight: { value: (row) => (row.grossWeightKg === null ? null : { decimal: row.grossWeightKg }) },
    ddt: { value: (row, words) => (row.ddt ? row.ddt.number : row.status === 'CANCELLED' ? null : words('noDdt')) },
    // B-OS-023 (order shipments 1/1): the numbers typed by hand beside the labels' numbers.
    tracking: { value: (row) => [...row.trackingNumbers, ...row.typedTrackingNumbers].join(', ') || null },
    when: { value: (row, _words, clock) => (row.shippedAt ? { day: dayOfRow(clock, row.shippedAt, { companyId: row.companyId }) } : row.cancelledAt ? { day: dayOfRow(clock, row.cancelledAt, { companyId: row.companyId }) } : null) },
    freight: { grain: 'price', value: (row) => (row.freightCharge === null || row.freightCharge === undefined ? null : { minor: Number(row.freightCharge), currency: row.currency }) },
  },
  words: {
    it: {
      'status.DRAFT': 'Bozza',
      'status.PACKED': 'Imballata',
      'status.SHIPPED': 'Spedita',
      'status.DELIVERED': 'Consegnata',
      'status.RETURNED': 'Resa',
      'status.CANCELLED': 'Annullata',
      'transport.SENDER': 'Nostro furgone',
      'transport.RECIPIENT': 'Ritira il cliente',
      'transport.noCarrier': 'Nessun corriere scelto',
      noDdt: 'Non emesso',
    },
    en: {
      'status.DRAFT': 'Draft',
      'status.PACKED': 'Packed',
      'status.SHIPPED': 'Shipped',
      'status.DELIVERED': 'Delivered',
      'status.RETURNED': 'Returned',
      'status.CANCELLED': 'Cancelled',
      'transport.SENDER': 'Own van',
      'transport.RECIPIENT': 'Customer collects',
      'transport.noCarrier': 'No carrier chosen',
      noDdt: 'Not issued',
    },
  },
})

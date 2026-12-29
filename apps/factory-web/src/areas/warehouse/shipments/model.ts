import { isApiError, issuePath } from '../../../lib/api/errors'
import type { Ddt, DdtPreview, DdtRequest, Documents, Labels, ShipmentRow, ShipmentStatus, Shipment, ShipmentQuery, SiteSettings, Tracking, TransportBy } from './api'
// Box labels with a QR: the boxes people received, beside the carrier's news.
import { ALL_BOXES_RECEIVED_CODE, BOX_RECEIVED_CODE, isBoxReceiptEvent } from '@nexus/factory-domain/shipping/box-receipt/rules'
// F-OP-132 (order page N6): a shipment's several orders.
import type { Backorder, ShipmentLine, ShipmentOrder } from './api'
// F-OP-130 (order page N6): the hold of several orders in one shipment, said in the screen's words (B-OP-047 deletes both).
import type { JoinVerdict } from './api'
// F-OP-121: New shipment's model (the orders it would carry) and the ready orders.
import type { ReadyCell, ReadyOrder } from './api'
import type { NewShipmentModel } from './list/list-model'
import { JOIN_PROBLEM_CODES } from '@nexus/factory-domain/shipping/shipments'
import { SHIPMENT_STATUSES } from './api'
import type { BackPlace } from '../../../lib/record-frame/back'
// N33: the filter bar above every grid of the list.
import { SHIPMENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { addressBar, termOfAddress, withoutField } from '../../../list-frame/filters/model'
import { pageTimeZone, SERVER_DAY_ZONE } from '../../../lib/i18n/clock'
import { momentAt } from '../../../lib/i18n/moment'

/**
 * The shipping office screens' pure rules (SCR-066 the shipments list, SCR-067 a shipment; B-W1-46 … 49 part 2): what a
 * person may do, the saved rows and the address that holds them, the tiles and the carrier cut-off cards of the
 * ship-today queue, a shipment's next step (Mark packed → Issue DDT → Buy labels → Mark handed over) and why it is held,
 * the "Ready to ship" checklist, and the screens' own words for the API's codes. No fetching, no React: the tests hold
 * them. One price since B-W2a-48/71: the freight charged (daily-model.ts; only with the price grain).
 */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** A message key and its values, translated by the view (`shipments` catalogue). */
export interface Phrase {
  key: string
  params?: Record<string, string | number>
}
const phrase = (key: string, params?: Record<string, string | number>): Phrase => (params ? { key, params } : { key })

export interface ShippingAbilities {
  view: boolean
  /** Plan a shipment, change its lines and delivery, cancel it, hand it over, attach and send its documents. */
  manage: boolean
  /** Parcels, garments into parcels, packed / unpacked, the packing list. */
  pack: boolean
  issueDdt: boolean
  annulDdt: boolean
  buyLabels: boolean
  printLabels: boolean
  /** Download a stored file (the DDT's PDF, a label's PDF). */
  readFiles: boolean
  /** The site's shipping settings: the cut-off for the countdowns. */
  viewSettings: boolean
  viewOrders: boolean
  // B-W2a-71 (every day):
  /** Void every carrier label before the goods leave. */
  voidLabels: boolean
  /** Type the freight charged, or set it back to the site's rule (with the price grain). */
  freight: boolean
  /** File the intra-EU transport evidence and say when it is enough. */
  evidence: boolean
  /** Upload a file (an evidence paper). */
  uploadFiles: boolean
  /** The price grain: the freight charged is drawn (without it the API sends no amount). */
  price: boolean
  /** Finance's invoices (the Invoice tab's link). */
  viewInvoices: boolean
}

export function abilitiesOf(permissions: readonly string[]): ShippingAbilities {
  const held = new Set(permissions)
  return {
    view: held.has('shipping.view'),
    manage: held.has('shipping.manage'),
    pack: held.has('shipping.pack'),
    issueDdt: held.has('shipping.ddt.issue'),
    annulDdt: held.has('shipping.ddt.cancel'),
    buyLabels: held.has('shipping.labels.buy'),
    printLabels: held.has('print.labels'),
    readFiles: held.has('files.read'),
    viewSettings: held.has('shipping.settings.view'),
    viewOrders: held.has('orders.view'),
    voidLabels: held.has('shipping.labels.void'),
    freight: held.has('shipping.freight.manage'),
    evidence: held.has('shipping.evidence.manage'),
    uploadFiles: held.has('files.upload'),
    price: held.has('money.price'),
    viewInvoices: held.has('invoices.view'),
  }
}

/** Whether the person can do anything on a shipment (else the record says it is read-only for them). */
export const actsOnShipments = (can: ShippingAbilities): boolean => can.manage || can.pack || can.issueDdt || can.annulDdt || can.buyLabels || can.voidLabels || (can.freight && can.price) || can.evidence

// ---- words and tones -----------------------------------------------------------------------------------------------------

export const STATUS_TONE: Record<ShipmentStatus, Tone> = {
  DRAFT: 'neutral',
  PACKED: 'info',
  SHIPPED: 'info',
  DELIVERED: 'success',
  RETURNED: 'warning',
  CANCELLED: 'danger',
}

export const TRACKING_TONE: Record<string, Tone> = {
  LABEL_CREATED: 'neutral',
  IN_TRANSIT: 'info',
  OUT_FOR_DELIVERY: 'info',
  DELIVERED: 'success',
  EXCEPTION: 'danger',
  RETURNED: 'warning',
}

/**
 * The band's chip beside "Shipped": where the goods are now, while that says more than the status. The boxes people received first ("At
 * our warehouse", "1 of 2 boxes received"), else the carrier's news. "Delivered" and "Returned" only when the carrier says it of EVERY
 * parcel: one parcel's arrival is not the shipment's.
 */
export function trackingChip(status: ShipmentStatus, tracking: Pick<Tracking, 'parcels' | 'boxes'> | null): { readonly words: Phrase; readonly tone: Tone } | null {
  if (!tracking || !hasLeft(status)) return null
  const { boxes } = tracking
  if (status === 'SHIPPED' && boxes) {
    if (boxes.state === 'AT_OUR_WAREHOUSE') return { words: phrase('record.atOurWarehouse'), tone: 'info' }
    if (boxes.received > 0) return { words: phrase('record.boxesReceived', { received: boxes.received, count: boxes.total }), tone: 'info' }
  }
  // Delivered box by box: the carrier's older news no longer says where the goods are.
  if (status === 'DELIVERED' && boxes && boxes.received > 0) return null
  const said = tracking.parcels.map((parcel) => parcel.status)
  const ended = (value: (typeof said)[number]): boolean => value === 'DELIVERED' || value === 'RETURNED'
  const latest = said.find((value) => value !== null && !ended(value)) ?? (said.every((value) => value === said[0]) ? (said[0] ?? null) : null)
  return latest === null || latest === status ? null : { words: phrase(`trackingStatus.${latest}`), tone: TRACKING_TONE[latest] ?? 'neutral' }
}

/** What people said of the boxes, from the event's code in the reader's language (the stored text stays as written); null: another event. */
export function boxEventWords(event: Pick<Tracking['events'][number], 'parcelId' | 'seq' | 'source' | 'carrierStatusCode'>): { readonly words: Phrase; readonly tone: Tone } | null {
  const code = event.carrierStatusCode ?? null
  if (event.source !== 'MANUAL' || code === null) return null
  if (event.parcelId === null) return code === ALL_BOXES_RECEIVED_CODE ? { words: phrase('tracking.box.all'), tone: 'success' } : null
  if (!isBoxReceiptEvent({ parcelId: event.parcelId, source: event.source, carrierStatusCode: code })) return null
  const received = code === BOX_RECEIVED_CODE
  return { words: phrase(received ? 'tracking.box.received' : 'tracking.box.undone', { seq: event.seq ?? '?' }), tone: received ? 'success' : 'neutral' }
}

export const isFinal = (status: ShipmentStatus): boolean => status === 'DELIVERED' || status === 'RETURNED' || status === 'CANCELLED'
export const hasLeft = (status: ShipmentStatus): boolean => status === 'SHIPPED' || status === 'DELIVERED' || status === 'RETURNED'

/** A decimal weight string (kg, up to 4 decimals) as people read it: "33.35 kg" (the view adds the unit). */
export function kilos(value: string | null, locale: string): string | null {
  if (value === null) return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(number)
}

/** Who carries the goods, in words: a carrier's name, else own van / the customer collects. */
export function carrierWords(row: Pick<ShipmentRow, 'transportBy' | 'carrierName' | 'carrierCode'>): Phrase {
  if (row.transportBy === 'SENDER') return phrase('transport.SENDER')
  if (row.transportBy === 'RECIPIENT') return phrase('transport.RECIPIENT')
  const name = row.carrierName ?? row.carrierCode
  return name ? phrase('transport.carrier', { name }) : phrase('transport.noCarrier')
}

/** The ship-to in one line: "Milano · IT". */
export const placeOf = (shipTo: { city?: unknown; country?: unknown } | null | undefined): string | null => {
  const city = typeof shipTo?.city === 'string' && shipTo.city ? shipTo.city : null
  const country = typeof shipTo?.country === 'string' && shipTo.country ? shipTo.country : null
  return city || country ? [city, country].filter(Boolean).join(' · ') : null
}

/** The ship-to of a record as lines for a postal address (name, street, postal code + city, country). */
export function addressLines(shipTo: Record<string, unknown>): string[] {
  const text = (key: string) => (typeof shipTo[key] === 'string' && shipTo[key] !== '' ? (shipTo[key] as string) : null)
  return [text('name'), text('line1'), text('line2'), [text('postalCode'), text('city'), text('province') ? `(${text('province')})` : null].filter(Boolean).join(' ') || null, text('country')].filter((line): line is string => !!line)
}

// ---- the saved rows ⇄ the address ⇄ the API query ----------------------------------------------------------------------------

/** B-W2a-71: `evidence` = gone to another EU state, its transport evidence still awaited or partial (art. 41 DL 331/1993). */
// B-W2b-410 (design sh-grid "Ship today (default) · At risk of missing the promise · Open · Shipped · All", sh-metrics
// "Exceptions"): today = due today or before (the queue's), atRisk, open = not left yet (W1's queue), exceptions.
export const ROW_VIEWS = ['today', 'atRisk', 'open', ...SHIPMENT_STATUSES, 'evidence', 'exceptions', 'all'] as const
export type RowView = (typeof ROW_VIEWS)[number]

const isRowView = (value: string | null | undefined): value is RowView => !!value && (ROW_VIEWS as readonly string[]).includes(value)

/** The list's address: the rows view, the search, one carrier (a cut-off card's) and one site as terms of their own, and (N33) the filter bar's term. */
export interface ShipmentsAddress {
  readonly rows: RowView
  readonly q: string
  readonly carrier: string | null
  readonly site: string | null
  /** N33: the filter bar's term (`?f=`). */
  readonly f: string
}

export const addressOf = (params: { get(name: string): string | null } | null): ShipmentsAddress => ({
  rows: rowsFromAddress(params),
  q: params?.get('q') ?? '',
  carrier: params?.get('carrier') || null,
  site: params?.get('site') || null,
  f: termOfAddress(params),
})

/** N33: the states a view beside the bar never holds (Open and At risk: not left yet; the other two: what travelled). */
const GONE = ['SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED'] as const satisfies readonly ShipmentStatus[]
const NOT_GONE = ['DRAFT', 'PACKED', 'CANCELLED'] as const satisfies readonly ShipmentStatus[]

/** N33: the bar beside the older terms: ONE carrier stays `?carrier=` (its cut-off card is pressed), ONE site `?site=` (its cards are read), ONE state its rows view. */
export const SHIPMENT_BAR = addressBar<typeof SHIPMENT_FILTERS, ShipmentsAddress>(SHIPMENT_FILTERS, {
  single: { carrier: 'carrier', site: 'site' },
  views: { key: 'rows', field: 'status', states: Object.fromEntries(SHIPMENT_STATUSES.map((status) => [status, status])), all: 'all', base: 'today', excludes: { open: GONE, atRisk: GONE, evidence: NOT_GONE, exceptions: NOT_GONE } },
})

/** N33: Ship today under the bar, as a cut-off card's press asks it (another view's state goes): the cards and the day's tiles count under this. */
export const todayAddress = (address: ShipmentsAddress): ShipmentsAddress => (address.rows === 'today' ? address : { ...address, ...SHIPMENT_BAR.view(address, 'today') })
/** A cut-off card pressed: today's rows of that carrier in place of the bar's own carriers and of a search (null, pressed again: every carrier). */
export function cardPress(address: ShipmentsAddress, carrier: string | null): ShipmentsAddress {
  const today = todayAddress(address)
  return { ...today, q: carrier ? '' : address.q, carrier, f: withoutField(today.f, 'carrier') }
}

/** `?rows=` (default the ship-today queue). */
export function rowsFromAddress(params: { get(name: string): string | null } | null): RowView {
  const value = params?.get('rows') ?? null
  return isRowView(value) ? value : 'today'
}

/** The API's query of a saved rows view: today = what has not left yet (DRAFT and PACKED); a state; all. */
export function rowsQuery(rows: RowView, q: string, cursor: string | null = null, f?: string): ShipmentQuery {
  const base = { q, cursor, limit: 50, ...(f ? { f } : {}) }
  if (rows === 'today' || rows === 'open' || rows === 'atRisk' || rows === 'exceptions') return { ...base, open: true }
  if (rows === 'all') return base
  if (rows === 'evidence') return { ...base, evidence: 'open' }
  return { ...base, status: rows }
}

export function listAddress(path: string, next: ShipmentsAddress): string {
  const query = new URLSearchParams()
  if (next.rows !== 'today') query.set('rows', next.rows)
  if (next.q.trim()) query.set('q', next.q.trim())
  if (next.carrier) query.set('carrier', next.carrier)
  // B-W2b-410: the site Ship today reads.
  if (next.site) query.set('site', next.site)
  if (next.f) query.set('f', next.f) // N33
  const qs = query.toString()
  return `${path}${qs ? `?${qs}` : ''}`
}

// ---- the ship-today queue: tiles and the carrier cut-off cards ----------------------------------------------------------------

export const TILES = [
  { key: 'toPack', rows: 'DRAFT' },
  { key: 'toLabel', rows: 'PACKED' },
  { key: 'notHandedOver', rows: 'PACKED' },
  { key: 'inTransit', rows: 'SHIPPED' },
] as const satisfies readonly { key: string; rows: RowView }[]
export type TileKey = (typeof TILES)[number]['key']

/** A packed shipment that still needs carrier labels before it can leave (a carrier carries it, a parcel has none). */
export const needsLabels = (row: Pick<ShipmentRow, 'status' | 'transportBy' | 'parcels' | 'labelled'>): boolean => row.status === 'PACKED' && row.transportBy === 'CARRIER' && row.labelled < row.parcels

/** A packed shipment whose papers are done (its DDT, and the labels when a carrier carries it): it waits to be handed over. */
export const waitsForHandOver = (row: Pick<ShipmentRow, 'status' | 'transportBy' | 'parcels' | 'labelled' | 'ddt'>): boolean => row.status === 'PACKED' && row.ddt !== null && !needsLabels(row)

/**
 * The tiles' counts from what was read: the open shipments (`open`, complete when not `openMore`) and the ones in transit
 * (`shipped`, complete when not `shippedMore`). Null: unknown (not read, or only part of it was read).
 */
export function tileCounts(open: readonly ShipmentRow[] | null, openMore: boolean, inTransit: number | null): Record<TileKey, number | null> {
  const known = open !== null && !openMore
  return {
    toPack: known ? open.filter((row) => row.status === 'DRAFT').length : null,
    // Ready to label: packed, its DDT issued, a parcel still without its label (the DDT comes first).
    toLabel: known ? open.filter((row) => needsLabels(row) && row.ddt !== null).length : null,
    notHandedOver: known ? open.filter(waitsForHandOver).length : null,
    inTransit,
  }
}

/** A carrier's cut-off card (design sh-cutoff): who carries, what is ready and what is still to pack, and the cut-off today. */
export interface CutOffCard {
  /** The `?carrier=` filter: the carrier's code, or `SENDER` / `RECIPIENT` / `none`. */
  key: string
  carrier: Phrase
  shipments: number
  /** Parcels of packed shipments. */
  parcelsReady: number
  /** Shipments still to pack (DRAFT) and their garments. */
  toPack: number
  garmentsToPack: number
  /** Today's cut-off of the sites the shipments leave from (the earliest), or null when none is set or unknown. */
  cutOff: { time: string; at: string } | null
}

export const carrierKey = (row: Pick<ShipmentRow, 'transportBy' | 'carrierCode'>): string => (row.transportBy !== 'CARRIER' ? row.transportBy : (row.carrierCode ?? 'none'))

/**
 * The cut-off cards of the open shipments, a card per carrier (own van and customer pickup their own), by the earliest
 * cut-off, then by name. `cutOffs` maps a site to its HH:MM (the site's zone); `today` is that zone's date.
 */
export function cutOffCards(open: readonly ShipmentRow[], cutOffs: ReadonlyMap<string, string>, today: string, timeZone = pageTimeZone()): CutOffCard[] {
  const cards = new Map<string, CutOffCard>()
  for (const row of open) {
    if (row.status !== 'DRAFT' && row.status !== 'PACKED') continue
    const key = carrierKey(row)
    const card = cards.get(key) ?? { key, carrier: carrierWords(row), shipments: 0, parcelsReady: 0, toPack: 0, garmentsToPack: 0, cutOff: null }
    card.shipments += 1
    if (row.status === 'PACKED') card.parcelsReady += row.parcels
    else {
      card.toPack += 1
      card.garmentsToPack += row.garments
    }
    const time = cutOffs.get(row.siteId)
    if (time) {
      const at = zonedInstant(today, time, timeZone)
      if (at && (!card.cutOff || at < card.cutOff.at)) card.cutOff = { time, at }
    }
    cards.set(key, card)
  }
  return [...cards.values()].sort((a, b) => (a.cutOff?.at ?? '9').localeCompare(b.cutOff?.at ?? '9') || a.key.localeCompare(b.key))
}

/** The cut-off of each site the person reaches (its HH:MM), from the shipping settings. */
export function cutOffsBySite(sites: readonly SiteSettings[] | null): Map<string, string> {
  const map = new Map<string, string>()
  for (const entry of sites ?? []) if (entry.settings?.cutOffTime) map.set(entry.site.id, entry.settings.cutOffTime)
  return map
}

/**
 * The instant (ISO, UTC) of a wall-clock time on a day in a zone (`2026-10-29`, `17:00`, Europe/Rome → 16:00Z); null for
 * a day or a time that is not one.
 */
export function zonedInstant(day: string, time: string, timeZone = pageTimeZone()): string | null {
  return momentAt(day, time, timeZone)?.toISOString() ?? null
}

/** Today in a zone (YYYY-MM-DD). */
export function zonedToday(now: Date = new Date(), timeZone = SERVER_DAY_ZONE): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

// ---- what packing still needs, in this screen's words (the same rules as factory-domain shipping packingProblems) -----------

/**
 * owr-b-68 (BLOCKS D26, "Pack without weights"): our van or the customer collecting may be packed with parcels not weighed, with a
 * reason (the override kit), by who plans shipments (shipping.manage); a carrier shipment keeps the weights (its label needs them).
 */
export const weightsWaivable = (shipment: Pick<Shipment, 'transportBy'>, can: Pick<ShippingAbilities, 'manage'>): boolean =>
  can.manage && (shipment.transportBy === 'SENDER' || shipment.transportBy === 'RECIPIENT')

/**
 * Each thing a DRAFT still needs before it is packed, from its own lines and parcels (the API's sentences are English).
 * `weightsWaived` (owr-b-68, D26): the parcels not weighed are not a need (the API asks for the reason).
 */
export function packingNeeds(shipment: Pick<Shipment, 'lines' | 'parcels'>, options: { readonly weightsWaived?: boolean } = {}): Phrase[] {
  const needs: Phrase[] = []
  if (shipment.lines.length === 0) needs.push(phrase('packing.lines'))
  const unplaced = shipment.lines.filter((line) => line.parcelId === null).reduce((sum, line) => sum + line.quantity, 0)
  if (unplaced > 0) needs.push(phrase('packing.unplaced', { count: unplaced }))
  if (shipment.parcels.length === 0) needs.push(phrase('packing.parcel'))
  const sorted = [...shipment.parcels].sort((a, b) => a.seq - b.seq)
  const unweighed = sorted.filter((parcel) => parcel.grossWeightKg === null).map((parcel) => parcel.seq)
  if (unweighed.length > 0 && !options.weightsWaived) needs.push(phrase('packing.unweighed', { count: unweighed.length, parcels: unweighed.join(', ') }))
  const filled = new Set(shipment.lines.map((line) => line.parcelId))
  const empty = sorted.filter((parcel) => !filled.has(parcel.id)).map((parcel) => parcel.seq)
  if (empty.length > 0) needs.push(phrase('packing.empty', { count: empty.length, parcels: empty.join(', ') }))
  const serials = shipment.lines.filter((line) => line.serialTracked && line.serials.length < line.quantity).reduce((sum, line) => sum + line.quantity - line.serials.length, 0)
  if (serials > 0) needs.push(phrase('packing.serials', { count: serials }))
  return needs
}

// ---- a shipment's next step (design: Issue DDT → Buy label → Mark handed over) ----------------------------------------------------

export type StepKind = 'pack' | 'issueDdt' | 'handOver'

export interface NextStep {
  kind: StepKind | null
  /** Why it waits (a message key), or null when it can run. */
  held: Phrase | null
}

export interface RecordFacts {
  shipment: Shipment
  /** The live DDT, when one is issued (none: not issued, or annulled and not replaced). */
  ddt: Pick<Ddt, 'id' | 'number' | 'status'> | null
  labels: (Pick<Labels, 'toLabel' | 'parcels'> & Partial<Pick<Labels, 'byHand'>>) | null
  documents: Pick<Documents, 'blockers'> | null
}

const labelsMissing = (facts: RecordFacts): boolean =>
  facts.shipment.transportBy === 'CARRIER' && (facts.labels ? facts.labels.toLabel > 0 : facts.shipment.parcels.some((parcel) => parcel.trackingNumber === null))

/** How many labels of the courier can still be bought for a packed shipment. */
export const labelsToBuy = (facts: RecordFacts): number => (facts.shipment.status === 'PACKED' && labelsMissing(facts) ? (facts.labels?.toLabel ?? facts.shipment.parcels.filter((parcel) => parcel.trackingNumber === null).length) : 0)

export function nextStep(facts: RecordFacts, can: ShippingAbilities): NextStep {
  const { shipment } = facts
  if (shipment.status === 'DRAFT') {
    if (!can.pack) return { kind: 'pack', held: phrase('held.noPack') }
    const needs = packingNeeds(shipment, { weightsWaived: weightsWaivable(shipment, can) })
    if (needs.length > 0) return { kind: 'pack', held: phrase('held.packing', { count: needs.length }) }
    return { kind: 'pack', held: null }
  }
  if (shipment.status !== 'PACKED') return { kind: null, held: null }
  if (shipment.ddtRequired && !facts.ddt) return { kind: 'issueDdt', held: can.issueDdt ? null : phrase('held.noIssue') }
  // The courier's own label may still be bought (labelsToBuy: behind the dots, and on its tab); a number is typed later too. It leaves without.
  if (!can.manage) return { kind: 'handOver', held: phrase('held.noManage') }
  // The papers not on file do not hold the press: its window (../leaving) asks as the list does. The server says there what is the law on this
  // way, what may leave with a tick and a reason, and who may say so.
  return { kind: 'handOver', held: null }
}

// ---- "Ready to ship" (design sh-ready: every check the law and the customer need, each with its fix) ---------------------------

export type CheckState = 'ok' | 'open' | 'warn' | 'notNeeded'

export interface ReadyCheck {
  code: 'released' | 'documents' | 'packed' | 'ddt' | 'labels'
  state: CheckState
  words: Phrase
  /** The tab that fixes it. */
  tab: RecordTab
}

export function readyChecks(facts: RecordFacts & { documents: Documents | null }): ReadyCheck[] {
  const { shipment, documents } = facts
  const garments = shipment.lines.reduce((sum, line) => sum + line.quantity, 0)
  const released = Math.min(garments, shipment.releasedGarments ?? garments)
  const left = hasLeft(shipment.status)
  const checks: ReadyCheck[] = [
    // Garments may go on a shipment before their release (with a reason), and a release may be taken back: the count is the server's.
    garments === 0
      ? { code: 'released', state: 'open', words: phrase('ready.released.none'), tab: 'lines' }
      : released < garments
        ? { code: 'released', state: 'open', words: phrase('ready.released.some', { released, count: garments }), tab: 'lines' }
        : { code: 'released', state: 'ok', words: phrase('ready.released.ok', { count: garments }), tab: 'lines' },
  ]
  if (documents === null) checks.push({ code: 'documents', state: 'open', words: phrase('ready.documents.unknown'), tab: 'documents' })
  else if (documents.blockers.length > 0) checks.push({ code: 'documents', state: 'open', words: phrase('ready.documents.missing', { count: stylesHeld(documents) }), tab: 'documents' })
  else if (documents.warnings.length > 0) checks.push({ code: 'documents', state: 'warn', words: phrase('ready.documents.fallback', { count: documents.warnings.length }), tab: 'documents' })
  else checks.push({ code: 'documents', state: 'ok', words: phrase('ready.documents.ok'), tab: 'documents' })
  const packed = shipment.status !== 'DRAFT' && shipment.status !== 'CANCELLED'
  const needs = packed ? 0 : packingNeeds(shipment).length
  if (packed) checks.push({ code: 'packed', state: 'ok', words: phrase('ready.packed.ok', { count: shipment.parcels.length }), tab: 'lines' })
  else checks.push({ code: 'packed', state: needs > 0 ? 'open' : 'warn', words: needs > 0 ? phrase('ready.packed.open', { count: needs }) : phrase('ready.packed.ready'), tab: 'lines' })
  if (!shipment.ddtRequired) checks.push({ code: 'ddt', state: 'notNeeded', words: phrase('ready.ddt.notNeeded'), tab: 'documents' })
  else checks.push({ code: 'ddt', state: facts.ddt ? 'ok' : 'open', words: facts.ddt ? phrase('ready.ddt.ok', { number: facts.ddt.number }) : phrase('ready.ddt.open'), tab: 'documents' })
  if (shipment.transportBy !== 'CARRIER') checks.push({ code: 'labels', state: 'notNeeded', words: phrase(`ready.labels.${shipment.transportBy}`), tab: 'carrier' })
  // owr-gh-s2-typed-tracking (glitch hunt C5): a carrier booked by hand (its tracking number typed) needs no label.
  else if (facts.labels?.byHand) checks.push({ code: 'labels', state: 'notNeeded', words: phrase('ready.labels.BY_HAND'), tab: 'carrier' })
  else if (left || !labelsMissing(facts)) checks.push({ code: 'labels', state: shipment.parcels.length > 0 ? 'ok' : 'open', words: phrase('ready.labels.ok', { count: shipment.parcels.length }), tab: 'carrier' })
  // Nothing waits for it: it leaves without, and the courier's number is typed or scanned when it is known.
  else checks.push({ code: 'labels', state: 'warn', words: phrase('ready.labels.open', { count: facts.labels?.toLabel ?? shipment.parcels.filter((parcel) => parcel.trackingNumber === null).length }), tab: 'carrier' })
  return checks
}

export const openChecks = (checks: readonly ReadyCheck[]): number => checks.filter((check) => check.state === 'open').length

// ---- the record's tabs ---------------------------------------------------------------------------------------------------------

/**
 * B-W2a-71 adds Export (the intra-EU transport evidence, LOG-090) and Invoice (the freight charged, LOG-105). B-TH-264 (the rule of
 * picture 38; 08-tabs O-WH-SHP): tabs 7 → 5 — Lines & cartons, Documents (the DDT work stays), Carrier & tracking (Carrier & label
 * and Tracking & delivery in one, every action of both: `carrier`), Export, Invoice. Activity went: the shipment's thread is docked
 * beside every tab, its tools in the thread's "⋯" (R-ACT).
 */
export const RECORD_TABS = ['lines', 'documents', 'carrier', 'export', 'invoice'] as const
export type RecordTab = (typeof RECORD_TABS)[number]

/** Every old `?tab=` keeps working (R-8): Tracking & delivery lands on Carrier & tracking; Activity on Lines & cartons, the thread open. */
export const MERGED_TABS: Readonly<Record<string, RecordTab>> = { tracking: 'carrier', activity: 'lines' }

export function tabOf(value: string | null | undefined): RecordTab {
  const asked = value ?? ''
  return (RECORD_TABS as readonly string[]).includes(asked) ? (asked as RecordTab) : (MERGED_TABS[asked] ?? 'lines')
}

/** A tab whose body is a wide grid (the lines and cartons): the docked thread takes one third under 1600 px (PL1, R-18). */
export const isWideTab = (tab: RecordTab): boolean => tab === 'lines'

// ---- the DDT ----------------------------------------------------------------------------------------------------------------------

/** The DDT form as typed (the server fills everything else from the shipment, its order, its parcels and the company). */
export interface DdtForm {
  reason: DdtRequest['reason']
  reasonText: string
  carrierName: string
  appearance: string
  netWeightKg: string
  freight: '' | 'FREE' | 'FORWARD'
  remarks: string
  /** The goods leave now (own van, the customer collects): issue and hand over in one. */
  ship: boolean
}

export function ddtFormFor(shipment: Pick<Shipment, 'transportBy' | 'carrierName'>, preview: DdtPreview | null): DdtForm {
  return {
    reason: 'SALE',
    reasonText: '',
    carrierName: shipment.transportBy === 'CARRIER' ? (preview?.draft.carrier?.name ?? shipment.carrierName ?? '') : '',
    appearance: preview?.draft.appearance ?? '',
    netWeightKg: '',
    freight: '',
    remarks: '',
    ship: false,
  }
}

const blank = (value: string): string | null => (value.trim() === '' ? null : value.trim())

/** The request the preview and the issue send: only what the person typed (blank = the server's default). */
export function ddtRequestOf(form: DdtForm, transportBy: TransportBy, version?: number): DdtRequest {
  return {
    ...(version ? { version } : {}),
    reason: form.reason,
    ...(form.reason === 'OTHER' ? { reasonText: blank(form.reasonText) } : {}),
    ...(transportBy === 'CARRIER' && blank(form.carrierName) ? { carrier: { name: form.carrierName.trim() } } : {}),
    ...(blank(form.appearance) ? { appearance: form.appearance.trim() } : {}),
    ...(blank(form.netWeightKg) ? { netWeightKg: form.netWeightKg.trim().replace(',', '.') } : {}),
    ...(form.freight ? { freight: form.freight } : {}),
    ...(blank(form.remarks) ? { remarks: form.remarks.trim() } : {}),
    ...(form.ship && transportBy !== 'CARRIER' ? { ship: true } : {}),
  }
}

/** The preview's problems grouped: the shipment's state, the company's legal data, the fields the office types. */
export function ddtProblemGroups(preview: DdtPreview | null): { state: string[]; company: string[]; fields: { path: string; message: string }[] } {
  const groups = { state: [] as string[], company: [] as string[], fields: [] as { path: string; message: string }[] }
  for (const problem of preview?.problems ?? []) {
    if (problem.path.startsWith('company/')) groups.company.push(problem.message)
    else if (problem.path.startsWith('body/')) groups.fields.push(problem)
    else groups.state.push(problem.message)
  }
  return groups
}

/** The typed phrase that annuls a DDT: its number (a fiscal document: the person types what they annul). */
export const annulPhrase = (ddt: Pick<Ddt, 'number'>): string => ddt.number

// ---- the documents' words ----------------------------------------------------------------------------------------------------------

export const DOCUMENT_STATE_TONE: Record<string, Tone> = { ATTACHED: 'success', ON_FILE: 'info', MISSING: 'danger', NOT_REQUIRED: 'neutral' }
export const LINK_STATE_TONE: Record<string, Tone> = { LIVE: 'success', REVOKED: 'neutral', USED_UP: 'info', EXPIRED: 'warning' }

/** A language code in the person's language ("it" → "Italiano" / "Italian"); the code itself when unknown. */
export function languageName(code: string | null, locale: string): string {
  if (!code) return '—'
  try {
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(code)
    return name ? name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) : code
  } catch {
    return code
  }
}

// ---- problems in words -----------------------------------------------------------------------------------------------------------

export function readProblem(error: unknown): string {
  if (!isApiError(error)) return 'problem.read.internal'
  if (['signed_out', 'forbidden', 'not_found', 'unavailable', 'rate_limited'].includes(error.kind)) return `problem.read.${error.kind}`
  return 'problem.read.internal'
}

export interface WriteProblem extends Phrase {
  /** The record changed meanwhile: read it again. */
  reload: boolean
  /** The API's own sentence, shown under ours for a refusal the screen has no words of its own for. */
  detail?: string | null
}

/** A refused write as words (the API's sentence is kept as the detail of a state refusal: it names the parcel, the serial…). */
export function writeProblem(error: unknown, locale: string = 'en'): WriteProblem {
  if (!isApiError(error)) return { key: 'problem.write.internal', reload: false }
  const first = error.issues[0]
  /** The server's sentence in the reader's language, where it has one (a stop of Compliance). */
  const words = error.issues.find((issue) => issue.words)?.words
  const own = words ? (locale === 'it' ? words.it : words.en) : null
  if (error.kind === 'conflict') {
    const moved = error.issues.some((issue) => issuePath(issue).split(/[./]/).includes('version'))
    if (moved) return { key: 'problem.write.moved', reload: true }
    // F-OS-203 (B-OS-017, L13): no DDT is issued while the shipment travels without one.
    if (error.issues.some((issue) => issuePath(issue) === 'refusal/DDT_NOT_NEEDED')) return { key: 'problem.write.ddtNotNeeded', reload: true }
    // Over the credit limit: in the reader's own words.
    const credit = error.issues.map(issuePath).find((path) => path === 'credit' || path === 'credit/ASKED')
    if (credit) return { key: credit === 'credit' ? 'problem.write.credit' : 'problem.write.creditAsked', reload: false }
    return { key: 'problem.write.state', reload: true, detail: own ?? (error.message || first?.message || null) }
  }
  if (error.kind === 'invalid') {
    // Fields the screen has its own words for (the label buy's service, the sender's or recipient's address).
    const paths = error.issues.map(issuePath)
    if (paths.includes('shipment/serviceCode')) return { key: 'problem.write.noService', reload: false }
    if (paths.some((path) => path.startsWith('shipment/shipTo') || path.startsWith('recipient/'))) return { key: 'problem.write.address', reload: false, detail: first?.message ?? null }
    return { key: 'problem.write.invalid', reload: false, detail: first?.message ?? error.message ?? null }
  }
  if (['signed_out', 'forbidden', 'not_found', 'rate_limited', 'unavailable'].includes(error.kind)) return { key: `problem.write.${error.kind}`, reload: error.kind === 'not_found' }
  return { key: 'problem.write.internal', reload: false }
}

// ---- live --------------------------------------------------------------------------------------------------------------------------

const LIVE_PREFIXES = ['shipment.', 'ddt.', 'shipping.', 'print.job_', 'quality.release'] as const

function idsOf(fields: Readonly<Record<string, unknown>>): string[] {
  return Object.values(fields).flatMap((value) => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []))
}

/** Whether a live event concerns the shipments (the list), or this shipment (the record: one that names it or its records). */
export function liveTouches(change: { type: string; fields: Readonly<Record<string, unknown>> }, known?: ReadonlySet<string>): boolean {
  if (!LIVE_PREFIXES.some((prefix) => change.type.startsWith(prefix))) return false
  if (!known) return change.type.startsWith('shipment.') || change.type.startsWith('ddt.') || change.type.startsWith('quality.release')
  return idsOf(change.fields).some((id) => known.has(id))
}

/** The ids a live event may name for this shipment: itself, its parcels, its lines, its DDTs, the print jobs it queued. */
export function knownIds(shipment: Shipment, extra: readonly string[] = []): Set<string> {
  return new Set([shipment.id, ...shipment.parcels.map((parcel) => parcel.id), ...shipment.lines.map((line) => line.id), ...extra])
}

// ---- CSV of the selected rows (Export N) ------------------------------------------------------------------------------------------

const cell = (value: string | number | null): string => {
  const text = value === null ? '' : String(value)
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** The selected rows as CSV; B-W2a-71: with the price grain, the freight charged (a decimal in the order's currency) last. */
export function shipmentsCsv(rows: readonly ShipmentRow[], words: { header: (column: string) => string; status: (status: ShipmentStatus) => string; carrier: (row: ShipmentRow) => string }, options: { price?: boolean } = {}): string {
  const columns = ['number', 'status', 'customer', 'order', 'shipTo', 'carrier', 'parcels', 'weight', 'ddt', 'tracking', 'shipped', ...(options.price ? (['freight', 'currency'] as const) : [])]
  const lines = [columns.map((column) => cell(words.header(column))).join(',')]
  for (const row of rows) {
    const freight = options.price ? [row.freightCharge === undefined || row.freightCharge === null ? null : (row.freightCharge / 100).toFixed(2), row.currency] : []
    lines.push(
      [row.number, words.status(row.status), row.partyName, /* F-OP-130 (N6): every order */ orderNumbers(rowOrders(row)), placeOf(row.shipTo), words.carrier(row), row.parcels, row.grossWeightKg, row.ddt?.number ?? null, row.trackingNumbers.join(' '), row.shippedAt, ...freight]
        .map((value) => cell(value as string | number | null))
        .join(','),
    )
  }
  return `${lines.join('\n')}\n`
}

// ---- New shipment (sh-new): what each cell can still ship ---------------------------------------------------------------------------

export interface QuantityProblem {
  cellId: string
  key: string
  params: Record<string, string | number>
}

/**
 * owr-b-68 (BLOCKS D22, D45): what a cell can take — released and on no shipment, plus the batch style's garments not released yet
 * that the ready read listed for a person with shipping.unreleased.override (`beforeRelease`; they ship with a reason).
 */
export const newShipmentCap = (cell: { readonly shippable: number; readonly beforeRelease?: number | undefined }): number => cell.shippable + Math.max(0, cell.beforeRelease ?? 0)

/** Each typed quantity from 0 to what the cell can still ship (released − reversed − on other shipments; owr-b-68: + before release). */
export function newShipmentProblems(cells: readonly { workOrderSizeId: string; shippable: number; beforeRelease?: number | undefined }[], quantities: Readonly<Record<string, number>>): QuantityProblem[] {
  const problems: QuantityProblem[] = []
  for (const cell of cells) {
    const asked = quantities[cell.workOrderSizeId] ?? 0
    const cap = newShipmentCap(cell)
    if (!Number.isInteger(asked) || asked < 0 || asked > cap) problems.push({ cellId: cell.workOrderSizeId, key: 'new.problem.range', params: { max: cap } })
  }
  return problems
}

export const newShipmentLines = (cells: readonly { workOrderSizeId: string }[], quantities: Readonly<Record<string, number>>): { workOrderSizeId: string; quantity: number }[] =>
  cells.flatMap((cell) => ((quantities[cell.workOrderSizeId] ?? 0) > 0 ? [{ workOrderSizeId: cell.workOrderSizeId, quantity: quantities[cell.workOrderSizeId]! }] : []))

// ---- F-OP-132 (order page N6, R-5; lines-derived): a shipment's several orders ---------------------------------------------------

/**
 * The orders a shipment carries (its lines' orders), the first (the one it was made for) first; an answer without the list:
 * the first order alone. Always the shipment's own customer's (the API's line FK carries the party).
 */
/**
 * owr-s3-26 (look R-63; design plan § 5p point 2 "Back goes where you came from", prototype ui.js:306 backWord): the shipment band's
 * Back goes to the page before this one (the tab's own history, lib/record-frame back.ts) and SAYS it — an order this shipment carries
 * by its number ("‹ SEED-SO-0002"), Ready to ship, Orders, a customer …; the shipments list, or nothing before (a link from outside):
 * "‹ Shipments", as before. Pure.
 */
export type ShipmentBackWord = { readonly kind: 'list' } | { readonly kind: 'order'; readonly number: string } | { readonly kind: 'place'; readonly place: BackPlace }
export function shipmentBackOf(place: BackPlace | null, listHref: string, orders: readonly Pick<ShipmentOrder, 'id' | 'number'>[]): { readonly href: string; readonly word: ShipmentBackWord } {
  if (!place) return { href: listHref, word: { kind: 'list' } }
  const path = (place.href.split('?')[0] ?? '').replace(/\/+$/, '')
  if (path === listHref.replace(/\/+$/, '')) return { href: place.href, word: { kind: 'list' } }
  if (place.kind === 'order') {
    const id = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1))
    const order = orders.find((row) => row.id === id)
    if (order) return { href: place.href, word: { kind: 'order', number: order.number } }
  }
  return { href: place.href, word: { kind: 'place', place } }
}

export function shipmentOrders(shipment: Pick<Shipment, 'salesOrderId' | 'salesOrder' | 'salesOrders'>): ShipmentOrder[] {
  const listed = shipment.salesOrders ?? []
  if (listed.length > 0) return listed.map((order) => ({ id: order.id, number: order.number, customerRef: order.customerRef }))
  return [{ id: shipment.salesOrderId, number: shipment.salesOrder.number, customerRef: shipment.salesOrder.customerRef }]
}

/** The same for a row (the list, the queue, the search): the first order alone when the answer has no list. */
export function rowOrders(row: { readonly salesOrderId: string; readonly salesOrderNumber: string; readonly customerRef?: string | null; readonly salesOrders?: readonly ShipmentOrder[] | undefined }): ShipmentOrder[] {
  return row.salesOrders && row.salesOrders.length > 0 ? [...row.salesOrders] : [{ id: row.salesOrderId, number: row.salesOrderNumber, customerRef: row.customerRef ?? null }]
}

/** "SO-0150, SO-0151" (a CSV cell, a list cell's text). */
export const orderNumbers = (orders: readonly Pick<ShipmentOrder, 'number'>[]): string => orders.map((order) => order.number).join(', ')

/** "SO-0150 · Customer PO 4471": an order's number and its PO in the catalogue's PO words (`po`), as the pack's Order field said it. */
export const orderWords = (order: Pick<ShipmentOrder, 'number' | 'customerRef'>, po: (ref: string) => string): string => `${order.number}${order.customerRef ? ` · ${po(order.customerRef)}` : ''}`

/**
 * Each shipment line's order: the API's line names its order LINE (salesOrderLineId); each carried order's backorder read
 * (GET …/orders/:id/backorder?shipmentId=) lists every garment line of that order, so it says whose line it is.
 */
export function lineOrderIds(backorders: readonly Pick<Backorder, 'order' | 'lines'>[]): Map<string, string> {
  return new Map(backorders.flatMap((entry) => entry.lines.map((line) => [line.lineId, entry.order.salesOrderId] as const)))
}

/** The lines of one order of a shipment (null order: lines whose order is not read yet). */
export interface LineGroup {
  readonly order: ShipmentOrder | null
  readonly lines: ShipmentLine[]
}

/**
 * The lines grouped by order and PO, in the shipment's orders' order (the first first), an order without a line left out;
 * lines whose order is not read yet last (order null). One order: one group with every line (nothing to read).
 */
export function lineGroups(shipment: Pick<Shipment, 'salesOrderId' | 'salesOrder' | 'salesOrders' | 'lines'>, backorders: readonly Pick<Backorder, 'order' | 'lines'>[] | null): LineGroup[] {
  const orders = shipmentOrders(shipment)
  if (orders.length === 1) return [{ order: orders[0]!, lines: [...shipment.lines] }]
  const read = lineOrderIds(backorders ?? [])
  // F-OP-121 (lead addition): the office's read names each line's order; the backorder read stays the fallback.
  const orderOf = (line: ShipmentLine): string | undefined => line.salesOrderId ?? read.get(line.salesOrderLineId)
  const groups: LineGroup[] = orders.map((order) => ({ order, lines: shipment.lines.filter((line) => orderOf(line) === order.id) }))
  const unknown = shipment.lines.filter((line) => !orders.some((order) => order.id === orderOf(line)))
  return [...groups.filter((group) => group.lines.length > 0), ...(unknown.length > 0 ? [{ order: null, lines: unknown }] : [])]
}

/** "Take its garments off" shows on a DRAFT for an order other than the first (the shipment was made for that one: it stays). */
export const offersTakeOff = (shipment: Pick<Shipment, 'salesOrderId' | 'status'>, group: LineGroup): boolean => shipment.status === 'DRAFT' && group.order !== null && group.order.id !== shipment.salesOrderId

/** …held while one of its lines holds serials (as a line's own Remove). */
export const takeOffHeld = (group: LineGroup): Phrase | null => (group.lines.some((line) => line.serials.length > 0) ? { key: 'lines.removeHeld' } : null)

// ---- F-OP-130 (order page N6, R-5): may an order join this DRAFT -------------------------------------------------------------------

/**
 * Why an order may not join (null: it may), for its held row: its reason — another address, another site, another currency, a
 * hold on the customer … — by its code in the screen's own words (`shipOrders.why.*`, F-OP-121 lead addition: the API's English
 * sentence is never on screen); an answer without a code: "Cannot join". B-OP-047: several orders in one shipment are on (the
 * MULTI_ORDER_OFF hold and its words are gone).
 */
export function joinHeld(verdict: JoinVerdict): (Phrase & { detail: string | null }) | null {
  if (verdict.allowed) return null
  // F-OP-121 (lead addition): the reason's code in the screen's own words (it + en), never the API's English sentence.
  if (verdict.code && (JOIN_PROBLEM_CODES as readonly string[]).includes(verdict.code)) return { key: `shipOrders.why.${verdict.code}`, detail: null }
  return { key: 'shipOrders.cannotJoin', detail: null }
}

// ── F-OP-121 (order page plan N6): New shipment — the orders it would carry, and the customer's others beside it ─────────────────

/** The orders the shipment would carry: the chosen one, then the other orders added (ship together), as read. */
export function ordersOfNew(model: Pick<NewShipmentModel, 'orders' | 'salesOrderId' | 'others'>): ReadyOrder[] {
  const ids = [model.salesOrderId, ...(model.others ?? [])].filter((id): id is string => !!id)
  return ids.flatMap((id) => (model.orders ?? []).filter((order) => order.salesOrderId === id))
}

/**
 * The garments that do not go with the rest of a shipment, with why: one shipment leaves one site, and goes to the order's address. The
 * site is the one of the shipment that is there already (`siteId`), else of the first garments that can leave. Those of another site, and those of a line with an address of its own, are not
 * taken by themselves: a person who wants them types their number.
 */
export function apartOf(cells: readonly Pick<ReadyCell, 'workOrderSizeId' | 'siteId' | 'shippable' | 'lineShipTo'>[], siteId?: string | undefined): ReadonlyMap<string, 'SITE' | 'ADDRESS'> {
  const leaves = siteId ?? (cells.find((cell) => cell.shippable > 0 && !cell.lineShipTo) ?? cells.find((cell) => cell.shippable > 0))?.siteId
  const why = (cell: (typeof cells)[number]): 'SITE' | 'ADDRESS' | null => (leaves !== undefined && cell.siteId !== leaves ? 'SITE' : cell.lineShipTo ? 'ADDRESS' : null)
  return new Map(
    cells.flatMap((cell): [string, 'SITE' | 'ADDRESS'][] => {
      const said = why(cell)
      return said === null ? [] : [[cell.workOrderSizeId, said]]
    }),
  )
}
/** What a shipment takes by itself: everything that is released and goes with the rest. */
export function takenByItself(cells: readonly Pick<ReadyCell, 'workOrderSizeId' | 'siteId' | 'shippable' | 'lineShipTo'>[], siteId?: string | undefined): Record<string, number> {
  const apart = apartOf(cells, siteId)
  return Object.fromEntries(cells.map((cell) => [cell.workOrderSizeId, apart.has(cell.workOrderSizeId) ? 0 : cell.shippable]))
}

/** The other orders of the customer offered beside this one (ship together), each with why it is held (null: it may join). */
export function togetherRows(model: Pick<NewShipmentModel, 'orders' | 'salesOrderId' | 'together'>): { order: ReadyOrder; held: ReturnType<typeof joinHeld> }[] {
  if (!model.together) return []
  return (model.orders ?? []).filter((order) => order.salesOrderId !== model.salesOrderId).map((order) => ({ order, held: order.shipsWith ? joinHeld(order.shipsWith) : { key: 'shipOrders.cannotJoin', detail: null } }))
}

// ── end F-OP-121 ──

// ── F-CW-301 (customer Work tab plan §4; 13-backend §5, §8; 10-design §6 W1): "Ship N together…" from a selection of orders ─────────
// The SAME window as the order page's Create shipment… (together): the hook is opened with the ticked orders (`asked`); these pure
// rules say which order the shipment is made for, which ticked orders join it at once, and why a ticked order is not on it.

/** One shipment carries at most this many orders (the API's own limit on the orders of a new shipment). */
export const SHIP_TOGETHER_MAX = 20
/** The read gives 100 orders a page: a ticked order may sit on a later one. At most this many pages are followed. */
export const READY_PAGES_MAX = 3

const shippableOf = (order: Pick<ReadyOrder, 'cells'>): number => order.cells.reduce((sum, cell) => sum + cell.shippable, 0)

/**
 * The ticked order the shipment is made for: the first (in the ticked order, the asked one first) that the read holds with garments
 * ready. Null: none has anything ready. The first order decides every other verdict — the API judges the others against ITS site —
 * so when it is not the asked one the read is asked again with it (never trust verdicts read for an order that is not in the answer).
 */
export function firstReadyOf(asked: readonly string[], orders: readonly ReadyOrder[]): string | null {
  return asked.find((id) => orders.some((order) => order.salesOrderId === id && shippableOf(order) > 0)) ?? null
}

/** The ticked orders the pages read so far do not hold (they may sit on a later page, or have nothing ready). */
export const askedMissing = (asked: readonly string[], orders: readonly ReadyOrder[]): string[] => asked.filter((id) => !orders.some((order) => order.salesOrderId === id))

/** The other ticked orders that join the first at once: read, with garments ready, their verdict allows — the cap counts the first. */
export function othersOfAsked(asked: readonly string[], first: string, orders: readonly ReadyOrder[]): string[] {
  return asked
    .filter((id) => id !== first)
    .filter((id) => {
      const order = orders.find((entry) => entry.salesOrderId === id)
      return !!order && shippableOf(order) > 0 && !!order.shipsWith && joinHeld(order.shipsWith) === null
    })
    .slice(0, SHIP_TOGETHER_MAX - 1)
}

/**
 * Why a ticked order is not on the shipment: nothing of it is released to ship (the read does not hold it, or nothing of it can
 * still ship), its verdict (another delivery address, another site … in the screen's words), the cap of orders, or the person took
 * it off here.
 */
export type AskedWhy = { readonly kind: 'nothing' } | { readonly kind: 'held'; readonly held: NonNullable<ReturnType<typeof joinHeld>> } | { readonly kind: 'cap' } | { readonly kind: 'off' }

export interface AskedLine {
  readonly id: string
  /** On the shipment as the window stands now. */
  readonly on: boolean
  readonly why: AskedWhy | null
}

/** Each ticked order as the window stands: on the shipment, or not with why ("Runs on 4 · Not on 2: why is beside each"). */
export function askedLines(model: Pick<NewShipmentModel, 'orders' | 'salesOrderId' | 'others' | 'asked'>): AskedLine[] {
  const orders = model.orders ?? []
  const first = model.salesOrderId && orders.some((order) => order.salesOrderId === model.salesOrderId && shippableOf(order) > 0) ? model.salesOrderId : null
  const on = new Set(first ? [first, ...(model.others ?? [])] : [])
  return (model.asked ?? []).map((id) => {
    if (on.has(id)) return { id, on: true, why: null }
    const order = orders.find((entry) => entry.salesOrderId === id)
    if (!order || shippableOf(order) <= 0 || !first) return { id, on: false, why: { kind: 'nothing' } }
    const held = order.shipsWith ? joinHeld(order.shipsWith) : { key: 'shipOrders.cannotJoin', detail: null }
    if (held) return { id, on: false, why: { kind: 'held', held } }
    return { id, on: false, why: on.size >= SHIP_TOGETHER_MAX ? { kind: 'cap' } : { kind: 'off' } }
  })
}
// ── end F-CW-301 ──

/** How many styles a missing paper of the law holds: one style that misses two papers is one. */
export const stylesHeld = (documents: Pick<Documents, 'documents' | 'blockers'>): number =>
  new Set(documents.documents.flatMap((entry) => (entry.style && entry.state === 'MISSING' ? [entry.style.id] : []))).size || documents.blockers.length

import { PACKAGE_REFUSALS, REFUSAL_WORDS, type PackageRefusal } from '@nexus/factory-domain/shipping-packages/words'
import type { PackageStage, WhenNotReady } from '@nexus/factory-domain/shipping-packages/rules'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { Locale } from '../../../lib/i18n/locales'
import type { BookCustomer } from '../book/api'
import type { DeliveryAddress } from '../account/api'
import type { Address, AskBody, Courier, Pack, PackLine, PackageOrder, Piece, PieceRow, PiecesRead, Place, Sent, Share, WarehouseRow, WarehouseShare } from './api'
import { sized } from '../../../lib/size'

/**
 * The rules of the customer's Packages page, without a page: which tab and which ask an address names, what is ticked, where it goes, what
 * is sent, and what each row and each state offers. Words are keys of `portal-packages`.
 */

export const NS = 'portal-packages'
export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

export const TABS = ['ready', 'mine', 'arrived'] as const
export type Tab = (typeof TABS)[number]

/** What the page's address says. `change`: a package that is changed; `again`: one that is sent once more; `order`: one order's pieces. */
export interface PageAddress {
  readonly tab: Tab
  readonly order: string | null
  readonly change: string | null
  readonly again: string | null
}
export function addressOf(params: { get(name: string): string | null } | null): PageAddress {
  const tab = params?.get('tab')
  const [order, change, again] = [params?.get('order') ?? null, params?.get('change') ?? null, params?.get('again') ?? null]
  // An ask is made on the first tab, whatever else the address says.
  if (order || change || again) return { tab: 'ready', order, change, again: change ? null : again }
  return { tab: (TABS as readonly string[]).includes(tab ?? '') ? (tab as Tab) : 'ready', order: null, change: null, again: null }
}
export function hrefOf(prefix: string, to: Partial<PageAddress> = {}): string {
  const query = new URLSearchParams()
  if (to.change) query.set('change', to.change)
  else if (to.again) query.set('again', to.again)
  else if (to.order) query.set('order', to.order)
  else if (to.tab && to.tab !== 'ready') query.set('tab', to.tab)
  const text = query.toString()
  return `${prefix}/packages${text ? `?${text}` : ''}`
}
export const packageHref = (prefix: string, packageId: string): string => `${prefix}/packages/${encodeURIComponent(packageId)}`
export const orderHref = (prefix: string, orderId: string): string => `${prefix}/orders/${encodeURIComponent(orderId)}`

/** Whether this person has the page: a customer who reads its orders, where the company switched packages on. */
/** The factory opened packages for this company. While it did not, nobody of the customer can change that. */
export const packagesOpen = (frame: { readonly me: { readonly packages?: boolean | undefined } }): boolean => frame.me.packages === true
export const readsPackages = (frame: { readonly kinds: readonly string[]; readonly me: { readonly packages?: boolean | undefined; readonly permissions: readonly string[] } }): boolean =>
  packagesOpen(frame) && frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.salesOrders.view')

// ---- names -----------------------------------------------------------------------------------------------------------------------------------

export const packName = (t: Translate, seq: number | null): string => (seq === null ? t('nameNone') : t('name', { seq }))
export const orderName = (t: Translate, order: PackageOrder): string => (order.seq === null ? (order.ref ?? t('orderNone')) : t('order', { seq: order.seq }))
/** "your orders 14, 15 and 16". */
export function ordersName(t: Translate, orders: readonly PackageOrder[]): string {
  if (orders.length === 0) return ''
  if (orders.length === 1) return orderName(t, orders[0]!)
  const names = orders.map((order) => (order.seq === null ? (order.ref ?? '—') : String(order.seq)))
  return t('orders', { list: `${names.slice(0, -1).join(', ')} ${t('and')} ${names.at(-1)!}` })
}
type NamedPiece = Pick<Piece, 'name' | 'colour' | 'size' | 'person'>
/** Made to measure: for whom, when the customer said it. */
const madeWords = (t: Translate, piece: Pick<Piece, 'person'>): string => (piece.person ? t('madeFor', { person: piece.person }) : t('made'))
/** One piece in one line, "Seed jacket · Red · 54": two pieces that differ in the colour alone, or in their person, never read the same. */
export const pieceName = (t: Translate, piece: NamedPiece): string => [piece.name, piece.colour, sized(piece.size) ?? madeWords(t, piece)].filter((part) => part !== '').join(' · ')
export const pieceUnder = (t: Translate, piece: Omit<NamedPiece, 'name'>): string => [piece.colour, piece.size ? t('size', { size: piece.size }) : madeWords(t, piece)].filter((part) => part !== '').join(' · ')

/** The sentence of a refusal this page knows, in the reader's language; null: another one. */
export function refusalSaid(error: unknown, locale: Locale): string | null {
  if (!isApiError(error)) return null
  for (const issue of error.issues) {
    const code = issuePath(issue).replace(/\./g, '/').split('refusal/')[1]
    if (code && Object.hasOwn(PACKAGE_REFUSALS, code)) return PACKAGE_REFUSALS[code as PackageRefusal][locale]
  }
  return null
}

// ---- where a customer's orders go: its own book ------------------------------------------------------------------------------------------------

/** A place the customer may pick, with where the app has it from. */
export interface KnownPlace {
  readonly id: string
  readonly to: Address
  readonly from: 'ORDER' | 'CUSTOMER' | 'OWN' | 'LAST'
  /** ORDER: the ticked order its customer is linked to. */
  readonly order: PackageOrder | null
}

const clean = (value: string | null | undefined): string | null => (value === null || value === undefined || value.trim() === '' ? null : value.trim())

/** The address of a customer in the brand's own book: its delivery address first; none that a courier could find: null. */
export function placeOfCustomer(customer: Pick<BookCustomer, 'name' | 'addresses' | 'contacts'>): Address | null {
  const row = [...customer.addresses].sort((a, b) => Number(b.isDelivery) - Number(a.isDelivery) || a.seq - b.seq).find((entry) => clean(entry.lines) && clean(entry.city))
  if (!row) return null
  return { from: 'OWN_CUSTOMER', name: customer.name, lines: clean(row.lines)!, postcode: clean(row.postcode), city: clean(row.city)!, country: clean(row.country), phone: clean(customer.contacts.find((contact) => clean(contact.phone))?.phone) }
}
export const placeOfOwn = (row: DeliveryAddress, name: string): Address => ({ from: 'OWN_ADDRESS', name: clean(row.name) ?? name, lines: [row.line1, clean(row.line2)].filter(Boolean).join('\n'), postcode: clean(row.postalCode), city: row.city, country: clean(row.country), phone: clean(row.phone) })

/** Which customer of the brand's book each order is for. */
export function customersByOrder(customers: readonly BookCustomer[]): Map<string, BookCustomer> {
  return new Map(customers.flatMap((customer) => customer.orders.flatMap((entry) => (entry.order.recordType === 'SalesOrder' ? [[entry.order.recordId, customer] as const] : []))))
}

export const samePlace = (a: Address, b: Address): boolean => [a.name, a.lines, a.city].join('|').toLowerCase() === [b.name, b.lines, b.city].join('|').toLowerCase()

/**
 * The places the person may pick, the likeliest first: the customers its ticked orders are for, the place of last time, its own addresses
 * (the usual one first), then the rest of its customers. Each place once.
 */
export function knownPlaces(input: { readonly orders: readonly PackageOrder[]; readonly byOrder: ReadonlyMap<string, BookCustomer>; readonly customers: readonly BookCustomer[]; readonly last: Address | null; readonly own: readonly DeliveryAddress[]; readonly partyName: string }): KnownPlace[] {
  const out: KnownPlace[] = []
  const add = (place: KnownPlace) => {
    if (!out.some((known) => samePlace(known.to, place.to))) out.push(place)
  }
  for (const order of input.orders) {
    const customer = input.byOrder.get(order.id)
    const to = customer ? placeOfCustomer(customer) : null
    if (customer && to) add({ id: `order:${order.id}`, to, from: 'ORDER', order })
  }
  if (input.last) add({ id: 'last', to: input.last, from: 'LAST', order: null })
  for (const row of [...input.own].filter((entry) => entry.status === 'ACTIVE').sort((a, b) => Number(b.isDefault) - Number(a.isDefault))) add({ id: `own:${row.id}`, to: placeOfOwn(row, input.partyName), from: 'OWN', order: null })
  for (const customer of input.customers) {
    const to = customer.archivedAt === null ? placeOfCustomer(customer) : null
    if (to) add({ id: `customer:${customer.id}`, to, from: 'CUSTOMER', order: null })
  }
  return out
}
export const placesFound = (places: readonly KnownPlace[], query: string): KnownPlace[] => {
  const wanted = query.trim().toLowerCase()
  return wanted === '' ? [...places] : places.filter(({ to }) => [to.name, to.lines, to.city].some((part) => part.toLowerCase().includes(wanted)))
}
export const placeLine = (to: Address): string => [to.lines.replace(/\s*\r?\n\s*/g, ', '), [to.postcode, to.city].filter(Boolean).join(' ')].filter((part) => part !== '').join(', ')
export const placeReady = (to: Address | null): boolean => to !== null && to.name.trim() !== '' && to.lines.trim() !== '' && to.city.trim() !== ''
export const isHidden = (place: Place): place is { hidden: true } => place !== null && 'hidden' in place

// ---- the list "Ready to send" -----------------------------------------------------------------------------------------------------------------------

export const FILTERS = ['ALL', 'READY', 'WAREHOUSE', 'SOON'] as const
export type Filter = (typeof FILTERS)[number]

export const rowKey = (row: Pick<PieceRow, 'salesOrderLineId' | 'sizeKey' | 'state' | 'inPackage'>): string => `${row.salesOrderLineId}|${row.sizeKey}|${row.state}|${row.inPackage?.id ?? ''}`
export const canTick = (row: Pick<PieceRow, 'state'>): boolean => row.state === 'READY' || row.state === 'SOON'

export interface ListAsk {
  readonly query: string
  readonly filter: Filter
  readonly order: string | null
}
export interface ShownList {
  readonly factory: readonly PieceRow[]
  /** In a package already, or being packed: nothing to tick. */
  readonly taken: readonly PieceRow[]
  readonly soon: readonly PieceRow[]
  /** Not ready, and nobody can name the day (none is promised, or the promised one is over). */
  readonly late: readonly PieceRow[]
  /** Boxes with what is still in them, by the warehouse they lie in. */
  readonly warehouses: readonly { readonly place: string; readonly boxes: readonly WarehouseRow[] }[]
  readonly counts: Readonly<Record<Filter, number>>
  readonly shown: number
}

const finds = (query: string, piece: Piece, forWhom: string | null): boolean => {
  const wanted = query.trim().toLowerCase()
  if (wanted === '') return true
  return [piece.name, piece.colour, piece.size ?? '', sized(piece.size) ?? '', piece.order.ref ?? '', piece.order.seq === null ? '' : String(piece.order.seq), forWhom ?? ''].some((part) => part.toLowerCase().includes(wanted))
}

/** The pieces of a box that may be picked one by one: none of a box with a single piece in it (the box is the piece), and only the asked order's. */
export const singlesOf = (box: Pick<WarehouseRow, 'inPackage' | 'whole' | 'pieces' | 'shares'>, order: string | null): WarehouseShare[] =>
  box.inPackage || (box.whole && box.pieces === 1) ? [] : box.shares.filter((share) => order === null || share.piece.order.id === order)
export const shareKey = (shipmentId: string, share: Pick<WarehouseShare, 'salesOrderLineId' | 'sizeKey'>): string => `${shipmentId}|${share.salesOrderLineId}|${share.sizeKey}`

/** What the list shows, and how many each filter counts (with the search and the order, without the filter itself). */
export function shownList(read: Pick<PiecesRead, 'rows' | 'boxes'>, ask: ListAsk, nameOf: (orderId: string) => string | null): ShownList {
  const rows = read.rows.filter((row) => (ask.order === null || row.piece.order.id === ask.order) && finds(ask.query, row.piece, nameOf(row.piece.order.id)))
  const boxes = read.boxes.filter((box) => box.shares.some((share) => (ask.order === null || share.piece.order.id === ask.order) && finds(ask.query, share.piece, nameOf(share.piece.order.id))))
  const coming = rows.filter((row) => row.state === 'SOON')
  const soon = coming.filter((row) => row.readyOn !== null)
  const late = coming.filter((row) => row.readyOn === null)
  const factory = rows.filter((row) => row.state === 'READY')
  const ready = factory.length
  const counts = { ALL: ready + coming.length + boxes.length, READY: ready, WAREHOUSE: boxes.length, SOON: coming.length }
  const keeps = (filter: Filter) => ask.filter === 'ALL' || ask.filter === filter
  const places = keeps('WAREHOUSE') ? [...new Set(boxes.map((box) => box.placeCity ?? box.placeName))] : []
  const shown: Omit<ShownList, 'shown'> = {
    factory: keeps('READY') ? factory : [],
    taken: ask.filter === 'ALL' ? rows.filter((row) => row.state === 'IN_PACKAGE' || row.state === 'PACKING') : [],
    soon: keeps('SOON') ? soon : [],
    late: keeps('SOON') ? late : [],
    warehouses: places.map((place) => ({ place, boxes: boxes.filter((box) => (box.placeCity ?? box.placeName) === place) })),
    counts,
  }
  return { ...shown, shown: shown.factory.length + shown.taken.length + shown.soon.length + shown.late.length + shown.warehouses.reduce((sum, entry) => sum + entry.boxes.length, 0) }
}

/**
 * Which folded groups stand open: what is not ready yet when it is asked for, when a piece of it is ticked, or when nothing else can be ticked;
 * what cannot be ticked at all only when it is searched for, or stands alone.
 */
export function openGroups(list: ShownList, ask: Pick<ListAsk, 'query' | 'filter'>, draft: Pick<Draft, 'picks'>): { readonly notReady: boolean; readonly taken: boolean } {
  const searched = ask.query.trim() !== ''
  const now = list.factory.length + list.warehouses.length
  const waiting = [...list.soon, ...list.late]
  return { notReady: searched || ask.filter === 'SOON' || now === 0 || waiting.some((row) => (draft.picks[rowKey(row)] ?? 0) > 0), taken: searched || now + waiting.length === 0 }
}

/** Why the whole box can not be ticked; null: it can. Its single pieces can be ticked all the same, unless the box is in a package. */
export function boxHeld(box: Pick<WarehouseRow, 'inPackage' | 'whole' | 'shares'>, order: string | null): 'IN_PACKAGE' | 'PART' | 'OTHER_ORDERS' | null {
  if (box.inPackage) return 'IN_PACKAGE'
  if (!box.whole) return 'PART'
  return order !== null && box.shares.some((share) => share.piece.order.id !== order) ? 'OTHER_ORDERS' : null
}

// ---- the package being made -------------------------------------------------------------------------------------------------------------------------

export interface Draft {
  /** Pieces by row (rowKey). */
  readonly picks: Readonly<Record<string, number>>
  readonly boxes: readonly string[]
  /** Single pieces of a box in our warehouse (shareKey). */
  readonly some: Readonly<Record<string, number>>
  /** What the person chose; null: the likeliest known place stands in. */
  readonly to: Address | null
  readonly courier: Courier
  readonly whenNotReady: WhenNotReady
  readonly wantedOn: string | null
  readonly word: string
}
export const EMPTY: Draft = Object.freeze<Draft>({ picks: {}, boxes: [], some: {}, to: null, courier: { kind: 'FACTORY_PICKS', name: null }, whenNotReady: 'ASK', wantedOn: null, word: '' })

export const pickRow = (draft: Draft, row: PieceRow, quantity: number): Draft => {
  const { [rowKey(row)]: _gone, ...rest } = draft.picks
  const count = Math.max(0, Math.min(row.quantity, Math.trunc(quantity)))
  return { ...draft, picks: count === 0 ? rest : { ...rest, [rowKey(row)]: count } }
}
const someBut = (draft: Draft, gone: (key: string) => boolean): Draft['some'] => Object.fromEntries(Object.entries(draft.some).filter(([key]) => !gone(key)))
/** The whole box: its single pieces are in it. */
export const tickBox = (draft: Draft, shipmentId: string, on: boolean): Draft => ({
  ...draft,
  boxes: on ? [...new Set([...draft.boxes, shipmentId])] : draft.boxes.filter((id) => id !== shipmentId),
  some: someBut(draft, (key) => key.startsWith(`${shipmentId}|`)),
})
/** Single pieces of a box: out of the whole box, when that was ticked. All of them together are the box again. */
export function pickShare(draft: Draft, box: WarehouseRow, share: WarehouseShare, quantity: number): Draft {
  const key = shareKey(box.shipmentId, share)
  const count = Math.max(0, Math.min(share.free, Math.trunc(quantity)))
  const some = { ...someBut(draft, (entry) => entry === key), ...(count > 0 ? { [key]: count } : {}) }
  if (box.whole && box.shares.every((entry) => some[shareKey(box.shipmentId, entry)] === entry.quantity)) return tickBox(draft, box.shipmentId, true)
  return { ...draft, boxes: draft.boxes.filter((id) => id !== box.shipmentId), some }
}

export interface Picked {
  readonly rows: readonly { readonly row: PieceRow; readonly quantity: number }[]
  readonly boxes: readonly WarehouseRow[]
  /** Single pieces of a box in our warehouse. */
  readonly some: readonly { readonly box: WarehouseRow; readonly share: WarehouseShare; readonly quantity: number }[]
  readonly pieces: number
  readonly notReady: number
  /** The orders the pieces are of, the first ticked first. */
  readonly orders: readonly PackageOrder[]
}
/** What is ticked, against what is there now: a row that went away or got fewer pieces takes no more than it has. */
export function pickedOf(draft: Draft, read: Pick<PiecesRead, 'rows' | 'boxes'> | null): Picked {
  const byKey = new Map((read?.rows ?? []).filter(canTick).map((row) => [rowKey(row), row]))
  const rows = Object.entries(draft.picks).flatMap(([key, quantity]) => {
    const row = byKey.get(key)
    return row && Math.min(quantity, row.quantity) > 0 ? [{ row, quantity: Math.min(quantity, row.quantity) }] : []
  })
  const boxes = (read?.boxes ?? []).filter((box) => draft.boxes.includes(box.shipmentId) && box.whole)
  const some = (read?.boxes ?? []).flatMap((box) => box.shares.map((share) => ({ box, share, quantity: Math.min(draft.some[shareKey(box.shipmentId, share)] ?? 0, share.free) }))).filter((entry) => entry.quantity > 0)
  const orders = new Map<string, PackageOrder>()
  for (const { row } of rows) orders.set(row.piece.order.id, row.piece.order)
  for (const box of boxes) for (const share of box.shares) orders.set(share.piece.order.id, share.piece.order)
  for (const { share } of some) orders.set(share.piece.order.id, share.piece.order)
  const count = (list: readonly { readonly quantity: number }[]) => list.reduce((sum, entry) => sum + entry.quantity, 0)
  return { rows, boxes, some, pieces: count(rows) + count(some) + boxes.reduce((sum, box) => sum + box.pieces, 0), notReady: count(rows.filter(({ row }) => row.state === 'SOON')), orders: [...orders.values()] }
}

export const NO_PLACE: Address = Object.freeze({ from: 'TYPED', name: '', lines: '', postcode: null, city: '', country: null, phone: null })

/** What is sent. Ready and not ready pieces of one size are one line; the price goes along as it was shown. */
export function askOf(draft: Draft, picked: Picked, to: Address | null, shownPrice: number | null | undefined): AskBody {
  const lines = new Map<string, { salesOrderLineId: string; size: string; quantity: number }>()
  for (const { row, quantity } of picked.rows) {
    const key = `${row.salesOrderLineId}|${row.sizeKey}`
    lines.set(key, { salesOrderLineId: row.salesOrderLineId, size: row.sizeKey, quantity: (lines.get(key)?.quantity ?? 0) + quantity })
  }
  return {
    lines: [...lines.values()],
    boxes: picked.boxes.map((box) => box.shipmentId),
    boxPieces: picked.some.map(({ box, share, quantity }) => ({ shipmentId: box.shipmentId, salesOrderLineId: share.salesOrderLineId, size: share.sizeKey, quantity })),
    to: draft.courier.kind === 'COLLECTS' ? (to ?? NO_PLACE) : to!,
    courier: draft.courier,
    whenNotReady: draft.whenNotReady,
    wantedOn: draft.wantedOn,
    word: draft.word.trim() === '' ? null : draft.word.trim(),
    ...(shownPrice === undefined ? {} : { shownPrice }),
  }
}

/** Who may send a package (the server's own rule, for the page's button before it answers): they ask about orders and see prices; never in a preview. */
export const sendsPackages = (me: { readonly permissions: readonly string[]; readonly preview: boolean }): boolean => !me.preview && me.permissions.includes('portal.salesOrders.ask') && me.permissions.includes('money.price')

/** What stops the Send, as a key of `held.*`; null: nothing. */
export const sendHeld = (input: { readonly preview: boolean; readonly maySend: boolean; readonly offline: boolean; readonly busy: boolean; readonly picked: Picked; readonly to: Address | null; readonly draft: Draft }): 'preview' | 'right' | 'offline' | 'busy' | 'pick' | 'place' | null => {
  if (input.preview) return 'preview'
  if (!input.maySend) return 'right'
  if (input.offline) return 'offline'
  if (input.busy) return 'busy'
  if (input.picked.pieces === 0) return 'pick'
  return input.draft.courier.kind !== 'COLLECTS' && !placeReady(input.to) ? 'place' : null
}

/** The form filled in from a package: to change it, or to send the same again. Pieces come from what is there now, the ready ones first. */
export function draftFrom(pack: Pack, read: Pick<PiecesRead, 'rows' | 'boxes'>): Draft {
  const picks: Record<string, number> = {}
  for (const line of pack.lines.filter((entry) => entry.place === 'FACTORY')) {
    let left = line.quantity
    for (const state of ['READY', 'SOON'] as const) {
      const row = read.rows.find((entry) => entry.state === state && entry.salesOrderLineId === line.salesOrderLineId && entry.sizeKey === line.sizeKey)
      const take = row ? Math.min(left, row.quantity) : 0
      if (row && take > 0) picks[rowKey(row)] = take
      left -= take
    }
  }
  const boxes = [...new Set(pack.lines.flatMap((line) => (line.boxId && !line.boxPieces ? [line.boxId] : [])))].filter((id) => read.boxes.some((box) => box.shipmentId === id && box.whole))
  const some: Record<string, number> = {}
  for (const line of pack.lines) {
    const share = line.boxId && line.boxPieces ? read.boxes.find((box) => box.shipmentId === line.boxId)?.shares.find((entry) => entry.salesOrderLineId === line.salesOrderLineId && entry.sizeKey === line.sizeKey) : undefined
    if (share && share.free > 0) some[shareKey(line.boxId!, share)] = Math.min(line.quantity, share.free)
  }
  return { picks, boxes, some, to: pack.to && !isHidden(pack.to) ? pack.to : null, courier: pack.courier.kind === 'FACTORY_PICKS' ? { kind: 'FACTORY_PICKS', name: null } : pack.courier, whenNotReady: pack.whenNotReady, wantedOn: pack.wantedOn, word: pack.word ?? '' }
}

// ---- a package as it stands -----------------------------------------------------------------------------------------------------------------------------

export type Tone = 'info' | 'warning' | 'success' | 'danger' | 'neutral'
export const STAGE_TONE: Readonly<Record<PackageStage, Tone>> = Object.freeze({ ASKED: 'info', CHANGED: 'warning', CONFIRMED: 'success', REFUSED: 'danger', TAKEN_BACK: 'neutral', PACKING: 'warning', ON_THE_WAY: 'info', ARRIVED: 'success', CAME_BACK: 'danger' })

/** Why the factory said no: its own words, else its ready reason in the reader's language; null: it did not. */
export const noWhy = (pack: Pick<Pack, 'refusal'>, locale: Locale): string | null => (pack.refusal === null ? null : pack.refusal.words?.trim() || REFUSAL_WORDS[pack.refusal.code][locale] || null)

/** The one act a row shows, by where the package is. */
export type MainAct = 'LOOK' | 'TAKE_BACK' | 'STOP' | 'TRACK' | 'AGAIN' | null
export function mainActOf(pack: Pick<Pack, 'stage' | 'may' | 'shipments' | 'stopAsked'>): MainAct {
  if (pack.stage === 'CHANGED') return 'LOOK'
  if (pack.stage === 'ON_THE_WAY') return trackOf(pack.shipments) ? 'TRACK' : null
  if (pack.may.stop && !pack.stopAsked) return 'STOP'
  if (pack.may.takeBack) return 'TAKE_BACK'
  return pack.may.sendAgain ? 'AGAIN' : null
}

export interface Track {
  readonly url: string | null
  readonly number: string
}
/** Where the newest box on its way is followed; null: no number is known yet. */
export function trackOf(shipments: readonly { readonly stage: string; readonly tracking: readonly Track[] }[]): Track | null {
  const all = [...shipments].filter((shipment) => shipment.stage === 'ON_THE_WAY').flatMap((shipment) => shipment.tracking)
  return all.find((entry) => entry.url !== null) ?? all[0] ?? null
}
export const shareText = (name: string, track: Track): string => `${name}: ${track.url ?? track.number}`
export const whatsappHref = (text: string): string => `https://wa.me/?text=${encodeURIComponent(text)}`

/** Lines the factory answered differently than asked, in a way the customer reads (the same piece of another order is only a line of words). */
export const changedLines = (pack: Pick<Pack, 'lines'>): PackLine[] => pack.lines.filter((line) => line.answer !== null && line.answer !== 'KEEP' && line.answer !== 'SAME_PIECE')
export const steadyLines = (pack: Pick<Pack, 'lines'>): PackLine[] => pack.lines.filter((line) => !changedLines(pack).includes(line))

/** The customer's picks as they are sent: only where another way than the factory's first one was chosen. */
export const picksOf = (pack: Pick<Pack, 'lines'>, chosen: Readonly<Record<string, string>>): { lineId: string; offerId: string }[] =>
  pack.lines.flatMap((line) => {
    const pick = chosen[line.id]
    return pick && pick !== line.id && line.ways.some((way) => way.id === pick) ? [{ lineId: line.id, offerId: pick }] : []
  })
export const chosenWay = (line: PackLine, chosen: Readonly<Record<string, string>>) => line.ways.find((way) => way.id === (chosen[line.id] ?? line.id)) ?? line.ways[0] ?? null

/**
 * What the customer pays: each piece keeps its price, and the next invoice has what leaves. `sent`: the pieces that go instead, `later`: the
 * asked ones that come later. null: no piece goes instead of another.
 */
export function invoiceNote(t: Translate, pack: Pick<Pack, 'lines'>, chosen: Readonly<Record<string, string>>): { readonly sent: string; readonly later: string } | null {
  const swapped = changedLines(pack).flatMap((line) => {
    const way = line.ways.length > 0 ? chosenWay(line, chosen) : { instead: line.instead }
    return way?.instead ? [{ sent: pieceName(t, way.instead.piece), later: pieceName(t, line.piece) }] : []
  })
  if (swapped.length === 0) return null
  const list = (names: readonly string[]) => [...new Set(names)].join(', ')
  return { sent: list(swapped.map((entry) => entry.sent)), later: list(swapped.map((entry) => entry.later)) }
}

/** What tells two pieces apart in a row of small pictures: two suits of one product with two designs stay two. */
export const lookOf = (piece: Pick<Piece, 'name' | 'colour' | 'picture'>): string => `${piece.name}|${piece.colour}|${piece.picture?.url ?? ''}`
/** The pictures of a row: each look once, with how many pieces of it. */
export function pictureSet(shares: readonly Share[], max = 3): { readonly shown: readonly Share[]; readonly more: number } {
  const byName = new Map<string, Share>()
  for (const share of shares) {
    const key = lookOf(share.piece)
    byName.set(key, { piece: share.piece, quantity: (byName.get(key)?.quantity ?? 0) + share.quantity })
  }
  const all = [...byName.values()]
  return { shown: all.slice(0, max), more: Math.max(0, all.length - max) }
}
/** The pieces of a package as they go: what stands in counts, what stays does not. */
export const sharesOf = (pack: Pick<Pack, 'lines' | 'state'>): Share[] =>
  pack.lines.flatMap((line) => {
    const kept = line.goes + line.waits - (line.instead?.quantity ?? 0)
    const own = pack.state === 'CONFIRMED' ? kept : line.quantity
    return [...(own > 0 ? [{ piece: line.piece, quantity: own }] : []), ...(pack.state === 'CONFIRMED' && line.instead ? [line.instead] : [])]
  })

export const waitsIn = (pack: Pick<Pack, 'lines' | 'state'>): { readonly count: number; readonly day: string | null } | null => {
  if (pack.state !== 'CONFIRMED') return null
  const waiting = pack.lines.filter((line) => line.waits > 0)
  if (waiting.length === 0) return null
  const days = waiting.map((line) => line.waitUntil ?? line.readyOn)
  return { count: waiting.reduce((sum, line) => sum + line.waits, 0), day: days.every((day) => day !== null) ? days.reduce((latest, day) => (day! > latest! ? day : latest), days[0]!) : null }
}

/** The five places of the bar, each done, now, or to come. */
export function barOf(pack: Pick<Pack, 'stage' | 'place'>): ('done' | 'now' | 'open')[] {
  const last = pack.stage === 'ARRIVED'
  return [0, 1, 2, 3, 4].map((step) => {
    if (pack.place < 0) return step === 0 ? 'done' : 'open'
    if (step < pack.place || (last && step === pack.place)) return 'done'
    // A yes that was said is done, not "now": the next thing is the packing.
    if (step === pack.place) return pack.stage === 'CONFIRMED' ? 'done' : 'now'
    return 'open'
  })
}

/** The bar of a delivery the factory sent by itself: nobody asked for it, so its yes is done from the start. */
export function sentBar(sent: Pick<Sent, 'stage'>): ('done' | 'now' | 'open')[] {
  if (sent.stage === 'ARRIVED') return ['done', 'done', 'done', 'done', 'done']
  if (sent.stage === 'WAITS') return ['done', 'done', 'open', 'open', 'open']
  if (sent.stage === 'PACKING') return ['done', 'done', 'now', 'open', 'open']
  return ['done', 'done', 'done', 'now', 'open']
}

/** The newest step the person itself may take back: its own, the last of all. */
export const undoable = (pack: Pick<Pack, 'steps'>): string | null => {
  const last = pack.steps.at(-1)
  return last && last.side === 'CUSTOMER' && last.kind !== 'UNDONE' && last.kind !== 'LABEL' && last.kind !== 'STOP_ASKED' ? last.id : null
}

/**
 * Outbound v2 (U18, ov2/orders-detail) — the order page's words, pure (board O35OrderDetail). Node tests import it; the
 * page and its cards only draw what it returns. Data: GET /api/orders/:id, its /timeline and /financials, and (for the
 * routing card's names) the routing rules read (GET fulfillment/routing-rules).
 *
 *   headerView(o, now)         title, "Amazon IT · <buyer> · ordered Tue 8 Dec 16:40", tags (state · Prime · Business ·
 *                              fulfilment · ship by)
 *   customerFacts(o)           Buyer · E-mail · Orders with us · Business (never an e-mail as the buyer's name)
 *   itemsView / parcelsView    the Items card (O07's lines) and the read-only Parcels card + its "… in Outbound" link
 *   routingView(o, names)      the latest routing decision with names: warehouse, rule, when, scores (never a raw id)
 *   invoiceView / financialsView / returnsView / timelineSteps / tagsView
 *   reviewHeld · contactHeld · issueAnswer · TRASH words
 */
import { channelWords, fulfilmentWord } from '../../../fulfillment/outbound/_lib/outboundWords'
import { comingLater } from '../../../fulfillment/outbound/_lib/heldWords'
import { moneyWords } from '../../../fulfillment/outbound/_queue/queueModel'
import { needsLabel, orderState, shipByTag, type OutboundOrder, type Tone } from '../../../fulfillment/outbound/_order/orderModalModel'
import { itemsCard, stockFacts, type OverviewOrder } from '../../../fulfillment/outbound/_order/overviewModel'
import { parcelList, sizeWords, SOURCE_WORD, STATUS, weightWords, type ParcelShipment } from '../../../fulfillment/outbound/_order/parcelsModel'

export interface DetailShipment extends ParcelShipment {
  warehouseId?: string | null
  deliveredAt?: string | null
  items?: ReadonlyArray<{ id: string; sku: string; quantity: number; orderItemId?: string | null }>
}

export interface RoutingDecisionRow {
  id: string
  warehouseId: string | null
  method: string
  ruleId: string | null
  scoreSummary?: Record<string, { total?: number } | undefined> | null
  createdAt: string
}

/** GET /api/orders/:id, the part this page reads. */
export interface DetailOrder {
  id: string
  channel: string
  marketplace: string | null
  channelOrderId: string
  status: string
  customerName: string
  customerEmail?: string | null
  purchaseDate?: string | null
  createdAt?: string | null
  shipByDate: string | null
  deliveredAt: string | null
  cancelledAt: string | null
  deletedAt?: string | null
  isPrime: boolean | null
  isBusinessOrder?: boolean | null
  fulfillmentMethod?: string | null
  totalPrice: number
  currencyCode: string | null
  items: ReadonlyArray<{
    id: string; sku: string; quantity: number; price: number; productId?: string | null
    itVatRatePct?: number | string | null; product?: { name?: string | null; thumbnailUrl?: string | null } | null
  }>
  shipments: readonly DetailShipment[]
  returns?: ReadonlyArray<{ id: string; rmaNumber?: string | null; status: string }>
  tags?: ReadonlyArray<{ id: string; name: string }>
  routingDecisions?: readonly RoutingDecisionRow[]
  fiscalInvoice?: { invoiceNumber: string; issuedAt: string; sdiStatus?: string | null } | null
  fiscalKind?: string | null
  partitaIva?: string | null
  codiceFiscale?: string | null
  pecEmail?: string | null
  codiceDestinatario?: string | null
  customerHistory?: readonly unknown[]
  reviewRequests?: ReadonlyArray<{ status: string; sentAt?: string | null }>
}

export interface Financials {
  rollup: { gross: number; fees: number; net: number }
  transactions: readonly unknown[]
}

export interface TimelineEvent { at: string; kind: string; label: string }

const CH: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce', MANUAL: 'Manual' }
export const chName = (o: Pick<DetailOrder, 'channel'>) => CH[o.channel] ?? o.channel
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const money = (o: Pick<DetailOrder, 'currencyCode'>, n: number) => moneyWords(n, o.currencyCode)

export function whenWords(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
const timeWords = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** The Outbound popup's shape of this order (its rules decide the state and the ship-by tag the same way). */
export function asOutbound(o: DetailOrder): OutboundOrder {
  return {
    ...o,
    fulfilment: (o.fulfillmentMethod ?? null) as OutboundOrder['fulfilment'],
    shipments: o.shipments.map((s) => ({ ...s, currencyCode: s.currencyCode ?? null })),
  }
}

function asOverview(o: DetailOrder): OverviewOrder {
  return {
    ...asOutbound(o),
    items: o.items.map((it) => ({ ...it, title: it.product?.name ?? null, thumbnailUrl: it.product?.thumbnailUrl ?? null, variant: null })),
    shipments: o.shipments,
    tags: o.tags,
    returns: o.returns,
    fiscalInvoice: o.fiscalInvoice ?? null,
  }
}

/** The buyer's name as a person reads it; an e-mail is never shown as a name (privacy ruling 2026-12-11). */
export function buyerName(o: Pick<DetailOrder, 'customerName'>): string | null {
  const n = o.customerName?.trim()
  return n && !n.includes('@') ? n : null
}

export function headerView(o: DetailOrder, now: number) {
  const out = asOutbound(o)
  const state = orderState(out)
  const closed = ['Cancelled', 'Shipped', 'Delivered'].includes(state.word)
  const tags: Array<{ tone: Tone; word: string }> = [
    { tone: state.tone, word: closed ? state.word : `Unshipped · ${state.word.charAt(0).toLowerCase()}${state.word.slice(1)}` },
  ]
  if (o.isPrime) tags.push({ tone: 'info', word: 'Prime' })
  if (o.isBusinessOrder) tags.push({ tone: 'neutral', word: 'Business' })
  const f = fulfilmentWord(o.channel, o.fulfillmentMethod)
  if (f) tags.push({ tone: 'neutral', word: f })
  const due = shipByTag(out, now)
  if (due) tags.push({ tone: due.tone, word: ['Overdue', 'Due today', 'Due tomorrow'].includes(due.label) && o.shipByDate ? `${due.label} ${timeWords(o.shipByDate)}` : due.label })
  const ordered = whenWords(o.purchaseDate ?? o.createdAt)
  return {
    title: o.channelOrderId,
    sub: [channelWords(o.channel, o.marketplace), buyerName(o) ?? 'No buyer name', ordered ? `ordered ${ordered}` : null].filter(Boolean).join(' · '),
    tags,
  }
}

/** The order list's own capped read (10 other orders): more than that is "11 or more", never a guess. */
export function ordersWithUs(o: Pick<DetailOrder, 'customerHistory'>): string {
  const others = o.customerHistory?.length ?? 0
  return others >= 10 ? '11 or more' : String(others + 1)
}

export function customerFacts(o: DetailOrder) {
  const facts = [
    { label: 'Buyer', value: buyerName(o) ?? 'No buyer name' },
    { label: 'E-mail', value: o.customerEmail?.trim() || 'No e-mail on file' },
    { label: 'Orders with us', value: ordersWithUs(o) },
  ]
  if (o.isBusinessOrder || o.partitaIva) facts.push({ label: 'Business', value: o.partitaIva ? `P.IVA ${o.partitaIva}` : 'Business order · no P.IVA on it' })
  return facts
}

export function itemsView(o: DetailOrder) {
  const ov = asOverview(o)
  const card = itemsCard(ov)
  return {
    sub: card.sub,
    stock: o.shipments.some((s) => s.status !== 'CANCELLED') ? stockFacts(ov).stock : { tone: 'neutral' as Tone, word: 'No shipment yet' },
    lines: card.lines.map((l) => ({ key: l.key, title: l.title, sku: l.sku, image: l.image, productHref: l.productHref, qtyPrice: l.qtyPrice, lineTotal: l.lineTotal })),
  }
}

export const PARCELS_READ_ONLY = 'Read-only here. Labels are bought and printed in Outbound.'

/** Outbound's address for this order (U3 reads `?order=` and `&parcel=`); never the old dead `?id=`. */
export function outboundHref(orderId: string, parcelId?: string | null): string {
  return `/fulfillment/outbound?order=${encodeURIComponent(orderId)}${parcelId ? `&parcel=${encodeURIComponent(parcelId)}` : ''}`
}

export function parcelsView(o: DetailOrder) {
  const numbered = parcelList(asOutbound(o)) as Array<{ p: DetailShipment; n: number }>
  const byId = new Map(numbered.map(({ p, n }) => [p.id, n]))
  const rows = [...numbered].sort((a, b) => a.n - b.n).map(({ p, n }) => {
    const [tone, word] = STATUS[p.status] ?? (['neutral', p.status.toLowerCase().replace(/_/g, ' ')] as [Tone, string])
    const from = p.splitFromShipmentId ? byId.get(p.splitFromShipmentId) : undefined
    const skus = (p.items ?? []).map((i) => (i.quantity > 1 ? `${i.sku} × ${i.quantity}` : i.sku))
    return {
      key: p.id,
      title: `Parcel ${n}`,
      tone, word,
      service: [SOURCE_WORD[p.carrierCode] ?? p.carrierCode, p.serviceName].filter(Boolean).join(' · '),
      cost: p.costCents != null ? money(o, p.costCents / 100) : needsLabel(p) ? 'Label to buy' : 'No label cost stored',
      items: [skus.length ? skus.join(' · ') : 'No lines of its own', from ? `split from parcel ${from}` : null].filter(Boolean).join(' · '),
      size: `${weightWords(p)} · ${sizeWords(p)}`,
      track: p.trackingNumber || null,
      when: p.shippedAt ? `Shipped ${whenWords(p.shippedAt)}` : p.labelPrintedAt ? `Label ${whenWords(p.labelPrintedAt)}` : 'No label yet',
    }
  })
  const toBuy = numbered.find(({ p }) => needsLabel(p))
  return {
    count: rows.length ? plural(rows.length, 'parcel') : 'No parcel',
    rows,
    empty: 'No parcel yet. Shipments are made in Outbound.',
    link: toBuy
      ? { words: 'Buy and print in Outbound', href: outboundHref(o.id, toBuy.p.id) }
      : { words: 'Open in Outbound', href: outboundHref(o.id) },
  }
}

export type RoutingNames =
  | { state: 'reading' }
  | { state: 'failed' }
  | { state: 'read'; rules: ReadonlyMap<string, string>; warehouses: ReadonlyMap<string, { code: string; name: string }> }

const METHOD: Record<string, [Tone, string]> = {
  rule: ['info', 'Rule match'], scored: ['success', 'Scored'], default: ['neutral', 'Default warehouse'],
  fallback: ['warning', 'Fallback'], explicit: ['neutral', 'Chosen by a person'], hold: ['warning', 'Hold warehouse'],
  'shared-stock': ['info', 'Shared stock'], none: ['warning', 'No warehouse'],
}
export const ROUTING_EMPTY = 'No decision saved. Routing saves one when a shipment is made for this order.'
export const ROUTING_LINK = '/fulfillment/outbound/routing'

/** The latest decision, every id turned into a name (from the decision's parcels, else the rules read); null = none. */
export function routingView(o: DetailOrder, names: RoutingNames) {
  const d = o.routingDecisions?.[0]
  if (!d) return null
  const fromParcels = new Map(o.shipments.filter((s) => s.warehouseId && s.warehouse).map((s) => [s.warehouseId as string, s.warehouse!]))
  const nameOf = (id: string | null) => {
    if (!id) return null
    const w = fromParcels.get(id) ?? (names.state === 'read' ? names.warehouses.get(id) : undefined)
    if (w) return w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code
    return names.state === 'reading' ? 'Reading the name…' : names.state === 'failed' ? 'Name not read' : 'A warehouse no longer in Nexus'
  }
  const [tone, word] = METHOD[d.method] ?? ['neutral', d.method]
  const rule = !d.ruleId ? '— (no rule)'
    : names.state === 'read' ? names.rules.get(d.ruleId) ?? 'A rule since deleted'
      : names.state === 'reading' ? 'Reading the name…' : 'Name not read'
  const scored = d.scoreSummary && typeof d.scoreSummary === 'object' ? Object.entries(d.scoreSummary) : []
  const scores = d.method === 'scored' && scored.length
    ? scored.map(([id, s]) => `${nameOf(id)?.split(' · ')[0]} ${s?.total ?? '—'}`).join(' · ')
    : d.method === 'rule' ? '— (a rule matched)' : '—'
  const n = o.routingDecisions?.length ?? 0
  return {
    tag: { tone, word },
    warehouse: nameOf(d.warehouseId) ?? 'No warehouse chosen',
    rule,
    ruleLinked: names.state === 'read' && !!d.ruleId && names.rules.has(d.ruleId),
    decided: `${whenWords(d.createdAt) ?? 'Time not stored'} · shipment created`,
    scores,
    more: n > 1 ? `The latest of ${n} decisions` : null,
  }
}

export function invoiceView(o: DetailOrder) {
  const it = o.marketplace === 'IT'
  const fi = o.fiscalInvoice ?? null
  const b2b = o.fiscalKind === 'B2B'
  const ids = [
    o.partitaIva && `P.IVA ${o.partitaIva}`, o.codiceDestinatario && `SDI ${o.codiceDestinatario}`,
    o.pecEmail && `PEC ${o.pecEmail}`, o.codiceFiscale && `CF ${o.codiceFiscale}`,
  ].filter(Boolean).join(' · ')
  const sdi = fi?.sdiStatus ? ` · SDI ${fi.sdiStatus.toLowerCase().replace(/_/g, ' ')}` : ''
  return {
    title: it ? 'Invoice · Fiscal Italia' : 'Invoice',
    tag: fi ? { tone: 'success' as Tone, word: `Issued ${fi.invoiceNumber}${sdi}` } : { tone: 'warning' as Tone, word: 'Not issued' },
    issued: !!fi,
    italy: it,
    taxIds: ids || 'None on the order',
    format: b2b ? 'FatturaPA (B2B)' : 'Ricevuta (B2C)',
    sdiHeld: b2b ? null : 'Only a B2B invoice (FatturaPA) goes to SDI',
  }
}

/** POST /api/orders/bulk-issue-invoices for this one order, in words. */
export function issueAnswer(body: { newlyIssued?: number; alreadyIssued?: number; errors?: Array<{ error: string }>; error?: string } | null) {
  if (body?.newlyIssued) return { tone: 'success' as const, title: 'Invoice issued', desc: 'Its number is taken. Download it below; Amazon gets the PDF on the next upload run.' }
  if (body?.alreadyIssued) return { tone: 'info' as const, title: 'The invoice was already issued', desc: 'Nothing new was numbered.' }
  return { tone: 'danger' as const, title: 'The invoice was not issued', desc: body?.errors?.[0]?.error ?? body?.error ?? 'The server gave no reason. Nothing was numbered.' }
}

export function financialsView(o: DetailOrder, fin: Financials | null) {
  const itVat = o.marketplace === 'IT'
  let items = 0
  let vat = 0
  for (const it of o.items) {
    const rate = it.itVatRatePct == null || it.itVatRatePct === '' ? (itVat ? 22 : 0) : Number(it.itVatRatePct)
    const incl = Number(it.price) * it.quantity
    items += incl
    vat += rate > 0 ? incl - incl / (1 + rate / 100) : 0
  }
  const pending = o.channel === 'AMAZON' && o.status === 'PENDING' && !Number(o.totalPrice)
  const shipping = Math.max(0, Math.round((Number(o.totalPrice) - items) * 100) / 100)
  const rows: Array<{ label: string; value: string; total?: boolean }> = [
    { label: 'Items', value: money(o, items) },
  ]
  if (itVat) rows.push({ label: 'VAT in it', value: money(o, vat) })
  rows.push({ label: 'Shipping charged', value: pending ? '—' : money(o, shipping) })
  rows.push({ label: 'Order total', value: pending ? 'Awaiting payment' : money(o, Number(o.totalPrice)), total: true })
  const settled = !!fin && fin.transactions.length > 0
  if (settled) {
    rows.push({ label: `${chName(o)} fees`, value: `−${money(o, fin!.rollup.fees)}` })
    rows.push({ label: 'Payout', value: money(o, fin!.rollup.net), total: true })
  }
  return {
    rows,
    note: settled ? 'Label costs are on each parcel; Analytics adds them up.'
      : `${chName(o)} has not settled this order yet: fees and payout come with its settlement. Label costs are on each parcel.`,
  }
}

export function returnsView(o: DetailOrder) {
  const rows = (o.returns ?? []).map((r) => ({
    key: r.id, rma: r.rmaNumber || 'Return without a number', status: r.status.charAt(0) + r.status.slice(1).toLowerCase().replace(/_/g, ' '),
    href: `/fulfillment/returns?id=${encodeURIComponent(r.id)}`,
  }))
  return {
    rows,
    empty: o.deliveredAt ? 'No return on this order.' : 'No return on this order. A return can be opened after delivery.',
  }
}

const WHO: Record<string, string> = { placed: 'Buyer' }

/** The order's events, newest first (the board's order), each with who did it when the read knows. */
export function timelineSteps(events: readonly TimelineEvent[]) {
  return [...events]
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
    .map((e, i) => ({ key: `${e.kind}-${i}`, label: e.label.replace(/\s+/g, ' ').trim(), tone: 'success' as Tone, at: e.at, detail: WHO[e.kind] }))
}

export const ADD_TAG_HELD = comingLater('there is no route to add a tag to an order yet')

export function tagsView(o: DetailOrder) {
  return (o.tags ?? []).map((t) => ({ key: t.id, word: t.name }))
}

/** Why "Request a review" cannot run for this order; null = it may (the one sender decides the rest). */
export function reviewHeld(o: DetailOrder): string | null {
  const last = o.reviewRequests?.[0]
  if (!o.deliveredAt) return 'The order must be delivered first'
  if (o.channel === 'EBAY') return 'eBay asks its buyers for feedback itself: Nexus e-mails no eBay buyer'
  if (last?.status === 'SENT') {
    const on = last.sentAt ? ` on ${new Date(last.sentAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''
    return `Already asked${on}: one review request per order`
  }
  return null
}

export function trashWords(o: DetailOrder) {
  return {
    title: 'Move this order to Trash?',
    sub: `It leaves every list. Nothing is sent to ${chName(o)}.`,
    body: 'Restore it from Trash at any time. Its shipments in Outbound stay as they are.',
    done: { tone: 'success' as const, title: 'Order moved to Trash', desc: 'Restore it from Trash at any time. Its shipments in Outbound stay as they are.' },
  }
}

/**
 * Contact buyer — the draft's templates (the API's MESSAGE_TEMPLATES ids and labels; NEED: an API read of them). Amazon
 * allows only its own message kinds, so an Amazon draft needs one; a person's own words are added below it.
 */
export const BUYER_TEMPLATES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'shipping-update', label: 'Your order is on its way soon' },
  { id: 'delay-apology', label: 'Sorry, a short delay' },
  { id: 'address-check', label: 'Please confirm your address' },
]

export function contactView(o: DetailOrder) {
  const route = o.channel === 'AMAZON' ? 'Amazon buyer messaging' : o.channel === 'EBAY' ? 'eBay Messages' : 'E-mail'
  return {
    title: `Message to ${buyerName(o) ?? 'the buyer'}`,
    sub: `${route} · ${o.marketplace === 'IT' ? 'Italian' : 'English'} · saved as a draft`,
    templateRequired: o.channel === 'AMAZON',
    hint: 'Saving makes a draft. A person sends it from Messages; a sent message cannot be recalled.',
  }
}

export function contactHeld(s: { amazon: boolean; template: string; text: string; saving: boolean }): string | null {
  if (s.saving) return 'Saving…'
  if (s.amazon && !s.template) return 'Pick a kind of message first: Amazon allows only its own kinds'
  if (!s.template && !s.text.trim()) return 'Write a message or pick a kind of message first'
  return null
}

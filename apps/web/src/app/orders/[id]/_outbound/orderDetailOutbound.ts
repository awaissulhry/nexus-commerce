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
import { languageName, languageOfPlace } from '@nexus/shared/message-language'
import { channelWords, fulfilmentWord } from '../../../fulfillment/outbound/_lib/outboundWords'
import { orderOutboundHref, returnsSearchHref, stageWhere } from '../../../fulfillment/_area/links'
import { outboundHref as outboundRouteHref } from '../../../fulfillment/outbound/_lib/outboundRoutes'
import { comingLater } from '../../../fulfillment/_lib/heldWords'
import { moneyWords } from '../../../fulfillment/_lib/money'
import { clockWords, dayWords, whenInSentence, whenWords } from '../../../fulfillment/_lib/whenWords'
import { awaitingPayment, orderTotalString } from '../../_lib/money'
import { needsLabel, orderState, shipByTag, type OutboundOrder, type Tone } from '../../../fulfillment/outbound/_order/orderModalModel'
import { statusTone } from '../../../fulfillment/_ui/statusTone'
import { itemsCard, stockFacts, type OverviewOrder } from '../../../fulfillment/outbound/_order/overviewModel'
import { NO_COST, parcelList, sizeWords, SOURCE_WORD, STATUS, weightWords, type ParcelShipment } from '../../../fulfillment/outbound/_order/parcelsModel'

interface DetailShipment extends ParcelShipment {
  warehouseId?: string | null
  trackingUrl?: string | null
  deliveredAt?: string | null
  items?: ReadonlyArray<{ id: string; sku: string; quantity: number; orderItemId?: string | null }>
}

interface RoutingDecisionRow {
  id: string
  warehouseId: string | null
  method: string
  ruleId: string | null
  scoreSummary?: Record<string, ({ total?: number } & Record<string, unknown>) | undefined> | null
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
    id: string; sku: string; quantity: number; price: number; productId?: string | null; externalLineItemId?: string | null
    itVatRatePct?: number | string | null; product?: { name?: string | null; thumbnailUrl?: string | null; amazonAsin?: string | null } | null
  }>
  shipments: readonly DetailShipment[]
  returns?: ReadonlyArray<{ id: string; rmaNumber?: string | null; status: string }>
  tags?: ReadonlyArray<{ id: string; name: string; color?: string | null }>
  routingDecisions?: readonly RoutingDecisionRow[]
  fiscalInvoice?: { invoiceNumber: string; issuedAt: string; sdiStatus?: string | null } | null
  fiscalKind?: string | null
  partitaIva?: string | null
  codiceFiscale?: string | null
  pecEmail?: string | null
  codiceDestinatario?: string | null
  customerHistory?: readonly unknown[]
  reviewRequests?: ReadonlyArray<{ status: string; sentAt?: string | null; statusWords?: string | null; reasonWords?: string | null }>
  latestDeliveryDate?: string | null
  shippedAt?: string | null
  amazonMetadata?: Record<string, any> | null
  ebayMetadata?: Record<string, any> | null
  shopifyMetadata?: Record<string, any> | null
  feedback?: { channel: string; read: boolean; words: string; feedback: { id: string; postedAt: string; rating: number | null; text: string } | null } | null
  /** Where the order stands in Outbound (the API's order-outbound-stage.ts); "Open in Outbound" goes there. */
  outboundStage?: string | null
}

type FeeKey = 'amazonFee' | 'fbaFee' | 'paymentServicesFee' | 'ebayFee' | 'paypalFee' | 'otherFees'
export interface Financials {
  rollup: { gross: number; fees: number; net: number }
  transactions: ReadonlyArray<Partial<Record<FeeKey, number>> & { id?: string; transactionType?: string; transactionDate?: string; amount?: number }>
}

export interface TimelineEvent { at: string; kind: string; label: string }

const CH: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce', MANUAL: 'Manual' }
const chName = (o: Pick<DetailOrder, 'channel'>) => CH[o.channel] ?? o.channel
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const money = (o: Pick<DetailOrder, 'currencyCode'>, n: number) => moneyWords(n, o.currencyCode)

/** The Outbound popup's shape of this order (its rules decide the state and the ship-by tag the same way). */
function asOutbound(o: DetailOrder): OutboundOrder {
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

/** GET /api/orders/:id sends no isBusinessOrder: Amazon's own flag is in amazonMetadata.IsBusinessOrder. */
export function isBusiness(o: Pick<DetailOrder, 'isBusinessOrder' | 'amazonMetadata'>): boolean {
  return o.isBusinessOrder ?? o.amazonMetadata?.IsBusinessOrder === true
}

/**
 * The ship-by tag with its time, through the R5 helper (board O35 "Due today 18:00"): the day is in the words, so the
 * time follows alone; an overdue order names the whole moment ("Overdue since Tue 8 Dec 18:00").
 */
export function dueWords(label: string, shipBy: string | null | undefined): string {
  if (!shipBy) return label
  // The day word capital, as "Today 16:09" on the same page (lead L10): "Due Today 18:00", "Due Tomorrow 01:07".
  if (label === 'Due today') return `Due Today ${clockWords(shipBy)}`
  if (label === 'Due tomorrow') return `Due Tomorrow ${clockWords(shipBy)}`
  if (label === 'Overdue') return `Overdue since ${whenInSentence(shipBy)}`
  return label
}

export function headerView(o: DetailOrder, now: number) {
  const out = asOutbound(o)
  const state = orderState(out)
  const closed = ['Cancelled', 'Shipped', 'Delivered'].includes(state.word)
  const tags: Array<{ tone: Tone; word: string }> = [
    { tone: state.tone, word: closed ? state.word : `Unshipped · ${state.word.charAt(0).toLowerCase()}${state.word.slice(1)}` },
  ]
  if (o.isPrime) tags.push({ tone: 'info', word: 'Prime' })
  if (isBusiness(o)) tags.push({ tone: 'neutral', word: 'Business' })
  const f = fulfilmentWord(o.channel, o.fulfillmentMethod)
  if (f) tags.push({ tone: 'neutral', word: f })
  const due = shipByTag(out, now)
  // One tone for one fact (audit r2): due within a day is "At risk" on the ship-by card (amber), so the tag is amber too.
  const soon = o.shipByDate ? Date.parse(o.shipByDate) - now : NaN
  if (due) tags.push({ tone: due.tone === 'info' && soon >= 0 && soon < 86_400_000 ? 'warning' : due.tone, word: dueWords(due.label, o.shipByDate) })
  const orderedAt = o.purchaseDate ?? o.createdAt
  const ordered = orderedAt ? whenWords(orderedAt) : null
  return {
    title: o.channelOrderId,
    sub: [channelWords(o.channel, o.marketplace), buyerName(o) ?? 'No buyer name', ordered ? `Ordered ${ordered}` : null].filter(Boolean).join(' · '),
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
  if (isBusiness(o) || o.partitaIva) facts.push({ label: 'Business', value: o.partitaIva ? `P.IVA ${o.partitaIva}` : 'Business order · no P.IVA on it' })
  return facts
}

/** The old page's VAT maths: prices are VAT-inclusive; excl = incl / (1 + rate/100); no rate = 22% (IT) or 0%. */
function vatRate(o: DetailOrder, it: DetailOrder['items'][number]): number {
  return it.itVatRatePct == null || it.itVatRatePct === '' ? (o.marketplace === 'IT' ? 22 : 0) : Number(it.itVatRatePct)
}
function vatLine(o: DetailOrder, it: DetailOrder['items'][number]) {
  const rate = vatRate(o, it)
  const unitIncl = Number(it.price)
  const unitExcl = rate > 0 ? unitIncl / (1 + rate / 100) : unitIncl
  const incl = unitIncl * it.quantity
  const excl = rate > 0 ? incl / (1 + rate / 100) : incl
  return { rate, unitIncl, unitExcl, incl, excl, vat: incl - excl }
}
function vatTotals(o: DetailOrder) {
  let incl = 0, excl = 0, vat = 0
  for (const it of o.items) { const l = vatLine(o, it); incl += l.incl; excl += l.excl; vat += l.vat }
  return { incl, excl, vat }
}

export function itemsView(o: DetailOrder) {
  const ov = asOverview(o)
  const card = itemsCard(ov)
  return {
    sub: card.sub,
    stock: o.shipments.some((s) => s.status !== 'CANCELLED') ? stockFacts(ov).stock : { tone: 'neutral' as Tone, word: 'No shipment yet' },
    italy: o.marketplace === 'IT',
    lines: card.lines.map((l) => {
      const it = o.items.find((x) => x.id === l.key)
      const v = it ? vatLine(o, it) : null
      const ids = [it?.product?.amazonAsin && `ASIN ${it.product.amazonAsin}`, it?.externalLineItemId && `Order Item ID ${it.externalLineItemId}`].filter(Boolean).join(' · ')
      return {
        key: l.key, title: l.title, sku: l.sku, image: l.image, productHref: l.productHref, qtyPrice: l.qtyPrice, lineTotal: l.lineTotal,
        vat: it?.itVatRatePct == null ? '' : String(it.itVatRatePct),
        ids: ids || null,
        vatWords: o.marketplace === 'IT' && v ? `${money(o, v.unitExcl)} each without VAT · VAT ${money(o, v.vat)}` : null,
      }
    }),
    subtotal: o.marketplace === 'IT' ? (() => {
      const t = vatTotals(o)
      return [{ label: 'Items without VAT', value: money(o, t.excl) }, { label: 'Items with VAT', value: money(o, t.incl) }, { label: 'VAT in it', value: money(o, t.vat) }]
    })() : null,
  }
}

export const PARCELS_READ_ONLY = 'Read-only here. Labels are bought and printed in Outbound.'

/** Outbound's popup for this order (U3 reads `?order=` and `&parcel=`); never the old dead `?id=`. */
export function outboundHref(orderId: string, parcelId?: string | null): string {
  return `/fulfillment/outbound?order=${encodeURIComponent(orderId)}${parcelId ? `&parcel=${encodeURIComponent(parcelId)}` : ''}`
}

/**
 * "Open in Outbound" (board O35, O99): the Outbound page of the order's stage, and that page's name for the link's
 * title; null when Amazon ships it (FBA / MCF-less Amazon order: no Outbound page).
 */
export function openInOutbound(o: Pick<DetailOrder, 'id' | 'channelOrderId' | 'outboundStage'>): { href: string; where: string } | null {
  const href = orderOutboundHref({ id: o.id, no: o.channelOrderId }, o.outboundStage)
  return href ? { href, where: stageWhere(o.outboundStage) } : null
}

export function parcelsView(o: DetailOrder) {
  const numbered = parcelList(asOutbound(o)) as Array<{ p: DetailShipment; n: number }>
  const byId = new Map(numbered.map(({ p, n }) => [p.id, n]))
  const rows = [...numbered].sort((a, b) => a.n - b.n).map(({ p, n }) => {
    const [tone, word] = STATUS[p.status] ?? (['neutral', p.status.toLowerCase().replace(/_/g, ' ')] as [Tone, string])
    const from = p.splitFromShipmentId ? byId.get(p.splitFromShipmentId) : undefined
    const nameOf = (i: { sku: string; orderItemId?: string | null }) => (i.orderItemId && o.items.find((it) => it.id === i.orderItemId)?.product?.name) || i.sku
    const skus = (p.items ?? []).map((i) => (i.quantity > 1 ? `${nameOf(i)} × ${i.quantity}` : nameOf(i)))
    return {
      key: p.id,
      title: `Parcel ${n}`,
      tone, word,
      service: [SOURCE_WORD[p.carrierCode] ?? p.carrierCode, p.serviceName].filter(Boolean).join(' · '),
      // R12: a stored 0 is no cost (never €0.00), the same words as Shipments and the order popup.
      cost: p.costCents != null && p.costCents > 0 ? money(o, p.costCents / 100) : needsLabel(p) ? 'Label to buy' : NO_COST,
      items: [skus.length ? skus.join(' · ') : 'No lines of its own', from ? `split from parcel ${from}` : null].filter(Boolean).join(' · '),
      size: `${weightWords(p)} · ${sizeWords(p)}`,
      track: p.trackingNumber || null,
      // A parcel's facts in the R5 form, day capital ("Label Today 17:19", lead L10), as the board's "Label Today 10:12".
      when: [p.shippedAt ? `Shipped ${whenWords(p.shippedAt)}` : p.labelPrintedAt ? `Label ${whenWords(p.labelPrintedAt)}` : 'No label yet',
        p.deliveredAt ? `Delivered ${whenWords(p.deliveredAt)}` : null].filter(Boolean).join(' · '),
      trackingUrl: p.trackingUrl || null,
      from: p.warehouse?.code ? `Ships from ${p.warehouse.code}` : null,
    }
  })
  const toBuy = numbered.find(({ p }) => needsLabel(p))
  return {
    count: rows.length ? plural(rows.length, 'parcel') : 'No parcel',
    rows,
    empty: 'No parcel yet. Shipments are made in Outbound.',
    link: toBuy
      ? { words: 'Buy and print in Outbound', href: outboundHref(o.id, toBuy.p.id) }
      : { words: 'Open in Outbound', href: openInOutbound(o)?.href ?? outboundHref(o.id) },
  }
}

export type RoutingNames =
  | { state: 'reading' }
  | { state: 'failed' }
  | { state: 'read'; rules: ReadonlyMap<string, string>; warehouses: ReadonlyMap<string, { code: string; name: string }> }

/** The routing log's words for each method (O32bRoutingLog), each with its one tone (R4, `_ui/statusTone.ts`). */
const METHOD_WORDS: Record<string, string> = {
  rule: 'Rule match', scored: 'Scored', default: 'Default warehouse', fallback: 'Fallback', explicit: 'Chosen by hand',
  hold: 'Held stock', 'shared-stock': 'Shared stock', none: 'No warehouse',
}
export const ROUTING_EMPTY = 'No decision saved. Routing saves one when a shipment is made for this order.'
export const ROUTING_LINK = outboundRouteHref('routing')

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
  const word = METHOD_WORDS[d.method] ?? d.method
  const tone: Tone = statusTone(word)
  const rule = !d.ruleId ? '— (no rule)'
    : names.state === 'read' ? names.rules.get(d.ruleId) ?? 'A rule since deleted'
      : names.state === 'reading' ? 'Reading the name…' : 'Name not read'
  const scored = d.scoreSummary && typeof d.scoreSummary === 'object' ? Object.entries(d.scoreSummary) : []
  const scores = d.method === 'scored' && scored.length
    ? scored.map(([id, s]) => `${nameOf(id)?.split(' · ')[0]} ${s?.total ?? '—'}`).join(' · ')
    : d.method === 'rule' ? '— (a rule matched)' : '—'
  const n = o.routingDecisions?.length ?? 0
  const num = (x: unknown) => (typeof x === 'number' ? String(Math.round(x * 100) / 100) : typeof x === 'string' ? x : null)
  const breakdown = scored.map(([id, s]) => ({
    label: nameOf(id) ?? id,
    value: Object.entries(s ?? {}).map(([k, x]) => (num(x) != null ? `${k} ${num(x)}` : null)).filter(Boolean).join(' · ') || '—',
  }))
  return {
    breakdown,
    tag: { tone, word },
    warehouse: nameOf(d.warehouseId) ?? 'No warehouse chosen',
    rule,
    ruleLinked: names.state === 'read' && !!d.ruleId && names.rules.has(d.ruleId),
    decided: `${d.createdAt ? whenWords(d.createdAt) : 'Time not stored'} · shipment created`,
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
    tag: fi ? { tone: 'success' as Tone, word: `Issued ${fi.invoiceNumber}${sdi}` }
      : it ? { tone: 'warning' as Tone, word: 'Not issued' } : { tone: 'neutral' as Tone, word: 'Pro forma' },
    issued: !!fi,
    italy: it,
    /** invoice.html serves every order: the fiscal invoice once issued, else a pro forma (the old page's link). */
    open: fi ? 'Open invoice' : it ? 'Open draft invoice' : 'Open pro forma',
    taxIds: ids || 'None on the order',
    taxHint: ids ? null : b2b ? 'A B2B invoice needs the Partita IVA and the SDI code or a PEC.' : 'A B2C receipt usually needs only a Codice Fiscale.',
    format: b2b ? 'FatturaPA (B2B)' : 'Ricevuta (B2C)',
    sdiHeld: b2b ? null : 'Only a B2B invoice (FatturaPA) goes to SDI',
  }
}

/** The ask before Issue invoice (Italy only): it takes the next number of the series. */
export const ISSUE_CONFIRM = {
  title: 'Issue the invoice?',
  sub: 'This takes the next invoice number. It cannot be undone.',
  body: 'Check the buyer tax ids and the VAT per line first: an issued invoice can only be corrected with a credit note.',
}

/** POST /api/orders/bulk-issue-invoices for this one order, in words. */
export function issueAnswer(body: { newlyIssued?: number; alreadyIssued?: number; errors?: Array<{ error: string }>; error?: string } | null) {
  if (body?.newlyIssued) return { tone: 'success' as const, title: 'Invoice issued', desc: 'Its number is taken. Download it below; Amazon gets the PDF on the next upload run.' }
  if (body?.alreadyIssued) return { tone: 'info' as const, title: 'The invoice was already issued', desc: 'Nothing new was numbered.' }
  return { tone: 'danger' as const, title: 'The invoice was not issued', desc: body?.errors?.[0]?.error ?? body?.error ?? 'The server gave no reason. Nothing was numbered.' }
}

export function financialsView(o: DetailOrder, fin: Financials | null) {
  const itVat = o.marketplace === 'IT'
  const t = vatTotals(o)
  const pending = awaitingPayment(o)
  const rows: Array<{ label: string; value: string; total?: boolean }> = [
    { label: 'Items', value: money(o, t.incl) },
  ]
  if (itVat) rows.push({ label: 'VAT in it', value: money(o, t.vat) })
  rows.push({ label: 'Order total', value: orderTotalString({ totalPrice: o.totalPrice, currencyCode: o.currencyCode, status: o.status }), total: true })
  // The old page's grand-total VAT: the items' VAT share scaled to the total (shipping is rolled into totalPrice).
  if (itVat && !pending && t.incl > 0 && t.vat > 0) rows.push({ label: 'VAT in the total', value: money(o, (t.vat / t.incl) * Number(o.totalPrice)) })
  rows.push({ label: 'Paid with', value: paymentMethod(o) })
  const settled = !!fin && fin.transactions.length > 0
  if (settled) {
    rows.push({ label: 'Gross', value: money(o, fin!.rollup.gross) })
    const fees = feeRows(o, fin)
    if (fees.length) rows.push(...fees)
    else rows.push({ label: `${chName(o)} fees`, value: `−${money(o, fin!.rollup.fees)}` })
    rows.push({ label: 'Payout', value: money(o, fin!.rollup.net), total: true })
  }
  const transactions = settled ? fin!.transactions.map((tx, i) => ({
    key: tx.id ?? `tx-${i}`,
    type: (tx.transactionType ?? 'Transaction').replace(/_/g, ' '),
    on: dayWords(tx.transactionDate),
    amount: money(o, Number(tx.amount ?? 0)),
    refund: /refund/i.test(tx.transactionType ?? '') || Number(tx.amount ?? 0) < 0,
  })) : []
  return {
    rows,
    transactions,
    note: settled ? 'Label costs are on each parcel; Analytics adds them up.'
      : `${chName(o)} has not settled this order yet: fees and payout come with its settlement. Label costs are on each parcel.`,
  }
}

export function returnsView(o: DetailOrder) {
  const rows = (o.returns ?? []).map((r) => ({
    key: r.id, rma: r.rmaNumber || 'Return without a number', status: r.status.charAt(0) + r.status.slice(1).toLowerCase().replace(/_/g, ' '),
    // The Returns page reads no `?id=`: its search finds the return by its RMA number, else the order's returns.
    href: returnsSearchHref(r.rmaNumber || o.channelOrderId),
  }))
  return {
    rows,
    empty: o.deliveredAt ? 'No return on this order.' : 'No return on this order. A return can be opened after delivery.',
  }
}

const WHO: Record<string, string> = { placed: 'Buyer' }

/**
 * The order's events, newest first (the board's order), each with its time in the R5 words ("Today 10:12", "Tue 8 Dec
 * 16:40"; never the DS Timeline's "24 hours ago") and who did it when the read knows.
 */
export function timelineSteps(events: readonly TimelineEvent[], now?: number) {
  return [...events]
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
    .map((e, i) => ({
      key: `${e.kind}-${i}`, label: e.label.replace(/\s+/g, ' ').trim(), tone: 'success' as Tone,
      detail: [whenWords(e.at, { now }), WHO[e.kind]].filter(Boolean).join(' · '),
    }))
}

export const ADD_TAG_HELD = comingLater('there is no route to add a tag to an order yet')

export function tagsView(o: DetailOrder) {
  return (o.tags ?? []).map((t) => ({ key: t.id, word: t.name, color: t.color && /^#[0-9a-f]{3,8}$/i.test(t.color) ? t.color : null }))
}

/** Why "Request a review" cannot run for this order; null = it may (the one sender decides the rest). */
export function reviewHeld(o: DetailOrder): string | null {
  const last = o.reviewRequests?.[0]
  if (!o.deliveredAt) return 'The order must be delivered first'
  if (o.channel === 'EBAY') return 'eBay asks its buyers for feedback itself: Nexus e-mails no eBay buyer'
  if (last?.status === 'SENT') {
    const on = last.sentAt ? ` on ${dayWords(last.sentAt)}` : ''
    return `Already asked${on}: one review request per order`
  }
  return null
}

export function trashWords(o: DetailOrder) {
  const since = o.deletedAt ? whenInSentence(o.deletedAt) : null
  return {
    banner: `In Trash since ${since ?? 'an unknown time'}. It is in no list. The order on ${chName(o)} is unaffected.`,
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
export const BUYER_TEMPLATES: ReadonlyArray<{ id: string; label: string; /** Why Amazon refuses this kind (the API answers the same). */ notOnAmazon?: string }> = [
  { id: 'shipping-update', label: 'Your order is on its way soon', notOnAmazon: 'Amazon forbids shipping news' },
  { id: 'delay-apology', label: 'Sorry, a short delay', notOnAmazon: 'Amazon has no such message' },
  { id: 'address-check', label: 'Please confirm your address' },
]
/** The kinds of message for an order's channel: one that Amazon refuses stays in the list, grey, with its reason. */
export function buyerTemplates(channel: string): Array<{ id: string; label: string; held: boolean }> {
  return BUYER_TEMPLATES.map((t) => (channel === 'AMAZON' && t.notOnAmazon ? { id: t.id, label: `${t.label} (${t.notOnAmazon})`, held: true } : { id: t.id, label: t.label, held: false }))
}

/** What Contact buyer… needs of an order: the order page and Shipments › Exceptions open the same draft (R8). */
export type ContactOrder = Pick<DetailOrder, 'id' | 'channel' | 'marketplace' | 'customerName'>

/** The draft's language, as the API picks it: the market's; without a market the country of the parcel decides, so no name is said. */
export function draftLanguage(o: Pick<ContactOrder, 'marketplace'>): string {
  const market = (o.marketplace ?? '').toUpperCase().split(/[^A-Z]+/).find((part) => part.length === 2)
  return market ? languageName(languageOfPlace(market)) : 'the buyer’s language'
}

/** The Kind of message hint: the opener follows the draft's language, named once in the subtitle (lead L10). */
export const OPENER_HINT = 'Optional: a ready-made opening in the draft’s language.'

export function contactView(o: ContactOrder) {
  const route = o.channel === 'AMAZON' ? 'Amazon buyer messaging' : o.channel === 'EBAY' ? 'eBay Messages' : 'E-mail'
  return {
    title: `Message to ${buyerName(o) ?? 'the buyer'}`,
    sub: `${route} · ${draftLanguage(o)} · saved as a draft`,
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

// ── Kept from the old page (lead ruling: nothing goes except the three U18 removals), in the board's cards ──────────

/** Ship by · Deliver by · the channel's service level (the old "Order summary" and "Shipping service" facts). */
export function deliveryFacts(o: DetailOrder) {
  const meta = o.amazonMetadata ?? {}
  const level = meta.ShipmentServiceLevelCategory ?? meta.ShipServiceLevel ?? null
  const facts = [
    { label: 'Ship by', value: o.shipByDate ? whenWords(o.shipByDate) : 'No ship-by date' },
    { label: 'Deliver by', value: o.latestDeliveryDate ? dayWords(o.latestDeliveryDate) : `Not sent by ${chName(o)}` },
  ]
  if (level) facts.push({ label: 'Shipping', value: String(level) })
  return facts
}

/** The channel's own buyer-messages page (Amazon), else a mail to the buyer; null when there is neither. */
export function channelMessagesLink(o: DetailOrder): { href: string; words: string } | null {
  if (o.channel === 'AMAZON' && o.marketplace) return { href: `https://sellercentral.amazon.${o.marketplace.toLowerCase()}/messaging/inbox?orderId=${encodeURIComponent(o.channelOrderId)}`, words: 'Buyer messages in Seller Central' }
  if (o.customerEmail) return { href: `mailto:${o.customerEmail}`, words: 'E-mail the buyer' }
  return null
}

/** Amazon's PaymentMethod codes in words (audit O35: "Standard" / "Other" told a person nothing). */
const AMAZON_PAYMENT: Record<string, string> = { COD: 'Cash on delivery', CVS: 'Convenience store', Other: 'Paid at Amazon' }

export function paymentMethod(o: DetailOrder): string {
  if (o.channel === 'AMAZON') {
    const code = o.amazonMetadata?.PaymentMethod
    return (code && AMAZON_PAYMENT[code]) ?? code ?? 'Paid at Amazon'
  }
  if (o.channel === 'EBAY') return o.ebayMetadata?.paymentSummary?.payments?.[0]?.paymentMethod ?? o.ebayMetadata?.paymentMethod ?? 'eBay payments'
  if (o.channel === 'SHOPIFY') return o.shopifyMetadata?.payment_gateway_names?.[0] ?? o.shopifyMetadata?.gateway ?? 'Shopify Payments'
  return 'Not stored'
}

const FEES: Array<[keyof Financials['transactions'][number], string]> = [
  ['amazonFee', 'Amazon referral'], ['fbaFee', 'FBA fee'], ['paymentServicesFee', 'Payment services'],
  ['ebayFee', 'eBay fee'], ['paypalFee', 'PayPal fee'], ['otherFees', 'Other fees'],
]

/** The fee breakdown across the settlement's transactions (only the fees that are there). */
export function feeRows(o: DetailOrder, fin: Financials | null) {
  if (!fin?.transactions.length) return []
  return FEES.map(([k, label]) => ({ label, n: fin.transactions.reduce((s, tx) => s + Number(tx[k] ?? 0), 0) }))
    .filter((r) => r.n > 0).map((r) => ({ label: r.label, value: `−${money(o, r.n)}` }))
}

export const VAT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: '22% (default)' }, { value: '22', label: '22%' }, { value: '10', label: '10%' }, { value: '4', label: '4%' }, { value: '0', label: '0% (esente)' },
]

/** Amazon FBM: what this order does to Late Shipment Rate and Valid Tracking Rate; null when it cannot say. */
export function shipByImpact(o: DetailOrder, now: number): { tone: Tone; word: string; reason: string; tracking: boolean } | null {
  if (o.channel !== 'AMAZON' || o.fulfillmentMethod !== 'FBM') return null
  const shipBy = o.shipByDate ? Date.parse(o.shipByDate) : null
  const shipped = o.shippedAt ? Date.parse(o.shippedAt) : null
  const tracking = o.shipments.some((s) => !!s.trackingNumber?.trim())
  const h = (ms: number) => Math.round(ms / 3_600_000)
  if (shipped) {
    if (shipBy && shipped > shipBy) return { tone: 'danger', word: 'Late', reason: `Shipped ${h(shipped - shipBy)} h after ship-by: counts toward Late Shipment Rate`, tracking }
    if (!tracking) return { tone: 'danger', word: 'No tracking', reason: 'Shipped without tracking: counts against Valid Tracking Rate', tracking }
    return { tone: 'success', word: 'On time', reason: 'Shipped on time with tracking', tracking }
  }
  if (!shipBy) return null
  if (shipBy < now) return { tone: 'danger', word: 'Overdue', reason: `Past ship-by by ${h(now - shipBy)} h: Late Shipment Rate risk`, tracking }
  if (shipBy - now < 86_400_000) return { tone: 'warning', word: 'At risk', reason: `${h(shipBy - now)} h until ship-by`, tracking }
  return { tone: 'success', word: 'On track', reason: 'On track', tracking }
}

/** The review request the one sender keeps for this order, in the queue's words. */
export function reviewCard(o: DetailOrder) {
  const last = o.reviewRequests?.[0]
  return {
    sub: o.channel === 'AMAZON' ? 'Amazon’s own request' : o.channel === 'EBAY' ? 'eBay asks the buyer itself' : 'Our review e-mail',
    status: last ? last.statusWords ?? last.status : null,
    sent: last?.sentAt ? `Sent ${whenInSentence(last.sentAt)}` : null,
    reason: last?.reasonWords ?? null,
    note: !o.deliveredAt ? 'Wait until the order is delivered before requesting.'
      : o.channel === 'AMAZON' ? 'Amazon allows one request per order, 5–30 days after its delivery date, with no custom message. Nexus first tries on day 4 of its own delivery date.'
        : o.channel === 'EBAY' ? 'Nexus sends eBay buyers no review e-mail: eBay asks them for feedback itself.'
          : 'One review e-mail per order, asking for an honest review. Pausing sending on Reviews › Requests holds it.',
  }
}

/** The buyer's seller feedback as far as Nexus knows it, and the channel's own feedback page; null = a channel with none. */
export function feedbackView(o: DetailOrder) {
  const f = o.feedback
  if (f && f.channel === 'none') return null
  const fb = f?.feedback ?? null
  const kind = !fb ? null : o.channel === 'EBAY'
    ? (fb.rating == null ? 'Feedback' : fb.rating >= 4 ? 'Positive feedback' : fb.rating <= 2 ? 'Negative feedback' : 'Neutral feedback')
    : `${fb.rating ?? '—'}-star feedback`
  const link = o.channel === 'AMAZON' && o.marketplace
    ? { href: `https://sellercentral.amazon.${o.marketplace.toLowerCase()}/feedback-manager/index.html?orderId=${encodeURIComponent(o.channelOrderId)}`, words: 'Open in Seller Central' }
    : o.channel === 'EBAY'
      ? { href: `https://www.ebay.${o.marketplace?.toLowerCase() === 'uk' ? 'co.uk' : (o.marketplace?.toLowerCase() ?? 'com')}/fdbk/feedback_left_for_others`, words: 'Open in eBay Feedback' }
      : null
  return {
    words: fb ? null : f?.words ?? 'Nexus cannot say whether this buyer left feedback.',
    feedback: fb ? { kind: kind!, on: fb.postedAt ? dayWords(fb.postedAt) : null, text: fb.text, href: `/marketing/reviews/inbox?period=all&review=${encodeURIComponent(fb.id)}` } : null,
    link,
  }
}

/** eBay: the buyer's checkout note and their inbox. */
export function ebayMessages(o: DetailOrder) {
  if (o.channel !== 'EBAY') return null
  const m = o.ebayMetadata ?? {}
  const buyer: string | null = m.buyer?.username ?? null
  return {
    note: (m.buyerCheckoutNotes ?? m.checkoutMessage ?? null) as string | null,
    buyer,
    inbox: `https://www.ebay.com/mesh/msg/inbox?buyerUsername=${encodeURIComponent(buyer ?? '')}`,
    updated: m.lastModifiedDate ? `Updated ${whenInSentence(m.lastModifiedDate)}` : 'No recent activity',
  }
}

/** Shopify: discount codes, automatic discounts, the total discount and a gift card; null when there is none. */
export function shopifyPromotions(o: DetailOrder) {
  if (o.channel !== 'SHOPIFY' || !o.shopifyMetadata) return null
  const m = o.shopifyMetadata
  const codes = (Array.isArray(m.discount_codes) ? m.discount_codes : []).map((d: any) => ({
    code: String(d.code), off: d.amount ? (d.type === 'percentage' ? `−${d.amount}%` : `−${money(o, Number(d.amount))}`) : null,
  }))
  const automatic = (Array.isArray(m.discount_applications) ? m.discount_applications : []).map((a: any) =>
    `${a.title || a.description || 'Automatic discount'}${a.value ? ` (${a.value_type === 'percentage' ? `${a.value}%` : money(o, Number(a.value))})` : ''}`)
  const total = Number(m.total_discounts ?? 0)
  const giftCard = (Array.isArray(m.payment_gateway_names) ? m.payment_gateway_names : []).some((g: string) => /gift_card|giftcard/i.test(g))
  if (!codes.length && !automatic.length && !(total > 0) && !giftCard) return null
  return { codes, automatic, total: total > 0 ? money(o, total) : null, giftCard }
}

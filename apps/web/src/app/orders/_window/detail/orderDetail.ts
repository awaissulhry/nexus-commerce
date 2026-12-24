/**
 * The words of the order window's tabs "Money and papers" and "History", from `GET /api/orders/:id` and its /financials (and the
 * routing rules, for names). Pure: Node tests import it; the tabs only draw what it returns.
 *
 *   itemsView · invoiceView · financialsView   the lines with VAT, the invoice, what the channel paid out
 *   routingView(o, names)                      why this warehouse ships it: names, never a raw id
 *   deliveryFacts · shipByImpact               the two dates, and what a late parcel costs on Amazon
 *   reviewCard · reviewHeld · feedbackView     asking for a review; ebayMessages, shopifyPromotions
 */
import { amazonFeedback } from '@nexus/shared/channel-links'
import { lineTotalOf } from '@nexus/shared/order-lines'
import { VAT_REASONS } from '@nexus/shared/vat-reasons'
import { momentWords } from '../../../messages/_lib/timeWords'
import { moneyWords } from '../../../fulfillment/_lib/money'
import { dayWords, whenInSentence, whenWords } from '../../../fulfillment/_lib/whenWords'
import { awaitingPayment, orderTotalString } from '../../_lib/money'
import { statusTone } from '../../../fulfillment/_ui/statusTone'
import type { OutboundOrder, Tone } from '../../../fulfillment/outbound/_order/orderModalModel'
import { itemsCard, stockFacts, type OverviewOrder } from '../../../fulfillment/outbound/_order/overviewModel'
import { type ParcelShipment } from '../../../fulfillment/outbound/_order/parcelsModel'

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
    id: string; sku: string; quantity: number; price: number; lineTotal?: number; productId?: string | null; externalLineItemId?: string | null
    itVatRatePct?: number | string | null; itVatNature?: string | null; product?: { name?: string | null; thumbnailUrl?: string | null; amazonAsin?: string | null } | null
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

const CH: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce', MANUAL: 'Manual' }
const chName = (o: Pick<DetailOrder, 'channel'>) => CH[o.channel] ?? o.channel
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

/** The old page's VAT maths: prices are VAT-inclusive; excl = incl / (1 + rate/100); no rate = 22% (IT) or 0%. */
function vatRate(o: DetailOrder, it: DetailOrder['items'][number]): number {
  return it.itVatRatePct == null || it.itVatRatePct === '' ? (o.marketplace === 'IT' ? 22 : 0) : Number(it.itVatRatePct)
}
function vatLine(o: DetailOrder, it: DetailOrder['items'][number]) {
  const rate = vatRate(o, it)
  const unitIncl = Number(it.price)
  const unitExcl = rate > 0 ? unitIncl / (1 + rate / 100) : unitIncl
  const incl = lineTotalOf(it)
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
        vat: it?.itVatRatePct == null ? '' : String(Number(it.itVatRatePct)), reason: it?.itVatNature ?? '',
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

export type RoutingNames =
  | { state: 'reading' }
  | { state: 'failed' }
  | { state: 'read'; rules: ReadonlyMap<string, string>; warehouses: ReadonlyMap<string, { code: string; name: string }> }

/** The routing log's words for each method (O32bRoutingLog), each with its one tone (R4, `_ui/statusTone.ts`). */
const METHOD_WORDS: Record<string, string> = {
  rule: 'Rule match', scored: 'Scored', default: 'Default warehouse', fallback: 'Fallback', explicit: 'Chosen by hand',
  hold: 'Held stock', 'shared-stock': 'Shared stock', none: 'No warehouse',
}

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

// ── Kept from the old page (lead ruling: nothing goes except the three U18 removals), in the board's cards ──────────

/** Ship by · Deliver by · the channel's service level (the old "Order summary" and "Shipping service" facts). */
export function deliveryFacts(o: DetailOrder, now = new Date()) {
  const meta = o.amazonMetadata ?? {}
  const level = meta.ShipmentServiceLevelCategory ?? meta.ShipServiceLevel ?? null
  const facts = [
    { label: 'Ship by', value: o.shipByDate ? momentWords(o.shipByDate, now) : 'No ship-by date' },
    { label: 'Deliver by', value: o.latestDeliveryDate ? dayWords(o.latestDeliveryDate) : `Not sent by ${chName(o)}` },
  ]
  if (level) facts.push({ label: 'Shipping', value: String(level) })
  return facts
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

/** `usual` = the rate of a line without one; null = nobody knows it. */
export const vatOptions = (usual: number | null): ReadonlyArray<{ value: string; label: string }> => [
  { value: '', label: usual === null ? 'Not set' : `${usual}% (default)` }, { value: '22', label: '22%' }, { value: '10', label: '10%' }, { value: '4', label: '4%' }, { value: '0', label: '0%' },
]
/** Why a line has 0 %: the tax office asks for it on the electronic invoice (@nexus/shared/vat-reasons). */
export const REASON_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [{ value: '', label: 'Choose the reason' }, ...VAT_REASONS.map((r) => ({ value: r.code, label: `${r.words} (${r.code})` }))]
/** Why the electronic invoice cannot be made because of a line with 0 %; null = it can. The API says the same (fiscal-paper.ts). */
export function noReasonHeld(o: Pick<DetailOrder, 'items'>): string | null {
  const reasons = new Set(o.items.filter((it) => it.itVatRatePct != null && it.itVatRatePct !== '' && Number(it.itVatRatePct) === 0).map((it) => it.itVatNature ?? ''))
  return reasons.has('') ? 'Choose first why a line has 0 % VAT, below' : reasons.size > 1 ? 'The lines with 0 % VAT have different reasons: your accountant makes this one' : null
}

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
    ? { href: amazonFeedback(o.marketplace, o.channelOrderId), words: 'Open in Seller Central' }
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

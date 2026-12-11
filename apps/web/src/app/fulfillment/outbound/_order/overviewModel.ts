/**
 * Outbound v2 (U3, ov2/order-overview) — the Overview tab's words, pure (boards O07OrderOverview, O07OrderOverviewPhone).
 *
 *   itemsCard(o)      "2 lines · 2 units", each line (photo, title, SKU, variant, tags, line total, "1 × €189.00", VAT),
 *                     Items · Order total (+ shipping hint) · Tax
 *   stockFacts(o)     Stock (from the parcels: picked / not picked yet), Invoice (+ fiscal line), Returns
 *   lifeSteps(o)      Where it is: Ordered · Shipment created · Picked and packed · Label or tracking · Shipped · Delivered
 *   shippingFacts(o)  Ship by (+ source), Deliver by, Ordered, Ships from, Flags, Order tags, Buyer note
 */
import { moneyWords } from '../_queue/queueModel'
import { channelWords, fulfilmentWord, type FulfilmentInput } from '../_lib/outboundWords'
import { dayWords, gone, liveParcels, needsLabel, needsTracking, timeWords, type OutboundOrder, type Tone } from './orderModalModel'
import type { OrderLineItem, ParcelShipment } from './parcelsModel'
import { crossLinkHref } from '../_lib/outboundLinks'

export interface OverviewOrder extends OutboundOrder {
  items: ReadonlyArray<OrderLineItem & { price: number; productId?: string | null; itVatRatePct?: number | string | null }>
  shipments: readonly ParcelShipment[]
  customerEmail?: string | null
  purchaseDate?: string | null
  latestDeliveryDate?: string | null
  shipBySource?: string | null
  tags?: ReadonlyArray<{ id: string; name: string }>
  fiscalInvoice?: { invoiceNumber: string; issuedAt: string } | null
  buyerNote?: { text: string } | null
  repeatBuyer?: { otherOrders: number } | null
  returns?: ReadonlyArray<{ rmaNumber?: string | null; status: string }>
}

// The popup's one date form (R5): orderModalModel's timeWords / dayWords.
const day = dayWords
const CH: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
const chName = (o: { channel: string }) => CH[o.channel] ?? o.channel
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function fulfilmentTag(o: Pick<OverviewOrder, 'channel' | 'fulfilment'>): string | null {
  return fulfilmentWord(o.channel, o.fulfilment as FulfilmentInput | null | undefined)
}

/** Fulfilment · Prime · Business, as the board's tag rows. */
export function flagTags(o: OverviewOrder): Array<{ tone: Tone; word: string }> {
  const f = fulfilmentTag(o)
  const t: Array<{ tone: Tone; word: string }> = f ? [{ tone: 'neutral', word: f }] : []
  if (o.isPrime) t.push({ tone: 'info', word: 'Prime' })
  if (o.isBusinessOrder) t.push({ tone: 'neutral', word: 'Business' })
  return t
}

const vatWords = (rate: number | string | null | undefined) => (rate == null || rate === '' ? 'Tax not stored' : `IT VAT ${Number(rate)} %`)

export function itemsCard(o: OverviewOrder) {
  const units = o.items.reduce((s, it) => s + it.quantity, 0)
  const itemsTotal = o.items.reduce((s, it) => s + Number(it.price) * it.quantity, 0)
  const shipping = Math.round((Number(o.totalPrice) - itemsTotal) * 100) / 100
  const tags = [{ tone: 'neutral' as Tone, word: channelWords(o.channel, o.marketplace) }, ...flagTags(o)]
  const anyVat = o.items.some((it) => it.itVatRatePct != null && it.itVatRatePct !== '')
  return {
    sub: `${plural(o.items.length, 'line')} · ${plural(units, 'unit')}`,
    lines: o.items.map((it) => ({
      key: it.id,
      title: it.title || it.product?.name || it.sku,
      sku: it.sku,
      variant: it.variant ?? null,
      image: it.thumbnailUrl ?? it.product?.imageUrl ?? null,
      productHref: it.productId ? crossLinkHref('product', it.productId) : null,
      tags,
      lineTotal: moneyWords(Number(it.price) * it.quantity, o.currencyCode),
      qtyPrice: `${it.quantity} × ${moneyWords(Number(it.price), o.currencyCode)}`,
      vat: vatWords(it.itVatRatePct),
    })),
    itemsTotal: moneyWords(itemsTotal, o.currencyCode),
    total: moneyWords(Number(o.totalPrice), o.currencyCode),
    totalHint: shipping > 0 ? `Items + shipping ${moneyWords(shipping, o.currencyCode)}, as the channel sent it` : 'Free shipping; as the channel sent it',
    taxWord: anyVat ? 'IT VAT on each line' : 'Not stored per line',
    taxHint: anyVat ? 'Stored for Italian VAT only' : `Coming later: tax per line for ${chName(o)}`,
  }
}

/** "Today 18:00" inside a sentence: "Ship by today 18:00". */
const inSentence = (words: string | null) => (words ?? '').replace(/^(Today|Yesterday)\b/, (w) => w.toLowerCase())

export function stockFacts(o: OverviewOrder) {
  const parcels = liveParcels(o) as ParcelShipment[]
  const units = o.items.reduce((s, it) => s + it.quantity, 0)
  const wh = parcels.find((p) => p.warehouse?.code)?.warehouse?.code
  const picked = parcels.length > 0 && parcels.every((p) => !['DRAFT', 'READY_TO_PICK', 'ON_HOLD'].includes(p.status))
  const stock = parcels.length > 0 && parcels.every(gone)
    ? { tone: 'success' as Tone, word: 'Shipped', sub: `${plural(units, 'unit')} left ${wh ?? 'the warehouse'}` }
    : parcels.some((p) => p.status === 'ON_HOLD')
      // A hold says nothing about picking: a parcel may have been packed before it was held.
      ? { tone: 'warning' as Tone, word: 'On hold', sub: 'A parcel of this order is on hold: see Parcels' }
      : picked
      ? { tone: 'success' as Tone, word: 'Picked', sub: `${plural(units, 'unit')} picked from ${wh ?? 'the warehouse'} for this order` }
      : { tone: 'neutral' as Tone, word: 'Not picked yet', sub: 'The holds for this order are listed in Stock' }
  const inv = o.fiscalInvoice
  const returns = o.returns ?? []
  return {
    stock,
    invoice: inv ? `Issued ${inv.invoiceNumber}` : 'Not issued yet',
    fiscal: inv ? `On ${day(inv.issuedAt)}` : o.isBusinessOrder ? 'Business invoice asked' : 'No business invoice asked',
    returns: returns.length ? `${plural(returns.length, 'return')} · latest ${returns[0].status.toLowerCase().replace(/_/g, ' ')}` : 'No returns for this order',
  }
}

/**
 * Where it is: the board's steps. A step that happened shows its time in the popup's one form (`when`, "Mon 7 Dec 21:14",
 * beside the label as the board draws it), never "2 days ago"; `at: null` = not yet; no `at` and no `when` = no time stored.
 */
export function lifeSteps(o: OverviewOrder, stateWord: string, now: number = Date.now()) {
  const parcels = liveParcels(o) as ParcelShipment[]
  const n = (p: ParcelShipment) => parcels.indexOf(p) + 1
  const label = parcels.find(needsLabel)
  const track = parcels.find(needsTracking)
  const packed = parcels.length > 0 && parcels.every((p) => !['DRAFT', 'READY_TO_PICK'].includes(p.status))
  const anyLabel = parcels.some((p) => !['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'ON_HOLD'].includes(p.status))
  const allGone = parcels.length > 0 && parcels.every(gone)
  const wh = parcels.find((p) => p.warehouse?.code)?.warehouse?.code
  const STATUS: Record<string, string> = { DRAFT: 'Not packed', READY_TO_PICK: 'Not packed', PICKED: 'Picked', PACKED: 'Packed', ON_HOLD: 'On hold', LABEL_PRINTED: 'Label printed', SHIPPED: 'Shipped', IN_TRANSIT: 'In transit', DELIVERED: 'Delivered' }
  const when = (iso: string | null | undefined) => timeWords(iso, now)
  type Step = { key: string; label: string; tone: Tone; at?: null; when?: string | null; detail: string }
  const steps: Step[] = [
    { key: 'ordered', label: 'Ordered', tone: 'success', when: when(o.purchaseDate), detail: `${channelWords(o.channel, o.marketplace)} · ${moneyWords(Number(o.totalPrice), o.currencyCode)}` },
    parcels.length
      ? { key: 'created', label: 'Shipment created', tone: 'success', detail: `${wh ?? 'No warehouse'} · ${plural(parcels.length, 'parcel')}` }
      : { key: 'created', label: 'Shipment created', tone: 'neutral', at: null, detail: 'Create shipment starts it' },
    { key: 'packed', label: 'Picked and packed', tone: packed ? 'success' : 'neutral', ...(packed ? {} : { at: null }),
      detail: parcels.map((p) => `Parcel ${n(p)}: ${STATUS[p.status] ?? p.status}`).join(' · ') || '—' },
    { key: 'label', label: 'Label or tracking', tone: label || track || !parcels.length ? (anyLabel ? 'info' : 'neutral') : 'success',
      ...(label || track || !parcels.length ? { at: null } : {}),
      detail: label ? `Parcel ${n(label)} needs a label` : track ? `Parcel ${n(track)} needs a tracking number` : '—' },
    { key: 'shipped', label: 'Shipped', tone: allGone ? 'success' : 'neutral', ...(allGone ? {} : { at: null }),
      detail: allGone ? `Tracking queued for ${chName(o)}` : o.shipByDate ? `Ship by ${inSentence(when(o.shipByDate))}` : 'No ship-by date' },
    { key: 'delivered', label: 'Delivered', tone: o.deliveredAt ? 'success' : 'neutral', ...(o.deliveredAt ? { when: when(o.deliveredAt) } : { at: null }),
      detail: o.latestDeliveryDate ? `Deliver by ${day(o.latestDeliveryDate)}` : `No delivery date from ${chName(o)}` },
  ]
  return { word: stateWord, steps }
}

const SHIP_BY_SOURCE: Record<string, (ch: string) => string> = {
  CHANNEL: (ch) => `Set by ${ch}`,
  HANDLING_TIME: () => 'From your handling time',
  BUSINESS_DAY_RULE: () => 'From your shipping-day rule',
}

export function shippingFacts(o: OverviewOrder, now: number = Date.now()) {
  const when = (iso: string | null | undefined) => timeWords(iso, now)
  const parcels = liveParcels(o) as ParcelShipment[]
  const wh = parcels.find((p) => p.warehouse?.code)?.warehouse
  const ch = chName(o)
  const tags = [...(o.tags ?? []).map((t) => ({ tone: 'neutral' as Tone, word: t.name })),
    ...(o.repeatBuyer?.otherOrders ? [{ tone: 'info' as Tone, word: 'Repeat buyer' }] : [])]
  const note = o.channel === 'SHOPIFY'
    ? (o.buyerNote ? { text: o.buyerNote.text, hint: 'From the Shopify order note' } : { text: 'None', hint: 'No note on the Shopify order' })
    : o.channel === 'AMAZON' ? { text: 'None', hint: 'Amazon sends no buyer note' } : { text: 'No note stored', hint: `Nexus does not store the ${ch} buyer message yet` }
  return {
    shipBy: when(o.shipByDate) ?? 'No ship-by date',
    shipBySource: o.shipByDate ? (SHIP_BY_SOURCE[o.shipBySource ?? '']?.(ch) ?? 'Source not known') : `Not sent by ${ch}`,
    deliverBy: day(o.latestDeliveryDate) ?? `Not sent by ${ch}`,
    ordered: when(o.purchaseDate) ?? 'Not known',
    from: wh?.code ?? 'Not chosen yet',
    fromHint: wh ? wh.name : 'Routing decides at Create shipment',
    flags: flagTags(o),
    tags: tags.length ? tags : [{ tone: 'neutral' as Tone, word: 'No tags' }],
    note,
  }
}

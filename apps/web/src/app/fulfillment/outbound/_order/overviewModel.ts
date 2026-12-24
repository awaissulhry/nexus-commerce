/**
 * Outbound v2 (U3, ov2/order-overview) — the Overview tab's words, pure (boards O07OrderOverview, O07OrderOverviewPhone).
 *
 *   itemsCard(o)      "2 lines · 2 units", each line (photo, title, SKU, variant, tags, line total, "1 × €189.00", VAT),
 *                     Items · Order total (+ shipping hint) · Tax
 *   stockFacts(o)     Stock (from the parcels: picked / not picked yet), Invoice (+ fiscal line), Returns
 *   shippingFacts(o)  Ship by (+ source), Deliver by, Ordered, Ships from, Flags, Order tags, Buyer note
 */
import { lineTotalOf } from '@nexus/shared/order-lines'
import { moneyWords } from '../../_lib/money'
import { channelWords, fulfilmentWord, type FulfilmentInput } from '../_lib/outboundWords'
import { gone, liveParcels, type OutboundOrder, type Tone } from './orderModalModel'
import type { OrderLineItem, ParcelShipment } from './parcelsModel'
import { crossLinkHref } from '../../_area/links'
import { dayWords, whenWords } from '../../_lib/whenWords'

export interface OverviewOrder extends OutboundOrder {
  items: ReadonlyArray<OrderLineItem & { price: number; lineTotal?: number; productId?: string | null; itVatRatePct?: number | string | null }>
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
  const itemsTotal = o.items.reduce((s, it) => s + lineTotalOf(it), 0)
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
      lineTotal: moneyWords(lineTotalOf(it), o.currencyCode),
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
    fiscal: inv ? `On ${dayWords(inv.issuedAt)}` : o.isBusinessOrder ? 'Business invoice asked' : 'No business invoice asked',
    returns: returns.length ? `${plural(returns.length, 'return')} · latest ${returns[0].status.toLowerCase().replace(/_/g, ' ')}` : 'No returns for this order',
  }
}


const SHIP_BY_SOURCE: Record<string, (ch: string) => string> = {
  CHANNEL: (ch) => `Set by ${ch}`,
  HANDLING_TIME: () => 'From your handling time',
  BUSINESS_DAY_RULE: () => 'From your shipping-day rule',
}

export function shippingFacts(o: OverviewOrder, now: number = Date.now()) {
  const parcels = liveParcels(o) as ParcelShipment[]
  const wh = parcels.find((p) => p.warehouse?.code)?.warehouse
  const ch = chName(o)
  const tags = [...(o.tags ?? []).map((t) => ({ tone: 'neutral' as Tone, word: t.name })),
    ...(o.repeatBuyer?.otherOrders ? [{ tone: 'info' as Tone, word: 'Repeat buyer' }] : [])]
  const note = o.channel === 'SHOPIFY'
    ? (o.buyerNote ? { text: o.buyerNote.text, hint: 'From the Shopify order note' } : { text: 'None', hint: 'No note on the Shopify order' })
    : o.channel === 'AMAZON' ? { text: 'None', hint: 'Amazon sends no buyer note' } : { text: 'No note stored', hint: `Nexus does not store the ${ch} buyer message yet` }
  return {
    shipBy: o.shipByDate ? whenWords(o.shipByDate, { now }) : 'No ship-by date',
    shipBySource: o.shipByDate ? (SHIP_BY_SOURCE[o.shipBySource ?? '']?.(ch) ?? 'Source not known') : `Not sent by ${ch}`,
    deliverBy: o.latestDeliveryDate ? dayWords(o.latestDeliveryDate, { now }) : `Not sent by ${ch}`,
    ordered: o.purchaseDate ? whenWords(o.purchaseDate, { now }) : 'Not known',
    from: wh?.code ?? 'Not chosen yet',
    fromHint: wh ? wh.name : 'Routing decides at Create shipment',
    flags: flagTags(o),
    tags: tags.length ? tags : [{ tone: 'neutral' as Tone, word: 'No tags' }],
    note,
  }
}

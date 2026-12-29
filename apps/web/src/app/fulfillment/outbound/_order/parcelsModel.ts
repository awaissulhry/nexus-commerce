/**
 * Outbound v2 (U3, ov2/order-parcels) — the Parcels tab's rules, pure (boards O08Parcels, O08ParcelsPhone). Node tests
 * import it; ParcelsTab.tsx only draws what it returns.
 *
 *   parcelList(o)             the order's live parcels, numbered as created ("Parcel 2 of 2"), the ones that need a
 *                             label or a tracking number first
 *   chosenRateIndex(p, rates) the rate the parcel's service already names, else the cheapest (rates come cheapest first)
 *   rateKey(r)                a rate's stable key (source:carrier:serviceName): a pick is kept by key, never by index
 *   labelBody(r)              the print-label body: the rate the person saw, so the server buys that one or refuses
 *   boughtWords / voidedWords the success words, read from the server's answer (not from the screen's guess)
 *   parcelView(o, p, ctx)     the card's words: status and upload tags, carrier · service, tracking, label cost, weight ·
 *                             size, warehouse and people, the lines, which actions it offers and why one is held
 *   voidWords / splitWords    the two confirms (void the label · move lines to a new parcel)
 */
import { moneyWords } from '../../_lib/money'
import { NO_TIME, whenInSentence, whenWords } from '../../_lib/whenWords'
import { statusTone } from '../../_ui/statusTone'
import { gone, liveParcels, needsLabel, needsTracking, shippable, type OrderShipment, type OutboundOrder, type Tone } from './orderModalModel'

/** A parcel as GET /fulfillment/outbound/orders/:id returns it (the Shipment row, its lines, events and names). */
export interface LabelExtras { signature?: boolean; insuredCents?: number; pack?: string; note?: string; rule?: string }

export interface ParcelShipment extends OrderShipment {
  serviceName?: string | null
  serviceCode?: string | null
  trackingCarrier?: string | null
  labelUrl?: string | null
  carrierShipmentId?: string | null
  weightGrams?: number | null
  lengthCm?: number | string | null
  widthCm?: number | string | null
  heightCm?: number | string | null
  heldReason?: string | null
  createdAt?: string
  labelPrintedAt?: string | null
  shippedAt?: string | null
  trackingPushedAt?: string | null
  trackingPushError?: string | null
  splitFromShipmentId?: string | null
  /** What the shipping rule that made the parcel also asks for (apps/api services/fulfillment/label-extras.ts). */
  labelExtras?: LabelExtras | null
  /** The row's version (every state move bumps it): part of a keyed step's intent, so a new label never replays an old answer. */
  version?: number | null
  pickedByName?: string | null
  packedByName?: string | null
  warehouse?: { code: string; name: string } | null
  items?: ReadonlyArray<{ id: string; sku: string; quantity: number }>
  trackingEvents?: ReadonlyArray<{ id: string; occurredAt: string; code?: string | null; description?: string | null; location?: string | null }>
}

/** An order line as the order read returns it (with the product's title, variant and photo). */
export interface OrderLineItem {
  id: string
  sku: string
  quantity: number
  title?: string | null
  variant?: string | null
  thumbnailUrl?: string | null
  product?: { name?: string | null; imageUrl?: string | null } | null
}

/** One rate of GET /fulfillment/shipments/:id/rates (cheapest first). */
export interface Rate {
  source: 'SENDCLOUD' | 'AMAZON_BUY_SHIPPING' | string
  carrier: string
  serviceName: string
  serviceCode: string
  priceEur: number
  /** The price's currency (B adds it to the rates read); missing → EUR, as the rates read sends today. */
  currencyCode?: string
  /** Amazon Buy Shipping: what Amazon says of its protection for this offer; missing = it said nothing. */
  protection?: { protected: boolean; lateRisk: boolean }
}

/** The rates read of one parcel: still reading, read (maybe none), or it failed. */
export type RatesRead = { state: 'reading' } | { state: 'read'; rates: Rate[] } | { state: 'failed'; why: string }

export const SOURCE_WORD: Record<string, string> = { AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping', SENDCLOUD: 'Sendcloud', MANUAL: 'Manual carrier' }

const STATUS_WORD: Record<string, string> = {
  DRAFT: 'Not packed', READY_TO_PICK: 'Not packed', PICKED: 'Picked', PACKED: 'Packed', ON_HOLD: 'On hold', LABEL_PRINTED: 'Label printed',
  SHIPPED: 'Shipped', IN_TRANSIT: 'In transit', DELIVERED: 'Delivered',
}

/** A parcel status in words and its tag tone (the word's, R4): the Parcels cards and the Activity rows say the same. */
export const STATUS: Record<string, [Tone, string]> = Object.fromEntries(
  Object.entries(STATUS_WORD).map(([status, word]) => [status, [statusTone(word), word]]),
)

export interface NumberedParcel { p: ParcelShipment; n: number }

/** The live parcels numbered in the order they were made; the ones that wait for a label or tracking come first. */
export function parcelList(o: OutboundOrder): NumberedParcel[] {
  // Layout B (visual pass §9): the cards in parcel order, as the boards draw them; the hero says which one needs work.
  return (liveParcels(o) as ParcelShipment[]).map((p, i) => ({ p, n: i + 1 }))
}

/** The rate the parcel's service already names (same source, same code, else same name), else 0 = the cheapest. */
export function chosenRateIndex(p: Pick<ParcelShipment, 'carrierCode' | 'serviceCode' | 'serviceName'>, rates: readonly Rate[]): { index: number; named: boolean } {
  const own = (r: Rate) => r.source === p.carrierCode
  let i = p.serviceCode ? rates.findIndex((r) => own(r) && r.serviceCode === p.serviceCode) : -1
  // A shipping rule keeps the service by its name, not by the carrier's number (as the server reads it: chosenServiceRate).
  if (i < 0 && p.serviceCode) i = rates.findIndex((r) => own(r) && r.serviceName.trim() === p.serviceCode!.trim())
  if (i < 0 && p.serviceName) i = rates.findIndex((r) => own(r) && r.serviceName === p.serviceName)
  return i >= 0 ? { index: i, named: true } : { index: 0, named: false }
}

/** "0.9 kg", "2.0 kg", "1.95 kg": one decimal at least, two at most (the board's form; the Customs tab's too). */
export const kgWords = (g: number) => `${(g / 1000).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} kg`
const cm = (v: number | string | null | undefined) => (v == null || v === '' ? null : Number(v))

export function weightWords(p: Pick<ParcelShipment, 'weightGrams'>): string {
  return p.weightGrams ? kgWords(p.weightGrams) : 'Not weighed yet'
}

export function sizeWords(p: Pick<ParcelShipment, 'lengthCm' | 'widthCm' | 'heightCm'>): string {
  const d = [cm(p.lengthCm), cm(p.widthCm), cm(p.heightCm)]
  if (d.some((x) => x == null || Number.isNaN(x) || x <= 0)) return 'Size not set'
  return `${d.map((x) => (x as number).toLocaleString('en-GB', { maximumFractionDigits: 1 })).join(' × ')} cm`
}

/**
 * Who picked and packed the parcel. With no names stored the words follow the parcel's status, never a guess: only a
 * parcel still to pick says "Not picked yet" (a Packed parcel with no stored name says so, it is not "not picked").
 */
export function peopleWords(p: Pick<ParcelShipment, 'pickedByName' | 'packedByName' | 'status'>): string {
  if (p.pickedByName && p.packedByName) return `Picked by ${p.pickedByName} · packed by ${p.packedByName}`
  if (p.packedByName) return `Packed by ${p.packedByName}`
  if (p.pickedByName) return `Picked by ${p.pickedByName}`
  if (p.status === 'DRAFT' || p.status === 'READY_TO_PICK') return 'Not picked yet'
  if (p.status === 'PICKED') return 'Picked · no name recorded'
  if (p.status === 'PACKED') return 'Packed · no name recorded'
  return 'No picker or packer recorded'
}

/** The upload of the tracking to the channel (the paced job's own marks on the parcel). */
export function uploadWords(p: ParcelShipment, channel: string): { tone: Tone; word: string; hint: string } {
  if (p.trackingPushError) return { tone: 'danger', word: 'Upload failed', hint: p.trackingPushError }
  if (p.trackingPushedAt) return { tone: 'success', word: 'Uploaded', hint: `${channel} has the tracking` }
  if (gone(p)) return { tone: 'info', word: 'Upload pending', hint: 'Nexus sends it in the next few minutes' }
  return { tone: 'neutral', word: 'Not sent yet', hint: `Sent to ${channel} when the parcel is marked shipped` }
}

export interface ParcelLine { key: string; title: string; sku: string; variant: string | null; image: string | null; qty: number; shipmentItemId: string | null }

/** The parcel's own lines with the order line's title and photo; a parcel without lines of its own carries the whole order. */
export function parcelLines(p: ParcelShipment, items: readonly OrderLineItem[]): ParcelLine[] {
  const bySku = new Map(items.map((it) => [it.sku, it]))
  const line = (sku: string, qty: number, shipmentItemId: string | null, key: string): ParcelLine => {
    const it = bySku.get(sku)
    return { key, sku, qty, shipmentItemId, title: it?.title || it?.product?.name || sku, variant: it?.variant ?? null,
      image: it?.thumbnailUrl ?? it?.product?.imageUrl ?? null }
  }
  if (p.items?.length) return p.items.map((s) => line(s.sku, s.quantity, s.id, s.id))
  return items.map((it) => line(it.sku, it.quantity, null, it.id))
}

export const SPLIT_ONE_UNIT = 'One unit in this parcel: nothing to split'
export const SPLIT_NO_LINES = 'This parcel has no lines of its own yet: open it in Pack to split it'

export interface ParcelView {
  id: string
  n: number
  title: string
  sub: string
  status: { tone: Tone; word: string }
  upload: { tone: Tone; word: string; hint: string }
  carrier: string
  carrierHint: string
  tracking: string
  trackingHint: string
  cost: string
  costHint: string
  weight: string
  size: string
  warehouse: string
  people: string
  lines: ParcelLine[]
  /** Compare rates and buy a label (not held, needs a label). */
  canRate: boolean
  /** The rate the card shows and the Buy button pays: the picked one, else the parcel's own, else the cheapest. */
  rateIndex: number | null
  buyPrice: number | null
  buyCurrency: string
  /** Split: shown for a parcel before its label; `splitHeld` holds it with the reason. */
  canSplit: boolean
  splitHeld: string | null
  needsTracking: boolean
  labelled: boolean
  /** Print label: the stored label PDF; held for a manual carrier (it has none). */
  labelUrl: string | null
  printHeld: string | null
  canVoid: boolean
  voidInSellerCentral: boolean
  voidRule: string
  gone: boolean
  held: string | null
}

export interface ParcelContext {
  channel: string
  total: number
  rates?: RatesRead
  /** The rate the person picked on this card (its rateKey), before it is saved. */
  picked?: string | null
  /** The clock for "Today 10:12" (R5). Default: now. */
  now?: number
}

/** A rate's stable key. Offer ids change on every read, list positions change when the rates are read again. */
export function rateKey(r: Pick<Rate, 'source' | 'carrier' | 'serviceName'>): string {
  return `${r.source}:${r.carrier}:${r.serviceName}`
}

/** The index of the picked rate in this read, or null when the pick is not in it (any more). */
export function pickedIndex(rates: readonly Rate[], picked: string | null | undefined): number | null {
  if (!picked) return null
  const i = rates.findIndex((r) => rateKey(r) === picked)
  return i >= 0 ? i : null
}

/** POST /shipments/:id/print-label body: the server re-quotes, buys this rate at most at this price, or refuses (409). */
export function labelBody(r: Rate) {
  return { source: r.source, serviceName: r.serviceName, carrier: r.carrier, priceCents: Math.round(r.priceEur * 100), currencyCode: r.currencyCode ?? 'EUR' }
}

/** A parcel's state in a keyed step's intent name: version, else the label's own marks. */
export function parcelStamp(p: Pick<ParcelShipment, 'version' | 'labelPrintedAt' | 'carrierShipmentId' | 'status'>): string {
  return p.version != null ? `v${p.version}` : `${p.status}:${p.labelPrintedAt ?? ''}:${p.carrierShipmentId ?? ''}`
}

/**
 * The Idempotency intent of a label purchase: parcel + its state + rate + the exact price sent. The Parcels tab and the
 * Ship queue's "Shipment created" banner use this one name, so a press in either place for the same parcel, rate and
 * price replays the first answer instead of buying twice.
 */
export function labelIntent(
  p: Pick<ParcelShipment, 'id' | 'version' | 'labelPrintedAt' | 'carrierShipmentId' | 'status'>,
  rate: Pick<Rate, 'source' | 'carrier' | 'serviceName'>,
  body: { priceCents: number; currencyCode: string },
): string {
  return `print-label:${p.id}:${parcelStamp(p)}:${rateKey(rate)}:${body.priceCents}:${body.currencyCode}`
}

export function parcelView(o: OutboundOrder & { items: readonly OrderLineItem[] }, { p, n }: NumberedParcel, ctx: ParcelContext): ParcelView {
  const lines = parcelLines(p, o.items)
  const units = lines.reduce((s, l) => s + l.qty, 0)
  const label = needsLabel(p)
  const track = needsTracking(p)
  const manual = p.carrierCode === 'MANUAL'
  const held = p.status === 'ON_HOLD'
  const rates = ctx.rates?.state === 'read' ? ctx.rates.rates : []
  const own = rates.length ? chosenRateIndex(p, rates) : null
  const pickedAt = pickedIndex(rates, ctx.picked)
  const rateIndex = label && rates.length ? (pickedAt ?? own!.index) : null
  const rate = rateIndex != null ? rates[rateIndex] : null
  const source = SOURCE_WORD[p.carrierCode] ?? p.carrierCode
  const parent = p.splitFromShipmentId ? (liveParcels(o) as ParcelShipment[]).findIndex((x) => x.id === p.splitFromShipmentId) : -1
  const status = STATUS[p.status] ?? (['neutral', p.status] as [Tone, string])

  let carrier: string
  let carrierHint: string
  if (manual) {
    carrier = `Manual carrier${p.trackingCarrier ? ` · ${p.trackingCarrier}` : ''}`
    carrierHint = 'You hand it to the carrier'
  } else if (label && rate) {
    carrier = `${SOURCE_WORD[rate.source] ?? rate.source} · ${rate.serviceName}`
    carrierHint = pickedAt != null && pickedAt !== own!.index ? 'You picked this rate'
      : own!.named ? 'The service set on the parcel' : 'Cheapest rate'
  } else if (label) {
    carrier = p.serviceName ? `${source} · ${p.serviceName}` : source
    carrierHint = p.serviceName ? 'The service set on the parcel' : 'No service set yet: compare rates'
  } else {
    carrier = p.serviceName ? `${source} · ${p.serviceName}` : source
    carrierHint = p.labelPrintedAt ? `Bought ${whenInSentence(p.labelPrintedAt, { now: ctx.now })}` : 'Label bought'
  }

  // Before the label the parcel's cost is only an estimate: the card shows the chosen rate's price instead.
  // R12 (lead ruling 12-11, as Shipments): a stored 0 is no cost, never "€0.00"; "—" with "No cost stored".
  const bought = !label && p.costCents != null && p.costCents > 0
  const costHint = bought
    ? (p.carrierCode === 'AMAZON_BUY_SHIPPING' ? 'Label price from Amazon' : p.carrierCode === 'SENDCLOUD' ? 'Label price from Sendcloud' : 'Label price')
    : label ? (rate ? 'Price of the chosen rate; paid when you buy' : 'Compare rates to see the price') : NO_COST
  const cost = bought ? moneyWords(p.costCents! / 100, p.currencyCode) : rate ? moneyWords(rate.priceEur, rate.currencyCode ?? 'EUR') : '—'

  const labelled = shippable(p) && !track
  return {
    id: p.id,
    n,
    title: `Parcel ${n}${ctx.total > 1 ? ` of ${ctx.total}` : ''}`,
    sub: `${parent >= 0 ? `Split from parcel ${parent + 1} · ` : ''}${units} ${units === 1 ? 'unit' : 'units'}`,
    status: { tone: status[0], word: status[1] },
    upload: uploadWords(p, ctx.channel),
    carrier,
    carrierHint,
    tracking: p.trackingNumber || '—',
    trackingHint: p.trackingNumber ? (manual ? 'Typed by hand' : 'From the label') : manual ? (gone(p) ? 'It left without one: type it below' : 'Enter it below') : 'Comes with the label',
    cost,
    costHint,
    weight: weightWords(p),
    size: sizeWords(p),
    warehouse: p.warehouse?.code ?? 'No warehouse',
    people: peopleWords(p),
    lines,
    canRate: label && !held,
    rateIndex,
    buyPrice: rate ? rate.priceEur : null,
    buyCurrency: rate?.currencyCode ?? 'EUR',
    canSplit: (label || track) && !held,
    splitHeld: !p.items?.length ? SPLIT_NO_LINES : units <= 1 ? SPLIT_ONE_UNIT : null,
    needsTracking: track,
    labelled,
    labelUrl: p.labelUrl ?? null,
    printHeld: labelled && !p.labelUrl ? (manual ? 'A manual carrier has no label: hand the parcel over with its tracking' : 'No label file is stored for this parcel') : null,
    canVoid: p.status === 'LABEL_PRINTED' && (p.carrierCode !== 'AMAZON_BUY_SHIPPING' || !!p.carrierShipmentId),
    voidInSellerCentral: p.status === 'LABEL_PRINTED' && p.carrierCode === 'AMAZON_BUY_SHIPPING' && !p.carrierShipmentId,
    voidRule: manual ? 'No label was bought: Mark shipped sends the tracking you typed.'
      : p.carrierCode === 'AMAZON_BUY_SHIPPING'
        ? 'Void before the carrier collects it: Amazon refunds a Buy Shipping label voided before pickup.'
        : 'Void before the carrier collects it: Sendcloud cancels the label when the carrier allows it.',
    gone: gone(p),
    held: held ? (p.heldReason || 'held from the order') : null,
  }
}

/** The rate cards of a parcel: words, badges, aria. */
export function rateCards(rates: readonly Rate[], chosen: number, own: { index: number; named: boolean }) {
  return rates.map((r, i) => {
    const badges: Array<{ tone: Tone; word: string }> = []
    if (i === 0) badges.push({ tone: 'success', word: 'Cheapest' })
    if (own.named && i === own.index) badges.push({ tone: 'info', word: 'On the parcel' })
    if (r.protection?.protected) badges.push({ tone: 'info', word: 'Protected' })
    if (r.protection?.lateRisk) badges.push({ tone: 'warning', word: 'Late delivery risk' })
    return { key: rateKey(r), service: r.serviceName, via: `${SOURCE_WORD[r.source] ?? r.source} · ${r.carrier}`,
      price: moneyWords(r.priceEur, r.currencyCode ?? 'EUR'), badges, checked: i === chosen, aria: `${r.serviceName}, ${moneyWords(r.priceEur, r.currencyCode ?? 'EUR')}` }
  })
}

/** The button of a parcel that gets no label from Nexus. */
export const OWN_COURIER = 'I use my own courier'
/** What was done with a typed number. After the parcel left it goes to the channel at once; before, with "Mark shipped". */
export function trackingSaved(body: { upload?: { queued: boolean; reason?: string } } | null, number: string, channel: string, left: boolean): { tone: 'success' | 'warning'; title: string; desc: string } {
  if (!left) return { tone: 'success', title: 'Tracking saved', desc: `${number}. Mark the parcel shipped to send it to ${channel}.` }
  return body?.upload?.queued === false ? { tone: 'warning', title: `Saved, but ${channel} does not hear it`, desc: `${number}: ${body.upload.reason ?? 'no message was made'}.` }
    : { tone: 'success', title: 'Tracking saved', desc: `${number}. ${channel} hears it in the next few minutes.` }
}

/** The PATCH /shipments/:id/service body for a picked rate (the parcel's carrier is the rate's source). */
export function serviceBody(r: Rate) {
  return { carrierCode: r.source, serviceCode: r.serviceCode, serviceName: r.serviceName }
}

/** The shipment the server answers with (print-label 200, void-label 200). */
export interface ShipmentAnswer { status?: string; serviceName?: string | null; costCents?: number | null; currencyCode?: string | null; trackingNumber?: string | null }

/** "Label bought: <service> · <price>" from the bought shipment; the screen's rate is never shown as what was paid. */
export function boughtWords(body: ShipmentAnswer | null, n: number): { title: string; desc: string } {
  const price = body?.costCents != null ? moneyWords(body.costCents / 100, body.currencyCode ?? 'EUR') : null
  const what = [body?.serviceName, price].filter(Boolean).join(' · ')
  return {
    title: what ? `Label bought: ${what}` : 'Label bought',
    desc: `Parcel ${n} has its tracking number${body?.trackingNumber ? ` ${body.trackingNumber}` : ''}. Print the label, then mark it shipped.`,
  }
}

/** "Parcel 2 is Packed again" with the status the server set (Packed or Not packed). */
export function voidedWords(body: ShipmentAnswer | null, n: number): { title: string; desc: string } {
  const word = body?.status ? STATUS[body.status]?.[1] : undefined
  return {
    title: 'Label voided',
    desc: `${word ? `Parcel ${n} is ${word} again.` : `Parcel ${n} has no label now.`} Compare rates and buy a new label when ready.`,
  }
}

export function voidWords(v: Pick<ParcelView, 'n'>, p: ParcelShipment, channel: string) {
  const src = SOURCE_WORD[p.carrierCode] ?? p.carrierCode
  return {
    title: `Void the label of parcel ${v.n}?`,
    sub: [src, p.serviceName, p.costCents != null ? moneyWords(p.costCents / 100, p.currencyCode) : null].filter(Boolean).join(' · '),
    list: [
      p.carrierCode === 'AMAZON_BUY_SHIPPING' ? 'Amazon refunds the label if the carrier has not collected it yet' : 'Sendcloud cancels it if the carrier allows it',
      'The parcel goes back to Packed; its tracking number and cost are cleared',
      `Nothing was sent to ${channel} yet`,
    ],
  }
}

/** The split confirm's button: how many lines move to which new parcel, or why it cannot. */
export function splitWords(lines: readonly ParcelLine[], ticked: ReadonlySet<string>, total: number): { yes: string; ok: boolean } {
  const moving = lines.filter((l) => ticked.has(l.key)).length
  if (!moving || moving === lines.length) return { yes: 'Tick some lines, not all', ok: false }
  return { yes: `Move ${moving} ${moving === 1 ? 'line' : 'lines'} to parcel ${total + 1}`, ok: true }
}

/** The tracking events of a shipped parcel: Marked shipped, then the carrier's scans (newest first), or the wait for one. */
export function parcelEvents(p: ParcelShipment, channel: string, now: number = Date.now()) {
  const scans = (p.trackingEvents ?? []).filter((e) => e.code !== 'ANNOUNCED')
  // A step's time in the popup's one form (R5, `when`), never "2 days ago"; `at: null` = not yet.
  type Step = { key: string; label: string; tone: Tone; at?: null; when?: string | null; detail?: string }
  const when = (iso: string | null | undefined) => { const w = whenWords(iso, { now }); return w === NO_TIME ? null : w }
  const shipped: Step = { key: 'shipped', label: 'Marked shipped', tone: 'success', when: when(p.shippedAt), detail: `Tracking queued for ${channel}` }
  // No scan yet: the board's two steps (shipped, then the wait). Scans: newest first, shipped last.
  if (!scans.length) return [shipped, { key: 'wait', label: 'Waiting for the first carrier scan', tone: 'neutral', at: null }] as Step[]
  return [...scans.map((e): Step => ({ key: e.id, label: e.description || e.code || 'Carrier scan', tone: 'info', when: when(e.occurredAt), detail: e.location ?? undefined })), shipped]
}

/** R12 (lead ruling 12-11): the words under "—" when no label cost is stored (Shipments says the same). */
export const NO_COST = 'No cost stored'

const by = (x: LabelExtras): string => (x.rule ? `The rule “${x.rule}”` : 'A shipping rule')
/** Under the prices of a parcel: what its rule asks the carrier for, and that only Amazon's labels get it. Null = nothing. */
export function extrasNote(x: LabelExtras | null | undefined): string | null {
  const asks = [x?.signature && 'a signature', x?.insuredCents && `insurance up to ${moneyWords(x.insuredCents / 100, 'EUR', { decimals: 'auto' })}`].filter(Boolean)
  return x && asks.length ? `${by(x)} asks for ${asks.join(' and ')}. The Amazon Buy Shipping prices include it. A Sendcloud label does not get it.` : null
}
/** At the pack station: which box and which words the rule wants on the parcel. Null = nothing. */
export function packNote(x: LabelExtras | null | undefined): string | null {
  const asks = [x?.pack && `Pack it in “${x.pack}”`, x?.note && `put “${x.note}” on it`].filter(Boolean).join(' and ')
  return x && asks ? `${asks.charAt(0).toUpperCase()}${asks.slice(1)}. ${by(x)} says so.` : null
}

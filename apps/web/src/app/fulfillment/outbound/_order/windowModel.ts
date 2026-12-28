/**
 * The next shipping step of an order (`heroOf`: hold, parcel, label, tracking, hand over, on the way, delivered), the words of its
 * uploads to the channel and the marks on a tab. Pure; the order window (`orders/_window/useShipping.tsx`) draws it.
 */
import type { NextAction, OrderBlocker, OrderSteps, UploadView, WindowShortLine, WindowTab } from '@nexus/shared/outbound-order-window'
import { durationWords, hoursBetween, lateWords } from '../../_lib/ageWords'
import { moneyWords } from '../../_lib/money'
import { channelWords, fulfilmentWord, STATE_NAMES, type FulfilmentInput } from '../_lib/outboundWords'
import { crossLinkHref } from '../../_area/links'
import { outboundHref } from '../_lib/outboundRoutes'
import { whenInSentence } from '../../_lib/whenWords'
import { gone, liveParcels, needsLabel, needsTracking, shippable, type OutboundOrder, type Tone } from './orderModalModel'
import { SOURCE_WORD, type ParcelShipment } from './parcelsModel'

/** The order read with the window's facts (all optional: an older API answers without them). */
export interface WindowOrder extends OutboundOrder {
  shipments: readonly (ParcelShipment & { trackingUrl?: string | null; voidUnconfirmed?: boolean; firstScanAt?: string | null; lastScanAt?: string | null })[]
  items: ReadonlyArray<{ id?: string; sku: string; quantity: number; price?: number; lineTotal?: number; productId?: string | null }>
  purchaseDate?: string | null
  latestDeliveryDate?: string | null
  shipBySource?: string | null
  tags?: ReadonlyArray<{ id: string; name: string }>
  fiscalInvoice?: { invoiceNumber: string; issuedAt: string } | null
  returns?: ReadonlyArray<{ rmaNumber?: string | null; status: string }>
  shipTo?: { countryCode?: string | null } | null
  stockState?: 'READY' | 'SHORT' | null
  shortUnits?: number | null
  shortLines?: WindowShortLine[] | null
  steps?: OrderSteps
  hold?: { shipmentId: string; reason: string | null; heldAt: string | null } | null
  snooze?: { until: string; byName: string | null } | null
  /** The parcel stands still: the buyer was asked, or somebody holds it. Ends by itself at `until`. */
  wait?: { until: string | null; reason: string; byName: string | null } | null
  /** A cancel is open at the channel; NOT_SURE = a person says what the channel shows. */
  cancel?: { state: 'ASKED' | 'NOT_SURE'; reason: string } | null
  /** A person blocked this buyer: "This buyer is blocked by M. Prova, on Thu 24 Dec". */
  block?: { reason: string } | null
  uploads?: UploadView[]
  customsReady?: boolean | null
  blockers?: OrderBlocker[]
  nextAction?: NextAction | null
  lastScan?: { shipmentId: string; at: string; code: string; description: string | null; location: string | null } | null
}

export type HeroIcon = 'alert' | 'pause' | 'go' | 'ok'

/** What the hero's ONE button does. `buy` words its price from the chosen rate (OrderModal). */
export type HeroAction =
  | { kind: 'create' }
  | { kind: 'create_anyway' }
  | { kind: 'ship_what_we_have' }
  | { kind: 'release' }
  | { kind: 'end_wait' }
  | { kind: 'ship_anyway' }
  | { kind: 'settle_cancel' }
  | { kind: 'wake' }
  | { kind: 'buy'; shipmentId: string; n: number; of: number }
  | { kind: 'tracking'; shipmentId: string }
  | { kind: 'ship'; ids: string[] }
  | { kind: 'deliver' }
  | { kind: 'send_missing'; shipmentIds: string[] }
  | { kind: 'check_void'; shipmentId: string }
  | { kind: 'edit_address' }
  | { kind: 'link'; href: string; external: boolean; title: string }

export interface Hero {
  tone: Tone
  icon: HeroIcon
  title: string
  desc: string
  action: HeroAction | null
  /** The button's words (`buy`: without the price; OrderModal adds it). */
  label: string | null
}

export interface HeroContext {
  now: number
  /** The channel's display name ("eBay", "Amazon"). */
  channel: string
}
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN)

/** "Late 21 h" / "Due today" / "Due tomorrow" / '' — the hero's urgency words (R-V2 units). */
export function urgencyWords(o: Pick<WindowOrder, 'shipByDate'>, now: number): string {
  const t = ms(o.shipByDate)
  if (!Number.isFinite(t)) return ''
  if (t < now) return lateWords((now - t) / 3_600_000)
  const day = (x: number) => { const d = new Date(x); d.setHours(0, 0, 0, 0); return d.getTime() }
  const days = Math.round((day(t) - day(now)) / 86_400_000)
  return days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : ''
}

const isLate = (o: Pick<WindowOrder, 'shipByDate'>, now: number) => Number.isFinite(ms(o.shipByDate)) && ms(o.shipByDate) < now
const flowTone = (o: WindowOrder, now: number): Tone => (isLate(o, now) ? 'danger' : 'info')
const flowIcon = (o: WindowOrder, now: number): HeroIcon => (isLate(o, now) ? 'alert' : 'go')
const lower = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s)

function numbered(o: WindowOrder) {
  const live = liveParcels(o) as WindowOrder['shipments'][number][]
  return { live, n: (id: string) => live.findIndex((p) => p.id === id) + 1 }
}

/** Upload rows of parcels that left with no tracking message at all (Tracking › Missing). */
export function missingUploads(o: WindowOrder): UploadView[] {
  const left = new Set((liveParcels(o) as ParcelShipment[]).filter(gone).map((p) => p.id))
  return (o.uploads ?? []).filter((u) => u.state === 'MISSING' && left.has(u.shipmentId))
}

function stockTitle(lines: readonly WindowShortLine[]): string {
  return `Can't ship: ${lines.map((l) => (l.reason === 'UNLINKED' ? `${l.sku} has no product linked` : `${Math.max(0, l.need - l.have)} of ${l.need} ${l.sku} short`)).join(', ')}`
}

function linesCovered(n: number): string {
  return n === 1 ? 'the line' : n === 2 ? 'both lines' : `all ${n} lines`
}

/** The ONE next step. Order = the API's blockers (most urgent first), then the flow. */
export function heroOf(o: WindowOrder, ctx: HeroContext): Hero {
  const { now, channel } = ctx
  const { live, n } = numbered(o)
  const urgent = urgencyWords(o, now)
  const blockers = o.blockers ?? []
  const next = o.nextAction ?? null
  const first = blockers[0]
  const shortLines = o.shortLines ?? []
  const waitingUploads = blockers.filter((b) => b.kind === 'upload_waiting')

  if (o.cancelledAt || o.status === 'CANCELLED') {
    return { tone: 'neutral', icon: 'ok', title: 'Cancelled', desc: 'The order is cancelled: nothing to ship.', action: null, label: null }
  }

  if (first?.kind === 'cancel_open') {
    return o.cancel?.state === 'NOT_SURE'
      ? { tone: 'danger', icon: 'alert', title: `Not sure if ${channel} cancelled it`, desc: `${channel} gave no clear answer, and Nexus never asks twice. Look at the order on ${channel}, then say what you saw. Do not ship it before.`, action: { kind: 'settle_cancel' }, label: 'Say what you saw' }
      : { tone: 'warning', icon: 'pause', title: `${channel} works on the cancel`, desc: 'Do not ship it. Nexus reads the answer by itself: the order is cancelled then, or it says why not.', action: null, label: null }
  }

  if (first?.kind === 'buyer_blocked') {
    return { tone: 'warning', icon: 'pause', title: first.words.replace(/[.!?]+$/, ''), desc: `No new label until you decide: ship it anyway, or cancel the order.${urgent ? ` ${urgent}.` : ''}`, action: { kind: 'ship_anyway' }, label: 'Ship anyway' }
  }

  if (first?.kind === 'waits') {
    const until = o.wait?.until ? whenInSentence(o.wait.until, { now }) : null
    // A person holds a late order that has no parcel yet: no time ends that, only Release.
    if (!until) return {
      tone: 'warning', icon: 'pause', title: `${o.wait?.byName ?? 'Somebody'} holds this order`,
      desc: `${(o.wait?.reason ?? first.words).replace(/[.!?]+$/, '')}. No parcel and no label until somebody releases it${urgent ? ` (${lower(urgent)})` : ''}.`,
      action: { kind: 'end_wait' }, label: 'Release',
    }
    return {
      tone: 'warning', icon: 'pause', title: `The parcel waits until ${until}`,
      desc: `${(o.wait?.reason ?? first.words).replace(/[.!?]+$/, '')}. Nobody can print its label before that. Then it ships as ordered${urgent ? ` (${lower(urgent)})` : ''}.`,
      action: { kind: 'end_wait' }, label: 'Release',
    }
  }

  if (first?.kind === 'void_unconfirmed') {
    const id = first.shipmentId ?? ''
    return { tone: 'warning', icon: 'alert', title: `Not sure the label of parcel ${n(id)} was voided`,
      desc: 'Nexus is not sure the label was voided at the carrier. Check it at the carrier, then say what you found in Parcels.',
      action: { kind: 'check_void', shipmentId: id }, label: 'Check the void' }
  }

  if (first?.kind === 'hold') {
    const p = live.find((x) => x.id === first.shipmentId)
    const reason = o.hold?.reason?.trim() || p?.heldReason?.trim() || 'no reason stored'
    const at = o.hold?.heldAt ?? first.since
    const which = live.length > 1 ? `parcel ${n(first.shipmentId ?? '')}` : 'the parcel'
    const short = o.stockState === 'SHORT'
    return {
      tone: 'warning', icon: 'pause',
      title: `${STATE_NAMES.onHold}: ${reason}`,
      desc: `${at ? `Held ${whenInSentence(at, { now })}. ` : ''}${short ? 'Stock is still short: releasing sends it to pick without it. ' : ''}Release sends ${which} back to Not packed; then pick, pack and buy the label.`,
      action: { kind: 'release' }, label: next?.kind === 'release' ? next.label : 'Release',
    }
  }

  if (first?.kind === 'snoozed') {
    const until = o.snooze?.until
    return { tone: 'neutral', icon: 'pause', title: `Snoozed${until ? ` until ${whenInSentence(until, { now })}` : ''}${o.snooze?.byName ? ` by ${o.snooze.byName}` : ''}`,
      desc: `It comes back to the Ship queue then.${urgent ? ` ${urgent}.` : ''} Wake brings it back now.`, action: { kind: 'wake' }, label: 'Wake' }
  }

  if (first?.kind === 'stock') {
    const nothing = shortLines.length > 0 && shortLines.length === o.items.length && shortLines.every((l) => l.have === 0)
    const part = next?.kind === 'ship_what_we_have'
    return {
      tone: 'danger', icon: 'alert', title: stockTitle(shortLines),
      desc: `${nothing ? 'Nothing of this order is in stock yet, so there is no part to ship. ' : ''}${urgent ? `${urgent}. ` : ''}${part
        ? 'Ship what we have sends the lines in stock now; the rest waits On hold for the stock.'
        : 'Create anyway… makes the shipment now; it waits in To pick for the stock.'}`,
      action: part ? { kind: 'ship_what_we_have' } : { kind: 'create_anyway' }, label: part ? 'Ship what we have' : 'Create anyway…',
    }
  }

  if (first?.kind === 'address') {
    return { tone: 'danger', icon: 'alert', title: 'The ship-to address has no country', desc: 'No label and no customs form without it. Change the address; nothing is sent to the channel.',
      action: { kind: 'edit_address' }, label: 'Change address' }
  }

  if (first?.kind === 'customs') {
    const country = o.shipTo?.countryCode ?? 'The destination'
    const track = live.find(needsTracking)
    const pid = next?.productId ?? null
    const sku = /^(\S+) has no HS code/.exec(first.words)?.[1]
    return {
      tone: 'danger', icon: 'alert',
      title: sku ? `Customs: ${sku} has no HS code` : `Customs: ${first.words.replace(/ \(.*\)$/, '')}`,
      desc: `${country} is outside the EU: the carrier refuses the parcel without it. Set it on the product; then ${track ? 'save the tracking of the manual carrier.' : 'print the customs form.'}`,
      action: pid ? { kind: 'link', href: crossLinkHref('product', pid), external: false, title: 'Opens Product in Nexus' } : null,
      label: pid ? 'Add HS code' : null,
    }
  }

  if (first?.kind === 'upload_failed') {
    const u = (o.uploads ?? []).find((x) => x.shipmentId === first.shipmentId)
    return { tone: 'danger', icon: 'alert', title: `Tracking upload to ${channel} failed`,
      desc: `${live.length > 1 ? `Parcel ${n(first.shipmentId ?? '')}: ` : ''}${u?.lastError ?? first.words}. Retry it in Tracking to channels.`,
      action: { kind: 'link', href: outboundHref('tracking', { tab: 'failed', q: o.channelOrderId }), external: false, title: 'Opens Tracking to channels, Failed' },
      label: 'Open in Tracking' }
  }

  // Board O10 frame 5: a parcel left with no tracking message for the channel → ours to fix first.
  const missing = missingUploads(o)
  if (missing.length && (!next || next.kind === 'check_carrier' || next.kind === 'mark_delivered')) {
    const p = live.find((x) => x.id === missing[0].shipmentId)
    const noScan = blockers.find((b) => b.kind === 'no_scan')
    const noScanH = noScan?.since ? hoursBetween(noScan.since, now) : null
    return {
      tone: 'danger', icon: 'alert',
      title: `${noScanH != null ? `No carrier scan for ${durationWords(noScanH)} · t` : 'T'}racking never reached ${channel}`,
      desc: `${[p?.serviceName, p?.trackingNumber].filter(Boolean).join(' ') || 'The parcel'}: no tracking message was made, so ${channel} and the buyer see none.`,
      action: { kind: 'send_missing', shipmentIds: missing.map((u) => u.shipmentId) }, label: `Send tracking to ${channel}`,
    }
  }

  if (first?.kind === 'no_scan') {
    const p = live.find((x) => x.id === first.shipmentId)
    const h = first.since ? hoursBetween(first.since, now) : null
    const scanned = !!p?.lastScanAt
    const up = (o.uploads ?? []).find((u) => u.shipmentId === first.shipmentId)
    const upWords = up ? (up.state === 'SUCCESS' ? `Tracking sent to ${channel}.` : `Tracking ${up.state === 'MISSING' ? 'never queued for' : 'queued for'} ${channel}${up.waitedMs != null && up.state !== 'MISSING' ? ` (waiting ${durationWords(up.waitedMs / 3_600_000)})` : ''}.`) : ''
    const carrier = p?.trackingCarrier || p?.serviceName?.split(' ')[0] || 'carrier'
    return {
      tone: 'warning', icon: 'alert',
      title: `${STATE_NAMES.noCarrierScan} for ${durationWords(h)}${live.length > 1 ? ` · parcel ${n(first.shipmentId ?? '')}` : ''}`,
      desc: `${p?.shippedAt ? `Shipped ${whenInSentence(p.shippedAt, { now })}` : 'Shipped'}${p?.trackingNumber ? ` with ${[p.serviceName, p.trackingNumber].filter(Boolean).join(' ')}` : ''}${scanned ? `; last scan ${whenInSentence(p!.lastScanAt, { now })}` : ''}. ${upWords} Ask the carrier where it is.`.replace(/\s+/g, ' ').trim(),
      action: p?.trackingUrl ? { kind: 'link', href: p.trackingUrl, external: true, title: 'Opens the carrier\'s tracking page' }
        : { kind: 'link', href: outboundHref('shipments', { tab: 'exceptions', q: o.channelOrderId }), external: false, title: 'Opens Shipments, Exceptions' },
      label: p?.trackingUrl ? `Open ${carrier} tracking` : 'Open in Shipments',
    }
  }

  // The flow: no blocker with a fix.
  const waitNote = waitingUploads.length ? ` ${waitingUploads[0].words.replace(/\b(\d+) days\b/, '$1 d')}.` : ''
  if (!live.length) {
    const covered = o.stockState === 'READY' ? `Stock covers ${linesCovered(o.items.length)}. ` : ''
    return { tone: flowTone(o, now), icon: flowIcon(o, now), title: `${urgent ? `${urgent} · ` : ''}Ready to ship`,
      desc: `${covered}The carrier rates show once the shipment exists.`, action: { kind: 'create' }, label: 'Create shipment' }
  }
  const label = live.find((p) => needsLabel(p) && p.status !== 'ON_HOLD')
  if (label) {
    const others = live.filter((p) => p.id !== label.id && p.status === 'LABEL_PRINTED')
    const k = n(label.id)
    const service = label.serviceName ? `${SOURCE_WORD[label.carrierCode] ?? label.carrierCode} · ${label.serviceName}` : 'No service set yet'
    return {
      tone: flowTone(o, now), icon: flowIcon(o, now),
      title: `${live.length > 1 ? `Parcel ${k} needs a label` : 'Label to buy'}${urgent ? ` · ${lower(urgent)}` : ''}`,
      desc: `${others.length ? `Parcel ${n(others[0].id)} has its label (printed ${whenInSentence(others[0].labelPrintedAt, { now })}). ` : ''}Parcel ${k}: ${service}. Other rates in Parcels.`,
      action: { kind: 'buy', shipmentId: label.id, n: k, of: live.length }, label: 'Buy label',
    }
  }
  const track = live.find(needsTracking)
  if (track) {
    return { tone: flowTone(o, now), icon: 'go', title: `Tracking to enter · manual carrier${urgent ? ` · ${lower(urgent)}` : ''}`,
      desc: 'Type the number from the carrier\'s receipt in Parcels and save it there.', action: { kind: 'tracking', shipmentId: track.id }, label: 'Enter tracking' }
  }
  const ship = live.filter((p) => shippable(p) && !needsTracking(p))
  if (ship.length) {
    return { tone: flowTone(o, now), icon: 'go', title: `Ready to hand over${urgent ? ` · ${lower(urgent)}` : ''}`,
      desc: `${ship.some((p) => p.carrierCode === 'MANUAL') ? (ship.length > 1 ? `All ${ship.length} parcels are ready.` : 'The parcel has its tracking number.') : ship.length > 1 ? `All ${ship.length} labels are printed.` : 'The label is printed.'} Mark shipped when the carrier collects; the tracking goes to ${channel}.`,
      action: { kind: 'ship', ids: ship.map((p) => p.id) }, label: ship.length > 1 ? `Mark ${ship.length} parcels shipped` : 'Mark shipped' }
  }
  if (live.every(gone) && !o.deliveredAt && live.some((p) => p.status !== 'DELIVERED')) {
    const scan = o.lastScan
    const sent = (o.uploads ?? []).every((u) => u.state === 'SUCCESS')
    return { tone: 'info', icon: 'go', title: 'On the way',
      desc: `${scan ? `Last scan ${whenInSentence(scan.at, { now })}${scan.description ? `: ${scan.description}` : ''}${scan.location ? `, ${scan.location}` : ''}.` : 'Waiting for the first carrier scan.'} Tracking ${sent ? 'sent to' : 'queued for'} ${channel}.${waitNote}`,
      action: { kind: 'deliver' }, label: 'Mark delivered' }
  }
  if (live.every(gone)) return { tone: 'success', icon: 'ok', title: 'Delivered', desc: 'Nothing left to do.', action: null, label: null }
  return { tone: 'neutral', icon: 'go', title: 'In progress', desc: 'The parcels move on in Pick and Pack.', action: null, label: null }
}

export interface TabFlag { tone: Tone; word: string }

/** A flag only where a tab holds a blocker (board O10): Parcels on hold / void unclear, Customs HS code, Activity upload. */
export function tabFlags(o: WindowOrder | null): Partial<Record<WindowTab, TabFlag>> {
  if (!o) return {}
  const out: Partial<Record<WindowTab, TabFlag>> = {}
  const b = o.blockers ?? []
  if (b.some((x) => x.kind === 'hold')) out.parcels = { tone: 'warning', word: STATE_NAMES.onHold }
  else if (b.some((x) => x.kind === 'void_unconfirmed')) out.parcels = { tone: 'warning', word: 'Void not sure' }
  else if (b.some((x) => x.kind === 'no_scan')) out.parcels = { tone: 'warning', word: STATE_NAMES.noCarrierScan }
  const cu = b.find((x) => x.kind === 'customs')
  if (cu) {
    const many = /^(\d+) lines have no HS code/.exec(cu.words)
    out.customs = { tone: 'danger', word: `${many ? many[1] : 1} HS code missing` }
  }
  if (b.some((x) => x.kind === 'upload_failed')) out.activity = { tone: 'danger', word: 'Upload failed' }
  else if (missingUploads(o).length) out.activity = { tone: 'danger', word: 'Tracking not sent' }
  else if (b.some((x) => x.kind === 'upload_waiting')) out.activity = { tone: 'warning', word: 'Upload waiting' }
  return out
}

/** The header, said once: "Giulia Ferri · Amazon IT · €228.90" and the tags (fulfilment, Prime, Business, order tags). */
export function headerOf(o: WindowOrder): { subtitle: string; tags: Array<{ tone: Tone; word: string }> } {
  const tags: Array<{ tone: Tone; word: string }> = []
  const f = fulfilmentWord(o.channel, o.fulfilment as FulfilmentInput | null | undefined)
  if (f) tags.push({ tone: 'neutral', word: f })
  if (o.isPrime) tags.push({ tone: 'info', word: 'Prime' })
  if (o.isBusinessOrder) tags.push({ tone: 'neutral', word: 'Business' })
  for (const t of o.tags ?? []) tags.push({ tone: 'neutral', word: t.name })
  return { subtitle: [o.customerName || 'No buyer name', channelWords(o.channel, o.marketplace), moneyWords(Number(o.totalPrice), o.currencyCode)].join(' · '), tags }
}

/**
 * The block line of one parcel card (board O08 `.om-block`): what holds it, or what comes next, as a tag and words.
 * On hold (the reason) · Not sure the void went through · Customs first · No carrier scan · Tracking not sent · Next step.
 */
export function parcelBlock(o: WindowOrder, shipmentId: string, hero: Pick<Hero, 'action' | 'label'> | null, now: number, channel: string): { tone: Tone; tag: string; words: string } | null {
  const b = (o.blockers ?? []).filter((x) => x.shipmentId === shipmentId || (x.shipmentId == null && x.kind === 'customs'))
  const p = (liveParcels(o) as WindowOrder['shipments'][number][]).find((x) => x.id === shipmentId)
  if (!p) return null
  const hold = b.find((x) => x.kind === 'hold')
  if (hold) {
    const reason = o.hold?.shipmentId === shipmentId ? o.hold.reason : p.heldReason
    return { tone: 'warning', tag: STATE_NAMES.onHold, words: `${reason?.trim() || 'No reason stored'}. Release the order to buy a label.` }
  }
  if (b.some((x) => x.kind === 'void_unconfirmed')) return { tone: 'warning', tag: 'Void not sure', words: 'Check the void at the carrier, then say what you found below.' }
  if (!gone(p) && b.some((x) => x.kind === 'customs')) return { tone: 'danger', tag: 'Customs first', words: 'A line has no HS code: see Customs.' }
  const failed = b.find((x) => x.kind === 'upload_failed')
  if (failed) return { tone: 'danger', tag: 'Tracking not sent', words: failed.words }
  if (missingUploads(o).some((u) => u.shipmentId === shipmentId)) return { tone: 'danger', tag: 'Tracking not sent', words: `No tracking message was made: ${channel} and the buyer see none.` }
  const scan = b.find((x) => x.kind === 'no_scan')
  if (scan) return { tone: 'warning', tag: STATE_NAMES.noCarrierScan, words: `For ${durationWords(scan.since ? hoursBetween(scan.since, now) : null)}. Ask the carrier where it is.` }
  const a = hero?.action
  const mine = a && ((a.kind === 'buy' || a.kind === 'tracking') && a.shipmentId === shipmentId || (a.kind === 'ship' && a.ids.includes(shipmentId)))
  // The field for the number stands in this card, right under the line (ParcelsTab, TrackingForm); the other steps are the button at the top.
  if (mine && a?.kind === 'tracking') return { tone: 'info', tag: 'Next step', words: 'Type the tracking number below and save it.' }
  if (mine && hero?.label) return { tone: 'info', tag: 'Next step', words: `${hero.label}: the button at the top.` }
  return null
}

/** The "Tracking to <channel>" card on Activity (board O09Activity): one row per parcel, never a guess. */
export function uploadRows(o: WindowOrder, now: number, channel: string): Array<{ key: string; parcel: string; tone: Tone; word: string; hint: string }> {
  const live = liveParcels(o) as WindowOrder['shipments'][number][]
  return live.map((p, i) => {
    const u = (o.uploads ?? []).find((x) => x.shipmentId === p.id)
    const parcel = live.length > 1 ? `Parcel ${i + 1}` : 'The parcel'
    if (!gone(p)) return { key: p.id, parcel, tone: 'neutral', word: 'Not sent yet', hint: 'It goes when the parcel is marked shipped' }
    if (!u || u.state === 'MISSING') return { key: p.id, parcel, tone: 'danger', word: 'Never sent', hint: `No tracking message was made: ${channel} and the buyer see none` }
    if (u.state === 'SUCCESS') return { key: p.id, parcel, tone: 'success', word: 'Sent', hint: u.sentAt ? `To ${channel} ${whenInSentence(u.sentAt, { now })}` : `To ${channel}` }
    if (u.state === 'FAILED' || u.state === 'DEAD_LETTER') return { key: p.id, parcel, tone: 'danger', word: 'Failed', hint: u.lastError ?? `${u.attempts} of ${u.maxAttempts} tries failed` }
    return { key: p.id, parcel, tone: 'warning', word: 'Queued', hint: u.waitedMs != null ? `Waiting ${durationWords(u.waitedMs / 3_600_000)} · try ${u.attempts} of ${u.maxAttempts}` : 'Waiting to be sent' }
  })
}

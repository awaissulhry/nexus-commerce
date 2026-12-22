/**
 * FBA v3 FB-17 — booking a send's partnered carrier: which of Amazon's options Auto (or a person's "Book now") takes, what
 * it costs, when its void window ends, and the void dialog's facts (boards F30, F31, F36, F37, F44, F54).
 * Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-17, plan.md "Safety (binding)".
 *
 *   pick      `fbaBookingPick(options, packing, now)`: among Amazon's offered placement options that have not expired,
 *             those where EVERY shipment has an Amazon-partnered carrier quote. A partnered small parcel (SPD) is a
 *             parcel; an LTL / FTL (freight) shipment is a pallet — pallets always go to a person (`pallets` > 0). The
 *             cheapest option with an Amazon fee of €0 wins (fee = placement fees − discounts + packing fees); with none
 *             at €0, the cheapest overall (its fee then stops Auto). Money is euro cents; another currency is not booked.
 *   void      Amazon's void deadline is the quote's `voidableUntil`, read from the quote, NEVER assumed: a pick whose quote
 *             names none has `voidableUntil: null` (a person books it). `fbaVoidState` = open / ended for the dialog.
 *   pallets   FB-18: `fbaBookingPick(…, 'PALLET')` picks only partnered freight (a person's pallet booking, never Auto's);
 *             `parseFbaPalletInput` checks a person's pallets (size, kg, freight class, ready day) before Amazon is asked.
 *   stages    the exceptions a card carries before Amazon was asked (`FBA_QUOTE_STAGE_CODES`, all NEEDS_PERSON): only
 *             with nothing else open may Auto start the send (`autoMayStart`).
 *
 * Pure: nothing here reads, books or sends.
 */
import type {
  FbaAgreedPrice, FbaChoiceRequest, FbaFee, FbaPackingFeeOffer, FbaPackingFeeStop, FbaPackingSnapshot, FbaPalletInput, FbaPlanOptions, FbaPlanStepEntry,
} from './fba-send.js'
import { FBA_PALLET } from './fba-cartons.js'
import type { FbaException, FbaExceptionCode } from './fba-exceptions.js'
import { euros } from './fba-limits.js'

/** Amazon's word for its partnered carrier. */
export const FBA_PARTNERED = 'AMAZON_PARTNERED_CARRIER'
/** Partnered parcel (SPD). Anything else partnered is freight (a pallet). */
export const FBA_PARCEL_MODE = 'GROUND_SMALL_PARCEL'
export const isFbaFreightMode = (mode: string | null | undefined): boolean => !!mode && mode !== FBA_PARCEL_MODE

/** The exceptions a card holds only because Amazon has not been asked yet (the quote, the fee, placement, the void
 *  window, pallets not counted): all NEEDS_PERSON at the run, answered when the plan has Amazon's options. */
export const FBA_QUOTE_STAGE_CODES: readonly FbaExceptionCode[] = [
  'AMAZON_FEE_NONZERO', 'PCP_UNAVAILABLE', 'EUR_PER_SEND', 'EUR_PER_MONTH', 'PALLETS_PER_SEND', 'PLACEMENT_SPLIT', 'NOT_WORKING_DAY', 'CAPACITY',
]

/** Auto may start a send (ask Amazon for options) only when every exception left is a quote-stage fact not known yet. */
export function autoMayStart(exceptions: ReadonlyArray<Pick<FbaException, 'code' | 'pass'>>): { ok: boolean; blocking: FbaExceptionCode[] } {
  const blocking = exceptions.filter((e) => e.pass !== null || !FBA_QUOTE_STAGE_CODES.includes(e.code)).map((e) => e.code)
  return { ok: blocking.length === 0, blocking }
}

/** A choice with Amazon's carrier for one shipment and your own for another: never booked (its void could not be shown). */
export const FBA_MIXED_CARRIERS_WORDS = 'Choose Amazon\'s carrier for every shipment, or your own for every shipment'

/** The problem code of a confirm without an answer that was not at Amazon after the wait. It can still come, very late. */
export const FBA_NOT_AT_AMAZON = 'NOT_AT_AMAZON'
/** What a cancel costs while Amazon may have a booking that Nexus does not know. */
export const FBA_CANCEL_UNKNOWN_WORDS = 'Not known: Amazon may have booked this send. Nexus reads Amazon first. If the carrier is booked, nothing is cancelled and the void shows its money. If Amazon cannot be read, the cancel goes and a booked carrier may cost money.'

type ConfirmCall = 'confirmTransportationOptions' | 'confirmPlacementOption'
/**
 * The confirm that Amazon may have without Nexus knowing it, the carrier's first (it is the money): `open` = its result is
 * not known; not open = Amazon did not have it when it was read after the wait. null = every confirm is known.
 */
export function fbaUnknownConfirm(steps: unknown): { call: ConfirmCall; entry: FbaPlanStepEntry; open: boolean } | null {
  const all = Array.isArray(steps) ? (steps as FbaPlanStepEntry[]) : []
  for (const call of ['confirmTransportationOptions', 'confirmPlacementOption'] as const) {
    const mine = all.filter((e) => e.call === call)
    const last = mine.at(-1)
    if (!last || last.result === 'SUCCESS') continue
    if (last.result !== 'FAILED') return { call, entry: last, open: true }
    const doubt = mine.filter((e) => e.problems?.some((p) => p.code === FBA_NOT_AT_AMAZON)).at(-1)
    if (doubt) return { call, entry: doubt, open: false }
  }
  return null
}

const cents = (amount: number) => Math.round(amount * 100)
const signed = (f: FbaFee, sign = 1) => (f.value && Number.isFinite(f.value.amount) ? sign * (f.type === 'DISCOUNT' ? -1 : 1) * cents(f.value.amount) : 0)
const currencies = (fees: readonly FbaFee[]) => fees.map((f) => f.value?.currency).filter((c): c is string => !!c)

export interface FbaBookingPick {
  /** An option every shipment of which has a partnered quote, in euro, not expired. */
  found: boolean
  /** Why nothing was found (words), or what was found. */
  words: string
  choice: FbaChoiceRequest | null
  placementOptionId: string | null
  shipments: number
  /** Σ the partnered quotes (euro cents). */
  carrierCents: number | null
  /** Amazon's fees on the plan: placement fees − discounts + packing fees (euro cents). */
  feeCents: number | null
  carrier: string | null
  /** 'PARCEL' | 'PALLET'. */
  mode: 'PARCEL' | 'PALLET' | null
  /** Freight (LTL / FTL) shipments of the pick: pallets go to a person. */
  pallets: number
  /** The earliest void deadline of the picked quotes; null when a quote names none (never assumed). */
  voidableUntil: string | null
  /** The earliest end of the picked options (quote, placement, the plan's options). */
  expiresAt: string | null
}

const empty = (words: string): FbaBookingPick => ({
  found: false, words, choice: null, placementOptionId: null, shipments: 0, carrierCents: null, feeCents: null, carrier: null,
  mode: null, pallets: 0, voidableUntil: null, expiresAt: null,
})
const earliest = (values: ReadonlyArray<string | null | undefined>) => values.filter((v): v is string => !!v).sort()[0] ?? null

/**
 * The option Auto would book (see the header). `now` ISO. `only: 'PALLET'` (FB-18, a person's pallet booking): only
 * partnered freight (LTL / FTL) quotes count, so the pick is a pallet send or nothing.
 */
export function fbaBookingPick(options: FbaPlanOptions | null | undefined, packing: FbaPackingSnapshot | null | undefined, now: string, only: 'ANY' | 'PALLET' = 'ANY'): FbaBookingPick {
  if (!options?.placements?.length) return empty('Amazon has given no placement options yet')
  const at = Date.parse(now)
  const alive = (iso: string | null | undefined) => !iso || Date.parse(iso) > at
  if (!alive(options.expiresAt)) return empty(`Amazon's options ended ${options.expiresAt}: ask Amazon again`)
  const packingFees = packing?.fees ?? []
  const candidates: FbaBookingPick[] = []
  let partneredAnywhere = false
  for (const placement of options.placements) {
    if (placement.status === 'EXPIRED' || !alive(placement.expiresAt) || placement.shipments.length === 0) continue
    const picks = placement.shipments.map((s) => {
      const partnered = s.transport.filter((t) => t.shippingSolution === FBA_PARTNERED && t.quote?.cost && alive(t.quote.expiresAt) && (only === 'ANY' || isFbaFreightMode(t.shippingMode)))
      if (partnered.length) partneredAnywhere = true
      // Per shipment the cheapest partnered parcel, else the cheapest partnered freight.
      const sorted = [...partnered].sort((a, b) => Number(isFbaFreightMode(a.shippingMode)) - Number(isFbaFreightMode(b.shippingMode)) || a.quote!.cost.amount - b.quote!.cost.amount)
      return { shipment: s, transport: sorted[0] ?? null }
    })
    if (picks.some((p) => !p.transport)) continue
    const quotes = picks.map((p) => p.transport!.quote!)
    const fees = [...placement.fees, ...placement.discounts.map((d) => ({ ...d, type: 'DISCOUNT' })), ...packingFees]
    const money = [...quotes.map((q) => q.cost.currency), ...currencies(fees)]
    if (money.some((c) => c !== 'EUR')) continue
    const pallets = picks.filter((p) => isFbaFreightMode(p.transport!.shippingMode)).length
    const carrierNames = [...new Set(picks.map((p) => p.transport!.carrierName).filter((n): n is string => !!n))]
    const voids = quotes.map((q) => q.voidableUntil)
    candidates.push({
      found: true, words: '', placementOptionId: placement.placementOptionId, shipments: picks.length,
      choice: {
        placementOptionId: placement.placementOptionId,
        shipments: picks.map((p) => ({ shipmentId: p.shipment.shipmentId, transportationOptionId: p.transport!.transportationOptionId, deliveryWindowOptionId: null })),
      },
      carrierCents: quotes.reduce((s, q) => s + cents(q.cost.amount), 0),
      feeCents: placement.fees.reduce((s, f) => s + signed(f), 0) - placement.discounts.reduce((s, f) => s + (f.value ? cents(f.value.amount) : 0), 0) + packingFees.reduce((s, f) => s + signed(f), 0),
      carrier: carrierNames.join(' + ') || null, mode: pallets ? 'PALLET' : 'PARCEL', pallets,
      voidableUntil: voids.some((v) => !v) ? null : earliest(voids),
      expiresAt: earliest([options.expiresAt, placement.expiresAt, ...quotes.map((q) => q.expiresAt)]),
    })
  }
  if (!candidates.length) {
    if (only === 'PALLET') return empty(partneredAnywhere ? 'No placement option has an Amazon-partnered pallet quote in euro for every shipment' : FBA_NO_PALLET_OPTION_WORDS)
    return empty(partneredAnywhere
      ? 'No placement option has an Amazon-partnered carrier in euro for every shipment'
      : 'Amazon offered no partnered carrier for this send')
  }
  const total = (p: FbaBookingPick) => (p.carrierCents ?? 0) + Math.max(0, p.feeCents ?? 0)
  const byPrice = (a: FbaBookingPick, b: FbaBookingPick) => a.pallets - b.pallets || total(a) - total(b) || a.shipments - b.shipments
  const free = candidates.filter((c) => (c.feeCents ?? 0) <= 0).sort(byPrice)
  const best = free[0] ?? [...candidates].sort(byPrice)[0]
  return {
    ...best,
    words: `${best.carrier ?? 'Partnered carrier'} ${best.mode === 'PALLET' ? `freight · ${best.pallets} pallet${best.pallets === 1 ? '' : 's'}` : 'parcel'} · ${euros(best.carrierCents ?? 0)}${(best.feeCents ?? 0) > 0 ? ` + Amazon fee ${euros(best.feeCents!)}` : ''} · ${best.shipments} shipment${best.shipments === 1 ? '' : 's'}`,
  }
}

export interface FbaChoicePrice extends FbaAgreedPrice {
  /** Carrier + fees (a discount bigger than the fees never lowers the carrier's price). */
  totalCents: number
  /** Every shipment goes with Amazon's partnered carrier; false = your own carrier, whose price Amazon does not know. */
  partnered: boolean
  carrier: string | null
  mode: 'PARCEL' | 'PALLET'
  shipments: number
  voidableUntil: string | null
  expiresAt: string | null
}

/**
 * The exact price of ONE choice, or why it has none. Stricter than the pick above: an option, quote or delivery window that
 * ended, a fee or a quote without an amount, and two currencies are refused, never read as 0.
 */
export function fbaChoicePrice(
  options: FbaPlanOptions | null | undefined, packing: Pick<FbaPackingSnapshot, 'fees'> | null | undefined, choice: FbaChoiceRequest, now: string,
): { ok: true; price: FbaChoicePrice } | { ok: false; words: string } {
  const no = (words: string) => ({ ok: false as const, words })
  const ended = (iso: string | null | undefined) => !!iso && !(Date.parse(iso) > Date.parse(now))
  const placement = options?.placements?.find((p) => p.placementOptionId === choice.placementOptionId)
  if (!placement) return no('Amazon does not offer this placement option any more')
  if (placement.status === 'EXPIRED' || ended(placement.expiresAt) || ended(options!.expiresAt)) return no('Amazon\'s options ended: ask for new options')
  const picks = choice.shipments.map((pick) => {
    const shipment = placement.shipments.find((s) => s.shipmentId === pick.shipmentId)
    return { pick, shipment, transport: shipment?.transport.find((t) => t.transportationOptionId === pick.transportationOptionId) }
  })
  if (picks.length !== placement.shipments.length || picks.some((p) => !p.transport)) return no('Amazon does not offer this carrier for every shipment any more')
  const fees = [...placement.fees, ...placement.discounts, ...(packing?.fees ?? [])]
  if (fees.some((f) => !f.value || !Number.isFinite(f.value.amount))) return no('Amazon names a fee without its amount')
  const partnered = picks.filter((p) => p.transport!.shippingSolution === FBA_PARTNERED)
  if (partnered.length && partnered.length !== picks.length) return no(FBA_MIXED_CARRIERS_WORDS)
  const quotes = partnered.map((p) => p.transport!.quote)
  if (quotes.some((q) => !q?.cost || !Number.isFinite(q.cost.amount))) return no('Amazon gives no price for this carrier')
  if (quotes.some((q) => ended(q!.expiresAt))) return no('Amazon\'s price ended: ask for new options')
  const windows = picks.map((p) => p.shipment!.deliveryWindows.find((w) => w.deliveryWindowOptionId === p.pick.deliveryWindowOptionId))
  if (windows.some((w) => ended(w?.validUntil))) return no('The delivery window ended: ask for new options')
  const money = [...new Set([...quotes.map((q) => q!.cost.currency), ...currencies(fees)])]
  if (money.length > 1) return no(`Amazon names two currencies (${money.join(', ')})`)
  const carrierCents = quotes.reduce((s, q) => s + cents(q!.cost.amount), 0)
  const feeCents = placement.fees.reduce((s, f) => s + signed(f), 0) - placement.discounts.reduce((s, f) => s + cents(f.value!.amount), 0) + (packing?.fees ?? []).reduce((s, f) => s + signed(f), 0)
  const voids = quotes.map((q) => q!.voidableUntil)
  return {
    ok: true,
    price: {
      carrierCents, feeCents, totalCents: carrierCents + Math.max(0, feeCents), currency: money[0] ?? 'EUR', partnered: partnered.length > 0,
      carrier: [...new Set(picks.map((p) => p.transport!.carrierName).filter((n): n is string => !!n))].join(' + ') || null,
      mode: picks.some((p) => isFbaFreightMode(p.transport!.shippingMode)) ? 'PALLET' : 'PARCEL', shipments: picks.length,
      voidableUntil: !voids.length || voids.some((v) => !v) ? null : earliest(voids),
      expiresAt: earliest([options!.expiresAt, placement.expiresAt, ...quotes.map((q) => q!.expiresAt), ...windows.map((w) => w?.validUntil)]),
    },
  }
}

/**
 * Amazon's fee on one placement option (its fees − discounts + the packing option's fees: the sum of every booking), and why
 * only the Owner may accept it. `words` null = no fee above €0. A fee without a readable amount, or in two currencies, is
 * never read as 0: `feeCents` null, and it is the Owner's too.
 */
export function fbaOwnerFee(options: FbaPlanOptions | null | undefined, packing: Pick<FbaPackingSnapshot, 'fees'> | null | undefined, placementOptionId: string): { feeCents: number | null; words: string | null } {
  const placement = options?.placements?.find((p) => p.placementOptionId === placementOptionId)
  const fees = [...(placement?.fees ?? []), ...(packing?.fees ?? [])]
  const discounts = placement?.discounts ?? []
  const all = [...fees, ...discounts]
  const money = [...new Set(currencies(all))]
  if (!placement || all.some((f) => !f.value || !Number.isFinite(f.value.amount)) || money.length > 1) {
    return { feeCents: null, words: 'Amazon names a fee without a clear amount on this send: only the Owner accepts it' }
  }
  const feeCents = fees.reduce((s, f) => s + signed(f), 0) - discounts.reduce((s, f) => s + cents(f.value!.amount), 0)
  const amount = !money[0] || money[0] === 'EUR' ? euros(feeCents) : `${money[0]} ${(feeCents / 100).toFixed(2)}`
  return { feeCents, words: feeCents > 0 ? `Amazon charges ${amount} on this send: only the Owner accepts a fee once` : null }
}

/* ── a packing fee (Owner, 2026-12-17) ────────────────────────────────────────────────────────── */

/** The problem code of a send that stopped because Amazon has no free way to pack it. */
export const FBA_PACKING_FEE = 'PACKING_FEE'

/** Amazon's fee for one way to pack (its fees − discounts, as the price before the booking counts them). null = an amount or
 *  its currency is missing, or it names two currencies: that is never "free". No fee line = €0. */
export function fbaPackingFee(fees: readonly FbaFee[]): Pick<FbaPackingFeeOffer, 'feeCents' | 'currency'> | null {
  const money = new Set(currencies(fees))
  if (money.size > 1 || fees.some((f) => !f.value?.currency || !Number.isFinite(f.value.amount))) return null
  return { feeCents: fees.reduce((s, f) => s + signed(f), 0), currency: [...money][0] ?? 'EUR' }
}

/** "€12.50" · "GBP 5.00": the server's words and the button name it the same way. */
export const fbaPackingFeePrice = (fee: Pick<FbaPackingFeeOffer, 'feeCents' | 'currency'>): string =>
  `${fee.currency === 'EUR' ? '€' : `${fee.currency} `}${(fee.feeCents / 100).toFixed(2)}`
export const fbaPackingFeeWords = (offered: FbaPackingFeeOffer | null): string => (offered
  ? `Amazon has no free way to pack this send: the cheapest costs ${fbaPackingFeePrice(offered)}. Only the Owner accepts it. Nothing is booked.`
  : 'Amazon names no free way to pack this send, and no clear price in one currency: there is nothing to accept. Cancel the send. Nothing is booked.')

/** The send stands at a packing fee that nobody accepted; null = it does not. */
export function fbaPackingFeeStop(plan: { status: string; step: string | null; packing: unknown }): FbaPackingFeeStop | null {
  if (plan.status !== 'FAILED' || plan.step !== 'PACK') return null
  const stop = (plan.packing as FbaPackingSnapshot | null)?.feeStop
  return stop && !stop.accepted ? stop : null
}

/* ── pallets (FB-18) ──────────────────────────────────────────────────────────────────────────── */

/** The pallet switches: the market's partnered pallet carrier confirmed (palletPcpConfirmed) and the server's pallet
 *  quotes (NEXUS_ENABLE_FBA_PALLET_QUOTES=1). */
export interface FbaPalletSwitches { confirmed: boolean; quotesOn: boolean }
export const FBA_PALLETS_OFF_PREFIX = 'Pallets are off for this market'
/**
 * THE words of every held pallet door (409 COMES_LATER, "Book now" on a pallet pick, the LATER "Book the pallet" fix,
 * the pallet label rows): "Pallets are off for this market: <the switch that is off>" (both named when both are off).
 * '' when both are on.
 */
export function fbaPalletsOffWords(s: FbaPalletSwitches): string {
  const off: string[] = []
  if (!s.confirmed) off.push('partnered pallet carrier not confirmed')
  if (!s.quotesOn) off.push('pallet quotes are switched off on this server')
  return off.length ? `${FBA_PALLETS_OFF_PREFIX}: ${off.join('; ')}` : ''
}
/** F54: Amazon answered the pallet ask without a partnered pallet option. */
export const FBA_NO_PALLET_OPTION_WORDS = 'Amazon gave no pallet option for this plan.'
/** Amazon's freight classes (FreightInformation.freightClass). */
export const FBA_FREIGHT_CLASSES = [
  'NONE', 'FC_50', 'FC_55', 'FC_60', 'FC_65', 'FC_70', 'FC_77_5', 'FC_85', 'FC_92_5', 'FC_100', 'FC_110', 'FC_125', 'FC_150',
  'FC_175', 'FC_200', 'FC_250', 'FC_300', 'FC_400', 'FC_500',
] as const
/** Most pallets in one ask (Amazon's LTL ends at 26 EPAL; the limits' range ends there too). */
export const FBA_PALLETS_MAX = 26

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * A person's pallet inputs (POST …/plans/:id/pallets), checked: 1..26 pallets, each ≤ 180 cm high and ≤ 500 kg incl. the
 * pallet (EPAL, fba-cartons FBA_PALLET), a known freight class, the ready day not before `today` (YYYY-MM-DD, Rome).
 * Returns the input or the words of the first problem.
 */
export function parseFbaPalletInput(body: unknown, today: string, who: string, at: string): { ok: true; input: FbaPalletInput } | { ok: false; words: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (!Array.isArray(b.pallets) || b.pallets.length === 0) return { ok: false, words: 'Send { pallets: [{ lengthCm, widthCm, heightCm, weightKg, quantity, stackable }], readyToShipOn }' }
  const pallets: FbaPalletInput['pallets'] = []
  for (const [i, raw] of b.pallets.entries()) {
    const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const row = { lengthCm: num(p.lengthCm), widthCm: num(p.widthCm), heightCm: num(p.heightCm), weightKg: num(p.weightKg), quantity: int(p.quantity) }
    const n = i + 1
    if (row.lengthCm === null || row.widthCm === null || row.heightCm === null || row.weightKg === null || row.quantity === null) return { ok: false, words: `Pallet row ${n}: lengthCm, widthCm, heightCm, weightKg and quantity are numbers` }
    if (row.lengthCm <= 0 || row.widthCm <= 0 || row.heightCm <= 0 || row.weightKg <= 0 || row.quantity < 1) return { ok: false, words: `Pallet row ${n}: every size, the weight and the quantity are above 0` }
    if (row.lengthCm > 300 || row.widthCm > 300) return { ok: false, words: `Pallet row ${n}: a pallet is at most 300 cm long or wide` }
    if (row.heightCm > FBA_PALLET.maxHeightCm) return { ok: false, words: `Pallet row ${n}: ${row.heightCm} cm is over ${FBA_PALLET.maxHeightCm} cm high (incl. the pallet)` }
    if (row.weightKg > FBA_PALLET.maxKg) return { ok: false, words: `Pallet row ${n}: ${row.weightKg} kg is over ${FBA_PALLET.maxKg} kg a pallet (incl. the pallet)` }
    if (p.stackable !== undefined && typeof p.stackable !== 'boolean') return { ok: false, words: `Pallet row ${n}: stackable is true or false` }
    pallets.push({ lengthCm: row.lengthCm, widthCm: row.widthCm, heightCm: row.heightCm, weightKg: row.weightKg, quantity: row.quantity, stackable: p.stackable === true })
  }
  const count = pallets.reduce((s, p) => s + p.quantity, 0)
  if (count > FBA_PALLETS_MAX) return { ok: false, words: `${count} pallets: at most ${FBA_PALLETS_MAX} in one send` }
  const freightClass = b.freightClass === undefined || b.freightClass === null ? null : b.freightClass
  if (freightClass !== null && (typeof freightClass !== 'string' || !(FBA_FREIGHT_CLASSES as readonly string[]).includes(freightClass))) {
    return { ok: false, words: `freightClass is one of ${FBA_FREIGHT_CLASSES.join(', ')}` }
  }
  const declared = b.declaredValueCents === undefined || b.declaredValueCents === null ? null : int(b.declaredValueCents)
  if (declared === null && b.declaredValueCents !== undefined && b.declaredValueCents !== null) return { ok: false, words: 'declaredValueCents is whole euro cents' }
  if (declared !== null && declared < 0) return { ok: false, words: 'declaredValueCents is 0 or more' }
  const ready = b.readyToShipOn
  if (typeof ready !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ready) || Number.isNaN(Date.parse(`${ready}T00:00:00Z`))) return { ok: false, words: 'readyToShipOn is a day, YYYY-MM-DD' }
  if (ready < today) return { ok: false, words: `readyToShipOn ${ready} is before today (${today})` }
  return { ok: true, input: { pallets, freightClass: freightClass as string | null, declaredValueCents: declared, readyToShipOn: ready, savedAt: at, savedBy: who } }
}

/** Pallets in the input. */
export const fbaPalletCount = (input: Pick<FbaPalletInput, 'pallets'> | null | undefined): number => (input?.pallets ?? []).reduce((s, p) => s + p.quantity, 0)

/* ── the void window ──────────────────────────────────────────────────────────────────────────── */

/** Void window length Amazon gives (F37 legend): parcel 24 h, pallet 1 h. Shown only; the deadline is the quote's. */
export const FBA_VOID_HOURS = { PARCEL: 24, PALLET: 1 } as const

export interface FbaVoidState {
  state: 'OPEN' | 'ENDED' | 'UNKNOWN'
  voidableUntil: string | null
  /** Milliseconds left (0 when ended; null when unknown). */
  msLeft: number | null
  /** Red under 1 h (F37). */
  urgent: boolean
  words: string
}

/** "17 h 43 min", "34 min". */
export function durationWords(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h} h ${m} min` : `${m} min`
}

/** The void window of a booking now. `voidableUntil` from Amazon's quote; null = Amazon named none (never assumed). */
export function fbaVoidState(voidableUntil: string | null | undefined, now: string, amountCents: number | null = null): FbaVoidState {
  if (!voidableUntil) return { state: 'UNKNOWN', voidableUntil: null, msLeft: null, urgent: false, words: 'Amazon named no void deadline for this booking: void it in Seller Central if needed.' }
  const left = Date.parse(voidableUntil) - Date.parse(now)
  if (left <= 0) {
    return {
      state: 'ENDED', voidableUntil, msLeft: 0, urgent: false,
      words: `The void window ended at ${voidableUntil.slice(0, 16).replace('T', ' ')} UTC: the booking is final${amountCents !== null ? ` and Amazon keeps the ${euros(amountCents)}` : ''}.`,
    }
  }
  return {
    state: 'OPEN', voidableUntil, msLeft: left, urgent: left < 3_600_000,
    words: `Void free for ${durationWords(left)}${amountCents !== null ? `: Amazon refunds the ${euros(amountCents)} in full` : ''}.`,
  }
}

import { saidAlways, inWords, type Issue } from '../../core/errors'
import type { ShipmentStatus, TransportBy } from '../shipments'
import { CARRIER_CODE } from '../settings'
import { isTestLabel } from '../test-mode/rules'

/**
 * A manual carrier or our own van (B-W2b-390; LOG-122 "own van or manual carrier"; factory-db Shipment.transportBy,
 * manualTrackingNumber, B-W2b-367 decision 1; TrackingEvent source MANUAL), pure. The goods still get their DDT (W1: the
 * DDT says who carries them, "trasporto a cura del" mittente or vettore) and their status:
 *
 *   arrangement  OWN_VAN = transportBy SENDER (no carrier, no service, no Sendcloud connection); MANUAL_CARRIER =
 *                transportBy CARRIER booked outside Sendcloud: the carrier's name as the DDT prints it (typed, or from its
 *                code), its tracking number typed (now or later), no service, no Sendcloud connection. Changed while the
 *                goods are planned or packed and nothing declares them (no carrier label, no live DDT)
 *   tracking     the manual carrier's tracking number, typed or corrected until the shipment is cancelled (also after the
 *                goods left: the database lets it change); never on a shipment with a carrier label (a Sendcloud label and a
 *                typed number never both)
 *   status       what the driver or the carrier says, typed by the office once the goods left (TrackingEvent source
 *                MANUAL, the whole shipment): IN_TRANSIT, OUT_FOR_DELIVERY, EXCEPTION as news; DELIVERED and RETURNED move
 *                the SHIPPED shipment (at the time typed: not in the future, not before it left). A shipment whose parcels
 *                carry carrier labels moves by its carrier's tracking (W1), never by hand; a TEST label (test mode) is not
 *                tracked, so it moves by hand too
 *
 * Refusals are 409 with the issue path `refusal/<CODE>`; the screens word the code (`OWN_TRANSPORT_WORDS`).
 */

export const OWN_TRANSPORT_MODES = ['OWN_VAN', 'MANUAL_CARRIER'] as const
export type OwnTransportMode = (typeof OWN_TRANSPORT_MODES)[number]

/**
 * How a shipment travels, as the record reads it: CARRIER = a carrier, its labels bought through Sendcloud (or booked by
 * hand with no tracking number typed yet); MANUAL_CARRIER = booked by hand, its tracking number typed; OWN_VAN; the
 * customer's own carrier collects (B-W2b-395).
 */
export const TRANSPORT_ARRANGEMENTS = ['CARRIER', 'MANUAL_CARRIER', 'OWN_VAN', 'CUSTOMER_COLLECTS'] as const
export type TransportArrangement = (typeof TRANSPORT_ARRANGEMENTS)[number]

/** The statuses the office types for a shipment no carrier tracks. */
export const MANUAL_EVENT_STATUSES = ['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'EXCEPTION', 'DELIVERED', 'RETURNED'] as const
export type ManualEventStatus = (typeof MANUAL_EVENT_STATUSES)[number]

export const OWN_TRANSPORT_LIMITS = Object.freeze({ carrierName: 100, trackingNumber: 100, description: 500, location: 200, futureSkewMs: 5 * 60_000, /* B-OP-034 */ trackingUrl: 500 })

/** Why an own-transport write is refused (409 `refusal/<CODE>`). */
export const OWN_TRANSPORT_REFUSALS = ['LEFT', 'LABELLED', 'DECLARED', 'NOT_A_CARRIER', 'CANCELLED', 'NOT_LEFT', 'CARRIER_TRACKED', 'CUSTOMER_COLLECTS', 'ARRIVED'] as const
export type OwnTransportRefusalCode = (typeof OWN_TRANSPORT_REFUSALS)[number]

export const ownTransportRefusalPath = (code: OwnTransportRefusalCode): string => `refusal/${code}`

/** The words of each refusal (English; the screens word the code themselves). */
export const OWN_TRANSPORT_WORDS: Readonly<Record<OwnTransportRefusalCode, string>> = Object.freeze({
  LEFT: saidAlways('The goods left: how they travel no longer changes.', 'La merce è partita: il modo in cui viaggia non cambia più.'),
  LABELLED: saidAlways('A parcel carries a carrier label: void the labels first (a Sendcloud label and a typed tracking number never both).', 'Un collo ha un’etichetta del corriere: prima annulla le etichette (un’etichetta Sendcloud e un numero scritto non vanno mai insieme).'),
  DECLARED: saidAlways('The live DDT says how the goods travel: cancel the DDT first, then issue a new one.', 'Il DDT valido dice come viaggia la merce: prima annulla il DDT, poi emettine uno nuovo.'),
  NOT_A_CARRIER: saidAlways('A tracking number is typed only for a carrier booked by hand: our own van and the customer collecting have none.', 'Il numero di tracciamento si scrive solo per un corriere prenotato a mano: il nostro furgone e il cliente che ritira non ne hanno.'),
  CANCELLED: 'The shipment is cancelled.',
  NOT_LEFT: saidAlways('The goods have not left yet: their delivery is typed once they are shipped.', 'La merce non è ancora partita: la consegna si scrive dopo la partenza.'),
  CARRIER_TRACKED: saidAlways("The parcels carry carrier labels: the carrier's tracking moves this shipment, not a typed status.", 'I colli hanno etichette del corriere: questa spedizione la muove il suo tracciamento, non uno stato scritto.'),
  CUSTOMER_COLLECTS: saidAlways("The customer's own carrier collects these goods: the collection is recorded with the customer's pickup, not as a delivery.", 'Questa merce la ritira il corriere del cliente: si registra il ritiro del cliente, non una consegna.'),
  ARRIVED: saidAlways('The shipment is delivered or came back already: its status no longer changes.', 'La spedizione è già consegnata o tornata: il suo stato non cambia più.'),
})

/** A parcel as these rules read it: its label's provider id and tracking number. */
export interface OwnTransportParcel {
  readonly trackingNumber: string | null
  readonly providerId: string | null
}

/** What the rules read of a shipment. */
export interface OwnTransportFacts {
  readonly status: ShipmentStatus
  readonly transportBy: TransportBy
  readonly manualTrackingNumber: string | null
  readonly parcels: readonly OwnTransportParcel[]
  /** DDTs of the shipment that no cancellation names. */
  readonly liveDdts: number
}

const labelled = (parcel: OwnTransportParcel): boolean => parcel.trackingNumber !== null || parcel.providerId !== null
/** A label bought from a carrier (a TEST label is not one). */
const carrierLabelled = (parcel: OwnTransportParcel): boolean => labelled(parcel) && !isTestLabel(parcel.providerId)

/** How the shipment travels now. */
export function arrangementOf(facts: Pick<OwnTransportFacts, 'transportBy' | 'manualTrackingNumber'>): TransportArrangement {
  if (facts.transportBy === 'SENDER') return 'OWN_VAN'
  if (facts.transportBy === 'RECIPIENT') return 'CUSTOMER_COLLECTS'
  return facts.manualTrackingNumber !== null ? 'MANUAL_CARRIER' : 'CARRIER'
}

type Refusal = { readonly code: OwnTransportRefusalCode; readonly message: string } | null
const refusal = (code: OwnTransportRefusalCode): Refusal => ({ code, message: OWN_TRANSPORT_WORDS[code] })

/** Why the arrangement cannot change now (null: it can). */
export function arrangeRefusal(facts: OwnTransportFacts): Refusal {
  if (facts.status === 'CANCELLED') return refusal('CANCELLED')
  if (facts.status !== 'DRAFT' && facts.status !== 'PACKED') return refusal('LEFT')
  if (facts.parcels.some(labelled)) return refusal('LABELLED')
  if (facts.liveDdts > 0) return refusal('DECLARED')
  return null
}

/**
 * Why the manual carrier's tracking number cannot be typed now (null: it can). B-OS-006 (order shipments tab; X2-B6): only a label
 * bought from a carrier stops it — a TEST label (test mode) is never tracked, so the goods may still take a typed number.
 */
export function trackingRefusal(facts: OwnTransportFacts): Refusal {
  if (facts.status === 'CANCELLED') return refusal('CANCELLED')
  if (facts.transportBy !== 'CARRIER') return refusal('NOT_A_CARRIER')
  if (facts.parcels.some(carrierLabelled)) return refusal('LABELLED') // B-OS-006: was `labelled` (TEST labels too)
  return null
}

/**
 * Why a status cannot be typed now (null: it can). B-OS-015 (order shipments tab; Owner D5): `typed` — DELIVERED or RETURNED typed
 * by a person over a carrier's labels with a reason (`override`) passes; any other status on a labelled shipment stays the
 * carrier's. DELIVERED and RETURNED stay final either way.
 */
export function eventRefusal(facts: OwnTransportFacts, typed?: { readonly status: ManualEventStatus; readonly override: boolean }): Refusal {
  if (facts.status === 'CANCELLED') return refusal('CANCELLED')
  if (facts.status === 'DELIVERED' || facts.status === 'RETURNED') return refusal('ARRIVED')
  if (facts.status !== 'SHIPPED') return refusal('NOT_LEFT')
  if (facts.transportBy === 'RECIPIENT') return refusal('CUSTOMER_COLLECTS')
  if (facts.parcels.some(carrierLabelled) && !(typed?.override === true && (typed.status === 'DELIVERED' || typed.status === 'RETURNED'))) return refusal('CARRIER_TRACKED')
  return null
}

// ── B-OS-015 (order shipments tab; Owner D5; 13-backend §2): delivered or came back, typed over a carrier's labels ──
/** The parcels carry a label bought from a carrier (a TEST label is not one): its tracking follows the shipment. */
export const hasCarrierLabel = (facts: Pick<OwnTransportFacts, 'parcels'>): boolean => facts.parcels.some(carrierLabelled)

export const OVERRIDE_REASON = Object.freeze({ min: 3, max: 500 })

/** The reason a person gives to end a labelled shipment's journey by hand: required, 3 to 500 characters (a 400 at body/reason). */
export function overrideReasonProblems(reason: string | null | undefined): Issue[] {
  const text = (reason ?? '').trim()
  if (text.length < OVERRIDE_REASON.min || text.length > OVERRIDE_REASON.max) {
    return [{ path: 'body/reason', ...inWords(`The carrier's labels track these goods: say why they are marked by hand (${OVERRIDE_REASON.min} to ${OVERRIDE_REASON.max} characters).`, `Le etichette del corriere seguono questa merce: scrivi perché la segni a mano (da ${OVERRIDE_REASON.min} a ${OVERRIDE_REASON.max} caratteri).`) }]
  }
  return []
}
// ── end B-OS-015 ──

// ── B-OS-016 (order shipments tab; 13-backend §2): the expected arrival typed by hand where no carrier feed tracks it ──
export const ETA_REFUSALS = ['CARRIER_FED', 'NOT_LEFT_OR_PACKED', 'CANCELLED', 'ARRIVED'] as const
export type EtaRefusalCode = (typeof ETA_REFUSALS)[number]

export const ETA_WORDS: Readonly<Record<EtaRefusalCode, string>> = Object.freeze({
  CARRIER_FED: saidAlways("The carrier's own tracking follows it: nothing to type.", 'La segue il tracciamento del corriere: non c’è nulla da scrivere.'),
  NOT_LEFT_OR_PACKED: saidAlways('An expected arrival is typed once the goods are packed.', 'L’arrivo previsto si scrive dopo l’imballaggio della merce.'),
  CANCELLED: 'The shipment is cancelled.',
  ARRIVED: saidAlways('The shipment is delivered or came back already: its arrival is known.', 'La spedizione è già consegnata o tornata: il suo arrivo si conosce.'),
})

export const ETA_LIMITS = Object.freeze({ aheadDays: 366, reasonMin: 3, reasonMax: 500 })

/** Why the expected arrival cannot be typed now (null: it can): a PACKED or SHIPPED shipment no carrier label tracks (own van, a carrier booked by hand). */
export function etaRefusal(facts: Pick<OwnTransportFacts, 'status' | 'parcels'>): { readonly code: EtaRefusalCode; readonly message: string } | null {
  const code: EtaRefusalCode | null =
    facts.status === 'CANCELLED'
      ? 'CANCELLED'
      : facts.status === 'DELIVERED' || facts.status === 'RETURNED'
        ? 'ARRIVED'
        : facts.status !== 'PACKED' && facts.status !== 'SHIPPED'
          ? 'NOT_LEFT_OR_PACKED'
          : facts.parcels.some(carrierLabelled)
            ? 'CARRIER_FED'
            : null
  return code ? { code, message: ETA_WORDS[code] } : null
}

/**
 * The typed expected arrival (null clears it): not before the goods left (or were packed), at most a year ahead; a reason (3 to 500)
 * when it changes or clears one the customer already reads (the portal shows it while packed or on the way).
 */
export function etaProblems(at: Date | null, facts: { readonly now: Date; readonly since: Date | null; readonly before: Date | null; readonly reason: string | null | undefined }): Issue[] {
  const problems: Issue[] = []
  if (at !== null && facts.since !== null && at.getTime() < facts.since.getTime()) problems.push({ path: 'body/expectedDeliveryAt', ...inWords('The expected arrival is before the goods left.', 'L’arrivo previsto è prima della partenza.') })
  else if (at !== null && at.getTime() > facts.now.getTime() + ETA_LIMITS.aheadDays * 86_400_000) problems.push({ path: 'body/expectedDeliveryAt', ...inWords('At most a year ahead.', 'Al massimo tra un anno.') })
  const reason = (facts.reason ?? '').trim()
  const changesSeen = facts.before !== null && (at === null || at.getTime() !== facts.before.getTime())
  if (reason.length > ETA_LIMITS.reasonMax) problems.push({ path: 'body/reason', ...inWords(`A reason is at most ${ETA_LIMITS.reasonMax} characters.`, `Il motivo ha al massimo ${ETA_LIMITS.reasonMax} caratteri.`) })
  else if (changesSeen && reason.length < ETA_LIMITS.reasonMin) problems.push({ path: 'body/reason', ...inWords('The customer reads the expected arrival: say why it changes (3 to 500 characters).', 'Il cliente legge l’arrivo previsto: scrivi perché cambia (da 3 a 500 caratteri).') })
  return problems
}
// ── end B-OS-016 ──

/** The arrangement as sent. */
export interface ArrangementInput {
  readonly mode: OwnTransportMode
  readonly carrierName?: string | null | undefined
  readonly carrierCode?: string | null | undefined
  readonly trackingNumber?: string | null | undefined
}

const clean = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}
const oneLine = (value: string): boolean => !/[\r\n\t\u0000-\u001f\u007f]/.test(value)

/** A typed tracking number: 1 to 100 characters on one line (the database's rule). */
export function trackingNumberProblems(value: string | null | undefined, at = 'body/trackingNumber'): Issue[] {
  const number = clean(value)
  if (number === null) return []
  if (number.length > OWN_TRANSPORT_LIMITS.trackingNumber || !oneLine(number)) return [{ path: at, ...inWords(`A tracking number is 1 to ${OWN_TRANSPORT_LIMITS.trackingNumber} characters on one line.`, `Un numero di tracciamento ha da 1 a ${OWN_TRANSPORT_LIMITS.trackingNumber} caratteri su una riga.`) }]
  return []
}

// ── B-OP-034 (order page plan N5, set C): the tracking link typed for a carrier booked by hand ──────────────────────────────

/**
 * The database's shape of a typed tracking link (factory_shipment_carriers_check, schema wave "order page 1/1"): https only, a
 * host of letters, digits, dots and hyphens (so no user-info "name@"), an optional port, then a path, query or fragment with no
 * spaces and no control characters.
 */
export const TRACKING_URL_PATTERN = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?([/?#][^\s\u0000-\u001f\u007f]*)?$/

/**
 * A typed tracking link (B-OP-034): https only, 1 to 500 characters on one line, no user-info, and only beside a typed tracking
 * number (`hasNumber`: the number the same write leaves). Blank or null: none (it is cleared).
 */
export function trackingUrlProblems(value: string | null | undefined, hasNumber: boolean, at = 'body/trackingUrl'): Issue[] {
  const url = clean(value)
  if (url === null) return []
  if (!hasNumber) return [{ path: at, ...inWords('A tracking link is typed only with its tracking number.', 'Il link per seguire la spedizione si scrive solo insieme al suo numero.') }]
  if (url.length > OWN_TRANSPORT_LIMITS.trackingUrl || !oneLine(url) || !TRACKING_URL_PATTERN.test(url)) {
    return [{ path: at, ...inWords(`A tracking link is an https address of 1 to ${OWN_TRANSPORT_LIMITS.trackingUrl} characters on one line, with no name or password in it.`, `Il link è un indirizzo https da 1 a ${OWN_TRANSPORT_LIMITS.trackingUrl} caratteri su una riga, senza nome né password.`) }]
  }
  return []
}
// ── end B-OP-034 ──

/** The field problems of an arrangement (400). */
export function arrangementProblems(input: ArrangementInput): Issue[] {
  const problems: Issue[] = []
  const name = clean(input.carrierName)
  const code = clean(input.carrierCode)
  if (input.mode === 'OWN_VAN') {
    for (const key of ['carrierName', 'carrierCode', 'trackingNumber'] as const) {
      if (clean(input[key]) !== null) problems.push({ path: `body/${key}`, ...inWords('Our own van has no carrier and no tracking number.', 'Il nostro furgone non ha un corriere né un numero di tracciamento.') })
    }
    return problems
  }
  if (name === null && code === null) problems.push({ path: 'body/carrierName', ...inWords('Name the carrier (DPR 472/1996: the DDT prints who carries the goods).', 'Indica il vettore (DPR 472/1996: il DDT stampa chi trasporta la merce).') })
  if (name !== null && (name.length > OWN_TRANSPORT_LIMITS.carrierName || !oneLine(name))) problems.push({ path: 'body/carrierName', ...inWords(`The carrier's name is 1 to ${OWN_TRANSPORT_LIMITS.carrierName} characters on one line.`, `Il nome del corriere ha da 1 a ${OWN_TRANSPORT_LIMITS.carrierName} caratteri su una riga.`) })
  if (code !== null && !CARRIER_CODE.test(code)) problems.push({ path: 'body/carrierCode', ...inWords("Expected a carrier code: lower-case letters, digits, '_', '.', '-'.", 'Serve il codice del corriere: lettere minuscole, cifre, "_", "." e "-".') })
  problems.push(...trackingNumberProblems(input.trackingNumber))
  return problems
}

/** What the arrangement writes on the shipment. `carrierNameOf` names a carrier from its code (labels.ts carrierNameFor). */
export function arrangementData(input: ArrangementInput, carrierNameOf: (code: string) => string | null) {
  if (input.mode === 'OWN_VAN') {
    return { transportBy: 'SENDER' as const, carrierCode: null, carrierName: null, serviceCode: null, integrationAccountId: null, manualTrackingNumber: null }
  }
  const code = clean(input.carrierCode)
  return {
    transportBy: 'CARRIER' as const,
    carrierCode: code,
    carrierName: clean(input.carrierName) ?? (code ? carrierNameOf(code) : null),
    serviceCode: null,
    integrationAccountId: null,
    manualTrackingNumber: clean(input.trackingNumber),
  }
}

/** The typed time of a status: not in the future (a few minutes' clock skew), not before the goods left. */
export function eventTimeProblems(occurredAt: Date, shippedAt: Date | null, now: Date, at = 'body/occurredAt'): Issue[] {
  if (occurredAt.getTime() > now.getTime() + OWN_TRANSPORT_LIMITS.futureSkewMs) return [{ path: at, ...inWords('The time is in the future.', 'L’ora è nel futuro.') }]
  if (shippedAt !== null && occurredAt.getTime() < shippedAt.getTime()) return [{ path: at, ...inWords('The time is before the goods left.', 'L’ora è prima della partenza della merce.') }]
  return []
}

/** The move a typed status makes: DELIVERED and RETURNED end the journey; the others are news. */
export const moveOfStatus = (status: ManualEventStatus): 'DELIVERED' | 'RETURNED' | null => (status === 'DELIVERED' || status === 'RETURNED' ? status : null)

// ── B-OS-022 (order shipments 1/1; Owner D4; 13-backend §3): a tracking number typed by hand per parcel ───────────────────────
/**
 * One parcel's tracking number typed by hand (an air waybill, a courier's number), in ONE command with the shipment's: only for a
 * carrier booked by hand (trackingRefusal: never on a shipment whose parcels carry a carrier label), from PACKED on (also after the
 * goods left), never on a parcel with a label (a TEST one too: the database keeps a label and a typed number apart). Once the goods
 * left, changing or clearing a number the customer could read says why (3 to 500) — a parcel's or the shipment's own (os-fx3).
 */
export const PARCEL_TRACKING_REFUSALS = ['PARCEL_LABELLED', 'NOT_PACKED'] as const
export type ParcelTrackingRefusalCode = (typeof PARCEL_TRACKING_REFUSALS)[number]

export const PARCEL_TRACKING_WORDS: Readonly<Record<ParcelTrackingRefusalCode, string>> = Object.freeze({
  PARCEL_LABELLED: saidAlways('This parcel carries a label: its number comes from the label, never typed.', 'Questo collo ha un’etichetta: il suo numero viene dall’etichetta, non si scrive.'),
  NOT_PACKED: saidAlways('Parcels get their numbers once the shipment is packed.', 'I colli ricevono i loro numeri dopo che la spedizione è imballata.'),
})

export const PARCEL_TRACKING_LIMITS = Object.freeze({ parcels: 200, reasonMin: 3, reasonMax: 500 })

export interface ParcelTrackingAsk {
  readonly parcelId: string
  /** null clears it. */
  readonly trackingNumber: string | null
  /** Left out: kept (cleared with the number); null clears it. */
  readonly trackingUrl?: string | null | undefined
}

/** The asks' field problems (400, paths under body/parcels/<i>): each parcel once, each number and link as the shipment's own. */
export function parcelTrackingProblems(asks: readonly ParcelTrackingAsk[]): Issue[] {
  const problems: Issue[] = []
  if (asks.length > PARCEL_TRACKING_LIMITS.parcels) return [{ path: 'body/parcels', ...inWords(`At most ${PARCEL_TRACKING_LIMITS.parcels} parcels at a time.`, `Al massimo ${PARCEL_TRACKING_LIMITS.parcels} colli per volta.`) }]
  const seen = new Set<string>()
  asks.forEach((ask, index) => {
    const at = `body/parcels/${index}`
    if (seen.has(ask.parcelId)) problems.push({ path: `${at}/parcelId`, ...inWords('Name each parcel once.', 'Indica ogni collo una volta sola.') })
    seen.add(ask.parcelId)
    problems.push(...trackingNumberProblems(ask.trackingNumber, `${at}/trackingNumber`), ...trackingUrlProblems(ask.trackingUrl, clean(ask.trackingNumber) !== null, `${at}/trackingUrl`))
  })
  return problems
}

/** Why one parcel takes no typed number now (null: it may): a DRAFT shipment's parcels wait; a labelled parcel never. */
export function parcelTrackingRefusal(status: ShipmentStatus, parcel: OwnTransportParcel): ParcelTrackingRefusalCode | null {
  if (status === 'DRAFT') return 'NOT_PACKED'
  if (labelled(parcel)) return 'PARCEL_LABELLED'
  return null
}

/** A number the customer could read (the goods left) changes or is cleared: the command says why. */
export const parcelReasonNeeded = (status: ShipmentStatus, before: string | null, after: string | null): boolean =>
  (status === 'SHIPPED' || status === 'DELIVERED' || status === 'RETURNED') && before !== null && before !== after

// B-OS-022 (os-fx3): "required when ANY number the customer could see changes or is cleared after the goods left" — the shipment's own
// consignment number (Shipment.manualTrackingNumber: the portal and the tracking page show it) as well as a parcel's, by the same rule.
/** A number before → after in one tracking command. */
export interface SeenNumberChange {
  readonly before: string | null
  readonly after: string | null
}

/** Whether the tracking command says why: the consignment number or any parcel's number the customer could read changes or is cleared. */
export const seenNumbersReasonNeeded = (status: ShipmentStatus, change: { readonly consignment?: SeenNumberChange | null | undefined; readonly parcels?: readonly SeenNumberChange[] | undefined }): boolean =>
  (change.consignment ? parcelReasonNeeded(status, change.consignment.before, change.consignment.after) : false) || (change.parcels ?? []).some((parcel) => parcelReasonNeeded(status, parcel.before, parcel.after))

/** The reason given for it: 3 to 500 characters (a 400 at body/reason). */
export function parcelReasonProblems(reason: string | null | undefined): Issue[] {
  const text = (reason ?? '').trim()
  if (text.length < PARCEL_TRACKING_LIMITS.reasonMin || text.length > PARCEL_TRACKING_LIMITS.reasonMax) {
    return [{ path: 'body/reason', ...inWords(`The customer could read this tracking number: say why it changes (${PARCEL_TRACKING_LIMITS.reasonMin} to ${PARCEL_TRACKING_LIMITS.reasonMax} characters).`, `Il cliente potrebbe aver letto questo numero: scrivi perché cambia (da ${PARCEL_TRACKING_LIMITS.reasonMin} a ${PARCEL_TRACKING_LIMITS.reasonMax} caratteri).`) }]
  }
  return []
}
// ── end B-OS-022 ──

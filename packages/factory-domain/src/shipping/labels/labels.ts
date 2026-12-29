import { said, inWords, type Issue } from '../../core/errors'
import { businessDate, businessDayStart } from '../../core/time'
import type { CheckResult } from '../../core/overrides'
import type { CarrierAddress, CarrierLabelRequest, LabelFormat } from '../../ports/carrier'
import type { IntegrationMode } from '../../ports/provider'
import { parseDecimal } from '../../tax/decimal'
import { CUT_OFF_TIME, shippingAddressProblems, type ShippingAddress } from '../settings'
import type { ShipmentStatus, TransportBy } from '../shipments'

/**
 * Carrier labels (B-W1-48; features LOG-025 labels and tracking, LOG-032 multi-parcel labels, LOG-059 carrier
 * aggregator; PLAN §4.7 stage 14-ship "carrier label (fake)"). Pure rules; apps/factory-api's modules/shipping/labels
 * loads the facts, calls the carrier through the gateway (outside any transaction) and records what it bought in one
 * command on the shipment.
 *
 *   when      a PACKED shipment carried by a carrier, with a live DDT (the design's "buying a label is held until the
 *             DDT is issued"): one label per parcel that has none, each parcel weighed
 *   who pays  the shipment's company, through ITS OWN Sendcloud account (an IntegrationAccount of provider SENDCLOUD of
 *             that company; never another company's or a tenant-wide one: Owner Q20). FAKE accounts work in local and
 *             test only; without an account nothing is bought (LIVE needs the account)
 *   what      sender = the site's shipping settings (the return address when set is not the sender), recipient = the
 *             shipment's ship-to; the shipment's carrier and service (Sendcloud's shipping option)
 *   void      only before the goods leave (DRAFT or PACKED): the parcel can change again
 */

/** Environments (env.ts FACTORY_ENV). */
export type LabelEnvironment = 'local' | 'test' | 'own-server' | 'staging' | 'production'

/** The carrier account a label is bought with. */
export interface LabelAccount {
  readonly id: string
  readonly provider: string
  readonly companyId: string | null
  readonly mode: IntegrationMode
  readonly status: 'ACTIVE' | 'PAUSED' | 'DISABLED'
}

/** A parcel as labels see it. */
export interface LabelParcel {
  readonly id: string
  readonly seq: number
  readonly version: number
  readonly grossWeightKg: string | null
  readonly lengthCm: string | null
  readonly widthCm: string | null
  readonly heightCm: string | null
  readonly trackingNumber: string | null
  readonly providerId: string | null
}

/** Everything a buy needs, read before the carrier is called (and again, under the shipment's lock, to record it). */
export interface LabelFacts {
  readonly shipment: {
    readonly number: string
    readonly status: ShipmentStatus
    readonly transportBy: TransportBy
    readonly companyId: string
    readonly shipTo: unknown
    readonly carrierCode: string | null
    readonly serviceCode: string | null
    /** owr-ov-d1 (BLOCKS D39): false — the goods travel without a DDT (an immediate invoice goes with them); absent: a DDT travels. */
    readonly ddtRequired?: boolean
  }
  /** The site's shipping settings' sender address, or null when the site has none. */
  readonly sender: unknown
  /** The live DDT's number, or null. */
  readonly liveDdtNumber: string | null
  readonly parcels: readonly LabelParcel[]
  /** The account the shipment (or else its site) names; null: none. */
  readonly account: LabelAccount | null
  readonly environment: LabelEnvironment
  /**
   * B-W2b-390 (LOG-035): the site is in test mode (ShippingSettings.testMode, on by default): the TEST carrier makes the
   * labels, so no Sendcloud connection is needed. Absent: live.
   */
  readonly testMode?: boolean
  /** B-W2b-390 (LOG-122): the tracking number typed for a carrier booked by hand (no label is bought for it); null: none. */
  readonly manualTrackingNumber?: string | null
  /** B-OS-022 (order shipments 1/1): the parcels with a tracking number typed by hand (no label is bought beside one); absent: none. */
  readonly typedParcels?: number
}

const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const text = (value: unknown): string | null => (filled(value) ? value.trim() : null)

/**
 * The carriers' names as a DDT names them (the shipment's carrierName: the DDT's default carrier, DPR 472/1996), by
 * the carrier code Sendcloud uses. An unknown code is named after itself ("seed-express" → "Seed Express"); the DDT
 * request may still name the carrier in full (address, VAT number).
 */
export const CARRIER_NAMES: Readonly<Record<string, string>> = Object.freeze({
  brt: 'BRT',
  gls: 'GLS',
  gls_it: 'GLS',
  poste_italiane: 'Poste Italiane',
  poste: 'Poste Italiane',
  sda: 'SDA',
  dhl: 'DHL',
  dhl_express: 'DHL Express',
  ups: 'UPS',
  fedex: 'FedEx',
  tnt: 'TNT',
  dpd: 'DPD',
  inpost: 'InPost',
  postnl: 'PostNL',
  colissimo: 'Colissimo',
  chronopost: 'Chronopost',
  correos: 'Correos',
})

/** The name of the carrier a shipment travels with: only when a carrier carries it and one is chosen; else null. */
export function carrierNameFor(transportBy: TransportBy, carrierCode: string | null | undefined): string | null {
  const code = carrierCode?.trim().toLowerCase()
  if (transportBy !== 'CARRIER' || !code) return null
  if (Object.hasOwn(CARRIER_NAMES, code)) return CARRIER_NAMES[code]!
  return code
    .split(/[_.-]+/)
    .filter((word) => word !== '')
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(' ')
}

/** A parcel has a carrier label. */
export const isLabelled = (parcel: Pick<LabelParcel, 'trackingNumber' | 'providerId'>): boolean => parcel.trackingNumber !== null || parcel.providerId !== null

/** The parcels a buy labels now: those without a label, in their order. */
export const parcelsToLabel = <Parcel extends LabelParcel>(parcels: readonly Parcel[]): Parcel[] => [...parcels].filter((parcel) => !isLabelled(parcel)).sort((a, b) => a.seq - b.seq)

/**
 * Why the shipment's labels cannot be bought with this account (empty: they can). Q20: the company's own Sendcloud
 * account, never a tenant-wide one or another company's; FAKE only in local and test; ACTIVE only (PAUSED is the kill
 * switch).
 */
export function accountProblems(account: LabelAccount | null, companyId: string, environment: LabelEnvironment): Issue[] {
  const at = 'account'
  if (!account) {
    return [
      {
        path: at,
        ...inWords("This company has no Sendcloud connection: labels are bought only through the company's own Sendcloud account (an administrator adds it under Connections and names it in the site's shipping settings). Local and test use a FAKE account.", 'Questa società non ha un collegamento Sendcloud: le etichette si comprano solo con il suo conto Sendcloud. Un amministratore lo aggiunge in Collegamenti e lo sceglie nelle impostazioni di spedizione dello stabilimento.'),
      },
    ]
  }
  if (account.provider !== 'SENDCLOUD') return [{ path: at, ...inWords('The connection named for labels is not a Sendcloud account.', 'Il collegamento scelto per le etichette non è un conto Sendcloud.') }]
  if (account.companyId !== companyId) return [{ path: at, ...inWords("The Sendcloud connection named is not this company's own: labels are bought only with the shipping company's account.", 'Il collegamento Sendcloud scelto non è di questa società: le etichette si comprano solo con il conto della società che spedisce.') }]
  if (account.mode === 'FAKE' && environment !== 'local' && environment !== 'test') {
    return [{ path: at, ...inWords('The Sendcloud connection is a FAKE one: it buys no real labels, so it is refused here (FAKE works in local and test only).', 'Questo collegamento Sendcloud è finto, solo per le prove: qui non compra etichette vere.') }]
  }
  if (account.status === 'PAUSED') return [{ path: at, ...inWords('The Sendcloud connection is paused (the kill switch): resume it under Connections first.', 'Il collegamento Sendcloud è in pausa: prima riattivalo in Collegamenti.') }]
  if (account.status === 'DISABLED') return [{ path: at, ...inWords('The Sendcloud connection is disabled.', 'Il collegamento Sendcloud è spento.') }]
  return []
}

/**
 * The state problems of a buy (409): PACKED, carried by a carrier, through a usable account. The live DDT is no stop here:
 * owr-ov-d1 (BLOCKS D39) needs none for goods that travel without one; owr-ov-d2 (D39's second half) makes the label before the
 * DDT a warning (labelBeforeDdtCheck).
 */
export function buyStateProblems(facts: LabelFacts): Issue[] {
  const problems: Issue[] = []
  if (facts.shipment.status !== 'PACKED') problems.push({ path: 'state', ...inWords(`The shipment is ${facts.shipment.status}; carrier labels are bought while it is PACKED (pack it first; once it left, nothing changes).`, 'Le etichette del corriere si comprano quando la spedizione è imballata e ancora qui: prima imballala.') })
  if (facts.shipment.transportBy !== 'CARRIER') problems.push({ path: 'state', ...inWords('The goods do not travel with a carrier (own van or customer pickup): no carrier label is needed.', 'La merce non viaggia con un corriere (furgone nostro, o la ritira il cliente): l’etichetta del corriere non serve.') })
  // B-W2b-390 (LOG-122): a carrier booked by hand takes no label (a Sendcloud label and a typed tracking number never both).
  if (facts.manualTrackingNumber) problems.push({ path: 'state', ...inWords('The carrier of this shipment is booked by hand (its tracking number typed): no label is bought here. Clear the typed tracking number first.', 'Il corriere di questa spedizione è prenotato a mano (il numero di tracciamento è scritto a mano): qui non si compra l’etichetta. Prima togli quel numero.') })
  // B-OS-022: nor beside a parcel's number typed by hand (one shipment, one carrier; the database keeps them apart per parcel).
  if ((facts.typedParcels ?? 0) > 0) problems.push({ path: 'state', ...inWords('A parcel of this shipment has a tracking number typed by hand: no label is bought beside it. Clear it first.', 'Un collo di questa spedizione ha un numero di tracciamento scritto a mano: accanto non si compra un’etichetta. Prima togli quel numero.') })
  // B-W2b-390 (LOG-035): in test mode the TEST carrier makes the labels: no Sendcloud connection is used or needed.
  if (!facts.testMode) problems.push(...accountProblems(facts.account, facts.shipment.companyId, facts.environment))
  return problems
}

/** owr-ov-d2 (BLOCKS D39, its second half): a label bought before the DDT the goods need — a warning, passed with a reason. */
export const LABEL_BEFORE_DDT = 'LABEL_BEFORE_DDT'

/**
 * owr-ov-d2 (BLOCKS D39): the shipment needs a DDT and has no live one yet — a WARNING (the override kit): the label is bought
 * with the person's reason (the DDT still travels with the goods: they leave only with it, BLOCKS D38). Null: none.
 */
export function labelBeforeDdtCheck(facts: Pick<LabelFacts, 'liveDdtNumber' | 'shipment'>): CheckResult | null {
  if (facts.liveDdtNumber !== null || facts.shipment.ddtRequired === false) return null
  return { code: LABEL_BEFORE_DDT, words: 'The shipment has no live DDT yet: the label is bought before the DDT that declares the goods (they still leave only with it).', said: { en: 'The shipment has no live DDT yet: the label is bought before the DDT that declares the goods (they still leave only with it).', it: 'La spedizione non ha ancora un DDT valido: l’etichetta si compra prima del DDT che dichiara la merce (che parte comunque solo con il DDT).' }, overridable: true }
}

/** The field problems of a buy (400): the sender, the recipient, the service, each parcel's weight and sizes. */
export function buyFieldProblems(facts: LabelFacts, parcels: readonly LabelParcel[] = parcelsToLabel(facts.parcels)): Issue[] {
  const problems: Issue[] = []
  if (facts.sender === null || facts.sender === undefined) problems.push({ path: 'settings/senderAddress', ...inWords("The site has no shipping settings: its sender address is printed on every label (shipping settings).", 'Lo stabilimento non ha le impostazioni di spedizione: il suo indirizzo di mittente va su ogni etichetta.') })
  else problems.push(...shippingAddressProblems(facts.sender as ShippingAddress, 'settings/senderAddress'))
  problems.push(...shippingAddressProblems(facts.shipment.shipTo as ShippingAddress, 'shipment/shipTo'))
  if (!filled(facts.shipment.serviceCode)) problems.push({ path: 'shipment/serviceCode', ...inWords('Choose the carrier service (Sendcloud shipping option) for the shipment, or a default one in the site settings.', 'Scegli il servizio del corriere per la spedizione, o uno di base nelle impostazioni dello stabilimento.') })
  for (const parcel of parcels) {
    const weight = parcel.grossWeightKg === null ? null : parseDecimal(parcel.grossWeightKg)
    if (weight === null || !weight.greaterThan(0)) problems.push({ path: `parcels/${parcel.seq}/grossWeightKg`, ...inWords(`Parcel ${parcel.seq} has no weight: weigh it first.`, `Il collo ${parcel.seq} non ha un peso: prima pesalo.`) })
    const sizes = [parcel.lengthCm, parcel.widthCm, parcel.heightCm]
    if (sizes.some((size) => size !== null) && sizes.some((size) => size === null)) {
      problems.push({ path: `parcels/${parcel.seq}`, ...inWords(`Parcel ${parcel.seq} has only some of its sizes: give length, width and height, or none.`, `Il collo ${parcel.seq} ha solo alcune misure: scrivi lunghezza, larghezza e altezza, o nessuna.`) })
    }
  }
  return problems
}

/** An address of the settings or the ship-to as the carrier prints it. */
export function carrierAddressOf(value: unknown): CarrierAddress {
  const address = record(value)
  return {
    name: text(address.name) ?? '',
    companyName: text(address.companyName),
    line1: text(address.line1) ?? '',
    line2: text(address.line2),
    postalCode: text(address.postalCode) ?? '',
    city: text(address.city) ?? '',
    province: text(address.province),
    country: text(address.country) ?? '',
    phone: text(address.phone),
    email: text(address.email),
  }
}

/**
 * The carrier's reference of one parcel's label: the parcel and its version. A repeat of the same buy (an answer lost,
 * a double click) sends the same reference and gets the same label back; a void bumps the parcel's version, so the
 * next buy is a new label.
 */
export const externalReferenceOf = (parcel: Pick<LabelParcel, 'id' | 'version'>): string => `${parcel.id}.v${parcel.version}`

/** The request of one parcel's label. */
export function labelRequestOf(facts: LabelFacts, parcel: LabelParcel): CarrierLabelRequest {
  return {
    shipmentNumber: facts.shipment.number,
    seq: parcel.seq,
    parcels: facts.parcels.length,
    externalReference: externalReferenceOf(parcel),
    from: carrierAddressOf(facts.sender),
    to: carrierAddressOf(facts.shipment.shipTo),
    carrierCode: facts.shipment.carrierCode,
    serviceCode: facts.shipment.serviceCode ?? '',
    weightKg: parcel.grossWeightKg ?? '',
    lengthCm: parcel.lengthCm,
    widthCm: parcel.widthCm,
    heightCm: parcel.heightCm,
  }
}

/** The label formats a buy keeps: the PDF always (any browser prints it), ZPL too when the site has a label printer. */
export const labelFormatsFor = (labelPrinterKind: string | null): LabelFormat[] => (labelPrinterKind === 'LABEL_ZPL' ? ['PDF', 'ZPL'] : ['PDF'])

/** A label file's name: the shipment, the parcel's place, the tracking number. */
export function labelFileName(shipmentNumber: string, seq: number, trackingNumber: string, format: LabelFormat): string {
  const safe = (value: string) => value.replace(/[^A-Za-z0-9._-]+/g, '-')
  return `label-${safe(shipmentNumber)}-${seq}-${safe(trackingNumber)}.${format === 'PDF' ? 'pdf' : 'zpl'}`
}

/**
 * What a void needs: a labelled parcel of a shipment that has not left (DRAFT or PACKED). owr-ov-d (BLOCKS D42): `afterLeaving`
 * — the shipment left (SHIPPED) and no carrier scan names the parcel yet: the void goes on as the warning voidAfterLeavingCheck.
 */
export function voidProblems(status: ShipmentStatus, parcel: Pick<LabelParcel, 'seq' | 'trackingNumber' | 'providerId'>, options: { readonly afterLeaving?: boolean } = {}): string[] {
  if (status !== 'DRAFT' && status !== 'PACKED' && !(options.afterLeaving === true && status === 'SHIPPED')) return [said(`The shipment is ${status}; a label is voided only before the goods leave.`, 'Un’etichetta si annulla solo prima che la merce parta.')]
  if (!isLabelled(parcel)) return [said(`Parcel ${parcel.seq} has no carrier label.`, `Il collo ${parcel.seq} non ha un’etichetta del corriere.`)]
  return []
}

/**
 * owr-ov-d (BLOCKS D42): "Void the label after leaving" — the goods left (SHIPPED) without the carrier: its label is unused (no
 * carrier scan; the latest tracking at most LABEL_CREATED), voided with a reason; whether the carrier refunds it is up to the carrier. A parcel the carrier
 * scanned keeps its label; a DELIVERED or RETURNED shipment's labels never change. The …_owr_ov_d_overrides_guards parcel guard
 * lets the four label columns go to null together, nothing else.
 */
export const LABEL_VOID_AFTER_LEAVING = 'LABEL_VOID_AFTER_LEAVING'

/** Whether a SHIPPED shipment's parcel may still have its label voided (as a warning): the carrier never scanned it. */
export const voidableAfterLeaving = (status: ShipmentStatus, latest: string | null): boolean => status === 'SHIPPED' && (latest === null || latest === 'LABEL_CREATED')

export const voidAfterLeavingCheck = (seq: number): CheckResult => ({
  code: LABEL_VOID_AFTER_LEAVING,
  words: `The goods left without the carrier: the label of parcel ${seq} was never scanned, so it is voided after leaving; whether the carrier refunds the unused label is up to the carrier.`,
  said: { en: `The goods left without the carrier: the label of parcel ${seq} was never scanned, so it is voided after leaving; whether the carrier refunds the unused label is up to the carrier.`, it: `La merce è partita senza il corriere: l’etichetta del collo ${seq} non è mai stata letta, quindi si annulla dopo la partenza. Se rimborsare l’etichetta non usata lo decide il corriere.` },
  overridable: true,
})

/** What one parcel's buy came to, for the answer: bought, or why not. */
export type ParcelOutcome = { readonly parcelId: string; readonly seq: number; readonly ok: true } | { readonly parcelId: string; readonly seq: number; readonly ok: false; readonly problem: string }

/** The answer's summary of a buy that partly failed (null when every parcel got its label). */
export function partialProblem(outcomes: readonly ParcelOutcome[]): string | null {
  const failed = outcomes.filter((outcome) => !outcome.ok)
  if (failed.length === 0) return null
  const bought = outcomes.length - failed.length
  const list = failed.map((outcome) => `parcel ${outcome.seq}`).join(', ')
  return bought === 0
    ? said(`No label was bought (${list}): see each parcel's problem, then buy again.`, `Nessuna etichetta è stata comprata (${list}): guarda il problema di ogni collo, poi compra di nuovo.`)
    : said(`${bought} of ${outcomes.length} labels were bought; ${list} still need one: see each parcel's problem, then buy again (the labels bought are kept).`, `Etichette comprate: ${bought} di ${outcomes.length}. Mancano ancora: ${list}. Guarda il problema di ogni collo, poi compra di nuovo (quelle comprate restano).`)
}

// ---- the carrier's cut-off (LOG-117; SCR-098 "the carrier cut-off countdown above the ship-today queue") -------------

/**
 * Today's cut-off of a site (its settings' HH:MM, Europe/Rome): the instant, and whether it passed (a parcel labelled
 * after it leaves the next working day). Null without a cut-off. The day's start plus the time: on the two days a year
 * the clock changes the instant is an hour off before 03:00, never at a working cut-off.
 */
export function cutOffOf(cutOffTime: string | null, now: Date): { readonly time: string; readonly at: Date; readonly passed: boolean } | null {
  if (cutOffTime === null || !CUT_OFF_TIME.test(cutOffTime)) return null
  const [hours, minutes] = cutOffTime.split(':').map((part) => Number.parseInt(part, 10)) as [number, number]
  const at = new Date(businessDayStart(businessDate(now)).getTime() + (hours * 60 + minutes) * 60_000)
  return { time: cutOffTime, at, passed: now.getTime() >= at.getTime() }
}

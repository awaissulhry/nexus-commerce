import { said, saidAlways, inWords, type Issue } from '../../core/errors'
import type { ShipmentStatus, TransportBy } from '../shipments'

/**
 * The customer's own carrier collects (B-W2b-395; LOG-053 "customer collection (ex works)"; Incoterms 2020 EXW and FCA at our
 * premises; factory-db Shipment.collectedByName, vehiclePlate, collectionSignatureFileId, B-W2b-367), pure. A shipment the
 * customer collects travels "a cura del destinatario" (transportBy RECIPIENT: W1's DDT says so):
 *
 *   record   while it waits PACKED at the dock: who collected (the customer's carrier's driver, one line, 1 to 200
 *            characters), the vehicle's plate (capitals, digits, spaces or hyphens, 1 to 20; typed in any case, kept in
 *            capitals) and the DDT signed by the driver (a file of the shipment: the scan or photo of the signed copy, or the
 *            signature drawn on the tablet). Each may be corrected until the goods leave; then fixed (the database's guard).
 *   leave    the goods leave (W1's "Mark handed over", or the DDT issued with it) only with all three where Italy's delivery note
 *            travels with them; from any other country with the name of who took them (partsAsked): the collection IS
 *            the delivery under EXW / FCA at our premises (the risk passes when the customer's carrier takes the goods), so
 *            the shipment is DELIVERED at that moment, in the same command (a MANUAL tracking event of the whole shipment;
 *            the order follows, as for a delivery typed by hand).
 *   terms    the order's Incoterms rule is read beside it: EXW and FCA fit a collection; another rule (DAP, DDP …) or none
 *            is only a warning in words (the office may agree a collection with the customer anyway).
 *
 * Refusals are 409 with the issue path `refusal/<CODE>`; the screens word the code (`COLLECTION_WORDS`). The driver's name is
 * the customer's carrier's person, read inside this one shipment only (never in a list).
 */

export const COLLECTION_LIMITS = Object.freeze({ name: 200, plate: 20 })

/** A plate as kept (factory-db's guard): capitals and digits first, then capitals, digits, spaces or hyphens. */
export const PLATE = /^[A-Z0-9][A-Z0-9 -]{0,19}$/

/** The Incoterms rules a collection at our premises fits. */
export const COLLECTION_INCOTERMS = ['EXW', 'FCA'] as const

/** What a collection still lacks before the goods may leave. */
export const COLLECTION_PARTS = ['NAME', 'PLATE', 'SIGNATURE'] as const
export type CollectionPart = (typeof COLLECTION_PARTS)[number]

/** Why a collection write (or the goods leaving) is refused (409 `refusal/<CODE>`). */
export const COLLECTION_REFUSALS = ['NOT_COLLECTED', 'NOT_PACKED', 'LEFT', 'CANCELLED', 'INCOMPLETE'] as const
export type CollectionRefusalCode = (typeof COLLECTION_REFUSALS)[number]

export const collectionRefusalPath = (code: CollectionRefusalCode): string => `refusal/${code}`

/** The words of each refusal (English; the screens word the code themselves). */
export const COLLECTION_WORDS: Readonly<Record<CollectionRefusalCode, string>> = Object.freeze({
  NOT_COLLECTED: saidAlways("The customer's own carrier does not collect these goods (they travel with a carrier or our van): set the transport to the customer collecting first.", 'Questa merce non la ritira il corriere del cliente (viaggia con un corriere o con il nostro furgone): prima imposta il ritiro del cliente.'),
  NOT_PACKED: saidAlways('Who collected is recorded once the goods are packed and wait at the dock.', 'Chi ha ritirato si registra quando la merce è imballata e aspetta al molo.'),
  LEFT: saidAlways('The goods left: who collected, the plate and the signed delivery note no longer change once recorded; only a part still missing is added.', 'La merce è partita: chi ha ritirato, la targa e il DDT firmato non cambiano più; si aggiunge solo quello che manca.'),
  CANCELLED: 'The shipment is cancelled.',
  INCOMPLETE: saidAlways("The customer's carrier collects these goods: record who collected, the vehicle's plate and the delivery note signed by the driver before they leave.", 'Il corriere del cliente ritira questa merce: prima che parta registra chi l’ha ritirata, la targa del veicolo e il DDT firmato dall’autista.'),
})

/** What a collection still lacks when the goods leave, in Italian (leaveRefusal says the English). */
export function leaveSaidIt(facts: CollectionFacts): string {
  if (facts.leavesFrom !== 'IT') return 'Il cliente ritira questa merce: di’ chi la prende, prima che parta.'
  return `Il corriere del cliente ritira questa merce: prima che parta servono chi l’ha ritirata, la targa e il DDT firmato dall’autista. Manca ancora: ${missingParts(facts).map((part) => ({ NAME: 'chi l’ha ritirata', PLATE: 'la targa del veicolo', SIGNATURE: 'il DDT firmato dall’autista' })[part]).join(', ')}.`
}

/** The words of the parts a collection lacks. */
export const COLLECTION_PART_WORDS: Readonly<Record<CollectionPart, string>> = Object.freeze({
  NAME: 'who collected',
  PLATE: "the vehicle's plate",
  SIGNATURE: 'the delivery note signed by the driver',
})

/** A plate as kept: trimmed, in capitals, spaces run together. */
export const plateOf = (typed: string): string => typed.trim().toUpperCase().replace(/\s+/g, ' ')

/** The driver's name as kept: trimmed, spaces run together. */
export const collectorOf = (typed: string): string => typed.trim().replace(/[ \t]+/g, ' ')

/** The field problems of what is typed (400); null and undefined are not checked (kept or cleared). */
export function collectionProblems(input: { readonly collectedByName?: string | null | undefined; readonly vehiclePlate?: string | null | undefined }): Issue[] {
  const problems: Issue[] = []
  if (typeof input.collectedByName === 'string') {
    const name = collectorOf(input.collectedByName)
    if (name === '') problems.push({ path: 'body/collectedByName', ...inWords('Name who collected (or leave it out).', 'Indica chi ha ritirato, oppure lascialo vuoto.') })
    else if (name.length > COLLECTION_LIMITS.name || /[\r\n]/.test(name)) problems.push({ path: 'body/collectedByName', ...inWords(`At most ${COLLECTION_LIMITS.name} characters on one line.`, `Al massimo ${COLLECTION_LIMITS.name} caratteri su una riga.`) })
  }
  if (typeof input.vehiclePlate === 'string' && !PLATE.test(plateOf(input.vehiclePlate))) {
    problems.push({ path: 'body/vehiclePlate', ...inWords(`Expected a plate: letters, digits, spaces or hyphens, at most ${COLLECTION_LIMITS.plate}.`, `Scrivi una targa: lettere, cifre, spazi o trattini, al massimo ${COLLECTION_LIMITS.plate}.`) })
  }
  return problems
}

/** What the record reads of the shipment. */
export interface CollectionFacts {
  readonly status: ShipmentStatus
  readonly transportBy: TransportBy
  readonly collectedByName: string | null
  readonly vehiclePlate: string | null
  readonly signatureFileId: string | null
  /** The country the goods leave from (ISO 3166-1 alpha-2). */
  readonly leavesFrom: string
}

/** What the note of the country the goods leave from needs before they go: Italy's names the vehicle and is signed by who takes them; elsewhere who took them is enough. */
export const partsAsked = (leavesFrom: string): readonly CollectionPart[] => (leavesFrom === 'IT' ? COLLECTION_PARTS : ['NAME'])

/** The parts still missing (in their order), of those the country asks. */
export function missingParts(facts: Pick<CollectionFacts, 'collectedByName' | 'vehiclePlate' | 'signatureFileId' | 'leavesFrom'>): CollectionPart[] {
  return partsAsked(facts.leavesFrom).filter((part) => (part === 'NAME' ? facts.collectedByName === null : part === 'PLATE' ? facts.vehiclePlate === null : facts.signatureFileId === null))
}

/** The parts a record asks (undefined: left as it is; null: cleared), as they would be kept (collectorOf, plateOf). */
export interface CollectionAsk {
  readonly collectedByName?: string | null | undefined
  readonly vehiclePlate?: string | null | undefined
  readonly signatureFileId?: string | null | undefined
}

/**
 * owr-ov-d (BLOCKS D43, second half): "the signature follows" — after the goods left, a record that only fills a part still missing
 * (each part asked is either the one kept already or fills an empty one, and at least one is filled). No override: it completes
 * the record (the …_owr_ov_d_overrides_guards shipment guard lets a missing part be set once after leaving, never changed).
 */
export function fillsOnly(facts: Pick<CollectionFacts, 'collectedByName' | 'vehiclePlate' | 'signatureFileId'>, asked: CollectionAsk): boolean {
  const parts: [string | null | undefined, string | null][] = [
    [asked.collectedByName, facts.collectedByName],
    [asked.vehiclePlate, facts.vehiclePlate],
    [asked.signatureFileId, facts.signatureFileId],
  ]
  const touched = parts.filter(([value]) => value !== undefined)
  return touched.some(([value, kept]) => value !== null && kept === null) && touched.every(([value, kept]) => value === kept || (value !== null && kept === null))
}

/**
 * Why the collection cannot be recorded now (null: it can). After the goods left (owr-ov-d, BLOCKS D43 second half): a customer's
 * collection with a part still missing may have it filled — `asked`: the record asked (only fills, fillsOnly); none: the record
 * as a door (a part is missing).
 */
export function recordRefusal(facts: Pick<CollectionFacts, 'status' | 'transportBy' | 'leavesFrom'> & Partial<Pick<CollectionFacts, 'collectedByName' | 'vehiclePlate' | 'signatureFileId'>>, asked?: CollectionAsk): { code: CollectionRefusalCode; message: string } | null {
  if (facts.status === 'CANCELLED') return { code: 'CANCELLED', message: COLLECTION_WORDS.CANCELLED }
  if (facts.status === 'SHIPPED' || facts.status === 'DELIVERED' || facts.status === 'RETURNED') {
    const kept = { collectedByName: facts.collectedByName ?? null, vehiclePlate: facts.vehiclePlate ?? null, signatureFileId: facts.signatureFileId ?? null, leavesFrom: facts.leavesFrom }
    const fills = facts.transportBy === 'RECIPIENT' && (asked === undefined ? missingParts(kept).length > 0 : fillsOnly(kept, asked))
    return fills ? null : { code: 'LEFT', message: COLLECTION_WORDS.LEFT }
  }
  if (facts.transportBy !== 'RECIPIENT') return { code: 'NOT_COLLECTED', message: COLLECTION_WORDS.NOT_COLLECTED }
  if (facts.status !== 'PACKED') return { code: 'NOT_PACKED', message: COLLECTION_WORDS.NOT_PACKED }
  return null
}

/** Why the goods cannot leave yet (null: they can, as far as the collection goes); only for the customer collecting. */
export function leaveRefusal(facts: CollectionFacts): { code: CollectionRefusalCode; message: string } | null {
  if (facts.transportBy !== 'RECIPIENT') return null
  const missing = missingParts(facts)
  if (missing.length === 0) return null
  if (facts.leavesFrom !== 'IT') return { code: 'INCOMPLETE', ...inWords('The customer fetches these goods: say who takes them before they leave.', 'Il cliente ritira questa merce: prima che parta, indica chi la prende.') }
  return { code: 'INCOMPLETE', ...inWords(`${COLLECTION_WORDS.INCOMPLETE} Still missing: ${missing.map((part) => COLLECTION_PART_WORDS[part]).join(', ')}.`, 'Il ritiro non è ancora completo: guarda che cosa manca.') }
}

/** The order's terms beside a collection: whether they fit, and the warning when they do not. */
export function incotermFit(incoterm: string | null): { readonly fits: boolean; readonly warning: string | null } {
  if (incoterm === null) return { fits: false, warning: said('The order names no Incoterms rule: a collection by the customer is ex works (EXW) or free carrier (FCA) at our premises: check the terms agreed.', 'L’ordine non indica una resa Incoterms: se il cliente ritira, è franco fabbrica (EXW) o franco vettore (FCA) da noi: controlla che cosa avete concordato.') }
  if ((COLLECTION_INCOTERMS as readonly string[]).includes(incoterm)) return { fits: true, warning: null }
  return { fits: false, warning: said(`The order's terms are ${incoterm}: the goods are to be delivered by us, yet the customer's carrier collects them. Check with the customer before they leave.`, `La resa dell’ordine è ${incoterm}: la merce la dovremmo consegnare noi, ma la ritira il corriere del cliente. Chiedi al cliente prima che parta.`) }
}

/** The tracking event's words of a collection (no person: the timeline is read beyond this record). */
export const COLLECTED_WORDS = "Collected at our dock by the customer's carrier (ex works): delivered."

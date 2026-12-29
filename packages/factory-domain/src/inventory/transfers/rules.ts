import { said, saidAlways, inWords } from '../../core/errors'
import type { BusinessDate } from '../../core/time'
import type { DdtReason } from '../../documents/model'
import { Dec, parseDecimal, ZERO, type Decimal } from '../../tax/decimal'

/**
 * Transfers between sites (B-W2b-326; SCM-219 a transfer order between two sites, or two companies of the tenant; SCM-220
 * goods in transit), pure: the states, the tiles, what each step needs and why it is held, what is in transit per line, the
 * difference of a line and how it is settled. apps/factory-api modules/inventory/transfers runs the commands; the database
 * (factory-db warehouse-depth guards, B-W2b-277) holds the same rules as the last word.
 *
 *   DRAFT            lines are added, changed and removed; it is shipped (its goods move onto the transit place of the
 *                    sending site with a TRANSFER each, the DDT number is taken) or cancelled. Or its paper is made first (`prepared`: the DDT
 *                    with its number; nothing on it changes any more) and it leaves with it later, by one press of the office or the floor
 *   SHIPPED          in transit: the goods are the SENDING site's stock on its transit place until they are received
 *   PARTLY_RECEIVED  part of it arrived (more may come)
 *   RECEIVED         every line arrived in full or says why not (its difference's reason); what is still on the transit
 *                    place stays visible there until the difference is settled: written off (ADJUSTMENT), claimed from
 *                    the carrier (written off too: the claim is money, not stock) or sent back (the ship of that line
 *                    reversed: only while nothing of it arrived)
 *   CANCELLED        a draft that never left
 *
 * Quantities are in the item's base unit (a line's `quantity` is its base quantity: the stock read by the picker is in
 * the base unit). A hide travels whole: its line sends what the hide holds at its place, and it arrives whole or not.
 */

export const TRANSFER_STATUSES = ['DRAFT', 'SHIPPED', 'PARTLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const
export type TransferStatus = (typeof TRANSFER_STATUSES)[number]

/** The transfer's goods are on their way (the design's "In transit"). */
export const IN_TRANSIT_STATUSES: readonly TransferStatus[] = Object.freeze(['SHIPPED', 'PARTLY_RECEIVED'])
export const isInTransit = (status: TransferStatus): boolean => IN_TRANSIT_STATUSES.includes(status)
export const isOpenTransfer = (status: TransferStatus): boolean => status !== 'RECEIVED' && status !== 'CANCELLED'

/** The state a person reads (the list's column, the record, the Export file, the filter bar): in transit once shipped; received in full is RECEIVED while a difference waits to be settled, CLOSED with none left. */
export const TRANSFER_LIFECYCLES = ['DRAFT', 'PREPARED', 'IN_TRANSIT', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'] as const
export type TransferLifecycle = (typeof TRANSFER_LIFECYCLES)[number]

export function transferLifecycle(status: TransferStatus, openDifferences: number, prepared = false): TransferLifecycle {
  if (status === 'DRAFT' && prepared) return 'PREPARED'
  if (status === 'SHIPPED') return 'IN_TRANSIT'
  if (status === 'RECEIVED') return openDifferences > 0 ? 'RECEIVED' : 'CLOSED'
  return status
}

/** The states a person reads of one status (N33: an older link says the status). */
export const lifecyclesOfStatus = (status: TransferStatus): readonly TransferLifecycle[] => [...new Set([transferLifecycle(status, 1), transferLifecycle(status, 0), transferLifecycle(status, 0, true)])]

/** The design's tiles (saved filters): In transit, Arriving today, With differences (a difference not settled yet). */
export const TRANSFER_TILES = ['IN_TRANSIT', 'ARRIVING_TODAY', 'WITH_DIFFERENCES'] as const
export type TransferTile = (typeof TRANSFER_TILES)[number]

/** How a line's difference is settled (factory-db TransferDifferenceResolution). */
export const TRANSFER_RESOLUTIONS = ['ADJUSTMENT', 'CARRIER_CLAIM', 'SENT_BACK'] as const
export type TransferResolution = (typeof TRANSFER_RESOLUTIONS)[number]

/**
 * The reasons a transfer's DDT may print: TRANSFER between sites (the default); between two companies of the tenant the
 * reason the accountant says (SALE, WORK_ON_ACCOUNT, or OTHER in words). factory-domain documents prints each in words.
 */
export const TRANSFER_DDT_REASONS = ['TRANSFER', 'SALE', 'WORK_ON_ACCOUNT', 'OTHER'] as const satisfies readonly DdtReason[]
export type TransferDdtReason = (typeof TRANSFER_DDT_REASONS)[number]

/** Who carries the goods (trasporto a cura del): our own van (SENDER), the receiving company (RECIPIENT), a carrier. */
export const TRANSFER_TRANSPORT = ['SENDER', 'RECIPIENT', 'CARRIER'] as const
export type TransferTransport = (typeof TRANSFER_TRANSPORT)[number]

/** A difference's reason is a code of the DISCREPANCY reason list (Production › Settings › Reason codes). */
export const DIFFERENCE_REASON_LIST = 'DISCREPANCY' as const

export const TRANSFER_LIMITS = Object.freeze({
  lines: 200,
  note: 2000,
  lineNote: 1000,
  differenceNote: 1000,
  cancelReason: 500,
  reasonText: 200,
  appearance: 200,
  carrierName: 200,
  trackingRef: 100,
  trackingUrl: 500,
  packages: 9999,
  search: 100,
  list: 200,
})

// ---- refusals ---------------------------------------------------------------------------------------------------------

/** A step refused: a 409 whose issue is `refusal/<CODE>` (the screens say their own words from the code). */
export const TRANSFER_REFUSALS = [
  'SAME_SITE',
  'SITE_CLOSED',
  'NO_TRANSIT_PLACE',
  'NOT_A_TRANSIT_PLACE',
  'PLACE_NOT_USABLE',
  'NOT_DRAFT',
  'PAPER_MADE',
  'NO_PAPER',
  'UNDO_OVER',
  'NOT_IN_TRANSIT',
  'NOT_SHIPPED',
  'NO_LINES',
  'TOO_MANY_LINES',
  'NO_PICK_PLACE',
  'NOT_ENOUGH_STOCK',
  'LOT_NOT_SENT',
  'LOT_REQUIRED',
  'HIDE_REQUIRED',
  'NOT_TRACKED',
  'HIDE_WHOLE',
  'HIDE_ON_ANOTHER_LINE',
  'MORE_THAN_IN_TRANSIT',
  'NO_PUT_PLACE',
  'REASON_UNKNOWN',
  'NOTHING_RECEIVED',
  'NOTHING_TO_SETTLE',
  'REASON_FIRST',
  'SETTLED',
  'SENT_BACK_PART',
  'NO_DDT_SERIES',
  'NO_TRANSFER_SERIES',
  'NO_LOT_SERIES',
  'DDT_NOT_PRINTABLE',
  'NO_DDT',
  'NO_RIGHT_FROM',
  'NO_RIGHT_TO',
] as const
export type TransferRefusal = (typeof TRANSFER_REFUSALS)[number]

export interface TransferProblem {
  readonly code: TransferRefusal
  readonly message: string
}

/** The API's words of each refusal (English; the screens say theirs from the code). */
export const TRANSFER_REFUSAL_WORDS: Readonly<Record<TransferRefusal, string>> = Object.freeze({
  SAME_SITE: saidAlways('A transfer goes to another site.', 'Un trasferimento va in un’altra sede.'),
  SITE_CLOSED: saidAlways('Both sites are active.', 'Le due sedi devono essere attive.'),
  NO_TRANSIT_PLACE: saidAlways('The sending site has no transit place: make one under Warehouse › Locations (kind Transit).', 'La sede che manda non ha un’ubicazione di transito: creala in Magazzino › Ubicazioni (tipo Transito).'),
  NOT_A_TRANSIT_PLACE: saidAlways('The goods travel on a transit place of the sending site that is not archived.', 'La merce viaggia su un’ubicazione di transito della sede che manda, non archiviata.'),
  PLACE_NOT_USABLE: saidAlways('A place to pick from or to put into is a place of its site, not archived and not a transit place.', 'L’ubicazione da cui si prende o in cui si mette è della sua sede, non archiviata e non di transito.'),
  NOT_DRAFT: saidAlways('Only a draft transfer changes its lines, ships or is cancelled.', 'Solo un trasferimento in bozza cambia le righe, parte o si annulla.'),
  PAPER_MADE: saidAlways('Its paper is made with its number: nothing on it changes. If it is wrong, cancel the transfer and write a new one.', 'Il suo documento è fatto, con il suo numero: non cambia più niente. Se è sbagliato, annulla il trasferimento e scrivine uno nuovo.'),
  NO_PAPER: saidAlways('The office makes its paper first.', 'Prima l’ufficio fa il suo documento.'),
  UNDO_OVER: saidAlways('Only who said “It left” takes it back, within five minutes.', 'Solo chi ha detto «È partito» lo riprende, entro cinque minuti.'),
  NOT_IN_TRANSIT: saidAlways('Goods are received while the transfer is in transit (shipped or partly received).', 'La merce si riceve mentre il trasferimento è in viaggio.'),
  NOT_SHIPPED: saidAlways('Nothing of this transfer left yet.', 'Di questo trasferimento non è ancora partito niente.'),
  NO_LINES: saidAlways('A transfer ships once it has a line.', 'Un trasferimento parte quando ha almeno una riga.'),
  TOO_MANY_LINES: saidAlways('A transfer has at most 200 lines.', 'Un trasferimento ha al massimo 200 righe.'),
  NO_PICK_PLACE: saidAlways('Every line names the place it is picked from (or the transfer does).', 'Ogni riga dice da quale ubicazione si prende (oppure lo dice il trasferimento).'),
  NOT_ENOUGH_STOCK: saidAlways('A line takes more than its place holds; stock never goes below zero.', 'Una riga prende più di quanto c’è nella sua ubicazione; il magazzino non va mai sotto zero.'),
  LOT_NOT_SENT: saidAlways('It is on hold: Quality releases it first.', 'È bloccato: prima la Qualità lo rilascia.'),
  LOT_REQUIRED: saidAlways('This material is tracked by lot: name the lot.', 'Questo materiale va a lotti: scegli il lotto.'),
  HIDE_REQUIRED: saidAlways('This material is tracked hide by hide: one line per hide.', 'Questo materiale va pelle per pelle: una riga per ogni pelle.'),
  NOT_TRACKED: saidAlways('This material has no lots: a line names none.', 'Questo materiale non ha lotti: la riga non ne nomina.'),
  HIDE_WHOLE: saidAlways('A hide travels and arrives whole.', 'Una pelle viaggia e arriva intera.'),
  HIDE_ON_ANOTHER_LINE: saidAlways('This hide is on another line of a transfer that has not left.', 'Questa pelle è già in un trasferimento che non è ancora partito.'),
  MORE_THAN_IN_TRANSIT: saidAlways('More is received than is still in transit on the line.', 'Arriva più di quanto è ancora in viaggio su questa riga.'),
  NO_PUT_PLACE: saidAlways('Name the place at the receiving site where the goods are put (or the transfer does).', 'Scegli l’ubicazione in cui mettere la merce (oppure lo dice il trasferimento).'),
  REASON_UNKNOWN: saidAlways('The reason is not an active code of the Discrepancy reason list.', 'Il motivo non è tra quelli attivi dell’elenco delle differenze.'),
  NOTHING_RECEIVED: saidAlways('Say what arrived on at least one line, or why a line is short.', 'Scrivi che cosa è arrivato su almeno una riga, o perché manca.'),
  NOTHING_TO_SETTLE: saidAlways('This line has nothing in transit to settle.', 'Su questa riga non c’è niente in viaggio da chiudere.'),
  REASON_FIRST: saidAlways('A difference is settled after its reason is said.', 'Una differenza si chiude dopo che ne è stato scritto il motivo.'),
  SETTLED: saidAlways('This difference is settled already.', 'Questa differenza è già chiusa.'),
  SENT_BACK_PART: saidAlways('Part of this line arrived: write the rest off or claim it from the carrier.', 'Una parte di questa riga è arrivata: togli il resto dal magazzino o chiedilo al corriere.'),
  NO_DDT_SERIES: saidAlways('The sending company has no single active DDT series: an administrator sets it up under numbering.', 'L’azienda che manda non ha una sola serie DDT attiva: un amministratore la imposta nella numerazione.'),
  NO_TRANSFER_SERIES: saidAlways('The sending company has no transfer series: an administrator sets it up under numbering.', 'L’azienda che manda non ha una serie per i trasferimenti: un amministratore la imposta nella numerazione.'),
  NO_LOT_SERIES: saidAlways('The receiving company has no lot series: an administrator sets it up under numbering.', 'L’azienda che riceve non ha una serie per i lotti: un amministratore la imposta nella numerazione.'),
  DDT_NOT_PRINTABLE: saidAlways('The DDT cannot be printed as it stands (the companies’ legal data or addresses).', 'Così il DDT non si può stampare (mancano dati legali o indirizzi delle aziende).'),
  NO_DDT: saidAlways('This transfer has no DDT yet: it gets one when its paper is made or when it is shipped.', 'Questo trasferimento non ha ancora un DDT: lo riceve quando si fa il suo documento o quando parte.'),
  NO_RIGHT_FROM: saidAlways('This needs the right to keep transfers at the sending site.', 'Per questo serve il permesso sui trasferimenti nella sede che manda.'),
  NO_RIGHT_TO: saidAlways('This needs the right to keep transfers at the receiving site.', 'Per questo serve il permesso sui trasferimenti nella sede che riceve.'),
})

export const problem = (code: TransferRefusal, message: string = TRANSFER_REFUSAL_WORDS[code]): TransferProblem => ({ code, message })

// ---- quantities ---------------------------------------------------------------------------------------------------------

const dec = (value: string | number | null | undefined): Decimal => {
  if (value === null || value === undefined) return ZERO
  const parsed = parseDecimal(String(value))
  return parsed ?? ZERO
}

/** A quantity as the API writes it: at most 4 decimals, no trailing zeros. */
export const quantityOut = (value: Decimal): string => {
  const fixed = value.toFixed(4)
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed
}

/** A typed quantity: a decimal above 0 (or 0 when `zero`), at most 4 decimals; else null. */
export function typedQuantity(text: string | null | undefined, zero = false): Decimal | null {
  if (typeof text !== 'string' || !/^\d{1,14}(?:\.\d{1,4})?$/.test(text.trim())) return null
  const value = new Dec(text.trim())
  if (value.isNegative() || (!zero && value.isZero())) return null
  return value
}

/** A move that names a line, as the reads see it. */
export interface LineMove {
  readonly fromLocationId: string | null
  readonly toLocationId: string | null
  readonly baseQuantity: string
}

/** What of a line lies on the transit place now: Σ its moves into the place − Σ its moves out of it. */
export function inTransitOf(moves: readonly LineMove[], transitLocationId: string): Decimal {
  let total = ZERO
  for (const move of moves) {
    if (move.toLocationId === transitLocationId) total = total.plus(dec(move.baseQuantity))
    if (move.fromLocationId === transitLocationId) total = total.minus(dec(move.baseQuantity))
  }
  return total.isNegative() ? ZERO : total
}

/** A line's own figures. */
export interface LineFigures {
  /** What left with the ship (null while it is a draft). */
  readonly shippedQuantity: string | null
  readonly receivedQuantity: string
  /** What is still on the transit place. */
  readonly inTransit: string
  readonly differenceReasonCode: string | null
  readonly resolvedAt: string | null
}

/** Left − arrived (0 for a draft line). */
export const differenceOf = (line: Pick<LineFigures, 'shippedQuantity' | 'receivedQuantity'>): Decimal =>
  line.shippedQuantity === null ? ZERO : Dec.max(ZERO, dec(line.shippedQuantity).minus(dec(line.receivedQuantity)))

export const LINE_STATES = ['DRAFT', 'IN_TRANSIT', 'RECEIVED', 'SHORT', 'SETTLED'] as const
export type LineState = (typeof LINE_STATES)[number]

/**
 * DRAFT before the ship; RECEIVED once it all arrived; SETTLED once its difference is settled; SHORT once a reason says
 * why it is short (it waits to be settled); IN_TRANSIT while some of it is still on its way.
 */
export function lineStateOf(line: LineFigures): LineState {
  if (line.shippedQuantity === null) return 'DRAFT'
  if (differenceOf(line).isZero()) return 'RECEIVED'
  if (line.resolvedAt !== null) return 'SETTLED'
  if (line.differenceReasonCode !== null) return 'SHORT'
  return 'IN_TRANSIT'
}

/** A line whose difference waits to be settled (the "With differences" tile). */
export const openDifference = (line: LineFigures): boolean => line.differenceReasonCode !== null && line.resolvedAt === null && !differenceOf(line).isZero()

// ---- the tiles ----------------------------------------------------------------------------------------------------------

export interface TileFacts {
  readonly status: TransferStatus
  readonly expectedOn: BusinessDate | null
  readonly openDifferences: number
}

export function tilesOf(row: TileFacts, today: BusinessDate): TransferTile[] {
  const tiles: TransferTile[] = []
  if (isInTransit(row.status)) tiles.push('IN_TRANSIT')
  if (isInTransit(row.status) && row.expectedOn === today) tiles.push('ARRIVING_TODAY')
  if (row.openDifferences > 0) tiles.push('WITH_DIFFERENCES')
  return tiles
}

/** In transit and expected before today. */
export const isLate = (row: Pick<TileFacts, 'status' | 'expectedOn'>, today: BusinessDate): boolean => isInTransit(row.status) && row.expectedOn !== null && row.expectedOn < today

// ---- the steps ------------------------------------------------------------------------------------------------------------

export interface DraftFacts {
  readonly fromSiteId: string
  readonly toSiteId: string
  readonly fromActive: boolean
  readonly toActive: boolean
  readonly shipOn?: BusinessDate | null
  readonly expectedOn?: BusinessDate | null
}

export interface FieldProblem {
  readonly path: string
  readonly message: string
}

/** A new transfer: another site, both active; expected not before it leaves. */
export function draftProblems(facts: DraftFacts): { refusals: TransferProblem[]; fields: FieldProblem[] } {
  const refusals: TransferProblem[] = []
  const fields: FieldProblem[] = []
  if (facts.fromSiteId === facts.toSiteId) refusals.push(problem('SAME_SITE'))
  if (!facts.fromActive || !facts.toActive) refusals.push(problem('SITE_CLOSED'))
  if (facts.shipOn && facts.expectedOn && facts.expectedOn < facts.shipOn) fields.push({ path: 'expectedOn', ...inWords('It is expected not before it leaves.', 'Non può arrivare prima di partire.') })
  return { refusals, fields }
}

export type ItemTracking = 'NONE' | 'LOT' | 'HIDE' | 'SERIAL'

export interface LineDraftFacts {
  readonly tracking: ItemTracking
  readonly lotId: string | null
  readonly hideId: string | null
  /** The lot's quality status when a lot is named. */
  readonly lotStatus: string | null
  /** The quantity asked, base unit. */
  readonly quantity: Decimal
  /** What the place holds of that stock key now (null: not read). */
  readonly available: Decimal | null
  /** The lot is a customer's own goods (also of a thing we keep without lots). */
  readonly lotOwned?: boolean
  /** A hide named on another line of a transfer that has not left. */
  readonly hideElsewhere: boolean
}

/** A line: the lot (and hide) the item's tracking asks; a hide whole; a lot that travels; no more than the place holds. */
export function lineProblems(facts: LineDraftFacts): TransferProblem[] {
  const problems: TransferProblem[] = []
  const lots = facts.tracking === 'LOT' || facts.tracking === 'HIDE'
  if (!lots && ((facts.lotId && !facts.lotOwned) || facts.hideId)) problems.push(problem('NOT_TRACKED'))
  if (lots && !facts.lotId) problems.push(problem(facts.tracking === 'HIDE' ? 'HIDE_REQUIRED' : 'LOT_REQUIRED'))
  if (facts.tracking === 'HIDE' && facts.lotId && !facts.hideId) problems.push(problem('HIDE_REQUIRED'))
  if (facts.lotStatus === 'BLOCKED' || facts.lotStatus === 'REJECTED') problems.push(problem('LOT_NOT_SENT'))
  if (facts.hideElsewhere) problems.push(problem('HIDE_ON_ANOTHER_LINE'))
  if (facts.available !== null) {
    if (facts.hideId && !facts.quantity.equals(facts.available)) problems.push(problem('HIDE_WHOLE', said(`A hide travels whole: this one holds ${quantityOut(facts.available)} at its place.`, `Una pelle viaggia intera: questa nella sua ubicazione è ${quantityOut(facts.available)}.`)))
    else if (facts.quantity.greaterThan(facts.available)) problems.push(problem('NOT_ENOUGH_STOCK', said(`The place holds ${quantityOut(facts.available)}; the line asks ${quantityOut(facts.quantity)}. Stock never goes below zero.`, `Nell’ubicazione ci sono ${quantityOut(facts.available)}; la riga ne chiede ${quantityOut(facts.quantity)}. Il magazzino non va mai sotto zero.`)))
  }
  return problems
}

/** One line as the ship reads it. */
export interface ShipLineFacts {
  readonly seq: number
  readonly pickPlaceId: string | null
  readonly quantity: Decimal
  readonly available: Decimal
  readonly hide: boolean
}

/** The ship: a draft with lines, each with a place and the stock it takes. */
export function shipProblems(status: TransferStatus, lines: readonly ShipLineFacts[]): TransferProblem[] {
  if (status !== 'DRAFT') return [problem('NOT_DRAFT')]
  if (lines.length === 0) return [problem('NO_LINES')]
  const problems: TransferProblem[] = []
  const unplaced = lines.filter((line) => line.pickPlaceId === null).map((line) => line.seq)
  if (unplaced.length > 0) problems.push(problem('NO_PICK_PLACE', said(`Lines ${unplaced.join(', ')} name no place to pick from (nor does the transfer).`, `Le righe ${unplaced.join(', ')} non dicono da quale ubicazione si prende (e nemmeno il trasferimento).`)))
  const short = lines.filter((line) => line.pickPlaceId !== null && line.quantity.greaterThan(line.available)).map((line) => line.seq)
  if (short.length > 0) problems.push(problem('NOT_ENOUGH_STOCK', said(`Lines ${short.join(', ')} take more than their place holds now; stock never goes below zero.`, `Le righe ${short.join(', ')} prendono più di quanto c’è ora nella loro ubicazione; il magazzino non va mai sotto zero.`)))
  return problems
}

/** One line of a receipt as the office types it. */
export interface ReceiveEntry {
  readonly lineId: string
  /** What arrives now, base unit (0: nothing of it now). */
  readonly quantity: Decimal
  readonly differenceReasonCode: string | null
}

/** A line as the receipt reads it. */
export interface ReceiveLineFacts {
  readonly id: string
  readonly seq: number
  readonly hide: boolean
  readonly shippedQuantity: Decimal
  readonly receivedQuantity: Decimal
  readonly inTransit: Decimal
  readonly differenceReasonCode: string | null
  readonly putPlaceId: string | null
}

export function receiveProblems(status: TransferStatus, lines: readonly ReceiveLineFacts[], entries: readonly ReceiveEntry[], knownReasons: ReadonlySet<string>): { refusals: TransferProblem[]; fields: FieldProblem[] } {
  const refusals: TransferProblem[] = []
  const fields: FieldProblem[] = []
  if (!isInTransit(status)) return { refusals: [problem('NOT_IN_TRANSIT')], fields }
  const byId = new Map(lines.map((line) => [line.id, line]))
  let something = false
  for (const [index, entry] of entries.entries()) {
    const line = byId.get(entry.lineId)
    if (!line) {
      fields.push({ path: `lines/${index}/lineId`, ...inWords('Not a line of this transfer.', 'Non è una riga di questo trasferimento.') })
      continue
    }
    if (entry.quantity.greaterThan(line.inTransit)) refusals.push(problem('MORE_THAN_IN_TRANSIT', said(`Line ${line.seq}: ${quantityOut(line.inTransit)} is still in transit; ${quantityOut(entry.quantity)} cannot arrive.`, `Riga ${line.seq}: in viaggio ci sono ancora ${quantityOut(line.inTransit)}; ${quantityOut(entry.quantity)} non possono arrivare.`)))
    if (line.hide && !entry.quantity.isZero() && !entry.quantity.equals(line.inTransit)) refusals.push(problem('HIDE_WHOLE', said(`Line ${line.seq}: a hide arrives whole.`, `Riga ${line.seq}: una pelle arriva intera.`)))
    if (!entry.quantity.isZero() && line.putPlaceId === null) refusals.push(problem('NO_PUT_PLACE', said(`Line ${line.seq}: name the place it is put into (or the transfer does).`, `Riga ${line.seq}: scegli l’ubicazione in cui si mette (oppure lo dice il trasferimento).`)))
    if (entry.differenceReasonCode !== null && !knownReasons.has(entry.differenceReasonCode)) refusals.push(problem('REASON_UNKNOWN', said(`Line ${line.seq}: ${entry.differenceReasonCode} is not an active code of the Discrepancy list.`, `Riga ${line.seq}: ${entry.differenceReasonCode} non è un motivo attivo dell’elenco delle differenze.`)))
    if (!entry.quantity.isZero() || (entry.differenceReasonCode !== null && entry.differenceReasonCode !== line.differenceReasonCode)) something = true
  }
  if (!something && refusals.length === 0 && fields.length === 0) refusals.push(problem('NOTHING_RECEIVED'))
  return { refusals, fields }
}

/**
 * Where a transfer goes after a receipt, from its lines as they are now: RECEIVED once every line arrived in full or says
 * why not; else PARTLY_RECEIVED once something arrived; else it stays as it is.
 */
export function statusAfterReceipt(status: TransferStatus, lines: readonly Pick<LineFigures, 'shippedQuantity' | 'receivedQuantity' | 'differenceReasonCode'>[]): TransferStatus {
  const complete = lines.every((line) => differenceOf(line).isZero() || line.differenceReasonCode !== null)
  if (complete) return 'RECEIVED'
  if (lines.some((line) => !dec(line.receivedQuantity).isZero())) return 'PARTLY_RECEIVED'
  return status
}

/** Settling a line's difference. */
export interface SettleFacts {
  readonly status: TransferStatus
  readonly shipped: boolean
  readonly differenceReasonCode: string | null
  readonly resolvedAt: string | null
  readonly receivedQuantity: Decimal
  readonly inTransit: Decimal
}

export function settleProblems(facts: SettleFacts, resolution: TransferResolution): TransferProblem[] {
  if (!facts.shipped || facts.status === 'DRAFT' || facts.status === 'CANCELLED') return [problem('NOT_SHIPPED')]
  if (facts.resolvedAt !== null) return [problem('SETTLED')]
  if (facts.differenceReasonCode === null) return [problem('REASON_FIRST')]
  if (facts.inTransit.isZero()) return [problem('NOTHING_TO_SETTLE')]
  if (resolution === 'SENT_BACK' && !facts.receivedQuantity.isZero()) return [problem('SENT_BACK_PART')]
  return []
}

// ---- what the record offers ---------------------------------------------------------------------------------------------

export interface TransferAction {
  readonly allowed: boolean
  readonly refusal: TransferRefusal | null
}

export interface ActionFacts {
  readonly status: TransferStatus
  /** Its paper is made, it did not leave yet. */
  readonly prepared: boolean
  readonly lines: number
  /** Lines without a place to pick from (neither theirs nor the transfer's). */
  readonly unplacedLines: number
  readonly shortLines: number
  readonly openDifferences: number
  readonly hasDdt: boolean
  /** inventory.transfers.manage at the sending site / at the receiving site. */
  readonly manageFrom: boolean
  readonly manageTo: boolean
}

const allowed: TransferAction = Object.freeze({ allowed: true, refusal: null })
const held = (refusal: TransferRefusal): TransferAction => ({ allowed: false, refusal })

/** Each step of the record, allowed or held with its reason (the first that holds). */
export function transferActions(facts: ActionFacts) {
  const draft = facts.status === 'DRAFT'
  const open = draft && !facts.prepared
  const shut: TransferRefusal = draft ? 'PAPER_MADE' : 'NOT_DRAFT'
  const goods: TransferRefusal | null = facts.lines === 0 ? 'NO_LINES' : facts.unplacedLines > 0 ? 'NO_PICK_PLACE' : facts.shortLines > 0 ? 'NOT_ENOUGH_STOCK' : null
  const from = (when: boolean, refusal: TransferRefusal) => (!facts.manageFrom ? held('NO_RIGHT_FROM') : when ? allowed : held(refusal))
  const to = (when: boolean, refusal: TransferRefusal) => (!facts.manageTo ? held('NO_RIGHT_TO') : when ? allowed : held(refusal))
  return {
    edit: from(open, shut),
    lines: from(open, shut),
    ship: from(open && goods === null, open ? (goods ?? shut) : shut),
    /** Its paper with its number, before it leaves. */
    prepare: from(open && goods === null, open ? (goods ?? shut) : shut),
    /** It leaves with the paper made before. */
    leave: from(draft && facts.prepared && goods === null, !draft ? 'NOT_DRAFT' : !facts.prepared ? 'NO_PAPER' : (goods ?? 'NO_PAPER')),
    cancel: from(draft, 'NOT_DRAFT'),
    receive: to(isInTransit(facts.status), facts.status === 'DRAFT' ? 'NOT_SHIPPED' : 'NOT_IN_TRANSIT'),
    settle: to(facts.openDifferences > 0, 'NOTHING_TO_SETTLE'),
    /** After the ship: the tracking, the expected day and the receiving place (sender or receiver). */
    track: !facts.manageFrom && !facts.manageTo ? held('NO_RIGHT_FROM') : isOpenTransfer(facts.status) ? allowed : held('NOT_IN_TRANSIT'),
    printDdt: facts.hasDdt ? allowed : held('NO_DDT'),
  }
}
export type TransferActions = ReturnType<typeof transferActions>

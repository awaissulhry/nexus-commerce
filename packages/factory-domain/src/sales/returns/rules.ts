import { inWords, type Issue, said, saidAlways } from '../../core/errors'
import { minorPlaces, toMinorUnits, type CurrencyCode, type MinorUnits } from '../../core/money'
import type { BusinessDate } from '../../core/time'
import { Dec, parseDecimal } from '../../tax/decimal'
import { REMAKE_OUTCOMES } from '../fittings/rules'

/**
 * Customer returns (B-W2a-43; SAL-333 the RMA, SAL-335 its lines from the invoiced order, SAL-340 reason codes, SAL-341
 * the disposition that decides the outcome, SAL-352 the replacement order, SAL-362 status and tracking, LOG-114 the dock
 * receipt, QHS-117 inspection and grading), pure. apps/factory-api's modules/sales/returns says these rules in words
 * before the database's …_sales_w2a_guards triggers would refuse the same, and builds every answer from them.
 *
 *   the RMA      AUTHORISED when the office makes it (REQUESTED is the W2b portal's), numbered from the company's RETURN
 *                series; RECEIVED with its first dock receipt; INSPECTED once every received line is decided (back to
 *                RECEIVED when more goods come); CLOSED with a finish reason; CANCELLED before the goods arrive. The goods
 *                are due back by the return policy's days from the authorisation.
 *   its lines    copied from what the customer was invoiced (an invoice line, with its order line and size when it bills
 *                one) or shipped and not yet invoiced (an order line and size): never more pieces than were sold, less
 *                what other live RMAs take back. Changed or removed only before the goods arrive.
 *   the dock     each arrival is a receipt (parcels, their condition, the customer's DDT, photos) with the pieces of each
 *                line; a line receives at most its pieces.
 *   grading      each received line gets its grade (new … unusable), the cause found and its condition in words.
 *   deciding     each graded line gets what the customer gets (REPAIR, REPLACE, CREDIT_ONLY, RETURN_UNCHANGED, SCRAP;
 *                REMAKE is the made-to-measure remake of W2b) and where the goods go (RESTOCK, SECOND_QUALITY,
 *                QUARANTINE, REPAIR, SCRAP, BACK_TO_CUSTOMER), and a credit value from 0 to what came back is worth.
 *                A used protective garment never goes back into stock as new; one returned for a defect (or found
 *                defective or misused) goes back on the market only after a safety check: repaired (the repair checks
 *                it), held in quarantine or scrapped.
 */

export const RETURN_STATUSES = ['REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED', 'CLOSED', 'REJECTED', 'CANCELLED'] as const
export type ReturnStatus = (typeof RETURN_STATUSES)[number]
export const FINAL_RETURN_STATUSES: readonly ReturnStatus[] = Object.freeze(['CLOSED', 'REJECTED', 'CANCELLED'])
export const OPEN_RETURN_STATUSES: readonly ReturnStatus[] = Object.freeze(['REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED'])
/** What comes back is fixed once the goods arrived. */
export const BEFORE_GOODS: readonly ReturnStatus[] = Object.freeze(['REQUESTED', 'AUTHORISED'])
/** The dock receives while the RMA is open to goods. */
export const RECEIVING_STATUSES: readonly ReturnStatus[] = Object.freeze(['AUTHORISED', 'RECEIVED', 'INSPECTED'])
/** Grading and deciding happen once goods are here, before the RMA closes. */
export const DECIDING_STATUSES: readonly ReturnStatus[] = Object.freeze(['RECEIVED', 'INSPECTED'])

export const RETURN_GRADES = ['NEW', 'LIKE_NEW', 'GOOD', 'DAMAGED', 'UNUSABLE'] as const
export type ReturnGrade = (typeof RETURN_GRADES)[number]
export const RETURN_CAUSES = ['OUR_DEFECT', 'TRANSIT', 'MISUSE', 'WEAR', 'NO_FAULT'] as const
export type ReturnCause = (typeof RETURN_CAUSES)[number]
// B-W2b-346 (SAL-351): SIZE_EXCHANGE, the same garment in another size (ReturnLine.exchangeSize) on the replacement order.
export const RETURN_DISPOSITIONS = ['REPAIR', 'REMAKE', 'REPLACE', 'CREDIT_ONLY', 'RETURN_UNCHANGED', 'SCRAP', 'SIZE_EXCHANGE', 'OURS'] as const
export type ReturnDisposition = (typeof RETURN_DISPOSITIONS)[number]
export const GOODS_OUTCOMES = ['RESTOCK', 'SECOND_QUALITY', 'QUARANTINE', 'REPAIR', 'SCRAP', 'BACK_TO_CUSTOMER'] as const
export type GoodsOutcome = (typeof GOODS_OUTCOMES)[number]
export const PARCEL_CONDITIONS = ['INTACT', 'DAMAGED', 'OPENED'] as const
export type ParcelCondition = (typeof PARCEL_CONDITIONS)[number]
export const FREIGHT_PAYERS = ['CUSTOMER', 'COMPANY', 'BY_CAUSE'] as const
export type FreightPayer = (typeof FREIGHT_PAYERS)[number]

/** The reason list the customer's reasons come from (B-W2a-18). */
export const RETURN_REASON_LIST = 'RETURN' as const

/** Words in the two languages of the portal and the office. */
export interface Words {
  readonly en: string
  readonly it: string
}

// ---- s4 (N28, N29): free rows, taken-out rows, rows that expect no goods ---------------------------------------------

/**
 * What a return line is (factory-db ReturnLineKind): SOLD names what was sold (an invoice line, or an order line and size);
 * FREE is a row in the customer's own words (a description, no sold link, no price), credited only once the office links
 * it to a delivered line (FREE → SOLD, once, before it is decided).
 */
export const RETURN_LINE_KINDS = ['SOLD', 'FREE'] as const
export type ReturnLineKind = (typeof RETURN_LINE_KINDS)[number]

/**
 * Whether goods are expected back for a row (review #10): not for a row whose wish is NOTICE_ONLY ("Only tell us": a
 * complaint, no goods back). Such a row is never late, never in the dock's expected list, never on the packing paper or the
 * label's pieces; the dock still takes it if goods come anyway (with NO_GOODS_EXPECTED_WORDS), and money for it goes through
 * "credit without the goods" (Decide needs received pieces).
 */
export const expectsGoods = (row: { readonly outcomeWanted?: string | null | undefined }): boolean => row.outcomeWanted !== 'NOTICE_ONLY'

/** The pieces the dock waits for on a row: its pieces, or 0 when it expects no goods (review #10). */
export const expectedPieces = (row: { readonly quantity: number; readonly outcomeWanted?: string | null | undefined }): number => (expectsGoods(row) ? row.quantity : 0)

/** The dock's warning when goods come for a row that expected none (review #10): received all the same, never refused. */
export const NO_GOODS_EXPECTED_WORDS: Words = Object.freeze({
  en: 'No goods were expected for this row (the customer only told us): it is received all the same.',
  it: 'Per questa riga non era attesa merce (il cliente ci ha solo informato): viene ricevuta comunque.',
})

/** A row is never deleted: it is taken out and can be put back. The last live row of a return is never taken out (review #4). */
export const LAST_LIVE_ROW_WORDS: Words = Object.freeze({
  en: 'The last row of a return is never taken out: cancel the return instead.',
  it: "L'ultima riga di un reso non si toglie mai: annullare invece il reso.",
})

/** A row asked again while its twin was taken out (review #4): the taken-out one is put back, not added twice. */
export const takenOutTwinWords = (seq: number): Words => ({
  en: `Line ${seq} was taken out: put it back.`,
  it: `La riga ${seq} è stata tolta: rimetterla.`,
})

export const RETURN_LIMITS = Object.freeze({
  lines: 100,
  description: 300,
  reasonNote: 500,
  serial: 60,
  batchNumber: 60,
  customerRef: 80,
  internalNote: 2000,
  statusReason: 500,
  conditionNote: 1000,
  outcomeReason: 500,
  carrierName: 120,
  trackingNumber: 80,
  ddtNumber: 40,
  receiptNote: 1000,
  parcels: 99,
  photos: 12,
  conditions: 2000,
  /** The days of the return window and of the goods' deadline. */
  days: 365,
  /** At most this many returns in one list answer. */
  list: 200,
})

// ---- the RMA's moves (the …_sales_w2a_guards trigger's) -------------------------------------------------------------

export const RETURN_MOVES: Readonly<Record<ReturnStatus, readonly ReturnStatus[]>> = Object.freeze({
  REQUESTED: ['AUTHORISED', 'REJECTED', 'CANCELLED'],
  AUTHORISED: ['RECEIVED', 'CANCELLED', 'CLOSED'],
  RECEIVED: ['INSPECTED', 'CLOSED'],
  INSPECTED: ['RECEIVED', 'CLOSED'],
  CLOSED: [],
  REJECTED: [],
  CANCELLED: [],
})

export const canMove = (from: ReturnStatus, to: ReturnStatus): boolean => RETURN_MOVES[from].includes(to)
export const isFinal = (status: ReturnStatus): boolean => FINAL_RETURN_STATUSES.includes(status)

// ---- the return policy (SalesSettings return*) ----------------------------------------------------------------------

export interface ReturnPolicy {
  /** Days from delivery the customer may ask for a return; null: no window. */
  readonly windowDays: number | null
  /** Days from the authorisation the goods must arrive in; null: no deadline. */
  readonly goodsDueDays: number | null
  readonly freightPaidBy: FreightPayer | null
  /** Percent of the credited value, above 0 and at most 100 (W2b applies it: SAL-343). */
  readonly restockingFeePct: string | null
  readonly conditions: string | null
}

export const NO_POLICY: ReturnPolicy = Object.freeze({ windowDays: null, goodsDueDays: null, freightPaidBy: null, restockingFeePct: null, conditions: null })

/** The policy in force: a company's own value of each field, else the tenant's (each field on its own). */
export function policyInForce(company: Partial<ReturnPolicy> | null, tenant: Partial<ReturnPolicy> | null): ReturnPolicy {
  const pick = <K extends keyof ReturnPolicy>(key: K): ReturnPolicy[K] => (company?.[key] ?? tenant?.[key] ?? null) as ReturnPolicy[K]
  return { windowDays: pick('windowDays'), goodsDueDays: pick('goodsDueDays'), freightPaidBy: pick('freightPaidBy'), restockingFeePct: pick('restockingFeePct'), conditions: pick('conditions') }
}

/** The problems of a policy as typed, each at its field. */
export function policyProblems(policy: ReturnPolicy): Issue[] {
  const problems: Issue[] = []
  for (const field of ['windowDays', 'goodsDueDays'] as const) {
    const days = policy[field]
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > RETURN_LIMITS.days)) problems.push({ path: field, ...inWords(`1 to ${RETURN_LIMITS.days} days, or none.`, `Da 1 a ${RETURN_LIMITS.days} giorni, o nessuno.`) })
  }
  if (policy.freightPaidBy !== null && !FREIGHT_PAYERS.includes(policy.freightPaidBy)) problems.push({ path: 'freightPaidBy', ...inWords('The customer, the company, or whoever caused the return.', 'Il cliente, l’azienda, o chi ha causato il reso.') })
  if (policy.restockingFeePct !== null) {
    const fee = parseDecimal(policy.restockingFeePct)
    if (fee === null || fee.lte(0) || fee.gt(100) || fee.decimalPlaces() > 4) problems.push({ path: 'restockingFeePct', ...inWords('A fee above 0 and at most 100 percent (4 decimals), or none.', 'Un costo sopra 0 e al massimo 100 % (4 decimali), o nessuno.') })
  }
  if (policy.conditions !== null && policy.conditions.length > RETURN_LIMITS.conditions) problems.push({ path: 'conditions', ...inWords(`At most ${RETURN_LIMITS.conditions} characters.`, `Al massimo ${RETURN_LIMITS.conditions} caratteri.`) })
  return problems
}

const addDays = (day: BusinessDate, days: number): BusinessDate => {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** The last day the goods may arrive: the policy's days from the authorisation (null: no deadline). */
export const goodsDueByOf = (authorisedOn: BusinessDate, policy: Pick<ReturnPolicy, 'goodsDueDays'>): BusinessDate | null =>
  policy.goodsDueDays === null ? null : addDays(authorisedOn, policy.goodsDueDays)

/**
 * The window check (a warning, never a refusal: the policy check itself is SAL-338, W2b): the line was delivered more
 * than the window's days before today. Answers the words, or null.
 */
export function windowWarning(deliveredOn: BusinessDate | null, today: BusinessDate, policy: Pick<ReturnPolicy, 'windowDays'>): string | null {
  if (deliveredOn === null || policy.windowDays === null) return null
  const last = addDays(deliveredOn, policy.windowDays)
  if (today <= last) return null
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${deliveredOn}T00:00:00Z`)) / 86_400_000)
  return `Delivered ${days} days ago (${deliveredOn}); the return window is ${policy.windowDays} days.`
}

/** Who pays the freight back, for a return of this cause (null: the policy names nobody, or the cause is not known). */
export function freightPayerOf(policy: Pick<ReturnPolicy, 'freightPaidBy'>, cause: ReturnCause | null): 'CUSTOMER' | 'COMPANY' | null {
  if (policy.freightPaidBy === null) return null
  if (policy.freightPaidBy !== 'BY_CAUSE') return policy.freightPaidBy
  if (cause === null) return null
  return cause === 'OUR_DEFECT' || cause === 'TRANSIT' ? 'COMPANY' : 'CUSTOMER'
}

/** Of a return whose garments have causes of their own: the one payer they all give, or that it differs; null: nothing says it yet. */
export function freightPayerNow(policy: Pick<ReturnPolicy, 'freightPaidBy'>, causes: readonly (ReturnCause | null)[]): 'CUSTOMER' | 'COMPANY' | 'DIFFERS' | null {
  const payers = new Set((causes.length === 0 ? [null] : causes).flatMap((cause) => freightPayerOf(policy, cause) ?? []))
  return payers.size > 1 ? 'DIFFERS' : ([...payers][0] ?? null)
}

// ---- what may come back ---------------------------------------------------------------------------------------------

/** Pieces of a sold line (an invoice line, or an order line and size) and how many may still come back. */
export interface SoldLine {
  /** What the customer was sold (invoice line pieces, or what shipped and is not invoiced). */
  readonly sold: number
  /** Pieces live RMAs other than this one take back (open: their pieces; closed: what they received). */
  readonly taken: number
  /** A second bound: what shipped of the order line and size, less what every RMA takes back of it. */
  readonly shippedLeft?: number | null
  /** Pieces the other rows of the SAME return take back (two garments of one size, each with its own fault, are two rows). */
  readonly here?: number
}

export const leftOf = (line: SoldLine): number => Math.max(0, Math.min(line.sold - line.taken, line.shippedLeft ?? Number.POSITIVE_INFINITY) - (line.here ?? 0))

/** The words of a quantity above what may come back (the cell's refusal: "with the sold number"). The office reads them and the customer too: neither "tu" nor "voi". */
export function aboveSoldWords(wanted: number, line: SoldLine): string | null {
  const left = leftOf(line)
  if (wanted <= left) return null
  const taken = `${line.taken > 0 ? `, ${line.taken} already on other returns` : ''}${line.here ? `, ${line.here} on other rows of this return` : ''}`
  const facts = { en: `${line.sold} sold${taken}`, it: `venduti ${line.sold}${line.taken > 0 ? `, già su altri resi ${line.taken}` : ''}${line.here ? `, in altre righe di questo reso ${line.here}` : ''}` }
  return left === 0
    ? said(`Nothing of it can come back: ${facts.en}.`, `Non può tornare niente: ${facts.it}.`)
    : said(`At most ${left} can come back: ${facts.en}.`, `${left === 1 ? 'Ne può' : 'Ne possono'} tornare al massimo ${left}: ${facts.it}.`)
}

// ---- protective garments --------------------------------------------------------------------------------------------

/** The customer's reasons that call a protective garment into question (the RETURN list's standard DEFECT). */
export const SAFETY_REASON_CODES: readonly string[] = Object.freeze(['DEFECT'])

/**
 * A protective garment returned for a defect, or found defective or misused at the inspection: it goes back on the
 * market only after a safety check (design rma.inspection "A decision on a PPE garment from an impact asks for a safety
 * check first"), and the PPE register records it (Reg. (EU) 2016/425 art. 8(4)).
 */
export const isSafetyReturn = (line: { readonly ppe: boolean; readonly reasonCode: string; readonly cause?: ReturnCause | null }): boolean =>
  line.ppe && (SAFETY_REASON_CODES.includes(line.reasonCode) || line.cause === 'OUR_DEFECT' || line.cause === 'MISUSE')

/**
 * Whether a returned garment is treated as a protective one. Its product says it. Where no product is known (a free row in the customer's
 * own words, an invoice line that bills none) it is what the office said of it once, and "not known" counts as protective: nothing is taken
 * for harmless because nobody asked (the repairs treat it the same way).
 */
export const treatedAsProtective = (line: { readonly protective?: boolean | null | undefined }, product: { readonly ppe: boolean } | null | undefined): boolean => (product ? product.ppe : line.protective !== false)

// ---- a named fault --------------------------------------------------------------------------------------------------

/** The customer's reasons that name a fault of the garment itself (the RETURN list's standard codes). */
export const FAULT_REASON_CODES: readonly string[] = Object.freeze(['DEFECT', 'DAMAGED_IN_TRANSIT'])

/** The causes an inspection finds that are a fault of the garment. */
const FAULT_CAUSES: readonly ReturnCause[] = ['OUR_DEFECT', 'TRANSIT', 'MISUSE']

/**
 * A fault in somebody's own words (English and Italian): an open seam, a tear, a fall, a burn. A help, never the only gate: whatever the
 * language, a protective garment goes back into stock without a question only when the inspector found no fault (restockAsksWhy).
 */
const FAULT =
  "seams?|stitch(?:es|ing)?|unstitched|torn|tears?|ripped|rips?|holes?|frayed|broken|broke|burst|crack(?:s|ed)?|cuts?|burn(?:s|t|ed)?|melted|scorched|scrap(?:es?|ed)|abrasions?|abraded|damaged?|defect(?:s|ive)?|faulty|crash(?:es|ed)?|accident|impact|fell|fall|missing|stuck" +
  "|cucitur[ae]|scucit[aoei]|strapp[oi]|strappat[aoei]|buc(?:o|hi)|bucat[aoei]|lacerat[aoei]|lacerazion[ei]|rott[aoei]|crep[ae]|crepat[aoei]|tagli|tagliat[aoei]|bruciat[aoei]|bruciatur[ae]|fus[aoei]|abrasion[ei]|abras[aoei]|dann[oi]|danneggiat[aoei]|difett[oi]|difettos[aoei]|cadut[aoei]|incidente|scivolata|impatto|urto|manca|mancante|mancano|bloccat[aoei]"
const WORD = (words: string, flags: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, flags)
const FAULT_WORDS = WORD(FAULT, 'iu')
/** "The zip does not close." */
const DOES_NOT = /(?<!\p{L})(?:(?:does|do|did|will|can|could|wo|ca)\s*n(?:o|['’])t|cannot|doesnt|wont|cant)\s+(?:close|shut|zip|open|work|hold|fasten)|(?<!\p{L})non\s+(?:si\s+)?(?:chiud|apr|funzion|tien)\p{L}*/iu
/** "No damage, no tears": said that there is none. */
const DENIED = WORD(`(?:no|not|without|any|senza|nessun[oa]?|non è|non sono|né|nor)\\s+(?:(?:visible|open|loose|other|signs? of|trace of|visibil[ei]|apert[aoei]|altr[aoie]|segni di)\\s+)?(?:${FAULT})(?:\\s*(?:,|or|nor|o|né)\\s+(?:${FAULT}))*`, 'giu')
export const saysFault = (words: string | null | undefined): boolean => DOES_NOT.test(words ?? '') || FAULT_WORDS.test((words ?? '').replace(DENIED, ' '))

/**
 * What a row's description says beside its product's own names: a free row's whole text, also once it was linked to what was sold; a
 * picked garment's is its product's name and says nothing ("Double-stitch jacket" is no fault).
 */
export function wordsBeside(description: string | null | undefined, names: readonly (string | null | undefined)[]): string {
  let words = (description ?? '').toLowerCase()
  for (const name of names) if (name) words = words.replaceAll(name.toLowerCase(), ' ')
  return words
}

/**
 * Whether anybody named a fault: what the inspection found (its cause, its words), else what the customer said (the reason, their
 * words, and a description of their own). "No fault found" ends it: the inspector's own words beside it only ask (mentionsFault).
 */
export function namesFault(line: Pick<GradedLine, 'cause' | 'reasonCode' | 'reasonNote' | 'conditionNote' | 'ownWords'>): boolean {
  if (line.cause !== null && FAULT_CAUSES.includes(line.cause)) return true
  if (line.cause === 'NO_FAULT') return false
  return FAULT_REASON_CODES.includes(line.reasonCode) || saysFault(line.conditionNote) || saysFault(line.reasonNote) || saysFault(line.ownWords)
}

/** The same, and an inspector who chose "No fault found" and wrote of one ("No fault, one small hole"): never refused for it, but asked. */
export const mentionsFault = (line: Parameters<typeof namesFault>[0]): boolean => namesFault(line) || (line.cause === 'NO_FAULT' && saysFault(line.conditionNote))

// ---- grading --------------------------------------------------------------------------------------------------------

export interface GradedLine {
  readonly grade: ReturnGrade
  readonly cause: ReturnCause | null
  /** Treated as a protective garment (treatedAsProtective: a free row nobody asked about counts as one). */
  readonly ppe: boolean
  readonly reasonCode: string
  /** The customer's words about it, and the inspector's. */
  readonly reasonNote?: string | null | undefined
  readonly conditionNote?: string | null | undefined
  /** What the description says beside the product's names (wordsBeside). */
  readonly ownWords?: string | null | undefined
}

/** A protective garment that was worn or misused: used, whatever its grade says. */
const usedProtective = (line: GradedLine): boolean => line.ppe && (line.grade !== 'NEW' || line.cause === 'WEAR' || line.cause === 'MISUSE')

/**
 * The ONE test of a protective garment that may not go on as it is: returned for a defect or found defective or misused (isSafetyReturn), a
 * fault named by anybody, or graded damaged or unusable. It goes to repair (which checks it), to quarantine or to scrap: never into the stock,
 * to second quality or back to the customer, whatever is written. What is suggested, what is refused and what is sent back ask this.
 */
export const heldForSafety = (line: Omit<GradedLine, 'grade'> & { readonly grade: ReturnGrade | null }): boolean =>
  line.ppe && (isSafetyReturn(line) || namesFault(line) || line.grade === 'DAMAGED' || line.grade === 'UNUSABLE')

/**
 * The stock, second quality and the way back to the customer are the market: before a protective garment goes there, somebody chose what was
 * found at the look ("No fault found", "Normal wear", …). A cause needs no language: words that nobody here knows never let one through, and
 * no text stands in for it.
 */
export const asksCause = (line: Pick<GradedLine, 'ppe' | 'cause'>, outcome: GoodsOutcome): boolean => line.ppe && line.cause === null && (outcome === 'RESTOCK' || outcome === 'SECOND_QUALITY' || outcome === 'BACK_TO_CUSTOMER')
export const CAUSE_FIRST_WORDS = saidAlways('A protective garment: say first what was found at the look ("No fault found", "Normal wear" or another cause).', 'Un capo che protegge: prima di’ che cosa hai trovato guardandolo (“Nessun difetto”, “Usura normale” o un’altra causa).')

/** Where a garment held for its safety may go. */
export const SAFETY_OUTCOMES: readonly GoodsOutcome[] = Object.freeze(['REPAIR', 'QUARANTINE', 'SCRAP'])
export const SAFETY_HELD_WORDS = saidAlways('A protective garment with a fault goes back on the market only after a safety check: repair it (the repair checks it), hold it in quarantine or scrap it.', 'Un capo che protegge con un difetto torna in vendita solo dopo un controllo di sicurezza: riparalo (la riparazione lo controlla), mettilo in quarantena o scartalo.')

/**
 * Where the goods should go after their grade (floor.returnsin "the suggested outcome from the return policy: restock,
 * repair, second quality, scrap"; a used protective garment is held from "restock as new"). A garment with a named fault (an open
 * seam, a tear) is never suggested for the stock: a protective one waits in quarantine, any other goes to repair.
 */
export function suggestedOutcome(line: GradedLine): GoodsOutcome {
  switch (line.grade) {
    case 'NEW':
    case 'LIKE_NEW':
      return heldForSafety(line) ? 'QUARANTINE' : mentionsFault(line) ? (line.ppe ? 'QUARANTINE' : 'REPAIR') : usedProtective(line) ? 'SECOND_QUALITY' : 'RESTOCK'
    case 'GOOD':
      return heldForSafety(line) ? 'QUARANTINE' : mentionsFault(line) ? (line.ppe ? 'QUARANTINE' : 'REPAIR') : 'SECOND_QUALITY'
    case 'DAMAGED':
      return 'REPAIR'
    case 'UNUSABLE':
      return 'SCRAP'
  }
}

/** Why the suggested outcome is held from RESTOCK, in words (null: nothing held). */
export function restockHeldWords(line: GradedLine): string | null {
  if (heldForSafety(line)) return SAFETY_HELD_WORDS
  if (!usedProtective(line) && (line.grade === 'NEW' || line.grade === 'LIKE_NEW')) return null
  return line.ppe ? said('A used protective garment is never restocked as new: second quality, quarantine or scrap.', 'Un capo che protegge già usato non torna mai a magazzino come nuovo: seconda scelta, quarantena o scarto.') : said('Only a new or like-new garment goes back into stock as new.', 'Solo un capo nuovo o come nuovo torna a magazzino come nuovo.')
}

/**
 * Back into stock is allowed, but not without a word: a fault was named (of a protective garment: beside "No fault found"). Whoever decides it
 * all the same says why, and it is kept.
 */
export const restockAsksWhy = (line: GradedLine): boolean => restockHeldWords(line) === null && !asksCause(line, 'RESTOCK') && mentionsFault(line)

/**
 * "No fault found" chosen, and a fault in the inspector's own words beside it: one of the two is a slip. The window of the grade asks which is
 * right; one more press takes it as it stands.
 */
export const contradictsItself = (look: { readonly cause?: ReturnCause | string | null | undefined; readonly conditionNote?: string | null | undefined }): boolean => look.cause === 'NO_FAULT' && saysFault(look.conditionNote)
export const WHICH_IS_RIGHT_WORDS = saidAlways('You chose "No fault found" and wrote of a fault: which is right? Choose the cause, or say that there is no fault.', 'Hai scelto “Nessun difetto” e hai scritto di un difetto: che cosa è giusto? Scegli la causa, o di’ che non c’è difetto.')

/** Held for its safety, and "No fault found" would open it: the page says so. */
export const noFaultOpens = (line: Pick<GradedLine, 'ppe' | 'reasonCode' | 'cause'> & { readonly grade: ReturnGrade | null }): boolean => line.ppe && line.cause !== 'NO_FAULT' && !heldForSafety({ ppe: true, reasonCode: line.reasonCode, grade: line.grade, cause: 'NO_FAULT' })

/** What Decide asks then. */
export const RESTOCK_WHY_WORDS: Words = Object.freeze({
  en: 'A fault was named: say why it goes back into stock all the same.',
  it: 'È stato indicato un difetto: di’ perché torna comunque a magazzino.',
})

// ---- deciding -------------------------------------------------------------------------------------------------------

/** Where the goods may go for each disposition, the usual one first. */
export const OUTCOMES_BY_DISPOSITION: Readonly<Record<ReturnDisposition, readonly GoodsOutcome[]>> = Object.freeze({
  REPAIR: ['REPAIR'],
  // B-W2b-368 (XF1:03): a remade unit was made to a body: scrapped (the usual) or held in quarantine (B-W2b-360's REMAKE_OUTCOMES).
  REMAKE: [...REMAKE_OUTCOMES],
  REPLACE: ['RESTOCK', 'SECOND_QUALITY', 'QUARANTINE', 'REPAIR', 'SCRAP'],
  CREDIT_ONLY: ['RESTOCK', 'SECOND_QUALITY', 'QUARANTINE', 'REPAIR', 'SCRAP'],
  RETURN_UNCHANGED: ['BACK_TO_CUSTOMER'],
  SCRAP: ['SCRAP'],
  // B-W2b-346 (SAL-351): the returned goods go where a Replace's go.
  SIZE_EXCHANGE: ['RESTOCK', 'SECOND_QUALITY', 'QUARANTINE', 'REPAIR', 'SCRAP'],
  // "We did not order it": a garment of ours, never sold to them. It stays (./ours.ts); nobody knows where it was, so Quality looks at it first.
  OURS: ['QUARANTINE'],
})

/** The outcomes that put the goods into stock (a stock move into a place of the site). */
export const STOCK_OUTCOMES: readonly GoodsOutcome[] = Object.freeze(['RESTOCK', 'SECOND_QUALITY', 'QUARANTINE'])

/**
 * The suggestion for a line of either kind: a free row names no style, colour and size, so nothing of it can go into any place of the
 * stock. With a named fault it goes to repair (which checks a protective garment); else nothing is suggested until somebody says which
 * garment it is.
 */
export function suggestionFor(kind: ReturnLineKind, line: GradedLine): GoodsOutcome | null {
  const outcome = suggestedOutcome(line)
  if (kind === 'SOLD' || !STOCK_OUTCOMES.includes(outcome)) return outcome
  return heldForSafety(line) || mentionsFault(line) ? 'REPAIR' : null
}

/** What a decision starts next (the work part of its effect). */
export const RETURN_FOLLOW_UPS = ['REPAIR_ORDER', 'REPLACEMENT_ORDER', 'CREDIT_NOTE', 'RETURN_DDT'] as const
export type ReturnFollowUp = (typeof RETURN_FOLLOW_UPS)[number]

export function followUpOf(disposition: ReturnDisposition, creditAmount: number): ReturnFollowUp | null {
  if (disposition === 'REPAIR') return 'REPAIR_ORDER'
  if (disposition === 'REPLACE' || disposition === 'SIZE_EXCHANGE') return 'REPLACEMENT_ORDER'
  if (disposition === 'RETURN_UNCHANGED') return 'RETURN_DDT'
  return creditAmount > 0 ? 'CREDIT_NOTE' : null
}

export interface DecisionDraft {
  readonly disposition: ReturnDisposition
  readonly goodsOutcome: GoodsOutcome
  /** Minor units; undefined: the default for the disposition. */
  readonly creditAmount?: number | undefined
  /** Why goods with a named fault go back into stock all the same (restockAsksWhy). */
  readonly outcomeReason?: string | null | undefined
}

export interface DecisionFacts extends Partial<GradedLine> {
  /** The received pieces. */
  readonly received: number
  /** What the received pieces are worth (net, minor units); null: no price known. */
  readonly value: number | null
  /** s4 (N28): the amount both sides agreed for the received pieces (agreedForReceived), minor units; null/undefined: none. */
  readonly agreed?: number | null | undefined
}

/**
 * The credit a disposition starts from: for CREDIT_ONLY the amount both sides agreed (s4, N28) when it is not above the
 * value of what came back, else that value; none for the others. The legal cap stays: a credit note never goes above the
 * value (an agreed amount above it starts from the value, AGREED_ABOVE_VALUE_WORDS says why); no value known, no credit.
 */
export function defaultCredit(disposition: ReturnDisposition, value: number | null, agreed?: number | null): number {
  if (disposition !== 'CREDIT_ONLY') return 0
  if (value === null) return 0
  return agreed !== null && agreed !== undefined && Number.isInteger(agreed) && agreed >= 0 && agreed <= value ? agreed : value
}

/** Decide's preview when the agreed amount is above what came back is worth (s4, N28): a warning, the credit starts from the value. */
export const AGREED_ABOVE_VALUE_WORDS: Words = Object.freeze({
  en: 'The agreed amount is above what came back is worth: the credit starts from that value (a credit note never goes above it).',
  it: "L'importo concordato supera il valore di quanto è tornato: il credito parte da quel valore (una nota di credito non lo supera mai).",
})

/**
 * The agreed amount for the pieces that came back (review #15): agreed for all `quantity` pieces, cut in proportion to the
 * `received` ones, rounded down to the minor unit (agreed × received ÷ quantity). Every piece back: the whole amount; none
 * back (or no pieces): 0. The proposals stay on the line that was asked; a line split from it after a partial receipt has none.
 */
export function agreedForReceived(agreed: number, received: number, quantity: number): number {
  if (!Number.isInteger(agreed) || agreed <= 0 || !Number.isInteger(quantity) || quantity <= 0 || !Number.isInteger(received) || received <= 0) return 0
  if (received >= quantity) return agreed
  const whole = agreed * received
  let cut = Math.floor(whole / quantity)
  // Exact integer division even where the float quotient rounds across a whole number.
  if (cut * quantity > whole) cut -= 1
  else if ((cut + 1) * quantity <= whole) cut += 1
  return cut
}

/** Decide's preview words when the agreed amount was cut to the pieces that came back (review #15); null when nothing was cut. */
export function agreedCutWords(received: number, quantity: number): Words | null {
  if (received >= quantity || quantity <= 0) return null
  return {
    en: `Only ${received} of ${quantity} pieces came back: the agreed amount is cut in proportion (rounded down).`,
    it: `Sono tornati solo ${received} pezzi su ${quantity}: l'importo concordato è ridotto in proporzione (arrotondato per difetto).`,
  }
}

/** The problems of a decision, each at its field (`disposition`, `goodsOutcome`, `creditAmount`). */
export function decisionProblems(draft: DecisionDraft, facts: DecisionFacts): Issue[] {
  const problems: Issue[] = []
  if (facts.received <= 0) return [{ path: 'disposition', ...inWords('Nothing of this line arrived yet: receive it first.', 'Di questa riga non è ancora arrivato niente: prima ricevila.') }]
  if (!facts.grade) return [{ path: 'disposition', ...inWords('Grade the line first (new to unusable).', 'Prima valuta la riga (da nuova a non usabile).') }]
  // B-W2b-368 (XF1:03): REMAKE is decided like the others (its outcomes above); that the line is a made-to-measure unit whose
  // made-to-measure is on is the API's check (sales/fittings/remake.ts remakeDecisionFor).
  const allowed = OUTCOMES_BY_DISPOSITION[draft.disposition]
  if (!allowed.includes(draft.goodsOutcome)) problems.push({ path: 'goodsOutcome', ...inWords(`${dispositionWords(draft.disposition)}: the goods ${allowed.map(outcomeWords).join(', or ')}.`, 'Con questa decisione la merce non può andare lì: scegli tra le possibilità mostrate.') })
  const line: GradedLine = { grade: facts.grade, cause: facts.cause ?? null, ppe: facts.ppe ?? false, reasonCode: facts.reasonCode ?? '', reasonNote: facts.reasonNote, conditionNote: facts.conditionNote, ownWords: facts.ownWords }
  if (draft.goodsOutcome === 'RESTOCK') {
    const held = restockHeldWords(line)
    const why = (draft.outcomeReason ?? '').trim()
    if (held) problems.push({ path: 'goodsOutcome', message: held })
    else if (asksCause(line, 'RESTOCK')) problems.push({ path: 'cause', message: CAUSE_FIRST_WORDS })
    else if (why === '' && restockAsksWhy(line)) problems.push({ path: 'outcomeReason', ...inWords(RESTOCK_WHY_WORDS.en, RESTOCK_WHY_WORDS.it) })
    else if (why.length > RETURN_LIMITS.outcomeReason) problems.push({ path: 'outcomeReason', ...inWords(`At most ${RETURN_LIMITS.outcomeReason} characters.`, `Al massimo ${RETURN_LIMITS.outcomeReason} caratteri.`) })
  } else if (!SAFETY_OUTCOMES.includes(draft.goodsOutcome) && heldForSafety(line)) {
    problems.push({ path: 'goodsOutcome', message: SAFETY_HELD_WORDS })
  } else if (asksCause(line, draft.goodsOutcome)) {
    problems.push({ path: 'cause', message: CAUSE_FIRST_WORDS })
  }
  if (draft.creditAmount !== undefined) {
    if (!Number.isInteger(draft.creditAmount) || draft.creditAmount < 0) problems.push({ path: 'creditAmount', ...inWords('A credit of 0 or more, in cents.', 'Un accredito di 0 o più.') })
    else if (facts.value === null && draft.creditAmount > 0) problems.push({ path: 'creditAmount', ...inWords('No price is known for this line: it cannot be credited here.', 'Il prezzo di questa riga non è noto: qui non si può accreditare.') })
    else if (facts.value !== null && draft.creditAmount > facts.value) problems.push({ path: 'creditAmount', ...inWords('Never more than what came back is worth.', 'Mai più di quanto vale ciò che è tornato.') })
  }
  const credit = draft.creditAmount ?? defaultCredit(draft.disposition, facts.value, facts.agreed)
  if (draft.disposition === 'CREDIT_ONLY' && credit <= 0) problems.push({ path: 'creditAmount', ...inWords(facts.value === null ? 'No price is known for this line: decide another way.' : 'A credit only needs a credit above 0.', facts.value === null ? 'Il prezzo di questa riga non è noto: decidi in un altro modo.' : 'Un solo accredito vuole un importo sopra 0.') })
  return problems
}

/**
 * What the received pieces are worth, net: the invoice line's net amount for those pieces (its discount applied), or
 * the order line's for an order line not yet invoiced; null without a price.
 */
export function valueOf(line: { readonly netAmount: number | null; readonly quantity: string | number | null }, pieces: number, currency: CurrencyCode): MinorUnits | null {
  if (line.netAmount === null || line.quantity === null || pieces <= 0) return pieces <= 0 ? 0 : null
  const quantity = new Dec(String(line.quantity))
  if (quantity.lte(0)) return null
  return toMinorUnits(new Dec(line.netAmount).times(pieces).dividedBy(quantity).dividedBy(new Dec(10).pow(minorPlaces(currency))), currency)
}


// ---- words ----------------------------------------------------------------------------------------------------------

const DISPOSITION_WORDS: Readonly<Record<ReturnDisposition, string>> = {
  REPAIR: 'Repair',
  REMAKE: 'Remake',
  REPLACE: 'Replace',
  CREDIT_ONLY: 'Credit only',
  RETURN_UNCHANGED: 'Return unchanged',
  SCRAP: 'Scrap',
  SIZE_EXCHANGE: 'Size exchange',
  OURS: 'It is ours',
}
const OUTCOME_WORDS: Readonly<Record<GoodsOutcome, string>> = {
  RESTOCK: 'go back into stock',
  SECOND_QUALITY: 'go to second quality',
  QUARANTINE: 'are held in quarantine',
  REPAIR: 'go to repair',
  SCRAP: 'are scrapped',
  BACK_TO_CUSTOMER: 'go back to the customer unchanged',
}
const FOLLOW_UP_WORDS: Readonly<Record<ReturnFollowUp, string>> = {
  REPAIR_ORDER: 'a repair order to make',
  REPLACEMENT_ORDER: 'on the replacement order',
  CREDIT_NOTE: 'a credit note to make (Finance)',
  RETURN_DDT: 'a return DDT to issue',
}

export const dispositionWords = (disposition: ReturnDisposition): string => DISPOSITION_WORDS[disposition]
export const outcomeWords = (outcome: GoodsOutcome): string => OUTCOME_WORDS[outcome]

/**
 * A decision's effect in words, without an amount (design "Effect in words": money, stock and work in one line): "A
 * credit; goods go back into stock at A1-FG; a credit note to make (Finance)". The amount is a separate, priced field.
 */
export function effectWords(decision: { readonly disposition: ReturnDisposition; readonly goodsOutcome: GoodsOutcome | null; readonly creditAmount: number | null }, place: string | null = null): string {
  const credit = decision.creditAmount && decision.creditAmount > 0 ? 'A credit' : 'No credit'
  const goods = decision.goodsOutcome ? `goods ${outcomeWords(decision.goodsOutcome)}${place && STOCK_OUTCOMES.includes(decision.goodsOutcome) ? ` at ${place}` : ''}` : 'goods not decided'
  const follow = followUpOf(decision.disposition, decision.creditAmount ?? 0)
  const work = follow === null ? 'no new work' : FOLLOW_UP_WORDS[follow]
  const extra = decision.disposition !== 'CREDIT_ONLY' && follow !== 'CREDIT_NOTE' && (decision.creditAmount ?? 0) > 0 ? '; a credit note to make (Finance)' : ''
  return `${credit}; ${goods}; ${work}${extra}`
}

/** The same with the amount (for a caller with the price grain): "Credit 120.00 EUR; …". */
export function effectWithAmount(decision: Parameters<typeof effectWords>[0], place: string | null, amountText: string | null): string {
  const words = effectWords(decision, place)
  return amountText && (decision.creditAmount ?? 0) > 0 ? words.replace(/^A credit/, `Credit ${amountText}`) : words
}

// ---- status and tracking (SAL-362) ----------------------------------------------------------------------------------

export const TRACKING_STEPS = ['REQUESTED', 'AUTHORISED', 'GOODS_BACK', 'INSPECTED', 'OUTCOME'] as const
export type TrackingStep = (typeof TRACKING_STEPS)[number]
export const STEP_STATES = ['DONE', 'CURRENT', 'WAITING', 'SKIPPED'] as const
export type StepState = (typeof STEP_STATES)[number]

export interface TrackingFacts {
  readonly status: ReturnStatus
  readonly requestedAt: string
  readonly authorisedAt: string | null
  readonly goodsDueBy: BusinessDate | null
  readonly receivedAt: string | null
  readonly inspectedAt: string | null
  readonly closedAt: string | null
  /** The lines received and decided (the outcome step is current while some wait). */
  readonly linesReceived: number
  readonly linesDecided: number
}

export interface TrackingRow {
  readonly step: TrackingStep
  readonly state: StepState
  readonly at: string | null
  /** The step's date in a sentence ("send it back by 2026-11-20"). */
  readonly words: string
}

/** The RMA's steps with their dates (the design's MilestoneTracker: received · decided · back with us · inspected · outcome). */
export function trackingOf(facts: TrackingFacts): TrackingRow[] {
  const ended = facts.status === 'CANCELLED' || facts.status === 'REJECTED'
  const goodsBack = facts.receivedAt !== null
  const inspected = facts.inspectedAt !== null && (facts.status === 'INSPECTED' || facts.status === 'CLOSED')
  const rows: TrackingRow[] = []
  rows.push({ step: 'REQUESTED', state: 'DONE', at: facts.requestedAt, words: 'Asked for' })
  rows.push(
    facts.authorisedAt
      ? { step: 'AUTHORISED', state: 'DONE', at: facts.authorisedAt, words: facts.goodsDueBy ? `Authorised: send it back by ${facts.goodsDueBy}` : 'Authorised' }
      : { step: 'AUTHORISED', state: ended ? 'SKIPPED' : 'CURRENT', at: null, words: facts.status === 'REJECTED' ? 'Not authorised' : 'Waiting for the authorisation' },
  )
  rows.push(
    goodsBack
      ? { step: 'GOODS_BACK', state: 'DONE', at: facts.receivedAt, words: 'Back with us' }
      : { step: 'GOODS_BACK', state: ended || facts.status === 'CLOSED' ? 'SKIPPED' : facts.authorisedAt ? 'CURRENT' : 'WAITING', at: null, words: facts.status === 'CLOSED' ? 'Closed before the goods came' : 'Waiting for the goods' },
  )
  rows.push(
    inspected
      ? { step: 'INSPECTED', state: 'DONE', at: facts.inspectedAt, words: 'Inspected and decided' }
      : { step: 'INSPECTED', state: !goodsBack || ended ? (ended || facts.status === 'CLOSED' ? 'SKIPPED' : 'WAITING') : facts.status === 'CLOSED' ? 'SKIPPED' : 'CURRENT', at: null, words: goodsBack ? `${facts.linesDecided} of ${facts.linesReceived} received lines decided` : 'Waiting for the goods' },
  )
  rows.push(
    facts.status === 'CLOSED'
      ? { step: 'OUTCOME', state: 'DONE', at: facts.closedAt, words: 'Closed' }
      : ended
        ? { step: 'OUTCOME', state: 'SKIPPED', at: facts.closedAt, words: facts.status === 'CANCELLED' ? 'Cancelled' : 'Rejected' }
        : { step: 'OUTCOME', state: inspected ? 'CURRENT' : 'WAITING', at: null, words: inspected ? 'Outcome under way (credit, replacement, repair or goods back)' : 'Waiting for the decision' },
  )
  return rows
}

/** The status in one sentence (the list's substatus). */
export function statusWords(facts: Pick<TrackingFacts, 'status' | 'goodsDueBy' | 'linesReceived' | 'linesDecided'>, today: BusinessDate): string {
  switch (facts.status) {
    case 'REQUESTED':
      return 'Asked for; waiting for the authorisation'
    case 'AUTHORISED':
      return facts.goodsDueBy === null ? 'Waiting for the goods' : facts.goodsDueBy < today ? `Goods late: due by ${facts.goodsDueBy}` : `Waiting for the goods by ${facts.goodsDueBy}`
    case 'RECEIVED':
      return `Received: ${facts.linesDecided} of ${facts.linesReceived} lines decided`
    case 'INSPECTED':
      return 'Inspected and decided'
    case 'CLOSED':
      return 'Closed'
    case 'REJECTED':
      return 'Rejected'
    case 'CANCELLED':
      return 'Cancelled'
  }
}

// ---- the list's saved rows ------------------------------------------------------------------------------------------

/** The returns list's views (design returns.grid savedRows and returns.tiles). */
export const RETURN_LIST_VIEWS = ['open', 'waiting', 'late', 'toInspect', 'toDecide', 'replacement', 'closed', 'all'] as const
export type ReturnListView = (typeof RETURN_LIST_VIEWS)[number]

// ---- what the record offers now -------------------------------------------------------------------------------------

export const RETURN_ACTIONS = ['editLines', 'receive', 'inspect', 'decide', 'makeReplacement', 'issueReturnDdt', 'cancel', 'close'] as const
export type ReturnAction = (typeof RETURN_ACTIONS)[number]

export interface ActionFacts {
  readonly status: ReturnStatus
  readonly lines: readonly {
    readonly quantity: number
    readonly received: number
    readonly graded: boolean
    readonly disposition: ReturnDisposition | null
    readonly goodsOutcome: GoodsOutcome | null
    readonly replaced: boolean
  }[]
  readonly replacementOrder: boolean
}

export interface ActionState {
  readonly action: ReturnAction
  readonly allowed: boolean
  /** Why not, in words (null when allowed). */
  readonly held: string | null
}

/** Each action of the record: allowed, or held with its reason. */
export function returnActions(facts: ActionFacts): ActionState[] {
  const final = isFinal(facts.status)
  const state = facts.status.toLowerCase()
  const received = facts.lines.filter((line) => line.received > 0)
  const open = facts.lines.some((line) => line.received < line.quantity)
  const toGrade = received.filter((line) => !line.graded)
  const toDecide = received.filter((line) => line.graded && line.disposition === null)
  const replace = received.filter((line) => (line.disposition === 'REPLACE' || line.disposition === 'SIZE_EXCHANGE') && !line.replaced)
  const back = received.filter((line) => line.disposition === 'RETURN_UNCHANGED' || line.goodsOutcome === 'BACK_TO_CUSTOMER')
  const undecided = received.filter((line) => line.disposition === null)
  const held = (action: ReturnAction, why: string | null): ActionState => ({ action, allowed: why === null, held: why })
  return [
    held('editLines', BEFORE_GOODS.includes(facts.status) ? null : final ? said(`The return is ${state}.`, 'Il reso non è più a questo punto.') : said('The goods arrived: what comes back is fixed.', 'La merce è arrivata: quello che torna non cambia più.')),
    held('receive', !RECEIVING_STATUSES.includes(facts.status) ? said(`The return is ${state}.`, 'Il reso non è più a questo punto.') : open ? null : said('Every piece arrived.', 'Sono arrivati tutti i pezzi.')),
    held('inspect', !DECIDING_STATUSES.includes(facts.status) ? (final ? said(`The return is ${state}.`, 'Il reso non è più a questo punto.') : said('Nothing arrived yet.', 'Non è ancora arrivato niente.')) : toGrade.length > 0 || received.length > 0 ? null : said('Nothing arrived yet.', 'Non è ancora arrivato niente.')),
    held('decide', !DECIDING_STATUSES.includes(facts.status) ? (final ? said(`The return is ${state}.`, 'Il reso non è più a questo punto.') : said('Nothing arrived yet.', 'Non è ancora arrivato niente.')) : toDecide.length > 0 || received.some((line) => line.graded) ? null : said('Grade the received lines first.', 'Prima guarda e valuta le righe arrivate.')),
    held('makeReplacement', facts.replacementOrder ? said('The replacement order is made.', 'L’ordine di sostituzione è già fatto.') : final && facts.status !== 'CLOSED' ? said(`The return is ${state}.`, 'Il reso non è più a questo punto.') : replace.length > 0 ? null : said('No line is decided Replace.', 'Per nessuna riga è deciso “Sostituisci”.')),
    held('issueReturnDdt', !['RECEIVED', 'INSPECTED', 'CLOSED'].includes(facts.status) ? said('Nothing arrived yet.', 'Non è ancora arrivato niente.') : back.length > 0 ? null : said('No line goes back unchanged.', 'Nessuna riga torna indietro com’è.')),
    // The customer asked and waits for an answer: a cancel tells them nothing, our no does.
    held('cancel', facts.status === 'REQUESTED' ? said('Say no with Reject: the customer reads why.', 'Per dire no usa “Rifiuta”: il cliente legge perché.') : BEFORE_GOODS.includes(facts.status) ? null : final ? said(`The return is ${state}.`, 'Il reso non è più a questo punto.') : said('The goods arrived: close it instead.', 'La merce è arrivata: chiudilo.')),
    held('close', final ? said(`The return is ${state}.`, 'Il reso non è più a questo punto.') : facts.status === 'REQUESTED' ? said('Authorise or reject it first.', 'Prima autorizzalo o rifiutalo.') : undecided.length > 0 ? said(`Decide the ${undecided.length} received line(s) first.`, `Prima decidi le righe arrivate (${undecided.length}).`) : null),
  ]
}

// ---- B-W2b-16: what closing still leaves open (the close dialog says it before the click) ----------------------------

export const CLOSE_WARNING_CODES = ['REPLACE_WITHOUT_ORDER', 'BACK_WITHOUT_DDT', 'REPAIR_WITHOUT_ORDER'] as const
export type CloseWarningCode = (typeof CLOSE_WARNING_CODES)[number]

export interface CloseWarningLine {
  readonly id: string
  readonly seq: number
  readonly received: number
  readonly disposition: ReturnDisposition | null
  readonly goodsOutcome: GoodsOutcome | null
  readonly replaced: boolean
  /** Repair orders made from the line that are not cancelled (one per garment received on it). */
  readonly repairs: number
}

export interface CloseWarning {
  readonly code: CloseWarningCode
  /** Where it points (as the close's warnings always did): replacementOrder, ddt, repairOrder. */
  readonly path: string
  readonly lineIds: string[]
  readonly seqs: number[]
  readonly message: string
}

/**
 * What was decided and still runs: a repair that is not back with its customer, a credit note that is not out, a replacement that has not left.
 * A close is allowed all the same (the ⋯ menu); it is only not the next thing to do.
 */
export const RETURN_RUNS = ['REPAIR', 'CREDIT_NOTE', 'REPLACEMENT'] as const
export type ReturnRun = (typeof RETURN_RUNS)[number]

const seqWords = (lines: readonly CloseWarningLine[]) => `${lines.length === 1 ? 'Line' : 'Lines'} ${lines.map((line) => line.seq).join(', ')}`

/**
 * What a close would leave behind, never a refusal (B-W2a-43's two warnings, and B-W2b-16 the third one, B-W2a-57's
 * note): Replace lines without the replacement order, unchanged goods without a live return DDT, and lines decided Repair
 * with fewer live repair orders than garments received (each garment gets its own repair order).
 */
export function closeWarningsOf(lines: readonly CloseWarningLine[], liveReturnDdt: boolean): CloseWarning[] {
  const warnings: CloseWarning[] = []
  const add = (code: CloseWarningCode, path: string, found: readonly CloseWarningLine[], words: string) => {
    if (found.length > 0) warnings.push({ code, path, lineIds: found.map((line) => line.id), seqs: found.map((line) => line.seq), message: `${seqWords(found)} ${words}` })
  }
  // B-W2b-346: a size exchange waits for its replacement line as a Replace does.
  const toReplace = lines.filter((line) => (line.disposition === 'REPLACE' || line.disposition === 'SIZE_EXCHANGE') && !line.replaced)
  add('REPLACE_WITHOUT_ORDER', 'replacementOrder', toReplace, `${toReplace.length === 1 ? 'is' : 'are'} decided Replace and no replacement order was made.`)
  const back = lines.filter((line) => line.disposition === 'RETURN_UNCHANGED' || line.goodsOutcome === 'BACK_TO_CUSTOMER')
  if (!liveReturnDdt) add('BACK_WITHOUT_DDT', 'ddt', back, `${back.length === 1 ? 'goes' : 'go'} back unchanged and no return DDT is issued yet (it can still be issued after the close).`)
  const repair = lines.filter((line) => line.disposition === 'REPAIR' && line.received > 0 && line.repairs < line.received)
  add('REPAIR_WITHOUT_ORDER', 'repairOrder', repair, `${repair.length === 1 ? 'is' : 'are'} decided Repair and no repair order was made for ${repair.length === 1 && repair[0]!.received - repair[0]!.repairs === 1 ? 'the garment' : 'every garment'} (make it from the line, or the garment stays here unrepaired).`)
  return warnings
}

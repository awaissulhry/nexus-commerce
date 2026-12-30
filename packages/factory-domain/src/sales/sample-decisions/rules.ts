import { Decimal } from 'decimal.js'
import { said, inWords, type BothWords, type Issue } from '../../core/errors'
import { fitsDecimal } from '../../core/money'
import { isOpenStage, type SampleDecision, type SampleKind, type SampleStage } from '../samples/rules'
import { sizeShown } from '../../product/sizes/shown'

/**
 * Sample decisions (B-W2b-252; SAL-312 the approval record, SAL-314 leather swatch and colour approval, PRD-070 sample
 * measurement entry, PRD-158 certification test samples; design products.samples › the round's "Fit & comments" and
 * "Approval" tabs, "Decide on the sample"), pure. factory-db samples.prisma (B-W2b-212) keeps the rows and its
 * …_changes_samples_w2b_guards triggers repeat every rule below for every login; this file says each refusal FIRST, in
 * words, so a person never meets the database's message.
 *
 *   decision      a round is decided once: APPROVED, APPROVED_WITH_COMMENTS or REJECTED (comments say why for the last two),
 *                 on its pinned revision, recorded by the office (OFFICE: who recorded it) or the brand's answer to its
 *                 approval request of kind SAMPLE (PORTAL: the partner person; LINK: the link, nobody named). Its stage goes
 *                 DECIDED with it. While the brand is asked (an OPEN request), the office does not decide over it: it
 *                 withdraws the request first. A rejected round may be followed by the next round of its kind. B-PR-38: the
 *                 office records it (OFFICE) only for an internal round or a customer without a portal; a round or swatch of a
 *                 customer whose portal is on is the customer's to answer, or ours only through Decide for the customer.
 *   swatches      a colour or leather swatch is sent to the brand once, then asked (COLOUR or LEATHER request) or decided in
 *                 the office, once. What was sent (the colour, the lot) changes only until it is sent.
 *   fit           per point of measure of the round's revision spec and size of the round: the nominal and tolerances frozen
 *                 from the spec when the value is first written, the measured value, its difference, inside or outside
 *                 the tolerance (inclusive bounds, as the database checks it), a note; fit comments per point or body
 *                 area with photos (StoredFile of record type SampleComment). Written only while the round is open.
 *   certification a CE test sample (CERTIFICATION round) has the sizes and zones sent to the notified body (B-W2b-246's
 *                 testZones), then the body's result and the certificate it led to, each written once (also after the
 *                 decision), the certificate one that covers the round's style.
 */

export const DECISION_LIMITS = Object.freeze({
  comments: 4000,
  fitNote: 1000,
  commentText: 2000,
  bodyArea: 100,
  swatchNote: 500,
  /** Fit cells saved at once (a pasted column of the grid). */
  fitCells: 600,
  list: 200,
})

/** What each decision is called. */
export const DECISION_WORDS: Readonly<Record<SampleDecision, { readonly it: string; readonly en: string }>> = Object.freeze({
  APPROVED: { it: 'Approvato', en: 'Approved' },
  APPROVED_WITH_COMMENTS: { it: 'Approvato con commenti', en: 'Approved with comments' },
  REJECTED: { it: 'Respinto', en: 'Rejected' },
})

/** The brand's answer to its approval request, as the round's or swatch's decision (the database's own mapping). */
export function decisionOfAnswer(status: string): SampleDecision | null {
  if (status === 'APPROVED') return 'APPROVED'
  if (status === 'APPROVED_WITH_CHANGES') return 'APPROVED_WITH_COMMENTS'
  if (status === 'REFUSED') return 'REJECTED'
  return null
}

/** Every refusal of the module, a code with its words (a 409 whose issue is `refusal/<CODE>`). */
export const DECISION_REFUSALS = [
  'ROUND_CLOSED',
  'NOTHING_MADE',
  'BRAND_ASKED',
  'INTERNAL_ROUND',
  'NOT_REJECTED',
  'CERTIFICATION_ONLY',
  'RESULT_ONCE',
  'CERTIFICATE_ONCE',
  'CERTIFICATE_NOT_COVERING',
  'NOTHING_TO_RECORD',
  'FIT_CLOSED',
  'NO_SPEC',
  'POINT_NOT_IN_SPEC',
  'SIZE_NOT_IN_ROUND',
  'SWATCH_NOT_SENT',
  'SWATCH_DECIDED',
  'SWATCH_SENT',
  'SENT_ONCE',
  'SWATCH_ROUND_CANCELLED',
  'SWATCH_KIND',
  'LEATHER_ONLY',
  'NOT_THE_ROUNDS_PARTY',
  'NO_COMPANY',
  // B-PR-29: a fabric swatch of a textile, lining, membrane or padding; a trim swatch of a trim, hardware, thread or label.
  'MATERIAL_KIND',
  // B-PR-38: a round or swatch of a customer whose portal is on is the customer's to decide (or ours only as Decide for the customer).
  'CUSTOMER_DECIDES',
  // fix-pr-11: a swatch nobody could ever decide (no round, a style shared by every company, a customer whose portal is on).
  'SWATCH_NEEDS_ROUND',
] as const
export type DecisionRefusalCode = (typeof DECISION_REFUSALS)[number]
export interface DecisionRefusal {
  readonly code: DecisionRefusalCode
  readonly message: string
  /** The sentence in both languages. */
  readonly words: BothWords
}
const refusal = (code: DecisionRefusalCode, en: string, it: string): DecisionRefusal => ({ code, ...inWords(en, it) })

export interface DecidableRound {
  readonly number: string
  readonly stage: SampleStage
  readonly partyId: string | null
}

/** An approval request that waits for the brand (OPEN), as the refusals name it. */
export interface WaitingRequest {
  readonly dueAt: Date
}

const day = (value: Date): string => value.toISOString().slice(0, 10)
const closedWords = (round: { readonly number: string; readonly stage: SampleStage }): string => `Sample round ${round.number} is ${round.stage === 'DECIDED' ? 'decided' : 'cancelled'}`

// ---- B-PR-38 (production plan §3 "No silent decisions"; review fix R-06; 07-control §6.4 "Factory and a brand-owned PP / size
// set / TOP decision: only as an override, never a plain office decision") ------------------------------------------------------
/**
 * A round or a swatch of a customer whose portal is on is the customer's own: the customer answers it (the office asks it), or
 * the office decides it FOR the customer — "Decide for the customer": a reason the customer reads, the customer told, a second
 * person when its switch is on (B-PR-30a). The plain office decision (decidedVia OFFICE) stays for an internal round and for a
 * customer without a portal (its word by mail or phone). The office reads why; nothing names another customer.
 */
export function customerDecidesRefusal(what: string): DecisionRefusal {
  return refusal(
    'CUSTOMER_DECIDES',
    `${what} is the customer's to decide: ask them to approve it in their portal, or use Decide for the customer (a reason they read; a second person when their switch is on).`, 'Qui decide il cliente: chiedigli di approvare nel suo portale, o usa Decidi per il cliente (con un motivo che legge, e una seconda persona se lo ha acceso).',
  )
}
// ---- end B-PR-38

/**
 * Why the office cannot record a round's decision now (null: it can). B-PR-38: `customerDecides` — the round's customer has
 * its portal on, so the plain office decision is refused (customerDecidesRefusal), whether or not it was asked yet.
 */
export function decisionRefusal(round: DecidableRound, waiting: WaitingRequest | null, customerDecides = false): DecisionRefusal | null {
  if (!isOpenStage(round.stage)) return refusal('ROUND_CLOSED', `${closedWords(round)}: its decision is recorded once.`, `Il campione ${round.number} è chiuso: la sua decisione si registra una volta sola.`)
  if (round.stage === 'REQUESTED') return refusal('NOTHING_MADE', `Sample round ${round.number} is only requested: it is decided once its sample is made (move it on, or make its sample work order).`, `Il campione ${round.number} è solo chiesto: si decide quando è fatto (portalo avanti, o fai il suo lavoro).`)
  // B-PR-38: never a silent decision on a customer's own round.
  if (customerDecides && round.partyId !== null) return customerDecidesRefusal(`Sample round ${round.number}`)
  if (waiting) return refusal('BRAND_ASKED', `Sample round ${round.number} waits for the brand's answer (by ${day(waiting.dueAt)}): withdraw the request first, then record the decision.`, `Il campione ${round.number} aspetta la risposta del marchio (entro il ${day(waiting.dueAt)}): prima ritira la richiesta, poi registra la decisione.`)
  return null
}

/** Why the brand cannot be asked to decide the round now (null: it can). */
export function askRefusal(round: DecidableRound, waiting: WaitingRequest | null): DecisionRefusal | null {
  if (!isOpenStage(round.stage)) return refusal('ROUND_CLOSED', `${closedWords(round)}: nobody is asked to decide it.`, `Il campione ${round.number} è chiuso: non si chiede più a nessuno.`)
  if (round.partyId === null) return refusal('INTERNAL_ROUND', `Sample round ${round.number} is internal: record the decision yourself (Decide on the sample).`, `Il campione ${round.number} è interno: registra tu la decisione (Decidi sul campione).`)
  if (round.stage === 'REQUESTED') return refusal('NOTHING_MADE', `Sample round ${round.number} is only requested: the brand is asked once its sample is made.`, `Il campione ${round.number} è solo chiesto: al marchio si chiede quando è fatto.`)
  if (waiting) return refusal('BRAND_ASKED', `The brand is asked already (answer by ${day(waiting.dueAt)}).`, `Al marchio è già stato chiesto (risposta entro il ${day(waiting.dueAt)}).`)
  return null
}

/** Why the brand's answer is not taken on this round any more (null: it is), in the reader's words. */
export function answerHeldWords(round: { readonly stage: SampleStage; readonly approvalRequestId: string | null }, requestId: string, locale: 'it' | 'en'): string | null {
  if (round.stage === 'DECIDED') return locale === 'it' ? 'Questo campione è già stato deciso.' : 'This sample is decided already.'
  if (round.stage === 'CANCELLED') return locale === 'it' ? 'Questo giro di campioni è stato annullato.' : 'This sample round was cancelled.'
  if (round.approvalRequestId !== null && round.approvalRequestId !== requestId) return locale === 'it' ? 'Vi abbiamo mandato una richiesta più recente per questo campione.' : 'We sent you a newer request for this sample.'
  return null
}

/** Why the next round is asked about before it is made, in both languages: the person may go on anyway, so they read it in theirs. */
export function nextRoundWords(round: { readonly number: string; readonly decision: SampleDecision | null }): { readonly en: string; readonly it: string } {
  const now = round.decision === null ? { en: 'not decided', it: 'non è ancora deciso' } : { en: DECISION_WORDS[round.decision].en.toLowerCase(), it: `è ${DECISION_WORDS[round.decision].it.toLowerCase()}` }
  return {
    en: `Sample round ${round.number} is ${now.en}: the next round follows a rejection (ask for a new round otherwise).`,
    it: `Il giro di campioni ${round.number} ${now.it}: il giro successivo segue un giro respinto (altrimenti chiedi un giro nuovo).`,
  }
}

/** "Make round 3": only after a rejection. */
export function nextRoundRefusal(round: { readonly number: string; readonly decision: SampleDecision | null }): DecisionRefusal | null {
  return round.decision === 'REJECTED' ? null : refusal('NOT_REJECTED', nextRoundWords(round).en, nextRoundWords(round).it)
}

/** What a decision must say (400 at the field): the comments for APPROVED_WITH_COMMENTS and REJECTED. */
export function decisionProblems(decision: SampleDecision, comments: string | null | undefined, path = 'body/comments'): Issue[] {
  if ((decision === 'APPROVED_WITH_COMMENTS' || decision === 'REJECTED') && !comments?.trim()) {
    return [{ path, ...inWords(decision === 'REJECTED' ? 'Say why it is rejected.' : 'Say what the comments are.', decision === 'REJECTED' ? 'Scrivi perché è rifiutato.' : 'Scrivi quali sono i commenti.') }]
  }
  return []
}

// ---- certification (PRD-158) ---------------------------------------------------------------------------------------------

export interface CertificationFacts {
  readonly number: string
  readonly kind: SampleKind
  readonly testResult: string | null
  readonly certificateId: string | null
}

/** Why the notified body's result or the certificate cannot be recorded (null: they can). Each is written once. */
export function testResultRefusal(round: CertificationFacts, change: { readonly testResult?: string | undefined; readonly certificateId?: string | undefined }): DecisionRefusal | null {
  if (round.kind !== 'CERTIFICATION') return refusal('CERTIFICATION_ONLY', `Sample round ${round.number} is not a CE test sample: only a certification round has a test result and a certificate.`, `Il campione ${round.number} non è per la prova CE: solo quello ha un esito della prova e un certificato.`)
  const result = change.testResult !== undefined && change.testResult !== round.testResult
  const certificate = change.certificateId !== undefined && change.certificateId !== round.certificateId
  if (result && round.testResult !== null) return refusal('RESULT_ONCE', `The notified body's result of sample round ${round.number} is recorded (${round.testResult.toLowerCase()}): it stays as it was.`, `L’esito dell’ente per il campione ${round.number} è già registrato: resta com’era.`)
  if (certificate && round.certificateId !== null) return refusal('CERTIFICATE_ONCE', `Sample round ${round.number} names its certificate already: it stays as it was.`, `Il campione ${round.number} ha già il suo certificato: resta com’era.`)
  if (!result && !certificate) return refusal('NOTHING_TO_RECORD', `Sample round ${round.number} already holds this: say the result or the certificate to record.`, `Il campione ${round.number} ha già questi dati: scrivi l’esito o il certificato da registrare.`)
  return null
}

/** The certificate a CE test sample led to covers the round's style (a coverage row of the style). */
export const certificateCoverRefusal = (certificateNumber: string, styleCode: string): DecisionRefusal =>
  refusal('CERTIFICATE_NOT_COVERING', `Certificate ${certificateNumber} does not cover style ${styleCode}: add the style to its coverage (Compliance › Certificates) first.`, `Il certificato ${certificateNumber} non copre ${styleCode}: prima aggiungi il prodotto a ciò che copre (Conformità › Certificati).`)

// ---- the fit (PRD-070) ----------------------------------------------------------------------------------------------------

/** Why the fit of a round is not written now (null: it is): only while the round is open. */
export function fitRefusal(round: { readonly number: string; readonly stage: SampleStage }): DecisionRefusal | null {
  return isOpenStage(round.stage) ? null : refusal('FIT_CLOSED', `${closedWords(round)}: its fit and comments are kept as they were.`, `Il campione ${round.number} è chiuso: misure e commenti restano come erano.`)
}

export const noSpecRefusal = (revision: number): DecisionRefusal =>
  refusal('NO_SPEC', `Version ${revision} has no measurement spec: start one (Products › Styles › Sizes & measurements) before measuring the fit against it.`, `La versione ${revision} non ha ancora una tabella delle misure: prima iniziane una (Prodotti › Taglie e misure).`)

export const pointRefusal = (code: string, size: string, revision: number): DecisionRefusal =>
  refusal('POINT_NOT_IN_SPEC', `The measurement spec of version ${revision} has no value for ${code} in size ${sizeShown(size)}: add it to the spec first.`, `La tabella delle misure della versione ${revision} non ha un valore per ${code} nella taglia ${sizeShown(size)}: prima aggiungilo.`)

/** A fit comment about a point names one of the revision spec's points. */
export const specPointRefusal = (code: string, revision: number): DecisionRefusal =>
  refusal('POINT_NOT_IN_SPEC', `${code} is not a point of the measurement spec of version ${revision}: comment on one of its points, or on a body area.`, `${code} non è un punto della tabella delle misure della versione ${revision}: commenta uno dei suoi punti, o una zona del corpo.`)

/**
 * B-W2b-284: a point id that is none of the spec's points (an unknown id too: SampleMeasurement / SampleComment.pointOfMeasureId
 * are foreign keys since W2b-5 wave 34, so the module reads the points from the spec alone, no library look-up of its own).
 */
export const notASpecPointRefusal = (revision: number): DecisionRefusal =>
  refusal('POINT_NOT_IN_SPEC', `That point of measure is not in the measurement spec of version ${revision}: pick one of its points.`, `Questo punto non è nella tabella delle misure della versione ${revision}: scegline uno dei suoi.`)

export const sizeRefusal = (size: string, number: string): DecisionRefusal => refusal('SIZE_NOT_IN_ROUND', `Size ${sizeShown(size)} is not made in sample round ${number}: measure one of its sizes.`, `La taglia ${sizeShown(size)} non è nel campione ${number}: misura una delle sue taglie.`)

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -40, toExpPos: 40 })

/** A measure as stored (Decimal(8,2)), above 0, written plainly ("65.8"). */
export const MEASURED = /^\d{1,6}(?:\.\d{1,2})?$/

export function measuredProblems(value: string, path: string): Issue[] {
  const text = value.trim()
  if (!MEASURED.test(text) || !fitsDecimal(text, 8, 2)) return [{ path, ...inWords('A measure with at most 6 digits and 2 decimals ("65.8").', 'Una misura con al massimo 6 cifre e 2 decimali (65,8).') }]
  if (!new D(text).gt(0)) return [{ path, ...inWords('A measure above 0.', 'Una misura sopra 0.') }]
  return []
}

/** Written plainly, without trailing zeros: "65.80" → "65.8". */
export function plain(value: string | { toString(): string }): string {
  const text = new D(value.toString()).toFixed()
  const trimmed = text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
  return trimmed === '-0' ? '0' : trimmed
}

/** Inside the tolerance: nominal − minus ≤ measured ≤ nominal + plus (both bounds included, as the database checks it). */
export function passOf(measured: string, nominal: string, minus: string, plus: string): boolean {
  const value = new D(measured)
  return value.gte(new D(nominal).minus(new D(minus))) && value.lte(new D(nominal).plus(new D(plus)))
}

/** measured − nominal, signed ("+1.3", "-0.5", "0"). */
export function differenceOf(measured: string, nominal: string): string {
  const difference = new D(measured).minus(new D(nominal))
  return difference.gt(0) ? `+${plain(difference)}` : plain(difference)
}

/** "SLEEVE_LEN 52: 65.8 cm, 1.3 over 64.5 −1/+1" — a value outside its tolerance, listed above the grid. */
export function outsideWords(cell: { readonly pomCode: string; readonly size: string; readonly measured: string; readonly nominal: string; readonly toleranceMinus: string; readonly tolerancePlus: string; readonly uom: string }): string {
  const unit = cell.uom.toLowerCase()
  const difference = new D(cell.measured).minus(new D(cell.nominal))
  const how = `${plain(difference.abs())} ${difference.gt(0) ? 'over' : 'under'}`
  const band = plain(cell.toleranceMinus) === plain(cell.tolerancePlus) ? `± ${plain(cell.tolerancePlus)}` : `−${plain(cell.toleranceMinus)}/+${plain(cell.tolerancePlus)}`
  return `${cell.pomCode} ${sizeShown(cell.size)}: ${plain(cell.measured)} ${unit}, ${how} ${plain(cell.nominal)} ${band}`
}

// ---- swatches (SAL-314) ---------------------------------------------------------------------------------------------------

// B-PR-23 (production plan, schema wave 4/5): FABRIC (a textile, lining, membrane or padding) and TRIM (a trim, hardware, thread
// or label), each asked with the approval kind of its own name (B-PR-29).
export const SWATCH_KINDS = ['COLOUR', 'LEATHER', 'FABRIC', 'TRIM'] as const
export type SwatchKind = (typeof SWATCH_KINDS)[number]

/** B-PR-23: the approval kind a swatch is asked with, by its name on the office's button. */
const SWATCH_ASK_NAMES: Readonly<Record<SwatchKind, string>> = Object.freeze({ COLOUR: 'Colour', LEATHER: 'Leather', FABRIC: 'Fabric', TRIM: 'Trim' })

// ---- B-PR-29 (production plan §3 "Brand alone: … colour, leather, fabric, trims"; 08-backend §4.4): fabric and trim swatches ----

/** What a swatch of each kind is called inside a sentence ("SEED-JKT-01 · fabric SEED-LIN-200 GRY"). */
export const SWATCH_WORDS: Readonly<Record<SwatchKind, { readonly it: string; readonly en: string }>> = Object.freeze({
  COLOUR: { it: 'colore', en: 'colour' },
  LEATHER: { it: 'pellame', en: 'leather' },
  FABRIC: { it: 'tessuto', en: 'fabric' },
  TRIM: { it: 'accessorio', en: 'trim' },
})

/**
 * The material kinds a swatch of each kind is of (null: any material, a colour of it): the database's rule
 * (…_brand_asks_guards factory_sample_swatch_guard, B-PR-23), said first.
 */
export const SWATCH_MATERIAL_KINDS: Readonly<Record<SwatchKind, readonly string[] | null>> = Object.freeze({
  COLOUR: null,
  LEATHER: Object.freeze(['LEATHER']),
  FABRIC: Object.freeze(['TEXTILE', 'LINING', 'MEMBRANE', 'PADDING']),
  TRIM: Object.freeze(['TRIM', 'HARDWARE', 'THREAD', 'LABEL']),
})

const itemKindWords = (itemKind: string): string => itemKind.toLowerCase().replace(/_/g, ' ')

/** Why the material does not fit the swatch's kind (null: it does). */
export function materialKindRefusal(kind: SwatchKind, itemCode: string, itemKind: string): DecisionRefusal | null {
  const fits = SWATCH_MATERIAL_KINDS[kind]
  if (fits === null || fits.includes(itemKind)) return null
  if (kind === 'LEATHER') return leatherOnlyRefusal(itemCode, itemKind)
  const what = kind === 'FABRIC' ? 'a textile, lining, membrane or padding' : 'a trim, hardware, thread or label'
  return refusal('MATERIAL_KIND', `${itemCode} is ${itemKindWords(itemKind)}: a ${SWATCH_WORDS[kind].en} swatch is of ${what} (or make it a colour swatch).`, `${itemCode} è un altro tipo di materiale: scegline uno giusto per questo campione, o fanne un campione di colore.`)
}
// ---- end B-PR-29

export interface SwatchFacts {
  readonly kind: SwatchKind
  readonly sentAt: Date | null
  readonly decision: SampleDecision | null
}

/** What was sent (its colour, its lot) changes only until it is sent; it is removed only before. */
export function swatchSentRefusal(swatch: SwatchFacts, what: 'change' | 'remove'): DecisionRefusal | null {
  if (swatch.sentAt === null) return null
  return refusal('SWATCH_SENT', what === 'remove' ? 'The swatch was sent: it is kept (only a swatch not sent yet is removed).' : 'The swatch was sent: what was sent (its colour, its lot) stays as it was.', what === 'remove' ? 'Il campione di materiale è già partito e resta (si toglie solo quello non ancora inviato).' : 'Il campione di materiale è già partito: colore e lotto restano com’erano.')
}

export function swatchSentOnceRefusal(swatch: SwatchFacts, sentAt: Date): DecisionRefusal | null {
  return swatch.sentAt !== null && swatch.sentAt.getTime() !== sentAt.getTime() ? refusal('SENT_ONCE', 'The swatch was already sent: when it was sent stays as it was.', 'Il campione di materiale è già stato inviato: il giorno dell’invio resta com’era.') : null
}

/** Why a swatch's decision cannot be recorded in the office now (null: it can). B-PR-38: `customerDecides` as for a round. */
export function swatchDecisionRefusal(swatch: SwatchFacts, waiting: WaitingRequest | null, customerDecides = false): DecisionRefusal | null {
  if (swatch.decision !== null) return refusal('SWATCH_DECIDED', `The swatch is decided (${DECISION_WORDS[swatch.decision].en.toLowerCase()}): its decision is recorded once.`, 'Il campione di materiale è già deciso: la decisione si registra una volta sola.')
  if (swatch.sentAt === null) return refusal('SWATCH_NOT_SENT', 'The swatch is not sent yet: it is decided once the brand has it.', 'Il campione di materiale non è ancora partito: si decide quando il marchio ce l’ha.')
  // B-PR-38: never a silent decision on a customer's own swatch.
  if (customerDecides) return customerDecidesRefusal(`This ${SWATCH_WORDS[swatch.kind].en} swatch`)
  if (waiting) return refusal('BRAND_ASKED', `The swatch waits for the brand's answer (by ${day(waiting.dueAt)}): withdraw the request first, then record the decision.`, `Il campione di materiale aspetta la risposta del marchio (entro il ${day(waiting.dueAt)}): prima ritira la richiesta, poi registra la decisione.`)
  return null
}

/** Why the brand cannot be asked about a swatch now (null: it can); `asked`: the request's kind (the swatch's own: COLOUR, LEATHER, B-PR-23 FABRIC or TRIM). */
export function swatchAskRefusal(swatch: SwatchFacts, asked: string, waiting: WaitingRequest | null): DecisionRefusal | null {
  if (asked !== swatch.kind) return refusal('SWATCH_KIND', `This is a ${swatch.kind.toLowerCase()} swatch: ask with ${SWATCH_ASK_NAMES[swatch.kind]}.`, 'Per questo tipo di campione di materiale si chiede in un altro modo.')
  if (swatch.decision !== null) return refusal('SWATCH_DECIDED', `The swatch is decided (${DECISION_WORDS[swatch.decision].en.toLowerCase()}): nobody is asked again.`, 'Il campione di materiale è già deciso: non si chiede di nuovo.')
  if (swatch.sentAt === null) return refusal('SWATCH_NOT_SENT', 'The swatch is not sent yet: send it, then ask the brand.', 'Il campione di materiale non è ancora partito: invialo, poi chiedi al marchio.')
  if (waiting) return refusal('BRAND_ASKED', `The brand is asked already (answer by ${day(waiting.dueAt)}).`, `Al marchio è già stato chiesto (risposta entro il ${day(waiting.dueAt)}).`)
  return null
}

/** The brand's answer is no longer taken on this swatch (null: it is). */
export function swatchAnswerHeldWords(swatch: { readonly decision: string | null; readonly approvalRequestId: string | null }, requestId: string, locale: 'it' | 'en'): string | null {
  // B-PR-29: any material's swatch (colour, leather, fabric, trim).
  if (swatch.decision !== null) return locale === 'it' ? 'Questo campione di materiale è già stato deciso.' : 'This swatch is decided already.'
  if (swatch.approvalRequestId !== null && swatch.approvalRequestId !== requestId) return locale === 'it' ? 'Vi abbiamo mandato una richiesta più recente per questo campione.' : said('We sent you a newer request for this swatch.', 'Vi abbiamo mandato una richiesta più recente per questo campione di materiale.')
  return null
}

/** A swatch of a round goes to that round's brand; a cancelled round takes none. */
export function swatchRoundRefusal(round: { readonly number: string; readonly stage: SampleStage; readonly partyId: string | null }, partyId: string): DecisionRefusal | null {
  if (round.stage === 'CANCELLED') return refusal('SWATCH_ROUND_CANCELLED', `Sample round ${round.number} is cancelled: attach the swatch to the style, or to another round.`, `Il campione ${round.number} è annullato: lega il campione di materiale al prodotto, o a un altro campione.`)
  if (round.partyId !== null && round.partyId !== partyId) return refusal('NOT_THE_ROUNDS_PARTY', `Sample round ${round.number} is for another customer: its swatches go to its own brand.`, `Il campione ${round.number} è per un altro cliente: i suoi materiali vanno al suo marchio.`)
  return null
}

export const leatherOnlyRefusal = (itemCode: string, itemKind: string): DecisionRefusal =>
  refusal('LEATHER_ONLY', `${itemCode} is ${itemKind.toLowerCase().replace(/_/g, ' ')}, not leather: a leather swatch is of a leather material (or make it a colour swatch).`, `${itemCode} non è una pelle: un campione di pelle è di una pelle (o fanne un campione di colore).`)

export const noCompanyRefusal = (styleCode: string): DecisionRefusal =>
  refusal('NO_COMPANY', `Style ${styleCode} is shared by every company and the swatch belongs to no round: ask on a swatch of a round, or record the decision yourself.`, `${styleCode} è di tutte le aziende e questo materiale non è di nessun campione: chiedi su un materiale di un campione, o registra tu la decisione.`)

// ---- fix-pr-11 (the lead's decision, final end check) -----------------------------------------------------------------------
/**
 * A swatch of no round, of a style shared by every company, for a customer whose portal is on, could never be decided once
 * sent: the customer is not asked about it (no company to ask it in: NO_COMPANY), the office does not record it (B-PR-38:
 * CUSTOMER_DECIDES) and Decide for the customer answers a request that was asked. So it is refused when it is recorded and
 * when it is sent, pointing to the customer's sample rounds (a round names its company). `companyId`: the swatch's company
 * (its round's, else its style's); `customerDecides`: its customer has its portal on.
 */
export function swatchNeedsRoundRefusal(swatch: { readonly companyId: string | null; readonly customerDecides: boolean }, styleCode: string): DecisionRefusal | null {
  if (swatch.companyId !== null || !swatch.customerDecides) return null
  return refusal(
    'SWATCH_NEEDS_ROUND',
    `Style ${styleCode} is shared by every company and this customer approves in their portal: a swatch of it with no round could be neither asked of them nor decided here. Add it to one of the customer's sample rounds.`, `${styleCode} è di tutte le aziende e questo cliente approva nel suo portale: senza un campione non si può né chiedere a lui né decidere qui. Aggiungilo a uno dei campioni del cliente.`,
  )
}
// ---- end fix-pr-11

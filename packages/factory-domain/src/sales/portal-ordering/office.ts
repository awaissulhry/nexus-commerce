import { ORDERING_LIMITS, type RequestStatus } from './rules'
import type { Problem } from './rules' // B-CP-075: each problem's part of the checklist
// B-CP-077: the accept's line map (a size run's shape, the order line's text limits).
import { saidAlways, said, inWords, type Issue } from '../../core/errors'
import { MAX_QUOTE_LINES, MAX_TEXT } from '../quotes/quotes'
import { forItsPeople, sheetsForTheRest, type LinePerson } from './whose-line'
import { lineShapeProblems } from './rules'
// B-CP-076: the customer's amount of a price (the price check's own rounding).
import { brandAmountOf } from '../brand-prices/match'
// od-s s.4: a row's open choices travel to the order line as words.
import { withChoicesWords, type DraftChoice } from './choices'
// owr-s2-ov2a (BLOCKS A8, A9, A12): the office Confirm's checks a person passes with a reason (the override kit).
import type { CheckResult } from '../../core/overrides'
import type { ProblemCode } from './rules'
// s2-lines-tabs: what the office reads beside the order made, in both languages.
import type { BusinessDate } from '../../core/time'
import { dayWords, type Words } from '../change-requests/rules'

/**
 * The office's side of a portal order request (B-W2b-190, SAL-074 "portal orders arrive as requests"; design
 * home.approvals, sales.orders "the request waits there as Requested"). A SENT request waits in Home › Approvals for the
 * people who take orders for its company and customer (orders.manage); they decide it on its record:
 *
 *   accept as an ORDER   the sales orders' own manual create (prices again from the customer's list today, or the prices
 *                        the office types; the customer's terms, addresses and deposit), then ACCEPTED naming the order —
 *                        one command, so a request never names an order that was not made
 *   accept as a QUOTE    a new quote with the request's lines (the quotes' own copy: list prices today, sizes still
 *                        offered), then ACCEPTED naming the quote (quotes.manage too)
 *   refuse               REFUSED with the reason in words, which the customer reads
 *
 * Only a SENT request is decided, once; the customer may withdraw it before that. A DRAFT is the customer's to write (the
 * database refuses an office edit of it). B-CP-071 (customer page plan D10, K9 reversed): the office READS a draft from its
 * first save — per customer, read-only, its thread too — and decides nothing on it until it is sent; a draft is never in
 * Incoming, Home › Approvals or any count. (od-s: the office also fills a draft; od-fx3: the seven-part checklist went, the draft
 * reads its Still open — ./still-open.ts.)
 */

export const ACCEPT_AS = ['ORDER', 'QUOTE'] as const
export type AcceptAs = (typeof ACCEPT_AS)[number]

/** Why a request cannot be decided now, in words (null: it can). */
export function decisionProblem(status: RequestStatus): string | null {
  if (status === 'SENT') return null
  if (status === 'DRAFT') return said("This is still the customer's draft: it is decided once they send it.", 'Questa è ancora la bozza del cliente: si decide quando la manda.') // B-CP-071
  if (status === 'WITHDRAWN') return said('The customer withdrew this request.', 'Il cliente ha ritirato questa richiesta.')
  return said(`This request was already ${status === 'ACCEPTED' ? 'accepted' : 'refused'}.`, `Questa richiesta è già stata ${status === 'ACCEPTED' ? 'accettata' : 'rifiutata'}.`)
}

/** Why the customer cannot withdraw it now (null: they can). */
export function withdrawProblem(status: RequestStatus): string | null {
  if (status === 'SENT') return null
  if (status === 'DRAFT') return said('A draft is discarded, not withdrawn.', 'Una bozza si elimina, non si ritira.')
  if (status === 'WITHDRAWN') return said('You already withdrew this request.', 'Avete già ritirato questa richiesta.')
  return said('The factory already decided this request: ask us if something should change.', 'La fabbrica ha già risposto a questa richiesta: se qualcosa deve cambiare, scriveteci.')
}

/** The refusal's words: 1 to 1000 characters after trimming. */
export function refuseReasonProblem(reason: string): string | null {
  const text = reason.trim()
  if (text.length === 0) return said('Say why the request is refused: the customer reads it.', 'Scrivi perché la richiesta è rifiutata: il cliente lo legge.')
  if (text.length > ORDERING_LIMITS.reason) return said(`At most ${ORDERING_LIMITS.reason} characters.`, `Al massimo ${ORDERING_LIMITS.reason} caratteri.`)
  return null
}

/** The parts the customer may mark "we send it later" (PortalOrderRequest.laterParts, B-CP-075). */
export const DRAFT_LATER_PARTS = ['LOGOS', 'REFERENCES', 'PEOPLE'] as const
export type DraftLaterPart = (typeof DRAFT_LATER_PARTS)[number]

// ---- B-CP-075 (customer page plan 12 §2: "send problems per part"): the part of a draft a problem is on ---------------------------
// od-fx3 (order start): the seven-part checklist (draftReadiness, its states and facts) went with the face that drew it (od-w2: the
// draft's Still open, factory-domain still-open.ts); a problem still names the part it is on, for the web's problem schema.
/** The parts of a draft a problem is on: NEED (a line's own), PEOPLE (a roster's), DATE (the header's date and address). */
export const PROBLEM_PARTS = ['NEED', 'PEOPLE', 'DATE'] as const
export type ProblemPart = (typeof PROBLEM_PARTS)[number]

/** NEED: a line's own (what it is, its total, its sizes, a price changed); PEOPLE: a roster's (no one named, a person's size); DATE: the header's date and address. */
export function problemPartOf(problem: Pick<Problem, 'code' | 'personId'>): ProblemPart {
  if (problem.code === 'DATE_PAST' || problem.code === 'SHIP_TO_ARCHIVED') return 'DATE'
  if (problem.code === 'NO_PEOPLE' || (problem.personId !== undefined && problem.personId !== null)) return 'PEOPLE'
  return 'NEED'
}
// ---- end B-CP-075

// ---- B-CP-077 (customer page plan C5, 12 §9 B-CP-062; lead notes 1–2; review E3): accept a described or made-to-measure request ----
/**
 * A sent request may hold lines in the customer's own words (DESCRIBED, MADE_TO_MEASURE) beside catalogue lines. The office
 * accepts it once each of those is MAPPED to the style line(s) it is made as (a style and colourway the company sells, its sizes,
 * maybe a typed price): one line may become several ("20 team jackets, red and blue" → two lines). The accept keeps ONE map,
 * request line → order (or quote) line(s), by id: catalogue lines 1 → 1 as they are, custom lines 1 → n as mapped — never by
 * place (seq), since a request line's place is not an order line's.
 *
 *   held       a described or made-to-measure line not mapped yet (409, in words, naming its place); a made-to-measure line
 *              accepted as an ORDER (409: while made-to-measure has not started — GATE-MTM — a made-to-measure request becomes
 *              a QUOTE first, today's rule; its people stay on the request, read there, linked from the quote)
 *   sizes      the ones the office names; else, for a line made into ONE style line, the request's own: its size rows, or the
 *              sizes of its people when every person has one. People measured by a sheet or "sending later" have none yet:
 *              the office names the sizes (400, in words). People are never mapped to measurement profiles here ("Saved
 *              measurements" comes later), so nobody confirms measures in this step (the MTM rule "nobody confirms measures
 *              they took" stays with the measurement review)
 *   the note   each mapped line names where it came from in its note (the request, the line, the customer's words, how many
 *              people — never their names: they stay on the request). s2-lines-tabs (session 2 PR 3, plan review 7): on an ORDER the
 *              customer's own note is NOT in it — that note is the factory's, hidden from the customer; the plan carries it beside it
 *              (`customerNote`) and the order line keeps it where the customer goes on reading it. A QUOTE line has no such place: there
 *              it stays in the note
 *
 * Pure: apps/factory-api's modules/sales/portal-ordering/office.ts reads the facts and makes the order or quote from the plan.
 */

/** At most this many style lines one described or made-to-measure line is made into. */
export const ACCEPT_MAP_LIMITS = Object.freeze({ into: 20, note: 1000 })

/** The refusals and warnings of an accept, in the office's words (it names places, never another customer). */
export const ACCEPT_WORDS = Object.freeze({
  /** Each garment made to measure is a line of its own. */
  orderFull: (lines: number) => said(`An order holds ${MAX_QUOTE_LINES} lines, and each garment made to measure is its own line: this one would have ${lines}. Make two orders.`, `Un ordine ha al massimo ${MAX_QUOTE_LINES} righe, e ogni capo su misura è una riga: questo ne avrebbe ${lines}. Fai due ordini.`),
  unmapped: (seqs: readonly number[]) =>
    said(`${seqs.length === 1 ? `Line ${seqs[0]} is` : `Lines ${seqs.join(', ')} are`} described or made to measure, not from the catalogue: map ${seqs.length === 1 ? 'it' : 'them'} to a style before making an order or a quote.`, `${seqs.length === 1 ? `La riga ${seqs[0]} è descritta o su misura, non è del catalogo: scegli il suo modello` : `Le righe ${seqs.join(', ')} sono descritte o su misura, non sono del catalogo: scegli il loro modello`} prima di fare un ordine o un’offerta.`),
  madeToMeasureOrder: (seqs: readonly number[]) =>
    said(`${seqs.length === 1 ? `Line ${seqs[0]} is` : `Lines ${seqs.join(', ')} are`} made to measure: accept the request as a quote. While made-to-measure has not started (GATE-MTM), a made-to-measure request becomes a quote first; its people stay on the request.`, `${seqs.length === 1 ? `La riga ${seqs[0]} è` : `Le righe ${seqs.join(', ')} sono`} su misura: accetta la richiesta come offerta. Le persone restano sulla richiesta.`),
  notALine: saidAlways('Not a line of this request.', 'Questa riga non è di questa richiesta.'),
  fromCatalogue: (seq: number) => said(`Line ${seq} is from the catalogue: it becomes a line as it is (map only described or made-to-measure lines).`, `La riga ${seq} è del catalogo: diventa una riga così com’è.`),
  /** od-s s.4 (addendum R3): a catalogue row whose colour or pieces by size are not decided yet: the Confirm window types them. */
  incomplete: (seqs: readonly number[]) => said(`${seqs.length === 1 ? `Line ${seqs[0]} has` : `Lines ${seqs.join(', ')} have`} no colour or no pieces by size yet: type ${seqs.length === 1 ? 'them' : 'them for each'} in the Confirm window.`, `${seqs.length === 1 ? `Alla riga ${seqs[0]} manca` : `Alle righe ${seqs.join(', ')} manca`} ancora il colore o il numero di pezzi per taglia: scrivili nella finestra Conferma.`),
  mappedTwice: (seq: number) => said(`Line ${seq} is mapped twice: send it once.`, `La riga ${seq} c’è due volte: ne basta una.`),
  priceOnMap: (seq: number) => said(`Line ${seq} is described or made to measure: type its price on the style line it is made into.`, `La riga ${seq} è descritta o su misura: il prezzo si scrive sul modello che diventa.`),
  noInto: (seq: number) => said(`Name the style line ${seq} is made into.`, `Scegli il modello che diventa la riga ${seq}.`),
  tooMany: (seq: number) => said(`Line ${seq} is made into at most ${ACCEPT_MAP_LIMITS.into} style lines.`, `La riga ${seq} diventa al massimo ${ACCEPT_MAP_LIMITS.into} modelli.`),
  sizesOfEach: (seq: number) => said(`Name the sizes of each style line ${seq} is made into.`, `Scrivi le taglie di ogni modello che diventa la riga ${seq}.`),
  sizesOfPeople: (seq: number, without: number, people: number) => said(`Name the sizes for line ${seq}: ${without} of its ${people} people have no size yet (a measurement sheet, or sending later).`, `Scrivi le taglie della riga ${seq}: ${without} delle sue ${people} persone non hanno ancora una taglia.`),
  sizesInSheet: (seq: number) => said(`Name the sizes for line ${seq}: its people are in the measurement sheet on the request.`, `Scrivi le taglie della riga ${seq}: le sue persone sono nel foglio delle misure della richiesta.`),
  sizesOfTotal: (seq: number, total: number) => said(`Name the sizes for line ${seq}: it asks ${total} pieces in all, not yet by size.`, `Scrivi le taglie della riga ${seq}: chiede ${total} pezzi in tutto, senza le taglie.`),
  pieces: (seq: number, asked: number, made: number, as: AcceptAs): Words => ({
    it: `La riga ${seq} chiedeva ${asked} pezzi; ${as === 'ORDER' ? 'l’ordine' : 'l’offerta'} ne fa ${made}.`,
    en: `Line ${seq} asked ${asked} pieces; the ${as === 'ORDER' ? 'order' : 'quote'} makes ${made}.`,
  }),
})

interface SizeRowLike {
  readonly size: string
  readonly quantity: number
}

/** A line of the request as the accept judges it. */
export interface AcceptLineFacts {
  readonly id: string
  readonly seq: number
  readonly kind: 'CATALOGUE' | 'DESCRIBED' | 'MADE_TO_MEASURE'
  /**
   * A line's style and colourway. od-s s.4: of every kind — a described or made-to-measure row that names a style, a colourway and
   * its pieces by size becomes a line as it is (no map needed); else the office maps it.
   */
  readonly styleId: string | null
  readonly colourwayId: string | null
  readonly sizes: readonly SizeRowLike[]
  /** A described line's total. */
  readonly quantity: number | null
  readonly byPerson: boolean
  /** By person: each person's size in roster order (null: measured by a sheet, or sending later). */
  readonly peopleSizes: readonly (string | null)[]
  /** The same people, by id (never a name): a line of the order is made for them. */
  readonly people?: readonly LinePerson[] | undefined
  readonly note: string | null
  /** The customer's own words: its description, else the garment type. */
  readonly ownWords: string | null
  readonly colourText: string | null
  /** od-s s.4: the row's open choices (names only): they go to the order line's note as words. */
  readonly choices?: readonly DraftChoice[] | null | undefined
}

/** One style line a described or made-to-measure line is made into (the office's map). */
export interface AcceptInto {
  readonly styleId: string
  readonly colourwayId: string
  readonly sizes?: readonly SizeRowLike[] | undefined
  /** ORDER: a unit price typed by the office (else the customer's list price today). */
  readonly unitPrice?: string | undefined
  readonly description?: string | null | undefined
  readonly note?: string | null | undefined
}

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan D3 and D7): what the Confirm window sends — a style line names a product of the factory,
 * or one the Confirm makes for this customer (`newProductKey`, one of the body's new products); its colour by id, or in words the Confirm
 * adds (`newColour`). The API makes them first, in its command, and the plan below reads the line with its product and colour.
 */
export interface SentAcceptInto extends Omit<AcceptInto, 'styleId' | 'colourwayId'> {
  readonly styleId?: string | undefined
  readonly colourwayId?: string | undefined
  readonly newProductKey?: string | undefined
  readonly newColour?: { readonly name: string } | undefined
}
export interface SentAcceptMapEntry {
  readonly lineId: string
  readonly into: readonly SentAcceptInto[]
}

export interface AcceptMapEntry {
  readonly lineId: string
  readonly into: readonly AcceptInto[]
}

/** A line of the order (or quote) to make, and the request line it is made from. */
export interface PlannedLine {
  readonly requestLineId: string
  readonly requestSeq: number
  readonly kind: AcceptLineFacts['kind']
  readonly styleId: string
  readonly colourwayId: string
  readonly sizes: readonly SizeRowLike[]
  readonly unitPrice: string | undefined
  readonly description: string | null
  readonly note: string | null
  /** Where its problems are said: `request/lines/<seq>` (a catalogue line) or `body/map/<i>/into/<j>` (the office's map). */
  readonly at: string
  /**
   * owr-s2-ov2b (BLOCKS A11, A13 "Sizes to follow"): the line's count when not every size is known — above the pieces of `sizes` (the
   * sizes known so far: its people's, or none for a total); absent: its sizes are its pieces.
   */
  readonly pieces?: number | undefined
  /** s2-lines-tabs (plan review 7): an ORDER line's own words of the customer, its draft line's note (a QUOTE keeps it in `note`). */
  readonly customerNote?: string | null | undefined
  /** s2-lines-tabs (D3): the customer's words of a size its product's scale does not have; the line is made in `sizes` (the API's step). */
  readonly sizeText?: string | null | undefined
  /** The office picked "made to measure" for its size in words (other-products/planned-sizes): made as a made-to-measure row. */
  readonly madeToMeasure?: boolean | undefined
  /** The people of the row it is made for (./whose-line); absent: nobody can know. */
  readonly people?: readonly LinePerson[] | undefined
  /** One garment to one person's measures, with no size (./whose-line). */
  readonly measured?: boolean | undefined
}

/** An order too small for all its garments made to measure: never one line, and one sheet, for several of them. null: there is room. */
export function orderFullProblem(lines: readonly PlannedLine[]): Issue | null {
  return lines.length > MAX_QUOTE_LINES && lines.some((line) => line.measured) ? { path: 'order/lines', message: ACCEPT_WORDS.orderFull(lines.length) } : null
}

export type AcceptPlan =
  | { readonly kind: 'PLAN'; readonly lines: readonly PlannedLine[]; readonly warnings: readonly Words[] }
  | { readonly kind: 'HELD' | 'INVALID'; readonly words: string; readonly issues: readonly Issue[] }

const trimmedOrNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/** The note of an order (or quote) line made from a described or made-to-measure line: where it came from, never a person's name. */
export function mappedLineNote(number: string | null, line: AcceptLineFacts, as: AcceptAs = 'QUOTE'): string {
  const head = `${number ? `Request ${number}` : 'The request'}, line ${line.seq} (${line.kind === 'MADE_TO_MEASURE' ? 'made to measure' : 'described'})`
  const parts = [line.ownWords ? `${head}: ${line.ownWords}` : head]
  if (line.colourText) parts.push(`Colours: ${line.colourText}`)
  if (line.byPerson) parts.push(line.peopleSizes.length > 0 ? `People: ${line.peopleSizes.length} on the request (their names stay there)` : 'People: in the measurement sheet on the request')
  if (line.note && as === 'QUOTE') parts.push(`Customer's note: ${line.note}`) // s2-lines-tabs: an order line keeps it as customerNote
  // od-s s.4: the open choices as words ("Leather: Cowhide or Kangaroo — not decided yet"), trimmed with the rest.
  return withChoicesWords(parts.join(' · '), line.choices ?? null, ACCEPT_MAP_LIMITS.note)!
}

/** od-s s.4: a catalogue line's own note on the line made from it, with its open choices as words (null: neither); s2-lines-tabs: an ORDER line's without the customer's note (customerNote). */
export const catalogueLineNote = (line: Pick<AcceptLineFacts, 'note' | 'choices'>, as: AcceptAs = 'QUOTE'): string | null => withChoicesWords(as === 'QUOTE' ? line.note : null, line.choices ?? null, ACCEPT_MAP_LIMITS.note)
/** s2-lines-tabs: the customer's note of a line made an order line (1000 characters, as a draft line's). */
const customerNoteOf = (line: Pick<AcceptLineFacts, 'note'>, as: AcceptAs): { customerNote?: string | null } => (as === 'ORDER' ? { customerNote: trimmedOrNull(line.note) } : {})

/** od-s s.4: a row that names its style, its colourway and its pieces by size becomes a line as it is (no map needed). */
export const completeLine = (line: Pick<AcceptLineFacts, 'styleId' | 'colourwayId' | 'sizes' | 'byPerson' | 'peopleSizes'>): boolean =>
  line.styleId !== null && line.colourwayId !== null && (line.sizes.length > 0 || (line.byPerson && line.peopleSizes.length > 0 && line.peopleSizes.every((size) => size !== null)))

/**
 * owr-s2-ov2b (BLOCKS A11, A13): the count of a row without its size rows — its people (by person), else its total; null: none (people
 * only in a measurement sheet, or no total), and the row stays held for its pieces (a line has at least one piece).
 */
export function countOfRow(line: Pick<AcceptLineFacts, 'byPerson' | 'peopleSizes' | 'quantity'>): number | null {
  if (line.byPerson) return line.peopleSizes.length > 0 ? line.peopleSizes.length : null
  return line.quantity !== null && line.quantity > 0 ? line.quantity : null
}

/** owr-s2-ov2b: a row with its style, its colourway and its count but not every size — an order line whose sizes follow (SIZES_TO_FOLLOW). */
export const countedRow = (line: Pick<AcceptLineFacts, 'styleId' | 'colourwayId' | 'sizes' | 'byPerson' | 'peopleSizes' | 'quantity'>): boolean =>
  line.styleId !== null && line.colourwayId !== null && !completeLine(line) && line.sizes.length === 0 && countOfRow(line) !== null

/** The pieces a request line asked (null: not known — people only in a measurement sheet). */
function askedPieces(line: AcceptLineFacts): number | null {
  if (line.byPerson) return line.peopleSizes.length > 0 ? line.peopleSizes.length : null
  if (line.kind === 'DESCRIBED' && line.quantity !== null) return line.quantity
  const sum = line.sizes.reduce((total, row) => total + row.quantity, 0)
  return sum > 0 ? sum : null
}

/** A by-person line's people grouped by size, in the order a size first appears (every person has one). */
function sizesOfPeople(sizes: readonly (string | null)[]): SizeRowLike[] {
  const counts = new Map<string, number>()
  for (const size of sizes) if (size !== null) counts.set(size, (counts.get(size) ?? 0) + 1)
  return [...counts.entries()].map(([size, quantity]) => ({ size, quantity }))
}

/**
 * The accept's plan: refused (INVALID, 400: what the office sent), held (HELD, 409: a line to map first, a made-to-measure line
 * as an order) or the lines to make, in the request's order, each naming its request line (the map), with what to check (pieces
 * asked and made differ). `prices`: the office's typed unit prices of catalogue lines (`body.lines`).
 */
export function acceptPlanOf(input: {
  readonly number: string | null
  readonly as: AcceptAs
  readonly lines: readonly AcceptLineFacts[]
  readonly map: readonly AcceptMapEntry[]
  readonly prices: readonly { readonly lineId: string; readonly unitPrice?: string | undefined }[]
  /**
   * owr-s2-ov2a (BLOCKS A12): true — a made-to-measure row becomes an order line anyway (its MTM_AS_ORDER passed with a reason, or
   * asked in the office Confirm's ONE 409): by its people's base sizes as any row (or its map); the people and their measures stay on
   * the request. Else it holds an ORDER as before.
   */
  readonly madeToMeasureOrder?: boolean | undefined
  /**
   * owr-s2-ov2b (BLOCKS A11, A13): true — an ORDER takes a row with its count and not every size (its SIZES_TO_FOLLOW passed with a
   * reason, or asked in the office Confirm's ONE 409): a line of the sizes known so far (a by-person row's people with a size; a
   * total's none) and its count (`pieces`). Else such a row is held, or refused, as before. Never a QUOTE.
   */
  readonly sizesToFollow?: boolean | undefined
}): AcceptPlan {
  const issues: Issue[] = []
  const byId = new Map(input.lines.map((line) => [line.id, line]))
  const isCustom = (line: AcceptLineFacts): boolean => line.kind !== 'CATALOGUE'
  // od-s s.4 (addendum R3): a catalogue row may be left without its colour or pieces; the office maps it then.
  const mappable = (line: AcceptLineFacts): boolean => isCustom(line) || !completeLine(line)
  // owr-s2-ov2b: an ORDER takes a counted row as it is when its sizes may follow.
  // A made-to-measure row never waits for a size: its pieces without one are made to measure (forItsPeople).
  // Nor does who is measured by a sheet, in a row of any kind.
  const toFollow = (line: Pick<AcceptLineFacts, 'kind' | 'people'>): boolean => input.as === 'ORDER' && (input.sizesToFollow === true || line.kind === 'MADE_TO_MEASURE' || sheetsForTheRest(line))
  const takenAsIs = (line: AcceptLineFacts): boolean => completeLine(line) || (toFollow(line) && countedRow(line))
  const mapped = new Map<string, { readonly entry: AcceptMapEntry; readonly index: number }>()
  input.map.forEach((entry, index) => {
    const at = `body/map/${index}`
    const line = byId.get(entry.lineId)
    if (!line) return void issues.push({ path: `${at}/lineId`, message: ACCEPT_WORDS.notALine })
    if (!mappable(line)) return void issues.push({ path: `${at}/lineId`, message: ACCEPT_WORDS.fromCatalogue(line.seq) })
    if (mapped.has(line.id)) return void issues.push({ path: `${at}/lineId`, message: ACCEPT_WORDS.mappedTwice(line.seq) })
    mapped.set(line.id, { entry, index })
    if (entry.into.length === 0) issues.push({ path: `${at}/into`, message: ACCEPT_WORDS.noInto(line.seq) })
    if (entry.into.length > ACCEPT_MAP_LIMITS.into) issues.push({ path: `${at}/into`, message: ACCEPT_WORDS.tooMany(line.seq) })
    entry.into.forEach((into, place) => {
      if (into.sizes && into.sizes.length > 0) for (const message of lineShapeProblems({ styleId: into.styleId, colourwayId: into.colourwayId, sizes: into.sizes, note: null })) issues.push({ path: `${at}/into/${place}/sizes`, message })
      if (into.description && into.description.trim().length > MAX_TEXT.description) issues.push({ path: `${at}/into/${place}/description`, ...inWords(`At most ${MAX_TEXT.description} characters.`, `Al massimo ${MAX_TEXT.description} caratteri.`) })
      if (into.note && into.note.trim().length > ACCEPT_MAP_LIMITS.note) issues.push({ path: `${at}/into/${place}/note`, ...inWords(`At most ${ACCEPT_MAP_LIMITS.note} characters.`, `Al massimo ${ACCEPT_MAP_LIMITS.note} caratteri.`) })
    })
  })
  input.prices.forEach((entry, index) => {
    const line = byId.get(entry.lineId)
    if (!line) issues.push({ path: `body/lines/${index}/lineId`, message: ACCEPT_WORDS.notALine })
    // od-s s.4: a row taken as it is (complete, not mapped) takes its typed price here; a mapped one on its style line.
    else if (mapped.has(line.id) || !takenAsIs(line)) issues.push({ path: `body/lines/${index}/lineId`, message: ACCEPT_WORDS.priceOnMap(line.seq) }) // owr-s2-ov2b: takenAsIs
  })
  if (issues.length > 0) return { kind: 'INVALID', words: issues[0]!.message, issues }

  const ordered = [...input.lines].sort((a, b) => a.seq - b.seq)
  // A made-to-measure line is a quote first (mapping it does not change that) — owr-s2-ov2a (A12): unless made an order anyway; then
  // every custom line needs its map.
  const madeToMeasure = ordered.filter((line) => line.kind === 'MADE_TO_MEASURE').map((line) => line.seq)
  if (input.as === 'ORDER' && madeToMeasure.length > 0 && input.madeToMeasureOrder !== true) {
    const words = ACCEPT_WORDS.madeToMeasureOrder(madeToMeasure)
    return { kind: 'HELD', words, issues: madeToMeasure.map((seq) => ({ path: `request/lines/${seq}`, message: words })) }
  }
  // od-s s.4: a row that is not complete needs its map (a described or made-to-measure one in the earlier words; a catalogue one
  // whose colour or pieces wait in its own).
  const unmapped = ordered.filter((line) => isCustom(line) && !takenAsIs(line) && !mapped.has(line.id)).map((line) => line.seq) // owr-s2-ov2b: takenAsIs
  if (unmapped.length > 0) {
    const words = ACCEPT_WORDS.unmapped(unmapped)
    return { kind: 'HELD', words, issues: unmapped.map((seq) => ({ path: `request/lines/${seq}`, message: words })) }
  }
  const incomplete = ordered.filter((line) => !isCustom(line) && !takenAsIs(line) && !mapped.has(line.id)).map((line) => line.seq) // owr-s2-ov2b
  if (incomplete.length > 0) {
    const words = ACCEPT_WORDS.incomplete(incomplete)
    return { kind: 'HELD', words, issues: incomplete.map((seq) => ({ path: `request/lines/${seq}`, message: words })) }
  }

  const prices = new Map(input.prices.map((entry) => [entry.lineId, entry.unitPrice]))
  const planned: PlannedLine[] = []
  const warnings: Words[] = []
  for (const line of ordered) {
    // od-s s.4: a complete row not mapped is a line as it is (a catalogue one with its note; a custom one with where it came from),
    // its open choices as words.
    if (!mapped.has(line.id)) {
      const sizes = line.sizes.length > 0 ? line.sizes : sizesOfPeople(line.peopleSizes)
      // owr-s2-ov2b: a counted row taken as it is keeps its count (the sizes known so far are its size rows).
      const pieces = completeLine(line) ? undefined : (countOfRow(line) ?? undefined)
      planned.push({ requestLineId: line.id, requestSeq: line.seq, kind: line.kind, styleId: line.styleId!, colourwayId: line.colourwayId!, sizes, unitPrice: prices.get(line.id), description: null, note: isCustom(line) ? mappedLineNote(input.number, line, input.as) : catalogueLineNote(line, input.as), at: `request/lines/${line.seq}`, ...(pieces !== undefined ? { pieces } : {}), ...customerNoteOf(line, input.as) })
      continue
    }
    const { entry, index } = mapped.get(line.id)!
    let made = 0
    entry.into.forEach((into, place) => {
      const at = `body/map/${index}/into/${place}`
      let sizes: readonly SizeRowLike[] | null = into.sizes && into.sizes.length > 0 ? into.sizes.map((row) => ({ size: row.size.trim(), quantity: row.quantity })) : null
      let pieces: number | undefined // owr-s2-ov2b: the count, when the sizes follow
      if (sizes === null) {
        if (entry.into.length > 1) issues.push({ path: `${at}/sizes`, message: ACCEPT_WORDS.sizesOfEach(line.seq) })
        else if (line.sizes.length > 0) sizes = line.sizes
        else if (line.byPerson) {
          const without = line.peopleSizes.filter((size) => size === null).length
          if (line.peopleSizes.length > 0 && without === 0) sizes = sizesOfPeople(line.peopleSizes)
          // owr-s2-ov2b (A11): the people with a size are the size rows, the people the count; the rest follow.
          else if (toFollow(line) && line.peopleSizes.length > 0) {
            sizes = sizesOfPeople(line.peopleSizes)
            pieces = line.peopleSizes.length
          } else issues.push({ path: `${at}/sizes`, message: line.peopleSizes.length === 0 ? ACCEPT_WORDS.sizesInSheet(line.seq) : ACCEPT_WORDS.sizesOfPeople(line.seq, without, line.peopleSizes.length) })
        } else if (toFollow(line) && line.quantity !== null && line.quantity > 0) {
          // owr-s2-ov2b (A13): a total, every size to follow.
          sizes = []
          pieces = line.quantity
        } else issues.push({ path: `${at}/sizes`, message: ACCEPT_WORDS.sizesOfTotal(line.seq, line.quantity ?? 0) })
      }
      if (sizes === null) return
      made += pieces ?? sizes.reduce((total, row) => total + row.quantity, 0)
      planned.push({
        requestLineId: line.id,
        requestSeq: line.seq,
        kind: line.kind,
        styleId: into.styleId,
        colourwayId: into.colourwayId,
        sizes,
        unitPrice: into.unitPrice,
        description: trimmedOrNull(into.description),
        note: trimmedOrNull(into.note) ?? (isCustom(line) ? mappedLineNote(input.number, line, input.as) : catalogueLineNote(line, input.as)),
        at,
        ...(pieces !== undefined ? { pieces } : {}), // owr-s2-ov2b
        ...customerNoteOf(line, input.as), // s2-lines-tabs
      })
    })
    const asked = askedPieces(line)
    if (asked !== null && made > 0 && asked !== made) warnings.push(ACCEPT_WORDS.pieces(line.seq, asked, made, input.as))
  }
  if (issues.length > 0) return { kind: 'INVALID', words: issues[0]!.message, issues }
  return { kind: 'PLAN', lines: input.as === 'ORDER' ? forItsPeople(planned, byId) : planned, warnings }
}

/** The accept's map as the answer and the audit keep it: each request line and the order (or quote) lines made from it (ids). */
export interface AcceptLineMapEntry {
  readonly requestLineId: string
  readonly requestSeq: number
  /** `people`: whom the line is made for (their ids on the request); `alone`: there is one garment on it. */
  readonly into: readonly { readonly lineId: string; readonly seq: number; readonly people?: readonly string[] | undefined; readonly alone?: boolean | undefined }[]
}

/**
 * The map from the plan and the lines made, in the plan's order: `made` are the new order (or quote) lines in their own order;
 * `left` the plan's places a copy left out (a quote leaves out a style no longer sold), so the made lines pair with the rest.
 */
export function lineMapOf(plan: readonly (Pick<PlannedLine, 'requestLineId' | 'requestSeq' | 'people' | 'pieces'> & { readonly sizes?: PlannedLine['sizes'] | undefined })[], made: readonly { readonly id: string; readonly seq: number }[], left: ReadonlySet<number> = new Set()): AcceptLineMapEntry[] {
  const out = new Map<string, { requestLineId: string; requestSeq: number; into: { lineId: string; seq: number; people?: readonly string[]; alone?: boolean }[] }>()
  let next = 0
  plan.forEach((line, place) => {
    const entry = out.get(line.requestLineId) ?? { requestLineId: line.requestLineId, requestSeq: line.requestSeq, into: [] }
    out.set(line.requestLineId, entry)
    if (left.has(place)) return
    const row = made[next]
    next += 1
    if (row) entry.into.push({ lineId: row.id, seq: row.seq, ...(line.people ? { people: line.people.map((person) => person.id) } : {}), ...((line.pieces ?? (line.sizes ?? []).reduce((sum, size) => sum + size.quantity, 0)) === 1 ? { alone: true } : {}) })
  })
  return [...out.values()]
}
// ---- end B-CP-077

// ---- owr-s2-ov2a (design/finish-audit-2026-12-03 BLOCKS A8, A9, A12; the override kit; lead d3 2026-12-04) ------------------------
/**
 * The office Confirm of a draft (send + accept in one command) passes the customer's Send checks and a made-to-measure row as an
 * ORDER with a reason (orders.manage: the Confirm's own right). One check per code, its lines named; the Confirm asks each of them —
 * with the order's own stops (S4's A20 / A21) — in ONE 409 before anything is written (apps/factory-api portal-ordering/office.ts):
 *
 *   SHIP_TO_ARCHIVED, STYLE_NOT_SOLD, SIZES_NOT_TOTAL,       warnings (A8)
 *   MTM_CLOSED, GARMENT_TYPE_GONE
 *   TOO_MANY_LINES                                           a hard stop (`check/…`): a request's own limit
 *   DATE_PAST                                                no check: the Confirm clears the day that passed and says so (A9)
 *   COLOUR_DISCONTINUED, SIZE_NOT_OFFERED, STYLE_NOT_SOLD    no code of ours: the order's own stops say them (S4's A20 —
 *   of an archived style                                     COLOURWAY_NOT_ACTIVE, SIZE_NOT_IN_RANGE / SIZE_NOT_OFFERED, STYLE_ARCHIVED):
 *                                                            never two codes for one problem
 *   PRICE_CHANGED, what never holds a Send                   no check (the office prices again)
 *   MTM_AS_ORDER                                             a made-to-measure row confirmed as an order (A12): a style line by its
 *                                                            people's base sizes; the people and their measures stay on the request
 */
export const MTM_AS_ORDER = 'MTM_AS_ORDER'

/** The Send checks the Confirm keeps, in the order it says them (TOO_MANY_LINES the only one never passed). */
type ConfirmSendCode = Extract<ProblemCode, 'TOO_MANY_LINES' | 'SHIP_TO_ARCHIVED' | 'STYLE_NOT_SOLD' | 'SIZES_NOT_TOTAL' | 'MTM_CLOSED' | 'GARMENT_TYPE_GONE'>
const CONFIRM_SEND_CODES: readonly ConfirmSendCode[] = ['TOO_MANY_LINES', 'SHIP_TO_ARCHIVED', 'STYLE_NOT_SOLD', 'SIZES_NOT_TOTAL', 'MTM_CLOSED', 'GARMENT_TYPE_GONE']
const isConfirmSendCode = (code: ProblemCode): code is ConfirmSendCode => (CONFIRM_SEND_CODES as readonly ProblemCode[]).includes(code)

const linesNamed = (seqs: readonly number[]): string => (seqs.length === 1 ? `Line ${seqs[0]}` : `Lines ${seqs.join(', ')}`)

/** The Confirm's checks in the office's words (the customer's own say "you"), each naming its lines. */
export const CONFIRM_WORDS: Readonly<Record<ConfirmSendCode | typeof MTM_AS_ORDER, (seqs: readonly number[]) => string>> = Object.freeze({
  TOO_MANY_LINES: () => `A request holds at most ${ORDERING_LIMITS.lines} lines: take some out first.`,
  SHIP_TO_ARCHIVED: () => 'The delivery address of the draft is no longer active.',
  // PR-25: "not", never "no longer": the office may name a style of our range this customer was never offered (a row's warning).
  STYLE_NOT_SOLD: (seqs: readonly number[]) => `${linesNamed(seqs)}: the style is not in this customer's catalogue.`,
  SIZES_NOT_TOTAL: (seqs: readonly number[]) => `${linesNamed(seqs)}: the sizes do not add up to the total asked.`,
  MTM_CLOSED: (seqs: readonly number[]) => `${linesNamed(seqs)}: made to measure is not open for this customer yet.`,
  GARMENT_TYPE_GONE: (seqs: readonly number[]) => `${linesNamed(seqs)}: the garment type is no longer offered made to measure.`,
  MTM_AS_ORDER: (seqs: readonly number[]) =>
    `${linesNamed(seqs)} ${seqs.length === 1 ? 'is' : 'are'} made to measure: as an order, ${seqs.length === 1 ? 'it becomes a line' : 'they become lines'} by the people's base sizes; the people and their measures stay on the request.`,
})

/** The same checks in Italian, for the window of a reader who reads it. */
const linesNamedIt = (seqs: readonly number[]): string => (seqs.length === 1 ? `Riga ${seqs[0]}` : `Righe ${seqs.join(', ')}`)
const CONFIRM_WORDS_IT: typeof CONFIRM_WORDS = Object.freeze({
  TOO_MANY_LINES: () => `Una richiesta tiene al massimo ${ORDERING_LIMITS.lines} righe: prima togline qualcuna.`,
  SHIP_TO_ARCHIVED: () => 'L’indirizzo di consegna della bozza non è più attivo.',
  STYLE_NOT_SOLD: (seqs: readonly number[]) => `${linesNamedIt(seqs)}: il modello non è nel catalogo di questo cliente.`,
  SIZES_NOT_TOTAL: (seqs: readonly number[]) => `${linesNamedIt(seqs)}: le taglie non fanno il totale chiesto.`,
  MTM_CLOSED: (seqs: readonly number[]) => `${linesNamedIt(seqs)}: il su misura non è ancora aperto per questo cliente.`,
  GARMENT_TYPE_GONE: (seqs: readonly number[]) => `${linesNamedIt(seqs)}: questo tipo di capo non si offre più su misura.`,
  MTM_AS_ORDER: (seqs: readonly number[]) =>
    seqs.length === 1
      ? `La riga ${seqs[0]} è su misura: come ordine diventa una riga con le taglie base delle persone; le persone e le loro misure restano sulla richiesta.`
      : `Le righe ${seqs.join(', ')} sono su misura: come ordine diventano righe con le taglie base delle persone; le persone e le loro misure restano sulla richiesta.`,
})
const confirmSaid = (code: keyof typeof CONFIRM_WORDS, seqs: readonly number[]): Pick<CheckResult, 'words' | 'said'> => ({ words: CONFIRM_WORDS[code](seqs), said: { en: CONFIRM_WORDS[code](seqs), it: CONFIRM_WORDS_IT[code](seqs) } })

/** A9: the answer's words for a wanted day that had passed, cleared by the Confirm. */
export const dateClearedWords = (day: BusinessDate): Words => ({
  it: `Il giorno richiesto, ${dayWords(day, 'it')}, era già passato: è stato tolto.`,
  en: `The wanted day, ${dayWords(day, 'en')}, had passed: it was cleared.`,
})

/** A Send problem of the draft as the Confirm reads it: its code, its line's place (null: the request's), its line's style archived. */
export interface ConfirmProblem {
  readonly code: ProblemCode
  readonly seq: number | null
  readonly styleArchived?: boolean | undefined
}

/** The draft's Send problems as the Confirm's checks: one per code, its lines named (see above); none when nothing is kept. */
export function confirmSendChecks(problems: readonly ConfirmProblem[]): CheckResult[] {
  const seqs = new Map<ConfirmSendCode, Set<number>>()
  for (const problem of problems) {
    const code = problem.code
    if (!isConfirmSendCode(code) || (code === 'STYLE_NOT_SOLD' && problem.styleArchived === true)) continue
    const lines = seqs.get(code) ?? new Set<number>()
    if (problem.seq !== null) lines.add(problem.seq)
    seqs.set(code, lines)
  }
  return CONFIRM_SEND_CODES.flatMap((code) => {
    const lines = seqs.get(code)
    return lines ? [{ code, ...confirmSaid(code, [...lines].sort((a, b) => a - b)), overridable: code !== 'TOO_MANY_LINES' }] : []
  })
}

/** A12: the made-to-measure rows of a request confirmed as an ORDER, as the Confirm's check (null: none). */
export function mtmAsOrderCheck(lines: readonly Pick<AcceptLineFacts, 'seq' | 'kind'>[]): CheckResult | null {
  const seqs = lines.filter((line) => line.kind === 'MADE_TO_MEASURE').map((line) => line.seq).sort((a, b) => a - b)
  return seqs.length === 0 ? null : { code: MTM_AS_ORDER, ...confirmSaid(MTM_AS_ORDER, seqs), overridable: true }
}
// ---- end owr-s2-ov2a

// ---- B-CP-076 (customer page plan 11 §1.3 D3; review E3, B4): "Your price" in the draft and its carry on accept --------------
/**
 * The customer's own net unit price per draft line (PortalOrderRequestLine.brandUnitPrice, the price grain: typed by its Buyer or
 * Admin, never by a Designer; frozen at Send with the line). Two readings of it, pure:
 *
 *   the draft's value   `draftValueAmount` of the office's Drafts row (review B4: a money-looking name): each line at the price
 *                       we showed the customer, else the customer's own price, × its pieces, in minor units — null when a line
 *                       has neither (never a value that leaves a line out) or there is no line
 *   the carry           accept as an ORDER writes the customer's prices on the order (OrderBrandPrice, source PORTAL) by the
 *                       accept's line map, never by place: one request line made into one order line → a unit row; made into
 *                       several → its amount (its price × the pieces made from it) as a line total on the first of them, or — when
 *                       every request line has its price — one total row for the whole order (the price check then reads the
 *                       order as a whole and never a false "not equal" on one line). A QUOTE takes nothing (the order made later
 *                       offers the take-over).
 */

/** The draft's value at the prices on it, in minor units of its currency (see above); null: a line has no price, or no line. */
export function draftValueOf(lines: readonly { readonly priceShown: string | null; readonly brandUnitPrice: string | null; readonly pieces: number }[], currency: string): number | null {
  if (lines.length === 0) return null
  let sum = 0
  for (const line of lines) {
    const price = line.priceShown ?? line.brandUnitPrice
    const amount = price === null ? null : brandAmountOf({ unitPrice: price, netAmount: null }, line.pieces, currency)
    if (amount === null) return null
    sum += amount
  }
  return sum
}

/** A row of the customer's price the accept writes on the order: a line's unit price or line total, or the order's total (no line). */
export interface CarriedBrandPrice {
  readonly orderLineId: string | null
  readonly unitPrice: string | null
  readonly netAmount: number | null
  /** The request lines it comes from (the audit names them). */
  readonly requestLineIds: readonly string[]
}

/** The customer's prices of an accepted request as rows of the order made from it, by the accept's line map (see above). */
export function brandPricesOfAccept(input: {
  readonly currency: string
  readonly prices: readonly { readonly requestLineId: string; readonly brandUnitPrice: string | null }[]
  readonly map: readonly { readonly requestLineId: string; readonly into: readonly { readonly lineId: string; readonly pieces: number }[] }[]
}): CarriedBrandPrice[] {
  const priceOf = new Map(input.prices.map((entry) => [entry.requestLineId, entry.brandUnitPrice]))
  const made = input.map.filter((entry) => entry.into.length > 0)
  const priced = made.filter((entry) => (priceOf.get(entry.requestLineId) ?? null) !== null)
  if (priced.length === 0) return []
  const amountOf = (entry: (typeof made)[number]): number =>
    brandAmountOf({ unitPrice: priceOf.get(entry.requestLineId)!, netAmount: null }, entry.into.reduce((total, line) => total + line.pieces, 0), input.currency) ?? 0
  const units: CarriedBrandPrice[] = priced.filter((entry) => entry.into.length === 1).map((entry) => ({ orderLineId: entry.into[0]!.lineId, unitPrice: priceOf.get(entry.requestLineId)!, netAmount: null, requestLineIds: [entry.requestLineId] }))
  const split = priced.filter((entry) => entry.into.length > 1)
  if (split.length === 0) return units
  if (priced.length === made.length) return [...units, { orderLineId: null, unitPrice: null, netAmount: made.reduce((total, entry) => total + amountOf(entry), 0), requestLineIds: made.map((entry) => entry.requestLineId) }]
  return [...units, ...split.map((entry) => ({ orderLineId: entry.into[0]!.lineId, unitPrice: null, netAmount: amountOf(entry), requestLineIds: [entry.requestLineId] }))]
}
// ---- end B-CP-076

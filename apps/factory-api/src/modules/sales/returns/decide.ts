import { actorOf } from '../../../core/context'
import { lockNumbers, oursOf, refusedOurs, type Ours } from './ours'
import { saidAlways, inWords, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { fromMinorUnits } from '@nexus/factory-domain/core/money'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { SALES_RETURNS_DECIDE } from '@nexus/factory-domain/sales/returns/permissions'
import {
  AGREED_ABOVE_VALUE_WORDS,
  agreedCutWords,
  agreedForReceived,
  decisionProblems,
  defaultCredit,
  DECIDING_STATUSES,
  effectWithAmount,
  effectWords,
  followUpOf,
  OUTCOMES_BY_DISPOSITION,
  outcomeWords,
  RETURN_DISPOSITIONS,
  STOCK_OUTCOMES,
  suggestionFor,
  treatedAsProtective,
  type GoodsOutcome,
  type ReturnCause,
  type ReturnDisposition,
  type ReturnStatus,
  type Words,
} from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { postMoves, type MoveDraft } from '../../inventory/ledger/post-moves'
import { areasOf } from '../../inventory/locations-depth/areas'
import { defaultPlaceOf, finishedItemFor, finishedPlaces, readSkus, skuKey, standardCostFor, type SkuRow } from '../../inventory/finished/post'
import { decisionFees } from '../returns-depth/fees'
import { exchangeProblemsFor } from '../returns-outcomes/exchange'
import { officeReturn } from './access'
import { creditedBefore, sourceOf } from './before'
import { goodsPlaces, isShelf, lastSecondPlace, type GoodsPlace } from './goods-places'
import { openSafetyEntries, type SafetyEntry } from './register'
import { lockReturn, recordOf, touchReturn } from './rma'
import { currencyOf, gradedOf, LINE_COLUMNS, lineKeyOf, lineValue, moveKeyPrefix, readLines, soldFactsOf, type LineRow, type Reader, type ReturnView, type RmaRow, type SoldFacts } from './store'
// B-W2b-289 (SCM-179): the site's default quality place for finished garments when none is named.
import { defaultPlaceFor } from '../../inventory/locations-depth/defaults'
// B-W2b-360 (SAL-353): REMAKE of a made-to-measure unit (W2a refused it: "comes later").
import { REMAKE_DEFAULT_OUTCOME, remakeDecisionFor } from '../fittings/remake'
// B-W2b-368 (XF1:03): the preview offers REMAKE for a made-to-measure unit's line.
import { remakeChoicesOf, type RemakeChoice } from './outcomes/remake'
// B-CP-026: a return's credit is decided by a price holder only.
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { blindPriceHeld } from '@nexus/factory-domain/sales/blind-price'
import { mayOn } from './access'
// s4 (N28, D6; review #15): Decide starts a CREDIT_ONLY line from the amount both sides agreed (cut to the pieces that came).
import { askedPiecesOf, checkOfLines, proposalsOf } from './amounts-store'
import { companyDay } from '../../../core/zones'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The decision (B-W2a-43; SAL-341 "Disposition decides the outcome"; design rma.inspection "Each line inspected and
 * given a disposition that sets money, stock and work in one step", "Decide per line or select several and decide
 * once", "Effect in words"). Office only (sales.returns.decide over the RMA's company, site and customer); a credit
 * value only with the price grain (the contract refuses one sent without it).
 *
 *   preview  POST /sales/returns/:id/decisions/preview   per line: the outcome it would take, the credit it starts from,
 *                                                       what it is worth, the effect in words, every disposition with
 *                                                       its outcomes (each held with its reason), the problems
 *   decide   POST /sales/returns/:id/decisions           ONE command: the RMA row locked at the version read (RECEIVED or
 *                                                       INSPECTED), every named line received, graded and not decided;
 *                                                       its stock: an outcome that puts the goods into stock (RESTOCK into
 *                                                       finished goods, SECOND_QUALITY into the place named, QUARANTINE
 *                                                       into a quarantine place) posts ONE CUSTOMER_RETURN move (B-W2b-16;
 *                                                       an ADJUSTMENT before W2b) naming the line into that place of
 *                                                       the SKU's FINISHED item (made now when the SKU has none, as a
 *                                                       production receipt does) through postMoves, keyed
 *                                                       `return-line:<line>:1`, valued as a production receipt is (the
 *                                                       item's FROZEN standard cost of the company in force today,
 *                                                       inventory/finished/post.ts standardCostFor; second quality and
 *                                                       quarantine at the same standard: one FINISHED item per SKU; no
 *                                                       standard yet: unvalued until finance freezes one, whose freeze
 *                                                       values it); REPAIR, SCRAP and BACK_TO_CUSTOMER move
 *                                                       nothing (the goods never entered stock); the line's decision,
 *                                                       outcome and credit; the RMA → INSPECTED once every received line is
 *                                                       decided; a safety return's PPE register entry; events
 *                                                       return.decided, return.credit_due (lines with a credit: the credit
 *                                                       note is B-W2a-61's), return.status_changed.
 * A decided line is final here (a later correction is a stock move by the warehouse and a note on the thread).
 */

export interface DecisionLine {
  readonly lineId: string
  readonly disposition: ReturnDisposition
  readonly goodsOutcome?: GoodsOutcome | null | undefined
  /** Minor units (the price grain); left out: the disposition's default. */
  readonly creditAmount?: number | null | undefined
  /** Where stock goes: a finished-goods place (RESTOCK), a place of the site (SECOND_QUALITY), a quarantine place. */
  readonly toLocationId?: string | null | undefined
  /** B-W2b-346 (SAL-351): SIZE_EXCHANGE: the size the customer gets instead. */
  readonly exchangeSize?: string | null | undefined
  /** "It is ours": which garment, by what stands on its label (./ours.ts). */
  readonly garment?: string | null | undefined
  /** "It is ours", without a number: does the stock count it already? */
  readonly counted?: boolean | null | undefined
  /** Why goods with a named fault go back into stock all the same (kept on the line, on its stock move and in the history). */
  readonly outcomeReason?: string | null | undefined
}

export interface DecisionsBody {
  readonly version: number
  readonly lines: readonly DecisionLine[]
  /** B-W2a-F8: the reason goods put back into stock inside a SOFT-locked month are posted anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

interface PlannedDecision {
  readonly index: number
  readonly line: LineRow
  readonly sold: SoldFacts | undefined
  readonly disposition: ReturnDisposition
  readonly goodsOutcome: GoodsOutcome
  readonly creditAmount: number
  readonly value: number | null
  readonly place: { readonly id: string; readonly code: string } | null
  readonly sku: SkuRow | null
  /** The garment of ours a free row turned out to be. */
  readonly ours: Ours | null
  readonly problems: Issue[]
  /** B-W2b-341 (SAL-343): the fee withheld from the credit (creditAmount is after it) and its rule; null: none. */
  readonly feeRuleId: string | null
  readonly feeAmount: number | null
  /** B-W2b-346 (SAL-351): the size a SIZE_EXCHANGE gives instead; null for every other disposition. */
  readonly exchangeSize: string | null
  /** Why it goes back into stock although a fault was named; null: not asked. */
  readonly outcomeReason: string | null
  /** s4 (N28): the amount both sides agreed, for the pieces that came back (review #15); null: none agreed. */
  readonly agreed: number | null
  /** s4: the words of the agreed amount (cut in proportion; above the value): the preview's, money (the price grain). */
  readonly agreedWords: readonly Words[]
}

/** s4 (N29): a free row is credited only once the office linked it to a delivered line. */
const FREE_ROW_CREDIT_WORDS = saidAlways('Link this free row to a delivered line first: a free row is credited only once it names what was sold.', 'Prima collega questa riga libera a una riga consegnata: si accredita solo quando si sa che cosa è stato venduto.')

const factsOf = (line: LineRow, sold: SoldFacts | undefined) => gradedOf(line, treatedAsProtective(line, sold?.style), sold)

/** What a free row may be decided to while it names no product: nothing that goes into the stock (it has no style, colour and size). */
const FREE_ROW_STOCK_WORDS = saidAlways('Say which garment it is first: a free row names no style, colour and size, so it cannot go into stock.', 'Prima di’ che capo è: una riga libera non dice prodotto, colore e taglia, quindi non può andare a magazzino.')
const allowedFor = (disposition: ReturnDisposition, line: LineRow): readonly GoodsOutcome[] => {
  const all = OUTCOMES_BY_DISPOSITION[disposition]
  const rest = line.kind === 'FREE' && disposition !== 'OURS' ? all.filter((outcome) => !STOCK_OUTCOMES.includes(outcome)) : all
  return rest.length > 0 ? rest : all
}

/** The outcome a disposition takes when none is named: the suggested one when it fits, else its first. */
function outcomeFor(disposition: ReturnDisposition, line: LineRow, sold: SoldFacts | undefined): GoodsOutcome {
  const allowed = allowedFor(disposition, line)
  // Nobody sold it to them and nobody knows where it was: it waits for a look, unless somebody says otherwise.
  if (disposition === 'OURS') return 'QUARANTINE'
  const graded = factsOf(line, sold)
  const suggested = graded ? suggestionFor(line.kind, graded) : null
  return suggested && allowed.includes(suggested) ? suggested : (allowed[0] ?? 'QUARANTINE')
}

async function placeFor(db: Reader, siteId: string, outcome: GoodsOutcome, toLocationId: string | null | undefined, at: string): Promise<{ place: { id: string; code: string } | null; problems: Issue[] }> {
  if (!STOCK_OUTCOMES.includes(outcome)) {
    return { place: null, problems: toLocationId ? [{ path: `${at}/toLocationId`, ...inWords(`The goods ${outcomeWords(outcome)}: they go into no place of the stock.`, 'Con questa decisione la merce non va in nessun posto del magazzino.') }] : [] }
  }
  if (outcome === 'RESTOCK') {
    const places = await finishedPlaces(db, siteId)
    const place = toLocationId ? places.find((entry) => entry.id === toLocationId && entry.status === 'ACTIVE') : defaultPlaceOf(places)
    if (!place) return { place: null, problems: [{ path: `${at}/toLocationId`, ...inWords(places.length === 0 ? 'The site has no finished-goods place: add one in the warehouse, or decide another outcome.' : 'Pick a finished-goods place of the site.', places.length === 0 ? 'Lo stabilimento non ha un posto per i prodotti finiti: aggiungilo in magazzino, o decidi diversamente.' : 'Scegli un posto per i prodotti finiti dello stabilimento.') }] }
    return { place: { id: place.id, code: place.code }, problems: [] }
  }
  if (outcome === 'QUARANTINE') {
    const places = await db.location.findMany({ where: { siteId, kind: 'QUARANTINE', status: 'ACTIVE' }, select: { id: true, code: true } })
    const preset = toLocationId ? null : await defaultPlaceFor(db, { siteId, purpose: 'QUALITY', itemKinds: ['FINISHED'] })
    const place = toLocationId ? places.find((entry) => entry.id === toLocationId) : (places.find((entry) => entry.id === preset?.id) ?? (places.length === 1 ? places[0] : undefined))
    if (!place) return { place: null, problems: [{ path: `${at}/toLocationId`, ...inWords(places.length === 0 ? 'The site has no quarantine place: add one in the warehouse, or decide another outcome.' : 'Pick a quarantine place of the site.', places.length === 0 ? 'Lo stabilimento non ha un posto di quarantena: aggiungilo in magazzino, o decidi diversamente.' : 'Scegli un posto di quarantena dello stabilimento.') }] }
    return { place, problems: [] }
  }
  // Second quality: the place named, else where it went the last time.
  const named = toLocationId ?? (await lastSecondPlace(db, siteId))
  const place = named && isUuid(named) ? await db.location.findUnique({ where: { id: named }, select: { id: true, code: true, siteId: true, status: true, kind: true } }) : null
  if (place && (await finishedPlaces(db, siteId)).some((entry) => entry.id === place.id)) return { place: null, problems: [{ path: `${at}/toLocationId`, ...inWords(`${place.code} holds the good garments: second quality goes to another place, only the place tells them apart.`, `${place.code} tiene i capi buoni: la seconda scelta va in un altro posto, perché solo il posto li distingue.`) }] }
  if (!place || place.siteId !== siteId || place.status !== 'ACTIVE' || !isShelf(place.kind) || (await areasOf(db, [place.id])).get(place.id)?.hold) return { place: null, problems: [{ path: `${at}/toLocationId`, ...inWords('Name the second-quality place of the site the goods go to.', 'Indica il posto della seconda scelta dove va la merce.') }] }
  return { place: { id: place.id, code: place.code }, problems: [] }
}

async function planDecisions(db: Reader, actor: Actor, rma: Pick<RmaRow, 'id' | 'siteId' | 'companyId' | 'partyId' | 'policyId'>, body: Pick<DecisionsBody, 'lines'>): Promise<PlannedDecision[]> {
  const lines = await readLines(db, rma.id)
  const byId = new Map(lines.map((line) => [line.id, line]))
  const sold = await soldFactsOf(db, lines)
  // s4 (N28): the agreed amount of each line (for all the pieces it was asked for: its own and those split from it).
  const agreedOf = checkOfLines(lines.map((line) => ({ id: line.id, value: null })), await proposalsOf(db, [rma.id]))
  const askedOf = askedPiecesOf(lines)
  const before = await creditedBefore(db, lines)
  const here = new Map<string, number>()
  const planned: PlannedDecision[] = []
  const seen = new Set<string>()
  const numbers = new Set<string>()
  for (const [index, entry] of body.lines.entries()) {
    const at = `body/lines/${index}`
    const line = byId.get(entry.lineId)
    if (!line) throw new ValidationError('Not a line of this return.', [{ path: `${at}/lineId`, ...inWords('Not a line of this return.', 'Questa riga non è di questo reso.') }])
    const facts = sold.get(lineKeyOf(line))
    const problems: Issue[] = []
    if (seen.has(line.id)) problems.push({ path: `${at}/lineId`, ...inWords(`Line ${line.seq} is named twice.`, `La riga ${line.seq} è indicata due volte.`) })
    seen.add(line.id)
    if (line.disposition !== null) problems.push({ path: `${at}/lineId`, ...inWords(`Line ${line.seq} is decided already (${line.disposition}).`, `La riga ${line.seq} è già decisa.`) })
    const disposition = entry.disposition
    // B-W2b-360 (SAL-353): a remade unit's goods are scrapped unless the decision holds them in quarantine.
    const goodsOutcome = entry.goodsOutcome ?? (disposition === 'REMAKE' ? REMAKE_DEFAULT_OUTCOME : outcomeFor(disposition, line, facts))
    // What is left of the sold line up to these pieces: credited before, or by a line above in this decision.
    const source = sourceOf(line)
    const value = lineValue(facts, line.receivedQuantity, (before.get(line.id) ?? 0) + (source ? (here.get(source) ?? 0) : 0))
    let ours: Ours | null = null
    if (disposition === 'OURS') {
      const label = entry.garment?.trim() ?? ''
      ours = line.kind !== 'FREE' ? refusedOurs('SOLD_ROW') : await oursOf(db, actor, { rma, label, pieces: line.receivedQuantity, counted: entry.counted ?? null })
      // The same number on two rows of one decision.
      const number = ours.garment?.number ?? null
      if (number && numbers.has(number) && ours.answer.refusal === null) ours = { ...ours, ...refusedOurs('TAKEN', number), garment: ours.garment }
      if (number) numbers.add(number)
    }
    const named = ours?.garment ?? null
    const graded = named ? gradedOf(line, named.style.ppe, facts) : factsOf(line, facts)
    const decision = { disposition, goodsOutcome, ...(entry.creditAmount !== undefined && entry.creditAmount !== null ? { creditAmount: entry.creditAmount } : {}), outcomeReason: entry.outcomeReason }
    // s4 (N28; review #15): the agreed amount cut to the pieces that came back (agreed × received ÷ asked, rounded down).
    const agreedAll = agreedOf.get(line.id)?.agreedAmount ?? null
    const asked = askedOf.get(line.id) ?? line.quantity
    const agreed = agreedAll === null ? null : agreedForReceived(agreedAll, line.receivedQuantity, asked)
    const agreedWords: Words[] = []
    if (agreed !== null) {
      const cut = agreedCutWords(line.receivedQuantity, asked)
      if (cut) agreedWords.push(cut)
      if (value !== null && agreed > value) agreedWords.push(AGREED_ABOVE_VALUE_WORDS)
    }
    // B-W2b-360 (SAL-353): REMAKE is taken for a made-to-measure unit whose template's made-to-measure rules are on, its goods
    // scrapped or held in quarantine (fittings/remake.ts); W2a's other checks run as for a Replace.
    const remake = disposition === 'REMAKE' && line.receivedQuantity > 0 && line.grade ? await remakeDecisionFor(db, line, goodsOutcome, at) : null
    if (remake) problems.push(...remake.problems)
    // s4 (N29): a free row (nothing sold named yet) takes no credit until it is linked to a delivered line: said in words.
    const free = line.kind === 'FREE'
    if (ours?.answer.refusal) problems.push({ path: `${at}/${ours.answer.refusal === 'SOLD_ROW' ? 'disposition' : 'garment'}/${ours.answer.refusal}`, message: ours.words! })
    if (free && (disposition === 'CREDIT_ONLY' || (entry.creditAmount ?? 0) > 0)) problems.push({ path: `${at}/creditAmount`, message: FREE_ROW_CREDIT_WORDS })
    for (const problem of decisionProblems(remake ? { ...decision, disposition: 'REPLACE' } : decision, { received: line.receivedQuantity, value, agreed, ...(graded ?? {}) })) if (!free || problem.path !== 'creditAmount') problems.push({ path: `${at}/${problem.path}`, message: problem.message })
    const creditAmount = entry.creditAmount ?? defaultCredit(disposition, value, agreed)
    if (source && creditAmount > 0) here.set(source, (here.get(source) ?? 0) + line.receivedQuantity)
    const { place, problems: placeProblems } = await placeFor(db, rma.siteId, goodsOutcome, entry.toLocationId, at)
    problems.push(...placeProblems)
    let sku: SkuRow | null = null
    if (STOCK_OUTCOMES.includes(goodsOutcome)) {
      const orderLine = facts?.orderLine ?? null
      if (disposition === 'OURS') sku = named?.sku ?? null
      else if (line.kind === 'FREE') problems.push({ path: `${at}/goodsOutcome`, message: FREE_ROW_STOCK_WORDS })
      else if (!orderLine || !line.size) problems.push({ path: `${at}/goodsOutcome`, ...inWords(`Line ${line.seq} names no style, colour and size, so it cannot go into stock: repair, scrap or send it back.`, `La riga ${line.seq} non dice prodotto, colore e taglia, quindi non può andare in magazzino: riparala, scartala o rimandala.`) })
      else {
        sku = (await readSkus(db, orderLine.styleId, [{ colourwayId: orderLine.colourwayId, size: line.size }])).get(skuKey(orderLine.colourwayId, line.size)) ?? null
        if (!sku) problems.push({ path: `${at}/goodsOutcome`, ...inWords(`${facts?.style?.code ?? 'The style'} ${facts?.colourway?.code ?? ''} size ${sizeShown(line.size)} has no SKU: generate the style's SKU matrix first.`, `${facts?.style?.code ?? 'Il prodotto'} ${facts?.colourway?.code ?? ''} taglia ${sizeShown(line.size)} non ha ancora il suo SKU: fallo prima sulla scheda del prodotto.`) })
      }
    }
    // B-W2b-346 (SAL-351): a size exchange names another size of the style; no other disposition names one.
    const exchange = await exchangeProblemsFor(db, line, facts, disposition, entry.exchangeSize, at)
    problems.push(...exchange.problems)
    planned.push({ index, line, sold: facts, disposition, goodsOutcome, creditAmount, value, place, sku, ours, problems, feeRuleId: null, feeAmount: null, exchangeSize: exchange.size, outcomeReason: goodsOutcome === 'RESTOCK' ? (entry.outcomeReason?.trim() || null) : null, agreed, agreedWords })
  }
  // B-W2b-341 (SAL-343): on a return checked against a policy, the fee rules withhold their fee from each credit.
  const fees = await decisionFees(db, rma, planned.map((entry) => ({ lineId: entry.line.id, reasonCode: entry.line.reasonCode, cause: entry.line.cause as ReturnCause | null, credit: entry.creditAmount, currency: currencyOf(entry.sold) })))
  return planned.map((entry) => {
    const fee = fees.get(entry.line.id)
    return fee ? { ...entry, creditAmount: fee.creditAfter, feeRuleId: fee.ruleId, feeAmount: fee.amount } : entry
  })
}

const amountText = (amount: number | null, currency: string | null): string | null => (amount !== null && currency ? `${fromMinorUnits(amount, currency).toFixed(2)} ${currency}` : null)

/** Every disposition with its outcomes for a line, each held with its reason; B-W2b-368: REMAKE only for a made-to-measure unit's line. */
function optionsOf(line: LineRow, sold: SoldFacts | undefined, value: number | null, remake: RemakeChoice | undefined, agreed: number | null) {
  const graded = factsOf(line, sold)
  return RETURN_DISPOSITIONS.filter((disposition) => (disposition !== 'REMAKE' || remake !== undefined) && (disposition !== 'OURS' || line.kind === 'FREE')).map((disposition) => ({
    disposition,
    outcomes: OUTCOMES_BY_DISPOSITION[disposition].map((outcome) => {
      const held = decisionProblems({ disposition, goodsOutcome: outcome }, { received: line.receivedQuantity, value, ...(graded ?? {}) }).find((problem) => problem.path === 'goodsOutcome')
      const free = line.kind === 'FREE' && disposition !== 'OURS' && STOCK_OUTCOMES.includes(outcome) ? FREE_ROW_STOCK_WORDS : null
      return { outcome, held: free ?? (disposition === 'REMAKE' ? (remake?.refusal ?? null) : null) ?? held?.message ?? null }
    }),
    defaultCredit: asMoney('price', defaultCredit(disposition, value, agreed)),
  }))
}

/** POST /sales/returns/:returnId/decisions/preview: what each decision would do. Writes nothing. */
export async function previewDecisions(caller: CommandCaller, returnId: string, body: Pick<DecisionsBody, 'lines'>) {
  const { context, rma } = await officeReturn(caller, returnId, SALES_RETURNS_DECIDE)
  return caller.withClient(async (client) => {
    const planned = await planDecisions(client, actorOf(context), rma, body)
    const places = new Map<GoodsOutcome, GoodsPlace[]>()
    for (const { goodsOutcome } of planned) if (!places.has(goodsOutcome)) places.set(goodsOutcome, await goodsPlaces(client, rma.siteId, goodsOutcome))
    const remakes = await remakeChoicesOf(client, planned.map((entry) => entry.line)) // B-W2b-368
    return {
      ok: planned.every((entry) => entry.problems.length === 0) && DECIDING_STATUSES.includes(rma.status as ReturnStatus),
      problems: [...(DECIDING_STATUSES.includes(rma.status as ReturnStatus) ? [] : [{ path: 'status', ...inWords(`Return ${rma.number} is ${rma.status.toLowerCase()}: lines are decided once goods arrived, before it closes.`, `Il reso ${rma.number} non è in uno stato in cui si decide: le righe si decidono dopo l’arrivo della merce e prima della chiusura.`) }]), ...planned.flatMap((entry) => entry.problems)],
      lines: planned.map((entry) => {
        const currency = currencyOf(entry.sold)
        const decision = { disposition: entry.disposition, goodsOutcome: entry.goodsOutcome, creditAmount: entry.creditAmount }
        return {
          lineId: entry.line.id,
          seq: entry.line.seq,
          disposition: entry.disposition,
          goodsOutcome: entry.goodsOutcome,
          creditAmount: asMoney('price', entry.creditAmount),
          receivedValue: asMoney('price', entry.value),
          // s4 (N28): the amount both sides agreed for what came back (cut in proportion, review #15), whether it is above the
          // value (the credit then starts from the value: the law's cap), and why in words — all the price grain.
          agreedAmount: asMoney('price', entry.agreed),
          agreedAboveValue: asMoney('price', entry.agreed !== null && entry.value !== null && entry.agreed > entry.value),
          agreedWords: asMoney('price', [...entry.agreedWords]),
          currency,
          place: entry.place,
          garment: entry.ours?.garment ? { code: entry.ours.garment.style.code, name: entry.ours.garment.style.name, colour: entry.ours.garment.colourway.name, size: entry.ours.garment.size, number: entry.ours.garment.number } : null,
          ours: entry.ours ? { way: entry.ours.answer.way, refusal: entry.ours.answer.refusal, asksCounted: entry.ours.answer.asks === true, from: entry.ours.answer.way === 'SHELF' ? (entry.ours.garment!.shelves[0]?.code ?? null) : null, ...entry.ours.names } : null,
          followUp: followUpOf(entry.disposition, entry.creditAmount),
          effect: effectWords(decision, entry.place?.code ?? null),
          effectWithAmount: asMoney('price', effectWithAmount(decision, entry.place?.code ?? null, amountText(entry.creditAmount, currency))),
          options: optionsOf(entry.line, entry.sold, entry.value, remakes.get(entry.line.id), entry.agreed),
          problems: entry.problems,
          // The places of the site these goods may go to (none: the site has no such place yet).
          places: places.get(entry.goodsOutcome) ?? [],
        }
      }),
    }
  })
}

/** POST /sales/returns/:returnId/decisions */
export async function decideReturn(caller: CommandCaller, returnId: string, body: DecisionsBody, idempotencyKey?: string): Promise<{ return: ReturnView; moves: { lineId: string; moveId: string; locationId: string | null }[]; registerEntries: SafetyEntry[] }> {
  const { context, rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_DECIDE)
  if (body.lines.length === 0) throw new ValidationError('Decide at least one line.', [{ path: 'body/lines', ...inWords('Decide at least one line.', 'Decidi almeno una riga.') }])
  const { result } = await command(caller, { name: 'returns.decide', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const rma = await lockReturn(tools, seen.id, body.version, DECIDING_STATUSES, 'lines are decided')
    // A garment's number stands still first: two people cannot take the same one back, nor somebody pack it meanwhile.
    await lockNumbers(tx, context.tenantId, body.lines.flatMap((entry) => (entry.disposition === 'OURS' && entry.garment ? [entry.garment] : [])))
    const planned = await planDecisions(tx, actorOf(context), rma, body)
    const problems = planned.flatMap((entry) => entry.problems)
    if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'Some lines cannot be decided like this.', problems, problems.length === 1 ? undefined : 'Alcune righe non si possono decidere così.')
    // ── B-CP-026 (Owner answer A, the money wall): a credit is an amount (the line's value less any fee) the person without the
    // price grain cannot see: a credit-only decision, or any line whose credit is more than nothing, is held in words (nothing is
    // decided, moved or credited); a price holder decides it. A repair, a replacement, a scrap without credit go as before.
    const creditLine = planned.find((entry) => entry.disposition === 'CREDIT_ONLY' || entry.creditAmount > 0)
    if (creditLine && !mayOn(context, grainPermission('price') as Permission, rma)) throw blindPriceHeld(`body/lines/${creditLine.index}/disposition`)
    // ── end B-CP-026 ──

    // The stock first: one CUSTOMER_RETURN into its place per line whose goods go into stock (the SKU's FINISHED item), valued
    // at its frozen standard as a production receipt is (a month with a restocked return can then be closed for good).
    const day = await companyDay(tx, rma.companyId, now)
    const drafts: MoveDraft[] = []
    const draftLine: PlannedDecision[] = []
    for (const entry of planned) {
      if (!entry.sku || !entry.place) continue
      const ours = entry.ours?.garment ?? null
      const styleId = ours?.style.id ?? entry.sold!.orderLine!.styleId
      const style = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { name: true, companyId: true, garmentTracking: true } })
      const itemId = await finishedItemFor(tools as CommandTools, entry.sku, { styleName: style.name, colourwayName: (ours?.colourway ?? entry.sold!.colourway)?.name ?? entry.sku.sku, garmentTracking: style.garmentTracking, companyId: style.companyId })
      const cost = await standardCostFor(tx, rma.companyId, itemId, day)
      if (entry.ours?.answer.way === 'SHELF') {
        // The stock counts it: no new piece, it moves off its shelf (over several shelves when one has not enough).
        let left = entry.line.receivedQuantity
        let nth = 0
        for (const shelf of ours!.shelves) {
          const quantity = Math.min(left, shelf.pieces)
          if (quantity === 0) break
          left -= quantity
          drafts.push({
            siteId: rma.siteId,
            reason: 'TRANSFER',
            ...(ours!.number ? { garmentSerial: ours!.number } : {}),
            itemId,
            itemColourId: null,
            lotId: null,
            hideId: null,
            fromLocationId: shelf.id,
            toLocationId: entry.place.id,
            quantity: String(quantity),
            uom: 'PCS',
            reference: rma.number,
            note: `Customer return ${rma.number} line ${entry.line.seq}: it is ours${ours!.number ? ` (${ours!.number})` : ''}, and the stock counted it at ${shelf.code}. Quality looks at it.`,
            idempotencyKey: `${moveKeyPrefix(entry.line.id)}${(nth += 1)}`,
          })
          draftLine.push(entry)
        }
        continue
      }
      drafts.push({
        siteId: rma.siteId,
        // B-W2b-16: a customer return of its own (StockMoveReason CUSTOMER_RETURN, B-W2b-01), naming the return line.
        reason: 'CUSTOMER_RETURN',
        returnLineId: entry.line.id,
        returnPartyId: entry.line.partyId,
        // Nobody reported this garment finished: it counts as one that its work order brought into stock.
        ...(entry.ours?.answer.forWorkOrder && ours?.workOrderId ? { workOrderId: ours.workOrderId } : {}),
        ...(ours?.number ? { garmentSerial: ours.number } : {}),
        itemId,
        itemColourId: null,
        lotId: null,
        hideId: null,
        toLocationId: entry.place.id,
        quantity: String(entry.line.receivedQuantity),
        uom: 'PCS',
        reference: rma.number,
        note: `Customer return ${rma.number} line ${entry.line.seq}: the goods ${outcomeWords(entry.goodsOutcome)} (${entry.disposition}).${entry.outcomeReason ? ` Why: ${entry.outcomeReason}` : ''}`,
        idempotencyKey: `${moveKeyPrefix(entry.line.id)}1`,
        ...(cost ? { cost } : {}),
      })
      draftLine.push(entry)
    }
    const posted =
      drafts.length > 0
        ? await postMoves(tools, drafts, {
            issuePath: (index) => `body/lines/${draftLine[index]!.index}`,
            periodLockOverride: body.periodLockOverride,
          })
        : []
    const moves = posted.map((move, index) => ({ lineId: draftLine[index]!.line.id, moveId: move.id, locationId: move.toLocationId }))

    const actorId = context.actorId
    for (const entry of planned) {
      await tx.returnLine.update({
        where: { id: entry.line.id },
        data: { disposition: entry.disposition, goodsOutcome: entry.goodsOutcome, decidedAt: now, decidedById: actorId, creditAmount: entry.creditAmount, ...(entry.outcomeReason ? { outcomeReason: entry.outcomeReason } : {}), ...(entry.ours?.garment?.number ? { garmentSerial: entry.ours.garment.number, garmentBatch: entry.ours.garment.batch } : {}), ...(entry.feeRuleId ? { feeRuleId: entry.feeRuleId, feeAmount: entry.feeAmount } : {}), ...(entry.exchangeSize ? { exchangeSize: entry.exchangeSize } : {}), updatedAt: now, version: { increment: 1 } },
        select: { id: true },
      })
      tools.audit({
        action: 'returns.decideLine',
        recordType: 'ReturnLine',
        recordId: entry.line.id,
        companyId: rma.companyId,
        siteId: rma.siteId,
        before: { disposition: null },
        after: { disposition: entry.disposition, goodsOutcome: entry.goodsOutcome, ...(entry.ours?.garment ? { garment: { styleId: entry.ours.garment.style.id, colourwayId: entry.ours.garment.colourway.id, size: entry.ours.garment.size, sku: entry.ours.garment.sku?.sku ?? null, number: entry.ours.garment.number, way: entry.ours.answer.way } } : {}), creditAmount: markMoney('price', entry.creditAmount), ...(entry.feeRuleId ? { feeRuleId: entry.feeRuleId, feeAmount: markMoney('price', entry.feeAmount) } : {}), ...(entry.exchangeSize ? { exchangeSize: entry.exchangeSize } : {}), ...(entry.outcomeReason ? { outcomeReason: entry.outcomeReason } : {}), placeId: entry.place?.id ?? null, moveIds: moves.filter((move) => move.lineId === entry.line.id).map((move) => move.moveId) },
      })
    }
    const after = await tx.returnLine.findMany({ where: { returnId: rma.id }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } })
    const everyDecided = after.filter((line) => line.receivedQuantity > 0).every((line) => line.disposition !== null)
    const inspected = everyDecided && rma.status === 'RECEIVED'
    await touchReturn(tools, rma, inspected ? { status: 'INSPECTED', inspectedAt: now } : {})
    if (inspected) {
      tools.audit({ action: 'returns.statusChanged', recordType: 'ReturnAuthorisation', recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, before: { status: rma.status }, after: { status: 'INSPECTED', inspectedAt: toUtcIso(now) } })
      tools.emit({ type: 'return.status_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, from: rma.status as ReturnStatus, to: 'INSPECTED', partyId: rma.partyId /* B-SA-004b */ } })
    }
    const lineIds = planned.map((entry) => entry.line.id)
    tools.emit({ type: 'return.decided', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, lineIds, inspected, moveIds: moves.map((move) => move.moveId), partyId: rma.partyId /* B-SA-004b */ } })
    const credited = planned.filter((entry) => entry.creditAmount > 0).map((entry) => entry.line.id)
    if (credited.length > 0) tools.emit({ type: 'return.credit_due', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, partyId: rma.partyId, lineIds: credited } })
    const registerEntries = await openSafetyEntries(tools, rma, after.filter((line) => lineIds.includes(line.id)))
    return { moves, registerEntries }
  })
  return { return: await recordOf(caller, seen.id), moves: result.moves, registerEntries: result.registerEntries }
}

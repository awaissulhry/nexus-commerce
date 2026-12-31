import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, EVERY_PARTY_WORDS, reachesEveryParty, type Permission } from '@nexus/factory-domain/core/permissions'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { PAYMENTS_BANK_MATCH } from '@nexus/factory-domain/payments/bank/permissions'
import { differenceOf, planLine, type LineItem } from '@nexus/factory-domain/payments/matching/accept'
import { chosenReasons, MAX_MATCH_ITEMS, type ItemKind } from '@nexus/factory-domain/payments/matching/match'
import { normaliseBankReference, bankReferenceProblem } from '@nexus/factory-domain/payments/payments'
import { PAYMENTS_RECORD, PAYMENTS_VIEW, PAYMENTS_VOID } from '@nexus/factory-domain/payments/permissions'
import { PAYMENTS_WRITE_OFF } from '@nexus/factory-domain/payments/write-offs/permissions'
import { noteOf, WRITE_OFF_REFUSAL_WORDS, type WriteOffReason } from '@nexus/factory-domain/payments/write-offs/write-offs'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { answeredBefore, command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, SYSTEM_ACTOR_ID, type OfficeContext } from '../../../core/context'
import { honourPeriodLocks, periodLockPreview } from '../../accounting/period-guard'
import { ordersOfInvoices, ordersOfRequests, settleOrders } from '../../invoicing/from-shipment/settlement'
import { reopenDepositInCommand } from '../../sales/deposits/deposits'
import { askPaidAheadInCommand, lockTakenBack, unaskPaidAheadInCommand } from '../../sales/orders/paid-ahead'
import { followDepositInCommand } from '../../sales/orders/schedule'
import { LINE_COLUMNS, MATCH_COLUMNS, type LineRow, type MatchRow } from '../bank/store'
import { lockAll, lockMoney } from '../locks'
import { allocateInCommand, insertPayment, isUniqueViolation, type Allocated } from '../payments'
import { officeContextOf, readPayment, type Reader } from '../store'
import { depositUndoVerdict, reopenEmptyDeposits } from '../undo'
import type { LineLeft } from '@nexus/factory-domain/payables/to-pay/rules'
import { invoicesOfMatch } from '../../payables/to-pay/bank-says'
import { askOtherAmount, lineLeftOut, lockSupplierInvoices, payWithLines, takeMatch, unpayWithLines, type PaidWithLine } from '../../payables/to-pay/paid-by-bank'
import { toleranceOf } from '../write-offs/sums'
import { reverseWriteOffInCommand, writeOffInCommand } from '../write-offs/write-offs'
import { openItemsOf, partiesOf } from './facts'
import { linesNaming, lockMatching, refreshSuggestions } from './suggest'
import { companyDay } from '../../../core/zones'

/**
 * Accepting what a bank line is (B-W2b-393; FIN-132, FIN-119; design finance.bank sec:match "Accept · choose another ·
 * split · leave unmatched", "Accept all High (ReviewChangesModal)"). A person accepts every match: nothing moves by a
 * suggestion alone.
 *
 *   POST /payments/bank/matches/:matchId/accept     accept a suggestion {version, writeOff?}
 *   POST /payments/bank/lines/:lineId/match         a person's own choice: the party and its items (with amounts: a
 *                                                   split), or a payment typed by hand, or (money out) a supplier
 *                                                   invoice; inserted already accepted, reason CHOSEN_BY_PERSON
 *   POST /payments/bank/matches/accept              accept up to 50 suggestions at once (the sure ones), all or none
 *   POST /payments/bank/matches/:matchId/reverse    take a wrong acceptance back {version, reason}
 *
 * Money in with items, in ONE command: the items' money locks (deposit requests, then invoices), what is open on them
 * read under them, the line placed on them oldest first (planLine), the Payment recorded (the line's amount, its bank
 * reference — or BANKLINE-<line id> when the bank gave none —, received on the value day, else the booking day) and
 * allocated (W1's allocateInCommand: a deposit request it covers becomes PAID, orders settle), the difference written off
 * when the person asks and it is within the tolerance, then the match accepted with that payment. A payment typed by hand
 * (the reconciliation of today's manual work) is accepted as it is; money out names the supplier invoice it paid (its
 * PAID stays payables' action). The line's other suggestions go, and the suggestions of other lines that named the same
 * items or payment are looked at again. Taking back an acceptance that recorded its payment takes back its write-offs and
 * allocations and voids the payment first, in the same command; a deposit request it had paid in full is asked for again, unless an
 * invoice of it stands (payments/undo depositUndoVerdict).
 *
 * Who: payments.bank.match over the company; money in also payments.record (and payments.writeOff to write off) over
 * the company and the party; money out payables.view; taking a recorded payment back payments.void.
 */

export interface WriteOffAsk {
  readonly reason: WriteOffReason
  readonly note?: string | null | undefined
}

export interface ItemAsk {
  readonly invoiceId?: string | undefined
  readonly depositRequestId?: string | undefined
  /** Minor units (a split); absent: what fits, oldest first. */
  readonly amount?: number | undefined
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string => (tools.context.audience === 'office' ? tools.context.actorId : SYSTEM_ACTOR_ID)
const day = (value: Date): string => value.toISOString().slice(0, 10)

/** 403 unless the caller may do `permission` over the company and party (the bank's own check came first). */
function mayOn(context: OfficeContext, permission: Permission, companyId: string, partyId: string): void {
  if (!can(actorOf(context), permission, { companyId, partyId })) throw new ForbiddenError()
}

/** The checks of the kind of match (money in with items, a payment, money out) for this caller. */
function assertMayAccept(context: OfficeContext, line: Pick<LineRow, 'companyId' | 'amount'>, match: { readonly partyId: string; readonly items: number; readonly paymentId: string | null; readonly supplierInvoiceId: string | null }, writeOff: WriteOffAsk | undefined): void {
  if (!can(actorOf(context), PAYMENTS_BANK_MATCH, { companyId: line.companyId })) throw new ForbiddenError()
  // gh-c WS-PA-1 (wall sweep 12-07): a bank line is the company's money before it is matched — every customer's — and every bank
  // read refuses a person limited to some (bank/store.ts bankAccess). Matching, accepting or taking back a match writes on that
  // line, so it asks the same: every party, else 403 in words that name none.
  if (!reachesEveryParty(actorOf(context), PAYMENTS_BANK_MATCH, { companyId: line.companyId })) throw new ForbiddenError(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it)
  if (line.amount > 0) {
    mayOn(context, PAYMENTS_VIEW, line.companyId, match.partyId)
    if (match.items > 0) mayOn(context, PAYMENTS_RECORD, line.companyId, match.partyId)
    if (writeOff) mayOn(context, PAYMENTS_WRITE_OFF, line.companyId, match.partyId)
  } else mayOn(context, PAYABLES_VIEW, line.companyId, match.partyId)
}

/** Why the money stays, with the code the page words (the same codes as POST /payments/:id/take-back). */
const takeBackRefusal = (code: string, words: { readonly en: string; readonly it: string }): DomainError => new DomainError('conflict', words.en, [{ path: `refusal/${code}`, message: words.en, words }], { en: words.en, it: words.it })
const writeOffRefused = (code: keyof typeof WRITE_OFF_REFUSAL_WORDS): DomainError => new DomainError('conflict', WRITE_OFF_REFUSAL_WORDS[code], [{ path: `writeOff/${code}`, message: WRITE_OFF_REFUSAL_WORDS[code] }])

/** The bank reference the recorded payment carries: the line's (one form), else one made of the line's id. */
function paymentReferenceOf(line: Pick<LineRow, 'id' | 'bankReference'>): string {
  const own = normaliseBankReference(line.bankReference)
  return own !== null && bankReferenceProblem(own) === null ? own : `BANKLINE-${line.id.toUpperCase()}`
}

/**
 * The same, never counted twice: refused while a payment that stands has it. One that was taken back (voided) keeps its own, for the history, so
 * the line accepted again gets the next number after it ("…/2").
 */
async function freeReferenceOf(tools: CommandTools, line: Pick<LineRow, 'id' | 'companyId' | 'bankReference'>): Promise<string> {
  const own = paymentReferenceOf(line)
  const found = await tools.tx.payment.findMany({ where: { companyId: line.companyId, OR: [{ externalRef: own }, { externalRef: { startsWith: `${own}/` } }] }, select: { id: true, status: true, externalRef: true, createdAt: true } })
  // "…/2" is this transfer again only when it was made by this line, or by one with the same words of the bank: a bank writes such words of its own too.
  const again = found.filter((row) => row.externalRef !== own && /^\/\d+$/.test(row.externalRef.slice(own.length)))
  const ours = again.length === 0 ? [] : await tools.tx.bankMatch.findMany({ where: { paymentId: { in: again.map((row) => row.id) }, OR: [{ bankLineId: line.id }, ...(line.bankReference ? [{ bankLine: { companyId: line.companyId, bankReference: line.bankReference } }] : [])] }, select: { paymentId: true } })
  const counted = found.find((row) => row.status !== 'VOIDED' && (row.externalRef === own || ours.some((match) => match.paymentId === row.id)))
  if (counted) throw new DomainError('conflict', `This bank reference was recorded on ${await companyDay(tools.tx, line.companyId, counted.createdAt)} as payment ${counted.id}: choose that payment for the line instead of recording it again.`, [{ path: 'line/RECORDED_ALREADY', ...inWords('Recorded already.', 'C’è già.') }], { en: `This bank reference was recorded on ${await companyDay(tools.tx, line.companyId, counted.createdAt)} as payment ${counted.id}: choose that payment for the line instead of recording it again.`, it: `Queste parole della banca ci sono già dal ${await companyDay(tools.tx, line.companyId, counted.createdAt)}, nel pagamento ${counted.id}: scegli quel pagamento per il movimento, senza scriverlo di nuovo.` })
  const taken = new Set(found.map((row) => row.externalRef))
  let next = own
  for (let turn = 2; taken.has(next); turn++) next = `${own}/${turn}`
  if (bankReferenceProblem(next) !== null) return `BANKLINE-${line.id.toUpperCase()}${next.slice(own.length)}`
  return next
}

/** The line, read in the command under its company's matching lock, with no live acceptance yet. */
async function openLine(tools: CommandTools, lineId: string): Promise<LineRow> {
  const line = await tools.tx.bankLine.findUnique({ where: { id: lineId }, select: LINE_COLUMNS })
  if (!line) throw new NotFoundError('Bank line not found.')
  await lockMatching(tools.tx, tools.context, line.companyId)
  const live = await tools.tx.bankMatch.findFirst({ where: { bankLineId: line.id, acceptedAt: { not: null }, reversedAt: null }, select: { id: true } })
  if (live) throw new ConflictError('This bank line is matched already: take that acceptance back first.', 'Questo movimento ha già il suo posto: prima toglilo da lì.')
  if (line.asides.length > 0) throw new ConflictError('This bank line is put away: take it back first.', 'Questo movimento è messo da parte: prima riprendilo.')
  return line
}

/**
 * Money in with items, inside the command: locks, what is open, the plan, the payment and its allocations, the write-off.
 * Answers the payment's id.
 */
async function recordForLine(tools: CommandTools, line: LineRow, partyId: string, asks: readonly { readonly kind: ItemKind; readonly id: string; readonly amount?: number | undefined }[], writeOff: WriteOffAsk | undefined, override: PeriodLockOverride | undefined, /** The payment's id, when the command named it already. */ id?: string): Promise<string> {
  const { tx } = tools
  if (line.currency !== 'EUR') throw new ConflictError(`Payments are recorded in euro (W1): this line is in ${line.currency}. Record it by hand once payments in other currencies come.`, `Per ora i pagamenti si scrivono in euro: questo movimento è in ${line.currency}.`)
  await lockAll(tx, tools.context, 'deposit', asks.filter((ask) => ask.kind === 'DEPOSIT_REQUEST').map((ask) => ask.id))
  await lockAll(tx, tools.context, 'invoice', asks.filter((ask) => ask.kind === 'INVOICE').map((ask) => ask.id))
  const open = await openItemsOf(tx, line.companyId, { invoiceIds: asks.filter((ask) => ask.kind === 'INVOICE').map((ask) => ask.id), depositRequestIds: asks.filter((ask) => ask.kind === 'DEPOSIT_REQUEST').map((ask) => ask.id) })
  const labels = await tx.invoice.findMany({ where: { id: { in: asks.filter((ask) => ask.kind === 'INVOICE').map((ask) => ask.id) } }, select: { id: true, number: true, buyerPartyId: true, currency: true } })
  const issues: Issue[] = []
  const items: LineItem[] = asks.map((ask, index) => {
    const found = open.find((item) => item.id === ask.id)
    if (found && (found.partyId !== partyId || found.currency !== line.currency)) issues.push({ path: `items/${index}`, ...inWords("Not an open item of this line's customer in its currency.", 'Questo non è aperto per il cliente del movimento, nella sua valuta.') })
    const label = ask.kind === 'INVOICE' ? `invoice ${labels.find((row) => row.id === ask.id)?.number ?? '(not issued)'}` : `deposit request${found?.number ? ` of order ${found.number}` : ''}`
    return { kind: ask.kind, id: ask.id, open: found && found.partyId === partyId ? found.open : 0, amount: ask.amount, label, path: `items/${index}` }
  })
  const plan = planLine(line.amount, items, line.currency)
  const all = [...issues, ...plan.issues]
  if (all.length > 0) throw new DomainError('conflict', all.length === 1 ? all[0]!.message : 'This line cannot be placed on these items.', all, all.length === 1 ? undefined : { en: 'This line cannot be placed on these items.', it: 'Questo movimento non può andare lì.' })
  // Nothing asked for: the whole line is the customer's money without a place (chooseMatch `credit`).
  if (asks.length > 0 && plan.allocations.length === 0) throw new ConflictError('This line places nothing on these items.', 'Con questo movimento non si paga niente di quello che hai scelto.')
  const tolerance = (await toleranceOf(tx, line.companyId)).amount
  const difference = differenceOf(plan, tolerance)
  if (writeOff) {
    if (difference.kind === null) throw writeOffRefused('NOTHING_LEFT')
    if (difference.refusal) throw writeOffRefused(difference.refusal)
    if (writeOff.reason === 'OTHER' && noteOf(writeOff.note) === null) throw writeOffRefused('NOTE_NEEDED')
  }
  const externalRef = await freeReferenceOf(tools, line)
  const receivedOn = receivedDay(line, await companyDay(tools.tx, line.companyId, tools.now))
  const payment = await insertPayment(tools, { ...(id ? { id } : {}), companyId: line.companyId, partyId, amount: line.amount, currency: line.currency, receivedOn, externalRef, method: 'BANK_TRANSFER', internalNote: null }, override)
  const written: Allocated[] = await allocateInCommand(tools, payment, plan.allocations.map((allocation) => (allocation.kind === 'INVOICE' ? { invoiceId: allocation.id, amount: allocation.amount } : { depositRequestId: allocation.id, amount: allocation.amount })), 'items')
  if (writeOff && difference.kind !== null) {
    const allocationId = difference.kind === 'UNDERPAYMENT' ? (written.find((entry) => entry.targetId === difference.invoiceId)?.allocationId ?? null) : null
    await writeOffInCommand(tools, { companyId: line.companyId, partyId, paymentId: payment.id, kind: difference.kind, allocationId, invoiceId: difference.invoiceId, amount: difference.amount, reason: writeOff.reason, note: noteOf(writeOff.note), tolerance: tolerance! })
    // B-OM-001 (order money tab M1-B1): the write-off counts on the order (allocateInCommand settled before it was written).
    if (difference.invoiceId) await settleOrders(tools, await ordersOfInvoices(tx, [difference.invoiceId]))
  }
  return payment.id
}

/** After an acceptance: the line's other suggestions go; other lines naming the same things are looked at again. */
async function afterAcceptance(tools: CommandTools, line: LineRow, match: { readonly id: string; readonly invoiceIds: readonly string[]; readonly depositRequestIds: readonly string[]; readonly paymentId: string | null }): Promise<void> {
  await tools.tx.bankMatch.deleteMany({ where: { bankLineId: line.id, acceptedAt: null, id: { not: match.id } } })
  const others = (await linesNaming(tools.tx, line.companyId, { invoiceIds: match.invoiceIds, depositRequestIds: match.depositRequestIds, paymentIds: match.paymentId ? [match.paymentId] : [] })).filter((id) => id !== line.id)
  await refreshSuggestions(tools, line.companyId, others)
}

/** What became of the supplier's invoices a line names (none: empty). */
interface Did {
  readonly suppliers: PaidWithLine[]
}

interface AcceptInput {
  /** Money out: another amount than the supplier's invoice asks, and the person says that it is this one all the same. */
  readonly allTheSame?: boolean | undefined
  readonly writeOff?: WriteOffAsk | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

/** Accepts one suggestion inside a command (its row locked by the caller). Answers what it recorded. `context`: a supplier's invoice is paid with it (null: its own command pays it). */
async function acceptInCommand(tools: CommandTools, match: MatchRow, input: AcceptInput, context: OfficeContext | null = null): Promise<{ paymentId: string | null; recorded: boolean } & Did> {
  if (match.acceptedAt !== null) throw new ConflictError(match.reversedAt ? 'This match was taken back: choose again for the line.' : 'This match is accepted already.', match.reversedAt ? 'Questo collegamento è stato annullato: scegli di nuovo per il movimento.' : 'Questo collegamento c’è già.')
  const line = await openLine(tools, match.bankLineId)
  const items = match.invoiceIds.length + match.depositRequestIds.length
  if (input.writeOff && !(line.amount > 0 && items > 0)) throw writeOffRefused('NOTHING_LEFT')
  if (match.supplierInvoiceId && context && !input.allTheSame) await askOtherAmount(tools, invoicesOfMatch(match), line)
  let paymentId = match.paymentId
  let recorded = false
  if (line.amount > 0 && items > 0) {
    paymentId = await recordForLine(tools, line, match.partyId, [...match.invoiceIds.map((id) => ({ kind: 'INVOICE' as const, id })), ...match.depositRequestIds.map((id) => ({ kind: 'DEPOSIT_REQUEST' as const, id }))], input.writeOff, input.periodLockOverride)
    recorded = true
  } else if (paymentId) {
    const payment = await readPayment(tools.tx, paymentId)
    if (!payment || payment.status !== 'RECEIVED' || payment.amount !== line.amount || payment.currency !== line.currency) throw new ConflictError('The payment this match names is no longer one of this line (voided or changed): look again.', 'Il pagamento di questo collegamento non è più di questo movimento: guarda di nuovo.')
  }
  await tools.tx.bankMatch.update({ where: { id: match.id }, data: { acceptedAt: tools.now, acceptedById: actorIdOf(tools), ...(recorded ? { paymentId } : {}) }, select: { id: true } })
  tools.audit({ action: 'payments.bank.accept', recordType: 'BankMatch', recordId: match.id, companyId: line.companyId, after: { bankLineId: line.id, partyId: match.partyId, confidence: match.confidence, reasons: match.reasons, invoiceIds: match.invoiceIds, depositRequestIds: match.depositRequestIds, paymentId, supplierInvoiceId: match.supplierInvoiceId, ...(match.moreSupplierInvoiceIds.length > 0 ? { moreSupplierInvoiceIds: match.moreSupplierInvoiceIds } : {}), recorded, amount: markMoney('price', line.amount) } })
  tools.emit({ type: 'bank_match.accepted', subject: match.id, companyId: line.companyId, payload: { matchId: match.id, bankLineId: line.id, partyId: match.partyId, paymentId, supplierInvoiceId: match.supplierInvoiceId, recorded, chosenByPerson: match.reasons.includes('CHOSEN_BY_PERSON') } })
  await afterAcceptance(tools, line, { id: match.id, invoiceIds: match.invoiceIds, depositRequestIds: match.depositRequestIds, paymentId })
  return { paymentId, recorded, suppliers: match.supplierInvoiceId && context ? await payWithLines(tools, context, invoicesOfMatch(match), line, input.periodLockOverride) : [] }
}

/** A suggestion the office may see (404) and accept (403). */
async function officeMatch(caller: CommandCaller, matchId: string, writeOff: WriteOffAsk | undefined): Promise<{ match: MatchRow; line: LineRow }> {
  const context = officeContextOf(caller)
  const found = isUuid(matchId) ? await caller.withClient(async (db) => {
    const match = await db.bankMatch.findUnique({ where: { id: matchId }, select: MATCH_COLUMNS })
    const line = match ? await db.bankLine.findUnique({ where: { id: match.bankLineId }, select: LINE_COLUMNS }) : null
    return match && line ? { match, line } : null
  }) : null
  if (!found || !can(actorOf(context), 'payments.bank.view', { companyId: found.line.companyId })) throw new NotFoundError('Match not found.')
  assertMayAccept(context, found.line, { partyId: found.match.partyId, items: found.match.invoiceIds.length + found.match.depositRequestIds.length, paymentId: found.match.paymentId, supplierInvoiceId: found.match.supplierInvoiceId }, writeOff)
  return found
}

/** A movement out and the supplier invoice it paid, inside the invoice's own command: read, allowed, its row taken for this change. */
async function moneyOutIn(tools: CommandTools, context: OfficeContext, matchId: string): Promise<{ match: MatchRow; line: LineRow }> {
  const { tx } = tools
  const match = isUuid(matchId) ? await tx.bankMatch.findUnique({ where: { id: matchId }, select: MATCH_COLUMNS }) : null
  const line = match ? await tx.bankLine.findUnique({ where: { id: match.bankLineId }, select: LINE_COLUMNS }) : null
  if (!match || !line || match.supplierInvoiceId === null || match.reversedAt !== null) throw new ConflictError('The bank line of this payment changed meanwhile: look again.', 'Il movimento di questo pagamento è cambiato proprio ora: guarda di nuovo.')
  assertMayAccept(context, line, { partyId: match.partyId, items: 0, paymentId: null, supplierInvoiceId: match.supplierInvoiceId }, undefined)
  await lockMatching(tx, tools.context, line.companyId)
  const bumped = await tx.bankMatch.updateMany({ where: { id: match.id, version: match.version }, data: { version: match.version + 1 } })
  if (bumped.count !== 1) throw new ConflictError('The bank line of this payment changed meanwhile: look again.', 'Il movimento di questo pagamento è cambiato proprio ora: guarda di nuovo.')
  return { match: (await tx.bankMatch.findUnique({ where: { id: match.id }, select: MATCH_COLUMNS }))!, line }
}

/** "The bank paid this one": the movement out accepted with the invoice it paid. One a person accepted already stays as it is. */
export async function acceptMoneyOut(tools: CommandTools, context: OfficeContext, matchId: string): Promise<LineRow> {
  const { match, line } = await moneyOutIn(tools, context, matchId)
  if (match.acceptedAt === null) await acceptInCommand(tools, match, {})
  return line
}

/** The way back of it: the movement is to match again. */
export async function reverseMoneyOut(tools: CommandTools, context: OfficeContext, matchId: string, reason: string): Promise<LineRow> {
  const { match, line } = await moneyOutIn(tools, context, matchId)
  if (match.acceptedAt !== null) await reversedMatch(tools, match, line, reason, false)
  return line
}

/** The database's own words when a bank rule refused a write (…_bank_bridge_w2b_guards: check_violation 'bank: …'). */
function bankRuleRefusal(error: unknown): string | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  return cause?.originalCode === '23514' && typeof cause.originalMessage === 'string' && cause.originalMessage.startsWith('bank: ') ? cause.originalMessage : null
}

/**
 * A unique key the acceptance hit (the line or the payment accepted meanwhile), or a bank rule a race reached before the
 * command's own check (a match accepted or taken back meanwhile): 409 in words, never a 500.
 */
async function accepting<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError('This line or this payment was just matched by someone else: look again.', 'Qualcun altro ha appena collegato questo movimento o questo pagamento: guarda di nuovo.')
    if (bankRuleRefusal(error)) throw new ConflictError('This match changed meanwhile (accepted or taken back by someone else): look again.', 'Questo collegamento è cambiato proprio ora: guarda di nuovo.')
    throw error
  }
}

/** POST /payments/bank/matches/:matchId/accept. */
export async function acceptMatch(caller: CommandCaller, matchId: string, body: AcceptInput & { readonly version: number }, idempotencyKey?: string) {
  const { match } = await officeMatch(caller, matchId, body.writeOff)
  // An accepted (or taken back) match is frozen: say so before the command touches its row.
  if (match.acceptedAt !== null) throw new ConflictError(match.reversedAt ? 'This match was taken back: choose again for the line.' : 'This match is accepted already.', match.reversedAt ? 'Questo collegamento è stato annullato: scegli di nuovo per il movimento.' : 'Questo collegamento c’è già.')
  return accepting(async () => {
    const { result } = await command(caller, { name: 'payments.bank.accept', idempotencyKey, input: { matchId, ...body } }, async (tools) => {
      // The supplier's invoice first, then the match: the order in which the invoice's own press takes them.
      await lockSupplierInvoices(tools, invoicesOfMatch(match))
      const version = await takeMatch(tools, match.id, body.version)
      const current = (await tools.tx.bankMatch.findUnique({ where: { id: match.id }, select: MATCH_COLUMNS }))!
      const done = await acceptInCommand(tools, current, body, officeContextOf(caller))
      return { matchId: match.id, bankLineId: match.bankLineId, version, ...done }
    })
    return result
  })
}

/** The acceptance recorded its payment itself (else it named one typed before): it goes with it when it is taken back. A line taken as a customer's credit names no item, so its own history says it. */
export async function recordedByLine(db: Reader, match: { readonly id: string; readonly paymentId: string | null; readonly invoiceIds: readonly string[]; readonly depositRequestIds: readonly string[] }): Promise<boolean> {
  if (match.paymentId === null) return false
  if (match.invoiceIds.length + match.depositRequestIds.length > 0) return true
  return (await db.auditLog.count({ where: { recordType: 'BankMatch', recordId: match.id, action: 'payments.bank.choose', after: { path: ['recorded'], equals: true } } })) > 0
}

export interface ChooseBody extends AcceptInput {
  /** Money in that pays nothing now: the customer's credit. */
  readonly credit?: true | undefined
  readonly partyId: string
  readonly items?: readonly ItemAsk[] | undefined
  readonly paymentId?: string | undefined
  readonly supplierInvoiceId?: string | undefined
  /** One transfer for several invoices of the supplier (money out), in place of the one. */
  readonly supplierInvoiceIds?: readonly string[] | undefined
  /** So much of the line was paid ahead for this order, which asked for no deposit: it becomes the order's deposit. */
  readonly forOrder?: { readonly orderId: string; readonly amount?: number | undefined } | undefined
}

/** POST /payments/bank/lines/:lineId/match: a person's own choice, accepted at once. */
export async function chooseMatch(caller: CommandCaller, lineId: string, body: ChooseBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const line = isUuid(lineId) ? await caller.withClient((db) => db.bankLine.findUnique({ where: { id: lineId }, select: LINE_COLUMNS })) : null
  if (!line || !can(actorOf(context), 'payments.bank.view', { companyId: line.companyId })) throw new NotFoundError('Bank line not found.')
  const items = body.items ?? []
  const suppliers = [...new Set(body.supplierInvoiceIds ?? (body.supplierInvoiceId === undefined ? [] : [body.supplierInvoiceId]))]
  const issues: Issue[] = []
  items.forEach((item, index) => {
    if ((item.invoiceId === undefined) === (item.depositRequestId === undefined)) issues.push({ path: `body/items/${index}`, ...inWords('Name one invoice or one deposit request.', 'Scegli una fattura, o una richiesta di acconto.') })
  })
  const kinds = [items.length > 0 || body.forOrder !== undefined, body.credit === true, body.paymentId !== undefined, suppliers.length > 0].filter(Boolean).length
  if (kinds !== 1) issues.push({ path: 'body', ...inWords('Name the items the line pays, or the payment it is, or (money out) the supplier invoice it paid: one of them.', 'Scegli una cosa sola: che cosa paga il movimento, o quale pagamento è, o (se i soldi escono) quale fattura del fornitore ha pagato.') })
  if (line.amount > 0 && suppliers.length > 0) issues.push({ path: 'body/supplierInvoiceId', ...inWords('Money in pays customer items, not a supplier invoice.', 'I soldi che entrano pagano un cliente, non la fattura di un fornitore.') })
  if (line.amount < 0 && body.forOrder) issues.push({ path: 'body/forOrder', ...inWords('Money out is no deposit of an order.', 'I soldi che escono non sono l’acconto di un ordine.') })
  if (line.amount < 0 && suppliers.length === 0) issues.push({ path: 'body/supplierInvoiceId', ...inWords('Money out names the supplier invoice it paid.', 'Per i soldi che escono scegli la fattura del fornitore che hanno pagato.') })
  if (items.length > MAX_MATCH_ITEMS) issues.push({ path: 'body/items', ...inWords(`At most ${MAX_MATCH_ITEMS} items.`, `Al massimo ${MAX_MATCH_ITEMS} alla volta.`) })
  if (body.credit && line.amount <= 0) issues.push({ path: 'body/credit', ...inWords('Money out is no credit of a customer.', 'I soldi che escono non sono il credito di un cliente.') })
  const ids = items.map((item) => item.invoiceId ?? item.depositRequestId)
  if (new Set(ids).size !== ids.length) issues.push({ path: 'body/items', ...inWords('Each item once.', 'Ognuno una volta sola.') })
  if (body.writeOff && items.length === 0) issues.push({ path: 'body/writeOff', ...inWords('A difference is written off only when the line pays items.', 'Una differenza si chiude solo quando il movimento paga qualcosa.') })
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  assertMayAccept(context, line, { partyId: body.partyId, items: items.length + (body.forOrder || body.credit ? 1 : 0), paymentId: body.paymentId ?? null, supplierInvoiceId: suppliers[0] ?? null }, body.writeOff)
  return accepting(async () => {
    const { result } = await command(caller, { name: 'payments.bank.choose', idempotencyKey, input: { lineId, ...body } }, async (tools) => {
      await lockSupplierInvoices(tools, suppliers.filter(isUuid))
      const current = await openLine(tools, line.id)
      const asks = items.map((item) => (item.invoiceId ? { kind: 'INVOICE' as const, id: item.invoiceId, amount: item.amount } : { kind: 'DEPOSIT_REQUEST' as const, id: item.depositRequestId!, amount: item.amount }))
      let paymentId: string | null = body.paymentId ?? null
      let ahead: { readonly requestId: string; readonly paymentId: string } | null = null
      if (body.forOrder) {
        const { orderId, amount } = body.forOrder
        const recorded = newId()
        const alsoOn = { requests: asks.flatMap((ask) => (ask.kind === 'DEPOSIT_REQUEST' ? [ask.id] : [])), invoices: asks.flatMap((ask) => (ask.kind === 'INVOICE' ? [ask.id] : [])) }
        const requestId = await askPaidAheadInCommand(tools, actorOf(context), { orderId, amount: amount!, paymentId: recorded, companyId: current.companyId, partyId: body.partyId, currency: current.currency, alsoOn })
        ahead = { requestId, paymentId: recorded }
        asks.push({ kind: 'DEPOSIT_REQUEST', id: requestId, amount })
      }
      let open = 0
      let numbers: (string | null)[] = []
      if (body.credit) {
        paymentId = await recordForLine(tools, current, body.partyId, [], undefined, body.periodLockOverride)
      } else if (asks.length > 0) {
        const found = await openItemsOf(tools.tx, current.companyId, { invoiceIds: asks.filter((ask) => ask.kind === 'INVOICE').map((ask) => ask.id), depositRequestIds: asks.filter((ask) => ask.kind === 'DEPOSIT_REQUEST').map((ask) => ask.id) })
        open = found.filter((item) => item.partyId === body.partyId).reduce((sum, item) => sum + item.open, 0)
        numbers = found.map((item) => item.number)
        paymentId = await recordForLine(tools, current, body.partyId, asks, body.writeOff, body.periodLockOverride, ahead?.paymentId)
        // Asked and paid in one press: the order says it paid at once.
        if (ahead) await followDepositInCommand(tools, ahead.requestId)
      } else if (paymentId) {
        const payment = isUuid(paymentId) ? await readPayment(tools.tx, paymentId) : null
        if (!payment || payment.companyId !== current.companyId || payment.partyId !== body.partyId) throw new NotFoundError("Not a payment of this customer and company.")
        if (payment.status !== 'RECEIVED' || payment.amount !== current.amount || payment.currency !== current.currency) throw new ConflictError(`A bank line is the payment of its own amount: this payment is ${payment.status} for another amount or currency.`, 'Un movimento della banca è un pagamento della stessa somma: questo pagamento ha un’altra somma o un’altra valuta, o è annullato.')
        open = payment.amount
        numbers = [payment.externalRef]
      } else {
        const found = await tools.tx.supplierInvoice.findMany({ where: { id: { in: suppliers.filter(isUuid) } }, select: { id: true, companyId: true, partyId: true, kind: true, status: true, currency: true, number: true, grossTotal: true, withholdingAmount: true } })
        const invoices = suppliers.map((id) => found.find((row) => row.id === id))
        if (invoices.some((invoice) => !invoice || invoice.companyId !== current.companyId || invoice.partyId !== body.partyId)) throw new NotFoundError('Not a supplier invoice of this supplier and company.')
        if (found.some((invoice) => invoice.kind !== 'INVOICE' || invoice.status === 'VOIDED' || invoice.currency !== current.currency)) throw new ConflictError(`Money out pays a supplier's invoice that is not voided, in ${current.currency}.`, `I soldi che escono pagano la fattura di un fornitore, non annullata, in ${current.currency}.`)
        if (!body.allTheSame) await askOtherAmount(tools, suppliers, current)
        open = found.reduce((sum, invoice) => sum + invoice.grossTotal - (invoice.withholdingAmount ?? 0), 0)
        numbers = found.map((invoice) => invoice.number)
      }
      const [party] = await partiesOf(tools.tx, current.companyId, [body.partyId])
      if (!party) throw new NotFoundError('Party not found.')
      const { reasons, confidence } = chosenReasons(current, { partyId: body.partyId, open, numbers }, party, (await toleranceOf(tools.tx, current.companyId)).amount)
      const matchId = newId()
      const invoiceIds = asks.filter((ask) => ask.kind === 'INVOICE').map((ask) => ask.id)
      const depositRequestIds = asks.filter((ask) => ask.kind === 'DEPOSIT_REQUEST').map((ask) => ask.id)
      await tools.tx.bankMatch.create({
        data: { id: matchId, companyId: current.companyId, bankLineId: current.id, partyId: body.partyId, invoiceIds, depositRequestIds, paymentId, supplierInvoiceId: suppliers[0] ?? null, moreSupplierInvoiceIds: suppliers.slice(1), confidence, reasons, acceptedAt: tools.now, acceptedById: actorIdOf(tools), createdAt: tools.now, updatedAt: tools.now, createdById: actorIdOf(tools) },
        select: { id: true },
      })
      const recorded = asks.length > 0 || body.credit === true
      tools.audit({ action: 'payments.bank.choose', recordType: 'BankMatch', recordId: matchId, companyId: current.companyId, after: { bankLineId: current.id, partyId: body.partyId, confidence, reasons, invoiceIds, depositRequestIds, paymentId, supplierInvoiceId: suppliers[0] ?? null, ...(suppliers.length > 1 ? { moreSupplierInvoiceIds: suppliers.slice(1) } : {}), recorded, amount: markMoney('price', current.amount) } })
      tools.emit({ type: 'bank_match.accepted', subject: matchId, companyId: current.companyId, payload: { matchId, bankLineId: current.id, partyId: body.partyId, paymentId, supplierInvoiceId: suppliers[0] ?? null, recorded, chosenByPerson: true } })
      await afterAcceptance(tools, current, { id: matchId, invoiceIds, depositRequestIds, paymentId })
      return { matchId, bankLineId: current.id, version: 1, paymentId, recorded, suppliers: await payWithLines(tools, context, suppliers, current, body.periodLockOverride) }
    })
    return result
  })
}

/** The day a line's money is booked as received: the bank's value day, else (or while it lies ahead) the day it was booked. */
const receivedDay = (line: Pick<LineRow, 'valueOn' | 'bookedOn'>, today: string): string => {
  const value = line.valueOn ? day(line.valueOn) : null
  return value !== null && value <= today ? value : day(line.bookedOn)
}

/** A customer's payment that would go into a closed month: left out of a press of many, by the number it pays, and accepted alone with the reason. */
async function customerLeftOut(tools: CommandTools, match: MatchRow, line: LineRow): Promise<{ readonly number: string; readonly why: LineLeft } | null> {
  if (line.amount <= 0 || match.invoiceIds.length + match.depositRequestIds.length === 0) return null
  if (!(await periodLockPreview(tools.tx, { companyId: line.companyId, day: receivedDay(line, await companyDay(tools.tx, line.companyId, tools.now)), refused: '' }))) return null
  const invoices = await tools.tx.invoice.findMany({ where: { id: { in: match.invoiceIds } }, select: { number: true }, orderBy: { number: 'asc' } })
  return { number: invoices.map((invoice) => invoice.number).join(', ') || (line.bankReference ?? '—'), why: 'CLOSED_MONTH' }
}

/** POST /payments/bank/matches/accept: up to 50 suggestions at once (the sure ones), all or none; one that needs a word first is left out and named. */
export async function acceptMany(caller: CommandCaller, body: { readonly companyId: string; readonly matches: readonly { readonly matchId: string; readonly version: number }[]; readonly writeOff?: WriteOffAsk | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  if (!can(actorOf(context), 'payments.bank.view', { companyId: body.companyId })) throw new NotFoundError('Company not found.')
  const found = await caller.withClient((db) => db.bankMatch.findMany({ where: { id: { in: body.matches.map((entry) => entry.matchId).filter(isUuid) }, companyId: body.companyId }, select: MATCH_COLUMNS }))
  const lines = await caller.withClient((db) => db.bankLine.findMany({ where: { id: { in: found.map((row) => row.bankLineId) } }, select: LINE_COLUMNS }))
  const issues: Issue[] = []
  body.matches.forEach((entry, index) => {
    const row = found.find((match) => match.id === entry.matchId)
    if (!row) issues.push({ path: `body/matches/${index}`, ...inWords('Not a match of this company.', 'Questo collegamento non è di questa società.') })
    else if (row.version !== entry.version) issues.push({ path: `body/matches/${index}/version`, ...inWords(`It changed since it was read; it is now at version ${row.version}.`, `È cambiato proprio ora (versione ${row.version}): guarda di nuovo.`) })
  })
  if (new Set(body.matches.map((entry) => entry.matchId)).size !== body.matches.length) issues.push({ path: 'body/matches', ...inWords('Each match once.', 'Ogni collegamento una volta sola.') })
  if (new Set(found.map((row) => row.bankLineId)).size !== found.length) issues.push({ path: 'body/matches', ...inWords('One match per line.', 'Un collegamento per movimento.') })
  if (issues.length > 0) throw new DomainError('conflict', issues.length === 1 ? issues[0]!.message : 'These matches cannot be accepted together.', issues, issues.length === 1 ? undefined : { en: 'These matches cannot be accepted together.', it: 'Questi collegamenti non si possono accettare insieme.' })
  for (const row of found) {
    const line = lines.find((entry) => entry.id === row.bankLineId)!
    const items = row.invoiceIds.length + row.depositRequestIds.length
    assertMayAccept(context, line, { partyId: row.partyId, items, paymentId: row.paymentId, supplierInvoiceId: row.supplierInvoiceId }, body.writeOff && line.amount > 0 && items > 0 ? body.writeOff : undefined)
  }
  return accepting(async () => {
    const { result } = await command(caller, { name: 'payments.bank.acceptMany', idempotencyKey, input: body }, async (tools) => {
      const accepted: ({ matchId: string; bankLineId: string; version: number; paymentId: string | null; recorded: boolean } & Did)[] = []
      const left: { matchId: string; number: string; why: LineLeft }[] = []
      await lockSupplierInvoices(tools, found.flatMap(invoicesOfMatch))
      const tolerance = (await toleranceOf(tools.tx, body.companyId)).amount
      for (const entry of body.matches) {
        // A line that needs a word first (a closed month, another amount) is left out and named: the others go in.
        const named = found.find((row) => row.id === entry.matchId)!
        const movement = lines.find((candidate) => candidate.id === named.bankLineId)!
        const out = body.matches.length === 1 ? null : named.supplierInvoiceId ? await lineLeftOut(tools, context, invoicesOfMatch(named), movement) : await customerLeftOut(tools, named, movement)
        if (out) {
          left.push({ matchId: entry.matchId, ...out })
          continue
        }
        // Each row at the version read (command() guards one record; the batch checks each the same way).
        const bumped = await tools.tx.bankMatch.updateMany({ where: { id: entry.matchId, version: entry.version }, data: { version: entry.version + 1 } })
        if (bumped.count !== 1) throw new ConflictError('A match changed since it was read: look again.', 'Un collegamento è cambiato proprio ora: guarda di nuovo.')
        const row = (await tools.tx.bankMatch.findUnique({ where: { id: entry.matchId }, select: MATCH_COLUMNS }))!
        const line = lines.find((candidate) => candidate.id === row.bankLineId)!
        const items = row.invoiceIds.length + row.depositRequestIds.length
        // The write-off goes with each match whose difference it may close; the others keep theirs (placed later).
        let writeOff: WriteOffAsk | undefined
        if (body.writeOff && line.amount > 0 && items > 0) {
          const open = await openItemsOf(tools.tx, line.companyId, { invoiceIds: row.invoiceIds, depositRequestIds: row.depositRequestIds })
          const plan = planLine(line.amount, open.map((item, index) => ({ kind: item.kind, id: item.id, open: item.open, label: item.number ?? item.kind, path: `items/${index}` })), line.currency)
          const difference = differenceOf(plan, tolerance)
          writeOff = difference.kind !== null && difference.refusal === null && plan.issues.length === 0 ? body.writeOff : undefined
        }
        accepted.push({ matchId: row.id, bankLineId: row.bankLineId, version: row.version, ...(await acceptInCommand(tools, row, { writeOff }, context)) })
      }
      if (accepted.length === 0) throw new DomainError('conflict', `Each of these lines needs a word first: accept them one by one (${left.map((entry) => entry.number).join(', ')}).`, [{ path: 'refusal/ONE_BY_ONE', ...inWords('Accept them one by one.', 'Accettali uno per uno.') }], { en: `Each of these lines needs a word first: accept them one by one (${left.map((entry) => entry.number).join(', ')}).`, it: `Questi movimenti vanno guardati uno per uno: ${left.map((entry) => entry.number).join(', ')}.` })
      return { companyId: body.companyId, accepted, left }
    })
    return result
  })
}

/** POST /payments/bank/matches/:matchId/reverse: a wrong acceptance taken back (its payment voided first). */
export async function reverseMatch(caller: CommandCaller, matchId: string, body: { readonly version: number; readonly reason: string; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const { match, line } = await officeMatch(caller, matchId, undefined)
  const recordedPayment = await caller.withClient((db) => recordedByLine(db, match))
  if (recordedPayment) mayOn(context, PAYMENTS_VOID, line.companyId, match.partyId)
  const reason = body.reason.trim()
  if (reason === '') throw new ValidationError('Say why the acceptance is taken back.', [{ path: 'body/reason', message: 'Required.' }], 'Scrivi perché lo annulli.')
  // A taken-back match is frozen, a suggestion has nothing to take back: say so before the command touches its row.
  if ((match.acceptedAt === null || match.reversedAt !== null) && !(await answeredBefore(caller, 'payments.bank.reverse', idempotencyKey))) throw new InvalidStateError(match.reversedAt ? 'This acceptance is taken back already.' : 'This match is a suggestion: nothing to take back.', match.reversedAt ? 'È già annullato.' : 'È solo una proposta: non c’è niente da annullare.')
  return accepting(() => reverseInCommand(caller, match, line, body, reason, recordedPayment, idempotencyKey))
}

/** A match taken back: its row says when, by whom and why; the line is to match again. */
async function reversedMatch(tools: CommandTools, current: MatchRow, line: LineRow, reason: string, voided: boolean): Promise<void> {
  const { tx } = tools
  await tx.bankMatch.update({ where: { id: current.id }, data: { reversedAt: tools.now, reversedById: actorIdOf(tools), reverseReason: reason }, select: { id: true } })
  tools.audit({ action: 'payments.bank.reverse', recordType: 'BankMatch', recordId: current.id, companyId: line.companyId, before: { acceptedAt: current.acceptedAt!.toISOString() }, after: { reversed: true, paymentId: current.paymentId, voided }, reason })
  tools.emit({ type: 'bank_match.reversed', subject: current.id, companyId: line.companyId, payload: { matchId: current.id, bankLineId: line.id, partyId: current.partyId, paymentId: current.paymentId, voided } })
  // The line is to match again; other lines that named the same items may fit again.
  const others = await linesNaming(tx, line.companyId, { invoiceIds: current.invoiceIds, depositRequestIds: current.depositRequestIds, paymentIds: current.paymentId ? [current.paymentId] : [] })
  await refreshSuggestions(tools, line.companyId, [...new Set([line.id, ...others])])
}

async function reverseInCommand(caller: CommandCaller, match: MatchRow, line: LineRow, body: { readonly version: number; readonly periodLockOverride?: PeriodLockOverride | undefined }, reason: string, recordedPayment: boolean, idempotencyKey?: string) {
  const { result } = await command(caller, { name: 'payments.bank.reverse', idempotencyKey, input: { matchId: match.id, ...body, reason } }, async (tools) => {
    const { tx } = tools
    await lockSupplierInvoices(tools, invoicesOfMatch(match))
    await takeMatch(tools, match.id, body.version)
    const current = (await tx.bankMatch.findUnique({ where: { id: match.id }, select: MATCH_COLUMNS }))!
    if (current.acceptedAt === null || current.reversedAt !== null) throw new InvalidStateError(current.reversedAt ? 'This acceptance is taken back already.' : 'This match is a suggestion: nothing to take back.', current.reversedAt ? 'È già annullato.' : 'È solo una proposta: non c’è niente da annullare.')
    await lockMatching(tx, tools.context, line.companyId)
    let voided = false
    if (recordedPayment) {
      const paymentId = current.paymentId!
      await lockMoney(tx, tools.context, 'payment', paymentId)
      const allocations = await tx.paymentAllocation.findMany({ where: { paymentId }, select: { id: true, amount: true, invoiceId: true, depositRequestId: true, reversalOfId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
      const reversedIds = new Set(allocations.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
      const live = allocations.filter((row) => row.reversalOfId === null && !reversedIds.has(row.id))
      const asked = await lockTakenBack(tools, paymentId, allocations.flatMap((row) => (row.depositRequestId ? [row.depositRequestId] : [])))
      await lockAll(tx, tools.context, 'invoice', live.flatMap((row) => (row.invoiceId ? [row.invoiceId] : [])))
      if ((await tx.refund.count({ where: { paymentId, status: { in: ['DUE', 'PAID'] } } })) > 0) throw takeBackRefusal('REFUNDED', { en: 'Part of this payment is refunded or due to be: cancel or void the refund first, then take the acceptance back.', it: 'Parte di questo pagamento è rimborsata o lo sarà: prima annulla il rimborso, poi riprendi la conferma.' })
      // A deposit keeps what its own invoices say (the one rule of every way back of money); one this money had paid in full is asked for again.
      const paidRequests = await tx.depositRequest.findMany({ where: { id: { in: live.flatMap((row) => (row.depositRequestId ? [row.depositRequestId] : [])) } }, select: { id: true, status: true, fiscalDocument: true }, orderBy: { id: 'asc' } })
      for (const request of paidRequests) {
        const verdict = await depositUndoVerdict(tx, request, false, live.filter((row) => row.depositRequestId === request.id).reduce((sum, row) => sum + row.amount, 0))
        if (!verdict.may) throw takeBackRefusal(verdict.code!, verdict.why!)
      }
      // Its write-offs still standing, then its allocations, are taken back (append-only rows), then the payment is voided.
      for (const writeOff of await tx.paymentWriteOff.findMany({ where: { paymentId, reversalOfId: null, reversals: { none: {} } }, select: { id: true } })) {
        await reverseWriteOffInCommand(tools, writeOff.id, `The bank line's acceptance was taken back: ${reason}`)
      }
      for (const request of paidRequests) await reopenDepositInCommand(tools, request.id, reason)
      for (const allocation of live) {
        const id = newId()
        await tx.paymentAllocation.create({ data: { id, companyId: line.companyId, partyId: current.partyId, paymentId, invoiceId: allocation.invoiceId, depositRequestId: allocation.depositRequestId, amount: -allocation.amount, reversalOfId: allocation.id, note: reason, createdAt: tools.now, createdById: actorIdOf(tools) }, select: { id: true } })
        const target = allocation.invoiceId ? ('INVOICE' as const) : ('DEPOSIT_REQUEST' as const)
        const targetId = (allocation.invoiceId ?? allocation.depositRequestId)!
        tools.audit({ action: 'payments.reverseAllocation', recordType: 'PaymentAllocation', recordId: id, companyId: line.companyId, after: { paymentId, reversalOfId: allocation.id, target, targetId, amount: markMoney('price', -allocation.amount) }, reason })
        tools.emit({ type: 'payment.allocation_reversed', subject: paymentId, companyId: line.companyId, payload: { paymentId, allocationId: id, reversalOfId: allocation.id, target, targetId, partyId: current.partyId /* B-SA-004 */ } })
      }
      await reopenEmptyDeposits(tools, paymentId, reason)
      if (asked) await unaskPaidAheadInCommand(tools, asked, reason)
      await settleOrders(tools, [...(await ordersOfInvoices(tx, live.flatMap((row) => (row.invoiceId ? [row.invoiceId] : [])))), ...(await ordersOfRequests(tx, live.flatMap((row) => (row.depositRequestId ? [row.depositRequestId] : []))))])
      const payment = (await readPayment(tx, paymentId))!
      const receivedOn = day(payment.receivedOn)
      await honourPeriodLocks(tools, [{ companyId: line.companyId, day: receivedOn, refused: `the payment received on ${dayWords(receivedOn)} (bank reference ${payment.externalRef}) is not voided`, path: 'matchId', record: { type: 'Payment', id: paymentId } }], body.periodLockOverride)
      await tx.payment.update({ where: { id: paymentId }, data: { status: 'VOIDED', voidedAt: tools.now, voidReason: reason, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ recordType: 'Payment', recordId: paymentId, companyId: line.companyId, before: { status: 'RECEIVED' }, after: { status: 'VOIDED' }, reason })
      tools.emit({ type: 'payment.voided', subject: paymentId, companyId: line.companyId, payload: { paymentId, partyId: payment.partyId /* B-SA-004 */ } })
      voided = true
    }
    await reversedMatch(tools, current, line, reason, voided)
    // The supplier's invoice this line paid is to pay again, after the line (the database asks for that order): one way back for both.
    const unpaid = (await unpayWithLines(tools, officeContextOf(caller), invoicesOfMatch(current), line, reason, body.periodLockOverride)) > 0
    return { matchId: current.id, bankLineId: line.id, paymentId: current.paymentId, voided, unpaid }
  })
  return result
}

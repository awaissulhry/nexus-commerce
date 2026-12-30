import type { Prisma } from '@nexus/factory-db'
import { inWords, DomainError, NotFoundError, saidAlways } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney, asMoneyKeys, markMoney } from '@nexus/factory-domain/money/marked'
import {
  ABOVE_VALUE_WORDS,
  acceptRefusalOf,
  AMOUNT_REFUSAL_WORDS,
  amountCheckOf,
  amountRefusalOf,
  aboveValueOf,
  inForceOf,
  takeBackRefusalOf,
  WITHDRAW_REASON_WORDS,
  withdrawReasonOf,
  type AmountCheck,
  type AmountRefusal,
  type ReturnPriceSide,
  type WithdrawAct,
} from '@nexus/factory-domain/sales/returns/amounts'
import type { ReturnStatus, Words } from '@nexus/factory-domain/sales/returns/rules'
import type { CommandTools } from '../../../core/command'
import { SYSTEM_ACTOR_ID } from '../../../core/context'
import { currencyOf, lineKeyOf, lineValue, soldFactsOf, type Reader, type SoldFacts } from './store'

/**
 * s4 (N28): the two amounts of a return row (factory-db ReturnPriceProposal) — ONE place for both doors (the customer's portal,
 * side BRAND; the office, side FACTORY) and for the commands that withdraw them by themselves (a row taken out, C1's rows).
 *
 *   reads     proposalsOf (an RMA's rows, in force or also withdrawn), checkOfLines (factory-domain amountCheckOf per line),
 *             amountCurrencyOf (review #16: a SOLD row's invoice's currency, else its order's; a FREE row's the case's — the
 *             currency its live SOLD rows were sold in, else the customer's)
 *   writes    inside the caller's command(): proposeInCommand (a side's amount, or none), withdrawInCommand (a side's or both
 *             sides' amounts in force, with the act's fixed words or a person's reason, review #9), acceptInCommand ("take the
 *             other side's amount"), takeBackInCommand (an accept taken back: the side starts again with no amount, review #24).
 *             A withdraw always comes BEFORE the insert of the side's new row: the partial unique "one in force per side" is
 *             immediate. lockAmountLine locks the RMA FOR UPDATE and reads the line of THIS return (findFirst {id, returnId}:
 *             a line of another return is not found, the brand wall) and refuses in words (409 `returnAmount/<CODE>`) what the
 *             …_returns_grid_guards trigger would refuse with a 23514.
 *   history   every write is audited under recordType `ReturnPriceProposal` with the LINE as its record id (platform/audit
 *             read.ts PRICE_HELD_RECORDS: a reader without the price grain reads none of it), every amount and the words
 *             `markMoney('price')`; the portal's rows say `byPartner: true`.
 *   event     `return.amounts_changed` {returnId, partyId} once per return and command (review #13: ids only; live money.price).
 *
 * Never an amount in an error message or an event. The answers that carry an amount mark it money.price in their contract.
 */

export const PROPOSAL_RECORD = 'ReturnPriceProposal' as const

export const PROPOSAL_COLUMNS = {
  id: true,
  returnId: true,
  returnLineId: true,
  side: true,
  amount: true,
  currency: true,
  note: true,
  acceptsId: true,
  enteredById: true,
  withdrawnAt: true,
  withdrawnById: true,
  withdrawReason: true,
  createdAt: true,
} as const satisfies Prisma.ReturnPriceProposalSelect
export type ProposalRow = Prisma.ReturnPriceProposalGetPayload<{ select: typeof PROPOSAL_COLUMNS }>

/** The RMA an amount command works on (the RMA's own company, site and customer: the audit's and the event's). */
export interface AmountCase {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
}

/** A line as the amount commands check it. */
export const AMOUNT_LINE_COLUMNS = {
  id: true,
  returnId: true,
  seq: true,
  kind: true,
  quantity: true,
  invoiceLineId: true,
  salesOrderLineId: true,
  disposition: true,
  removedAt: true,
} as const satisfies Prisma.ReturnLineSelect
export type AmountLine = Prisma.ReturnLineGetPayload<{ select: typeof AMOUNT_LINE_COLUMNS }>

/** Who acts: the portal's writes say so in their audit (byPartner), the office's do not. */
export interface AmountWho {
  readonly byPartner?: boolean | undefined
}

const otherSide = (side: ReturnPriceSide): ReturnPriceSide => (side === 'BRAND' ? 'FACTORY' : 'BRAND')

/** The 409 of an amount refusal, in words (`returnAmount/<CODE>`). */
export const amountRefused = (code: AmountRefusal): DomainError => new DomainError('conflict', AMOUNT_REFUSAL_WORDS[code].en, [{ path: `returnAmount/${code}`, ...inWords(AMOUNT_REFUSAL_WORDS[code].en, AMOUNT_REFUSAL_WORDS[code].it) }], { en: AMOUNT_REFUSAL_WORDS[code].en, it: AMOUNT_REFUSAL_WORDS[code].it })

/** The person of a command (an office user, a portal person in office scope), else the tenant's system. */
const actorIdOf = (tools: Pick<CommandTools, 'context'>): string => ('actorId' in tools.context ? tools.context.actorId : SYSTEM_ACTOR_ID)

/** A new amount over an accept of the other side opens the row again (a warning in the answer, never a refusal). */
export const REOPENED_WORDS: Readonly<Record<ReturnPriceSide, Words>> = Object.freeze({
  BRAND: { en: "The customer had taken the factory's amount: a new factory amount opens the row again.", it: "Il cliente aveva accettato l'importo della fabbrica: un nuovo importo della fabbrica riapre la riga." },
  FACTORY: { en: 'The factory had taken your amount: a new amount of yours opens the row again.', it: 'La fabbrica aveva accettato il vostro importo: un vostro nuovo importo riapre la riga.' },
})

/** What the answer of an amount write says besides the grid (warnings in words, never a refusal). */
export interface AmountOutcome {
  readonly proposalId: string | null
  readonly changed: boolean
  /** ABOVE_VALUE and REOPENED warn; TAKEN_BACK says the side has no amount now (review #24). */
  readonly warnings: readonly { readonly code: 'ABOVE_VALUE' | 'REOPENED' | 'TAKEN_BACK'; readonly words: Words }[]
}

// ---- reads ------------------------------------------------------------------------------------------------------------

/** The amounts of some returns' rows: in force only, or with the withdrawn ones (`withdrawn: true`); oldest first per line. */
export async function proposalsOf(db: Reader, returnIds: readonly string[], options: { readonly withdrawn?: boolean | undefined } = {}): Promise<ProposalRow[]> {
  const ids = [...new Set(returnIds)].filter(isUuid)
  if (ids.length === 0) return []
  return db.returnPriceProposal.findMany({
    where: { returnId: { in: ids }, ...(options.withdrawn ? {} : { withdrawnAt: null }) },
    select: PROPOSAL_COLUMNS,
    orderBy: [{ returnLineId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  })
}

/** The rows per line. */
export function proposalsByLine(rows: readonly ProposalRow[]): Map<string, ProposalRow[]> {
  const out = new Map<string, ProposalRow[]>()
  for (const row of rows) {
    const list = out.get(row.returnLineId) ?? []
    list.push(row)
    out.set(row.returnLineId, list)
  }
  return out
}

/**
 * The check of each line (factory-domain amountCheckOf): its two amounts in force and what its pieces are worth (`value`,
 * minor units; null for a free row or a line without a price). Every field is money: a contract marks it money.price.
 */
export function checkOfLines(lines: readonly { readonly id: string; readonly value: number | null }[], proposals: readonly ProposalRow[]): Map<string, AmountCheck> {
  const byLine = proposalsByLine(proposals.filter((row) => row.withdrawnAt === null))
  return new Map(
    lines.map((line) => {
      const rows = byLine.get(line.id) ?? []
      return [line.id, amountCheckOf({ brand: inForceOf(rows, 'BRAND'), factory: inForceOf(rows, 'FACTORY'), value: line.value })] as const
    }),
  )
}

/**
 * The pieces each line was ASKED for (what its amounts are for, review #15): its own pieces, plus those of the lines split from
 * it after a partial receipt (returns-outcomes/split.ts cuts the parent to what came and a new line takes the rest; the amounts
 * stay on the parent, the split line has none). `lines` = the return's lines with their parent.
 */
export function askedPiecesOf(lines: readonly { readonly id: string; readonly quantity: number; readonly parentLineId: string | null }[]): Map<string, number> {
  const children = new Map<string, string[]>()
  for (const line of lines) if (line.parentLineId) children.set(line.parentLineId, [...(children.get(line.parentLineId) ?? []), line.id])
  const quantityOf = new Map(lines.map((line) => [line.id, line.quantity]))
  const asked = (id: string, seen: Set<string>): number => {
    if (seen.has(id)) return 0
    seen.add(id)
    return (quantityOf.get(id) ?? 0) + (children.get(id) ?? []).reduce((sum, child) => sum + asked(child, seen), 0)
  }
  return new Map(lines.map((line) => [line.id, asked(line.id, new Set())]))
}

/** The currency of a case: its live SOLD rows' (one per return, rma.ts), else the customer's. */
export async function caseCurrencyOf(db: Reader, rma: Pick<AmountCase, 'id' | 'partyId'>): Promise<string | null> {
  const sold = await db.returnLine.findMany({ where: { returnId: rma.id, kind: 'SOLD', removedAt: null }, select: { salesOrderLineId: true, invoiceLineId: true }, orderBy: { seq: 'asc' } })
  const facts = await soldFactsOf(db, sold)
  for (const line of sold) {
    const currency = currencyOf(facts.get(lineKeyOf(line)))
    if (currency) return currency
  }
  const party = await db.party.findUnique({ where: { id: rma.partyId }, select: { currency: true } })
  return party?.currency ?? null
}

/** The currency of a row's amounts (review #16; the guard holds the same). */
export async function amountCurrencyOf(db: Reader, rma: Pick<AmountCase, 'id' | 'partyId'>, line: Pick<AmountLine, 'kind' | 'salesOrderLineId' | 'invoiceLineId'>): Promise<string | null> {
  if (line.kind === 'FREE') return caseCurrencyOf(db, rma)
  return currencyOf((await soldFactsOf(db, [line])).get(lineKeyOf(line)))
}

/** What all the pieces the row was asked for are worth (net, minor units), or null: a free row, or no price known. */
export async function rowValueOf(db: Reader, line: Pick<AmountLine, 'id' | 'returnId' | 'kind' | 'salesOrderLineId' | 'invoiceLineId' | 'quantity'>): Promise<number | null> {
  if (line.kind === 'FREE') return null
  const lines = await db.returnLine.findMany({ where: { returnId: line.returnId, removedAt: null }, select: { id: true, quantity: true, parentLineId: true } })
  return lineValue((await soldFactsOf(db, [line])).get(lineKeyOf(line)), askedPiecesOf(lines).get(line.id) ?? line.quantity)
}

/** A row's money cell (both doors' grid and the answer of an amount write): every field the price grain in its contract. */
export interface AmountCell {
  /** What our credit notes that are out give back for the row (net), and the number of the last one: the customer's door only. */
  readonly credited?: number | null
  readonly creditNote?: string | null
  readonly currency: string | null
  /** What all the pieces the row was asked for are worth (net, minor units); null: a free row, or no price known. */
  readonly lineValue: number | null
  readonly brandAmount: number | null
  readonly factoryAmount: number | null
  readonly amountMatch: AmountCheck['amountMatch']
  readonly amountDiff: number | null
  readonly agreedAmount: number | null
  readonly aboveValue: boolean
  /** When each side's amount in force was given. */
  readonly brandAt: string | null
  readonly factoryAt: string | null
}

/** The lines a money cell is read for (their sold link, pieces and parent). */
export interface CellLine {
  readonly id: string
  readonly returnId: string
  readonly kind: 'SOLD' | 'FREE'
  readonly quantity: number
  readonly parentLineId: string | null
  readonly salesOrderLineId: string | null
  readonly invoiceLineId: string | null
}

/**
 * The money cell of each line of some returns (flat reads; `sold` the lines' sold facts when the caller has them): its currency
 * (review #16), what its asked pieces are worth, the two amounts in force with their check, and when each was given.
 */
export async function amountCellsOf(db: Reader, rmas: readonly Pick<AmountCase, 'id' | 'partyId'>[], lines: readonly CellLine[], sold?: ReadonlyMap<string, SoldFacts>): Promise<Map<string, AmountCell>> {
  const out = new Map<string, AmountCell>()
  if (lines.length === 0) return out
  const facts = sold ?? (await soldFactsOf(db, lines))
  const proposals = await proposalsOf(db, rmas.map((rma) => rma.id))
  const parties = await db.party.findMany({ where: { id: { in: [...new Set(rmas.map((rma) => rma.partyId))] } }, select: { id: true, currency: true } })
  const partyCurrency = new Map(parties.map((party) => [party.id, party.currency]))
  const caseCurrency = new Map<string, string | null>()
  for (const rma of rmas) {
    const first = lines.find((line) => line.returnId === rma.id && line.kind === 'SOLD' && currencyOf(facts.get(lineKeyOf(line))) !== null)
    caseCurrency.set(rma.id, (first ? currencyOf(facts.get(lineKeyOf(first))) : null) ?? partyCurrency.get(rma.partyId) ?? null)
  }
  const askedOf = askedPiecesOf(lines)
  const values = lines.map((line) => ({ id: line.id, value: line.kind === 'FREE' ? null : lineValue(facts.get(lineKeyOf(line)), askedOf.get(line.id) ?? line.quantity) }))
  const checks = checkOfLines(values, proposals)
  const byLine = proposalsByLine(proposals)
  for (const [index, line] of lines.entries()) {
    const check = checks.get(line.id)!
    const rows = byLine.get(line.id) ?? []
    const at = (side: ReturnPriceSide) => {
      const row = inForceOf(rows, side)
      return row ? toUtcIso(row.createdAt) : null
    }
    out.set(line.id, {
      currency: line.kind === 'FREE' ? (caseCurrency.get(line.returnId) ?? null) : currencyOf(facts.get(lineKeyOf(line))),
      lineValue: values[index]!.value,
      ...check,
      brandAt: at('BRAND'),
      factoryAt: at('FACTORY'),
    })
  }
  return out
}

/** A cell as a contract carries it (returns/contract amountCell): every field stated the price grain. */
export const amountCellView = (cell: AmountCell | null | undefined) => asMoney('price', cell ? asMoneyKeys('price', cell) : null)

/** The sums of a case's rows (returns/contract amountSums), in the case's currency (a row in another is left out); null: no row. */
export function amountSumsOf(cells: readonly AmountCell[], currency: string | null) {
  if (cells.length === 0) return asMoney('price', null)
  const same = cells.filter((cell) => cell.currency === currency)
  const total = (pick: (cell: AmountCell) => number | null): number | null => {
    const values = same.map(pick).filter((value): value is number => value !== null)
    return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0)
  }
  return asMoney(
    'price',
    asMoneyKeys('price', {
      currency,
      lineValue: total((cell) => cell.lineValue),
      brandTotal: total((cell) => cell.brandAmount),
      factoryTotal: total((cell) => cell.factoryAmount),
      agreedTotal: total((cell) => cell.agreedAmount),
      rowsNotEqual: cells.filter((cell) => cell.amountMatch === 'NOT_EQUAL').length,
    }),
  )
}

// ---- the lock every amount command takes -------------------------------------------------------------------------------

/**
 * The RMA locked FOR UPDATE (a take-out, a decision or another amount of it waits) and its line of THIS return (else "Return line
 * not found.", like an unknown id); refused in words while the RMA is final, the line taken out or decided.
 */
export async function lockAmountLine(tools: Pick<CommandTools, 'tx'>, returnId: string, lineId: string): Promise<{ status: ReturnStatus; line: AmountLine }> {
  const [locked] = await tools.tx.$queryRaw<{ status: ReturnStatus }[]>`SELECT "status"::text AS "status" FROM "ReturnAuthorisation" WHERE "id" = ${returnId}::uuid FOR UPDATE`
  if (!locked) throw new NotFoundError('Return not found.')
  const line = isUuid(lineId) ? await tools.tx.returnLine.findFirst({ where: { id: lineId, returnId }, select: AMOUNT_LINE_COLUMNS }) : null
  if (!line) throw new NotFoundError('Return line not found.')
  const refusal = amountRefusalOf({ status: locked.status, decided: line.disposition !== null, removed: line.removedAt !== null })
  if (refusal) throw amountRefused(refusal)
  return { status: locked.status, line }
}

// ---- writes (inside the caller's command) -------------------------------------------------------------------------------

/** An amount as its audit keeps it: the amount and the words marked money (the price grain). */
export function proposalAuditView(row: Pick<ProposalRow, 'id' | 'side' | 'amount' | 'currency' | 'note' | 'acceptsId'>) {
  return { proposalId: row.id, side: row.side, amount: markMoney('price', row.amount), currency: row.currency, note: markMoney('price', row.note), acceptsId: row.acceptsId }
}

const announcedIn = new WeakMap<object, Set<string>>()

/** The one event of a command that changed a return's amounts (ids only; once per return and command). */
export function announceAmounts(tools: Pick<CommandTools, 'tx' | 'emit'>, rma: AmountCase): void {
  const seen = announcedIn.get(tools.tx) ?? new Set<string>()
  if (seen.has(rma.id)) return
  seen.add(rma.id)
  announcedIn.set(tools.tx, seen)
  tools.emit({ type: 'return.amounts_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, partyId: rma.partyId } })
}

function auditAmount(tools: Pick<CommandTools, 'audit'>, rma: AmountCase, lineId: string, entry: { readonly action: string; readonly before?: unknown; readonly after?: unknown; readonly reason?: string | undefined }): void {
  tools.audit({ action: entry.action, recordType: PROPOSAL_RECORD, recordId: lineId, companyId: rma.companyId, siteId: rma.siteId, before: entry.before, after: entry.after, ...(entry.reason ? { reason: entry.reason } : {}) })
}

/** One row withdrawn (when, by whom, why: all three, once), audited under `action`. */
async function withdrawRow(tools: CommandTools, rma: AmountCase, row: ProposalRow, reason: string, action: string, who: AmountWho, act: WithdrawAct | null): Promise<void> {
  await tools.tx.returnPriceProposal.update({ where: { id: row.id }, data: { withdrawnAt: tools.now, withdrawnById: actorIdOf(tools), withdrawReason: reason }, select: { id: true } })
  auditAmount(tools, rma, row.returnLineId, { action, before: proposalAuditView(row), after: { proposalId: row.id, withdrawn: true, ...(act ? { act } : {}), ...(who.byPartner ? { byPartner: true } : {}) }, reason })
}

export interface WithdrawHow extends AmountWho {
  /** One side's amount; left out: both sides' (a row taken out). */
  readonly side?: ReturnPriceSide | undefined
  /** The act: its fixed words are stored (review #9) unless `reason` gives a person's own. */
  readonly act: WithdrawAct
  readonly reason?: string | null | undefined
}

/**
 * The line's amounts in force (one side's, or both), withdrawn with the act's fixed words or the person's reason, each audited
 * `returnAmounts.withdraw`; the return announced once when some were. Call it BEFORE inserting a side's new row, and before taking
 * a row out (the guard refuses a taken-out row with an amount in force). Checks no state: the caller locked and checked it.
 */
export async function withdrawInCommand(tools: CommandTools, rma: AmountCase, lineId: string, how: WithdrawHow): Promise<ProposalRow[]> {
  const rows = await tools.tx.returnPriceProposal.findMany({
    where: { returnId: rma.id, returnLineId: lineId, withdrawnAt: null, ...(how.side ? { side: how.side } : {}) },
    select: PROPOSAL_COLUMNS,
    orderBy: [{ side: 'asc' }, { id: 'asc' }],
  })
  const reason = how.reason?.trim() || withdrawReasonOf(how.act)
  for (const row of rows) await withdrawRow(tools, rma, row, reason, 'returnAmounts.withdraw', how, how.reason?.trim() ? null : how.act)
  if (rows.length > 0) announceAmounts(tools, rma)
  return rows
}

async function insertRow(tools: CommandTools, rma: AmountCase, line: AmountLine, row: { readonly side: ReturnPriceSide; readonly amount: number; readonly currency: string; readonly note: string | null; readonly acceptsId: string | null }): Promise<ProposalRow> {
  const id = newId()
  return tools.tx.returnPriceProposal.create({
    data: { id, companyId: rma.companyId, partyId: rma.partyId, returnId: rma.id, returnLineId: line.id, side: row.side, amount: row.amount, currency: row.currency, note: row.note, acceptsId: row.acceptsId, enteredById: actorIdOf(tools), createdAt: tools.now },
    select: PROPOSAL_COLUMNS,
  })
}

const NO_CURRENCY_WORDS = saidAlways('This row has no currency yet (no sold line and no currency on the customer): it takes no amount.', 'Questa riga non ha ancora una valuta (nessuna riga venduta e nessuna valuta sul cliente): non prende un importo.')

/**
 * A side gives its amount for the row (`amount` null: takes its amount away). Its amount in force is withdrawn first (REPLACED or
 * WITHDRAWN), then the new row is inserted in the row's currency. The same amount and words as in force: nothing written (the
 * audit says unchanged). Warns (never refuses) when the amount is above what the row is worth, and when it replaces the other
 * side's accept of this side's amount (the row opens again). The caller took lockAmountLine.
 */
export async function proposeInCommand(tools: CommandTools, rma: AmountCase, line: AmountLine, side: ReturnPriceSide, entry: { readonly amount: number | null; readonly note?: string | null | undefined }, who: AmountWho = {}): Promise<AmountOutcome> {
  const rows = await tools.tx.returnPriceProposal.findMany({ where: { returnId: rma.id, returnLineId: line.id, withdrawnAt: null }, select: PROPOSAL_COLUMNS, orderBy: { id: 'asc' } })
  const own = inForceOf(rows, side)
  const other = inForceOf(rows, otherSide(side))
  const note = entry.note?.trim() || null
  if (entry.amount === null) {
    if (!own) {
      auditAmount(tools, rma, line.id, { action: 'returnAmounts.withdraw', after: { side, unchanged: true, ...(who.byPartner ? { byPartner: true } : {}) } })
      return { proposalId: null, changed: false, warnings: [] }
    }
    await withdrawInCommand(tools, rma, line.id, { side, act: 'WITHDRAWN', byPartner: who.byPartner })
    return { proposalId: null, changed: true, warnings: other?.acceptsId === own.id ? [{ code: 'REOPENED', words: REOPENED_WORDS[otherSide(side)] }] : [] }
  }
  const value = await rowValueOf(tools.tx, line)
  const warnings: AmountOutcome['warnings'][number][] = []
  if (aboveValueOf(entry.amount, value)) warnings.push({ code: 'ABOVE_VALUE', words: ABOVE_VALUE_WORDS })
  if (own && own.amount === entry.amount && (own.note ?? null) === note && own.acceptsId === null) {
    auditAmount(tools, rma, line.id, { action: 'returnAmounts.propose', after: { ...proposalAuditView(own), unchanged: true, ...(who.byPartner ? { byPartner: true } : {}) } })
    return { proposalId: own.id, changed: false, warnings }
  }
  const currency = await amountCurrencyOf(tools.tx, rma, line)
  if (!currency) throw new DomainError('conflict', NO_CURRENCY_WORDS, [{ path: 'body/amount', message: NO_CURRENCY_WORDS }])
  if (own) {
    await withdrawInCommand(tools, rma, line.id, { side, act: 'REPLACED', byPartner: who.byPartner })
    if (other?.acceptsId === own.id) warnings.push({ code: 'REOPENED', words: REOPENED_WORDS[otherSide(side)] })
  }
  const created = await insertRow(tools, rma, line, { side, amount: entry.amount, currency, note, acceptsId: null })
  auditAmount(tools, rma, line.id, { action: 'returnAmounts.propose', after: { ...proposalAuditView(created), ...(who.byPartner ? { byPartner: true } : {}) } })
  announceAmounts(tools, rma)
  return { proposalId: created.id, changed: true, warnings }
}

/**
 * A side takes the other side's amount in force ("Take the factory's amount" / "Accept the brand's"): `seen` = that amount as the
 * person read it (another amount now: STALE). Refused in words when there is nothing to take or the two agree already. The side's
 * own amount in force is withdrawn first (ACCEPTED), then the accept is inserted (acceptsId = the other side's row, same amount
 * and currency): the row reads AGREED. `note` = the words with it (the office's reason). The caller took lockAmountLine.
 */
export async function acceptInCommand(tools: CommandTools, rma: AmountCase, line: AmountLine, side: ReturnPriceSide, seen: number, note: string | null | undefined, who: AmountWho = {}): Promise<AmountOutcome> {
  const rows = await tools.tx.returnPriceProposal.findMany({ where: { returnId: rma.id, returnLineId: line.id, withdrawnAt: null }, select: PROPOSAL_COLUMNS, orderBy: { id: 'asc' } })
  const own = inForceOf(rows, side)
  const other = inForceOf(rows, otherSide(side))
  const refusal = acceptRefusalOf({ own, other, seen })
  if (refusal) throw amountRefused(refusal)
  const taken = other!
  if (own) await withdrawInCommand(tools, rma, line.id, { side, act: 'ACCEPTED', byPartner: who.byPartner })
  const created = await insertRow(tools, rma, line, { side, amount: taken.amount, currency: taken.currency, note: note?.trim() || null, acceptsId: taken.id })
  auditAmount(tools, rma, line.id, { action: 'returnAmounts.accept', after: { ...proposalAuditView(created), ...(who.byPartner ? { byPartner: true } : {}) }, reason: note?.trim() || undefined })
  announceAmounts(tools, rma)
  const value = await rowValueOf(tools.tx, line)
  return { proposalId: created.id, changed: true, warnings: aboveValueOf(taken.amount, value) ? [{ code: 'ABOVE_VALUE', words: ABOVE_VALUE_WORDS }] : [] }
}

/**
 * A side takes back its accept (refused in words when its amount in force is not an accept: NOT_AGREED). The accept is withdrawn
 * with the person's reason (else the fixed TAKEN_BACK words), audited `returnAmounts.takeBack`; the side then has no amount (its
 * own was withdrawn at the accept): the answer says so (WITHDRAW_REASON_WORDS.TAKEN_BACK). The caller took lockAmountLine.
 */
export async function takeBackInCommand(tools: CommandTools, rma: AmountCase, line: AmountLine, side: ReturnPriceSide, reason: string | null | undefined, who: AmountWho = {}): Promise<AmountOutcome> {
  const own = await tools.tx.returnPriceProposal.findFirst({ where: { returnId: rma.id, returnLineId: line.id, side, withdrawnAt: null }, select: PROPOSAL_COLUMNS })
  const refusal = takeBackRefusalOf(own)
  if (refusal) throw amountRefused(refusal)
  const words = reason?.trim() || null
  await withdrawRow(tools, rma, own!, words ?? withdrawReasonOf('TAKEN_BACK'), 'returnAmounts.takeBack', who, words ? null : 'TAKEN_BACK')
  announceAmounts(tools, rma)
  return { proposalId: null, changed: true, warnings: [{ code: 'TAKEN_BACK', words: WITHDRAW_REASON_WORDS.TAKEN_BACK }] }
}

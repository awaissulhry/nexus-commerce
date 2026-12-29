import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { anyOf, can, everyPartyCompanies, reachesEveryParty, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { MARGIN_TARGET_ACTION } from '@nexus/factory-domain/costing/margins/hand-lines'
import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { tellsOfMoney } from '@nexus/factory-domain/sales/order-log/questions'
import { PAYMENT_ACT_STARTS, reasonOfMoney, tellsOfPayment } from '@nexus/factory-domain/sales/order-log/payments'
import { HEARS_MONEY_WAITS, READS_PRICE_WORDS } from '@nexus/factory-domain/sales/orders/money-waits'
import type { CommandTx } from '../../core/command'
import type { AuditValues } from './garment-wall'
import { reasonsOfMoneyChanges } from './money-changes'

/**
 * The rule of an order's own history (modules/sales/orders/log.ts), for the log of everything: GET /audit, a record's history, the search and its export,
 * one entry and its siblings, a record's timeline.
 *
 *   the row     an act of a payment (factory-domain sales/order-log/payments tellsOfPayment; a record that is one) is read by who hears that an order
 *               waits for money; a change of the company's own settings is everybody's row
 *   the words   what was typed about a price, a payment or the credit is read by who reads prices or has the order in hand; for others the row stays
 *               without it: not as its reason, not as the reason of a passed stop inside its values (core/command `overridden`), not as the reason of the
 *               approval that the row is of, nor of the question to the customer that it is of, nor as why an order was changed when the change is about money (./money-changes), and an act of a
 *               payment without its values
 *
 * Asked over the row's own company and customer. A row that names no customer: only by who holds the right for every customer there, or, in the
 * history of ONE record, by who holds it for that record (`of`).
 */
type Reader = FactoryClient | CommandTx
/** Does this right reach the record whose history is read, at this company? */
export type RecordReach = (right: Permission, companyId: string | null) => boolean

/** Records that are a payment themselves: their row is one whatever the act is called (a deposit is asked by the act that confirms its order). */
const PAYMENT_RECORDS: readonly string[] = ['BankLine', 'BankMatch', 'DepositRequest', 'Invoice', 'Payment', 'PaymentAllocation', 'PaymentIntent', 'PaymentWriteOff']
/** Settings of the company, with no customer in them: that one was changed, when and by whom is what a log is for. Their values stay with who reads prices. */
const PAYMENT_SETTINGS: readonly string[] = ['BankAccount', 'DepositCancellationRule', 'InterestReferenceRate', 'ReceivablesSettings', 'TaxCode']

/** A row that is no act of a payment. */
export const NOT_OF_A_PAYMENT: Prisma.AuditLogWhereInput = {
  OR: [{ recordType: { in: [...PAYMENT_SETTINGS] } }, { NOT: { OR: [{ recordType: { in: [...PAYMENT_RECORDS] } }, ...PAYMENT_ACT_STARTS.map((start) => ({ action: { startsWith: start } }))] } }],
}

const heardWhere = (actor: Actor): Prisma.AuditLogWhereInput => anyOf(HEARS_MONEY_WAITS.map((right) => scopeWhere(actor, right, { company: 'companyId', party: 'partyId' }))) as Prisma.AuditLogWhereInput
/** Do they hear of every payment there is? Then nothing is asked of a row. */
export const hearsEveryPayment = (actor: Actor): boolean => Object.keys(heardWhere(actor)).length === 0

/** The scope, less the acts of a payment this person does not hear of. `own`: rows of one record they reach by the record itself. */
export function paymentsHeld(actor: Actor, scope: Prisma.AuditLogWhereInput, own: Prisma.AuditLogWhereInput | null = null): Prisma.AuditLogWhereInput {
  if (hearsEveryPayment(actor)) return scope
  return { AND: [scope, anyOf([NOT_OF_A_PAYMENT, heardWhere(actor), ...(own ? [own] : [])]) as Prisma.AuditLogWhereInput] }
}

/** Is it heard here, by any of the rights? */
export const heardBy = (reach: RecordReach, companyId: string | null): boolean => HEARS_MONEY_WAITS.some((right) => reach(right, companyId))
/** Where a right of the list is held for a record: at which of these companies, for the rows of its history that name no customer. */
export const heardAt = (reach: RecordReach, companies: readonly string[]): string[] => companies.filter((companyId) => heardBy(reach, companyId))

interface MoneyRow extends AuditValues {
  readonly action: string
  readonly companyId?: string | null | undefined
  readonly partyId?: string | null | undefined
  readonly reason?: string | null | undefined
}

/** Why an order aims at another margin (MARGIN_TARGET_ACTION): said to who reads margins. */
const MARGIN_WORDS: readonly Permission[] = [grainPermission('margin') as Permission]

/** May this person read the words of this row? */
function readsWords(actor: Actor, row: MoneyRow, of: RecordReach | null): boolean {
  const { companyId = null, partyId = null } = row
  const rights = row.action === MARGIN_TARGET_ACTION ? MARGIN_WORDS : READS_PRICE_WORDS
  if (companyId !== null && partyId !== null) return rights.some((right) => can(actor, right, { companyId, partyId }))
  if (of) return rights.some((right) => of(right, companyId))
  return rights.some((right) => (companyId === null ? everyPartyCompanies(actor, right) === 'all' : reachesEveryParty(actor, right, { companyId })))
}

const isObject = (value: unknown): value is Record<string, Prisma.JsonValue> => value !== null && typeof value === 'object' && !Array.isArray(value)
/** The values without the typed reason of a passed stop: which stops were passed stays. */
function withoutPassedWords(values: Prisma.JsonValue | null): Prisma.JsonValue | null {
  if (!isObject(values) || !isObject(values.overridden)) return values
  const { reason: _reason, ...overridden } = values.overridden
  return { ...values, overridden }
}
/** The values without what a second person's look at a price keeps in them: its note, its reason, which rule of the price was broken. */
function withoutTyped(values: Prisma.JsonValue | null): Prisma.JsonValue | null {
  if (!isObject(values)) return values
  const { note: _note, reason: _reason, reasons: _reasons, ...rest } = values
  return rest
}

/** The requests for a second person's yes whose words speak of an order's price or a customer's credit. */
export const MONEY_REQUESTS = ['SALES_ORDER', 'SALES_ORDER_CHANGE', 'CREDIT_OVERRIDE', 'CREDIT_WITHOUT_RETURN'] as const
const REQUEST = 'ApprovalTask'
/** The request for a second person's yes to what the office does for a customer: about a question to that customer. */
export const FOR_CUSTOMER = 'BRAND_OVERRIDE'
/** A question to a customer: why it was answered for them, taken back or withdrawn can hold an amount where the question can (factory-domain sales/order-log/questions). */
const QUESTION = 'ApprovalRequest'
/** The second person's look at a price, beside the request's own row: a quote asked, approved, refused or taken back; a change of an order refused; its margin; our own offer to a change the customer asked. */
const PRICE_ACTS: ReadonlySet<string> = new Set(['quotes.askApproval', 'quotes.approve', 'quotes.reject', 'quotes.reopen', 'orders.changeTurnedDown', MARGIN_TARGET_ACTION, 'orders.changeRequestCountered', 'orders.counterChangeRequest'])

/** The note with which a quote's row was put away on Today, on the quote and on the row's own entry. */
const PUT_AWAY = 'insights.resolveRow'
const ofQuotePutAway = (row: MoneyRow): boolean => row.action === PUT_AWAY && (row.recordType === 'Quote' || (isObject(row.after) && typeof row.after.key === 'string' && row.after.key.startsWith('QUOTE_ORDER_WAITS:')))

/** Of these questions to customers, the ones whose words can hold an amount. */
const moneyQuestions = async (db: Reader, ids: readonly string[]): Promise<{ readonly id: string; readonly companyId: string; readonly partyId: string }[]> =>
  ids.length === 0 ? [] : (await db.approvalRequest.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, kind: true, companyId: true, partyId: true } })).filter((question) => tellsOfMoney(question.kind as ApprovalKind))

/** Of these requests for a second person's yes, the ones whose words speak of money: by their kind, or by the question to a customer they are about. */
export async function moneyRequests(db: Reader, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const tasks = await db.approvalTask.findMany({ where: { id: { in: [...new Set(ids)] }, kind: { in: [...MONEY_REQUESTS, FOR_CUSTOMER] } }, select: { id: true, kind: true, recordId: true } })
  const about = new Set((await moneyQuestions(db, tasks.flatMap((task) => (task.kind === FOR_CUSTOMER ? [task.recordId] : [])))).map((question) => question.id))
  return new Set(tasks.filter((task) => task.kind !== FOR_CUSTOMER || about.has(task.recordId)).map((task) => task.id))
}

/** The rows as this person reads them. Rows of a payment they do not hear of are not among them (paymentsHeld). */
export async function wallMoneyWords<R extends MoneyRow>(db: Reader, actor: Actor, rows: readonly R[], of: RecordReach | null = null): Promise<R[]> {
  const asked = rows.filter((row) => row.recordType === REQUEST && !readsWords(actor, row, of)).map((row) => row.recordId)
  const ofMoney = await moneyRequests(db, asked)
  const questions = rows.filter((row) => row.recordType === QUESTION && !readsWords(actor, row, of)).map((row) => row.recordId)
  // Its row names no customer: the right is asked for the question's own.
  const heldQuestions = new Set((await moneyQuestions(db, questions)).filter(({ companyId, partyId }) => !READS_PRICE_WORDS.some((right) => can(actor, right, { companyId, partyId }))).map((question) => question.id))
  // Why an order was changed, where the change is about money.
  const changes = await reasonsOfMoneyChanges(db, rows.flatMap((row) => ('id' in row && row.reason && !readsWords(actor, row, of) ? [{ id: row.id as string, reason: row.reason }] : [])))
  return rows.map((read) => {
    const held = 'id' in read ? changes.get(read.id as string) : undefined
    const row = held === undefined ? read : { ...read, reason: held }
    if (row.recordType === QUESTION && heldQuestions.has(row.recordId)) return { ...row, after: withoutPassedWords(row.after), ...('reason' in row ? { reason: null } : {}) }
    const request = ofMoney.has(row.recordId) && row.recordType === REQUEST
    const price = PRICE_ACTS.has(row.action) || ofQuotePutAway(row)
    const payment = tellsOfPayment(row.action) || PAYMENT_RECORDS.includes(row.recordType)
    if ((!request && !price && !payment && !reasonOfMoney(row)) || readsWords(actor, row, of)) return row
    const after = withoutPassedWords(row.after)
    const values = payment ? { before: null, after: null } : { after: price ? withoutTyped(after) : after }
    return { ...row, ...values, ...('reason' in row ? { reason: null } : {}) }
  })
}

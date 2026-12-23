import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { anyOf, can, everyPartyCompanies, reachesEveryParty, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PAYMENT_ACT_STARTS, reasonOfMoney, tellsOfPayment } from '@nexus/factory-domain/sales/order-log/payments'
import { HEARS_MONEY_WAITS, READS_PRICE_WORDS } from '@nexus/factory-domain/sales/orders/money-waits'
import type { CommandTx } from '../../core/command'
import type { AuditValues } from './garment-wall'

/**
 * The rule of an order's own history (modules/sales/orders/log.ts), for the log of everything: GET /audit, a record's history, the search and its export,
 * one entry and its siblings, a record's timeline.
 *
 *   the row     an act of a payment (factory-domain sales/order-log/payments tellsOfPayment) is read by who hears that an order waits for money
 *   the words   what was typed about a price, a payment or the credit is read by who reads prices or has the order in hand; for others the row stays
 *               without it: not as its reason, not as the reason of a passed stop inside its values (core/command `overridden`), not as the reason of the
 *               approval that the row is of, and an act of a payment without its values
 *
 * Asked over the row's own company and customer. A row that names no customer: only by who holds the right for every customer there, or, in the
 * history of ONE record, by who holds it for that record (`of`).
 */
type Reader = FactoryClient | CommandTx
/** Does this right reach the record whose history is read, at this company? */
export type RecordReach = (right: Permission, companyId: string | null) => boolean

/** A row that is no act of a payment. */
export const NOT_OF_A_PAYMENT: Prisma.AuditLogWhereInput = { NOT: { OR: PAYMENT_ACT_STARTS.map((start) => ({ action: { startsWith: start } })) } }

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

/** May this person read the words of this row? */
function readsWords(actor: Actor, row: MoneyRow, of: RecordReach | null): boolean {
  const { companyId = null, partyId = null } = row
  if (companyId !== null && partyId !== null) return READS_PRICE_WORDS.some((right) => can(actor, right, { companyId, partyId }))
  if (of) return READS_PRICE_WORDS.some((right) => of(right, companyId))
  return READS_PRICE_WORDS.some((right) => (companyId === null ? everyPartyCompanies(actor, right) === 'all' : reachesEveryParty(actor, right, { companyId })))
}

const isObject = (value: unknown): value is Record<string, Prisma.JsonValue> => value !== null && typeof value === 'object' && !Array.isArray(value)
/** The values without the typed reason of a passed stop: which stops were passed stays. */
function withoutPassedWords(values: Prisma.JsonValue | null): Prisma.JsonValue | null {
  if (!isObject(values) || !isObject(values.overridden)) return values
  const { reason: _reason, ...overridden } = values.overridden
  return { ...values, overridden }
}
/** The values of a quote's look without its note and without which rule of the price it broke. */
function withoutQuoteWords(values: Prisma.JsonValue | null): Prisma.JsonValue | null {
  if (!isObject(values)) return values
  const { note: _note, reasons: _reasons, ...rest } = values
  return rest
}

/** The requests for a second person's yes whose words speak of an order's price or a customer's credit. */
const MONEY_REQUESTS = ['SALES_ORDER', 'SALES_ORDER_CHANGE', 'CREDIT_OVERRIDE', 'CREDIT_WITHOUT_RETURN'] as const
const REQUEST = 'ApprovalTask'
/** The second person's look at a quote's price: asked with a note, approved with a note, or refused with a reason. */
const QUOTE_PRICE_ACTS: ReadonlySet<string> = new Set(['quotes.askApproval', 'quotes.approve', 'quotes.reject'])

/** The rows as this person reads them. Rows of a payment they do not hear of are not among them (paymentsHeld). */
export async function wallMoneyWords<R extends MoneyRow>(db: Reader, actor: Actor, rows: readonly R[], of: RecordReach | null = null): Promise<R[]> {
  const asked = rows.filter((row) => row.recordType === REQUEST && !readsWords(actor, row, of)).map((row) => row.recordId)
  const ofMoney = new Set(asked.length === 0 ? [] : (await db.approvalTask.findMany({ where: { id: { in: [...new Set(asked)] }, kind: { in: [...MONEY_REQUESTS] } }, select: { id: true } })).map((task) => task.id))
  return rows.map((row) => {
    const request = ofMoney.has(row.recordId) && row.recordType === REQUEST
    const quote = QUOTE_PRICE_ACTS.has(row.action)
    if ((!request && !quote && !reasonOfMoney(row)) || readsWords(actor, row, of)) return row
    const after = withoutPassedWords(row.after)
    const values = tellsOfPayment(row.action) ? { before: null, after: null } : { after: quote ? withoutQuoteWords(after) : after }
    return { ...row, ...values, ...('reason' in row ? { reason: null } : {}) }
  })
}

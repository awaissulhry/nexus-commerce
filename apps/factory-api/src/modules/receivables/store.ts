import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { inWords, DomainError, ForbiddenError, NotFoundError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, grantsFor, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, businessDayRange, toUtcIso, type BusinessDate, type Clock } from '@nexus/factory-domain/core/time'
import type { ReferenceRate } from '@nexus/factory-domain/receivables/interest'
import { effectiveSettings, type EffectiveSettings, type LateInterestMode, type SettingsRow } from '@nexus/factory-domain/receivables/ladder'
import { instalmentsOf, openInstalments } from '@nexus/factory-domain/receivables/ledger'
import { REMINDER_REFUSALS, type InterestRule, type KnownReminder, type OpenInvoice, type ReminderRefusal, type ReminderStatus } from '@nexus/factory-domain/receivables/reminders'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandSpec, type CommandTools, type CommandTx } from '../../core/command'
import { actorOf, type OfficeContext, type RequestContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { depositsToCarry } from '../payments/deposit-money'
import { OLD_INVOICE, oldInvoicesOf } from '../payments/from-before/owed'
import { reachedSomebody } from '../../platform/email-out/mailbox/came-back'
import { companyDay, readableZone } from '../../core/zones'
import { groupToday, type GroupToday } from '../../core/today'
import { whoMayReadPrices } from '../../platform/portal/tasks/price-sight'

/**
 * The receivables module's reads and seams (B-W2a-55; factory-db money.prisma Invoice, Payment, PaymentAllocation;
 * receivables.prisma PaymentReminder, ReceivablesSettings, Refund): who may see and act (office only, can() on the
 * company owed AND the customer), the open invoices with what is open on each instalment, the settings in force, the
 * customer's advisory lock, the clock (tests fix it) and the refusals in words.
 */

export type Reader = FactoryClient | CommandTx

let clock: Clock = serverClock
/** Tests fix the day the ladder and the ageing count on. */
export function useReceivablesClock(next: Clock | undefined): void {
  clock = next ?? serverClock
}
export const receivablesClock = (): Clock => clock
/** Today at a company: its reminders, stops and collections are due, and its papers dated, by its own clock. */
export const todayAt = (db: Reader, companyId: string): Promise<BusinessDate> => companyDay(db, companyId, clock.now())
/** Today of a list over companies. */
export const todays = (db: Reader): Promise<GroupToday> => groupToday(db, clock.now())

export function receivablesCommand<Result>(caller: CommandCaller, spec: CommandSpec, work: (tools: CommandTools) => Promise<Result>) {
  return runCommand(caller, spec, work, { ...COMMAND_SETTINGS, clock })
}

export function officeContextOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

export interface CustomerScope {
  readonly companyId: string
  readonly partyId: string
}

export const mayOn = (context: OfficeContext, permission: Permission, scope: CustomerScope): boolean => can(actorOf(context), permission, { companyId: scope.companyId, partyId: scope.partyId })

/** 404 when the reader may not see the customer's receivables at all, 403 when they may see but not do this. */
export function assertMay(context: OfficeContext, see: Permission, permission: Permission, scope: CustomerScope | null, what = 'Customer'): asserts scope is CustomerScope {
  if (!scope || !mayOn(context, see, scope)) throw new NotFoundError(`${what} not found.`)
  if (!mayOn(context, permission, scope)) throw new ForbiddenError()
}

/** May act on the tenant-wide settings: only a grant over every company. */
export function mayEveryCompany(context: OfficeContext, permission: Permission): boolean {
  return grantsFor(actorOf(context), permission).some((grant) => grant.companies === 'all')
}

export const holdsPrice = (context: RequestContext): boolean => context.audience === 'system' || (context.audience === 'office' && heldGrains(actorOf(context)).has('price'))

export const refused = (code: ReminderRefusal, path = `reminder/${code}`, words: string = REMINDER_REFUSALS[code]): DomainError => new DomainError('conflict', words, [{ path, message: words }])

/** The customer's advisory lock (the ladder, a reminder by hand, every reminder move): one writer per company and customer. */
export async function lockCustomer(tx: CommandTx, tenantId: string, scope: CustomerScope): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.receivables.customer', ${tenantId}::uuid::text, ${scope.companyId}::uuid::text, ${scope.partyId}::uuid::text), 0))`
}

export function tenantIdOf(context: RequestContext): string {
  const tenantId = 'tenantId' in context ? context.tenantId : undefined
  if (!tenantId) throw new Error('receivables: a command outside a tenant')
  return tenantId
}

// ---- the settings in force ---------------------------------------------------------------------------------------------------

export const SETTINGS_COLUMNS = {
  id: true,
  companyId: true,
  version: true,
  remindersEnabled: true,
  ladder: true,
  lateInterestMode: true,
  lateInterestAgreedPct: true,
  recoveryChargeAmount: true,
  minimumAmount: true,
  updatedAt: true,
} as const satisfies Prisma.ReceivablesSettingsSelect
export type SettingsRecord = Prisma.ReceivablesSettingsGetPayload<{ select: typeof SETTINGS_COLUMNS }>

export const settingsRowOf = (row: SettingsRecord): SettingsRow => ({
  id: row.id,
  companyId: row.companyId,
  version: row.version,
  remindersEnabled: row.remindersEnabled,
  ladder: row.ladder,
  lateInterestMode: row.lateInterestMode as LateInterestMode,
  lateInterestAgreedPct: row.lateInterestAgreedPct === null ? null : row.lateInterestAgreedPct.toFixed(4).replace(/\.?0+$/, ''),
  recoveryChargeAmount: row.recoveryChargeAmount,
  minimumAmount: row.minimumAmount,
})

/** The company's row and the tenant-wide one (row-level security keeps them the tenant's). */
export async function settingsRows(db: Reader, companyId: string | null): Promise<{ company: SettingsRecord | null; tenant: SettingsRecord | null }> {
  const rows = await db.receivablesSettings.findMany({ where: { OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] }, select: SETTINGS_COLUMNS })
  return { company: companyId ? (rows.find((row) => row.companyId === companyId) ?? null) : null, tenant: rows.find((row) => row.companyId === null) ?? null }
}

export async function settingsFor(db: Reader, companyId: string): Promise<EffectiveSettings> {
  const rows = await settingsRows(db, companyId)
  return effectiveSettings(rows.company ? settingsRowOf(rows.company) : null, rows.tenant ? settingsRowOf(rows.tenant) : null)
}

/** A Decimal(7,4) percentage as the domain reads it: a plain decimal string, trailing zeros dropped. */
export const pctText = (value: { toFixed(places: number): string }): string => value.toFixed(4).replace(/\.?0+$/, '')

/** The half-year reference rates of statutory interest (B-W2b-21; tenant-wide, row-level security keeps them the tenant's). */
export async function interestRatesOf(db: Reader): Promise<ReferenceRate[]> {
  const rows = await db.interestReferenceRate.findMany({ select: { halfYearStart: true, referenceRatePct: true, addedPointsPct: true }, orderBy: { halfYearStart: 'asc' } })
  return rows.map((row) => ({ halfYearStart: businessDate(row.halfYearStart, 'UTC'), referenceRatePct: pctText(row.referenceRatePct), addedPointsPct: pctText(row.addedPointsPct) }))
}

/** The company's interest rule as the ladder applies it: STATUTORY reads the half-year rates (one query only then). */
export async function interestRuleFor(db: Reader, settings: Pick<EffectiveSettings, 'lateInterestMode' | 'lateInterestAgreedPct'>): Promise<InterestRule> {
  return { mode: settings.lateInterestMode, agreedPct: settings.lateInterestAgreedPct, ...(settings.lateInterestMode === 'STATUTORY' ? { rates: await interestRatesOf(db) } : {}) }
}

// ---- open invoices ---------------------------------------------------------------------------------------------------------

export interface OpenInvoiceRow extends OpenInvoice {
  readonly companyId: string
  readonly partyId: string
  readonly docType: string
  readonly gross: number
  readonly settled: number
  readonly salesOrderId: string | null
  /** The first bank account its payment terms name (for the reminder's text). */
  readonly iban: string | null
}

export interface OpenFilter {
  readonly companyId?: string | null
  readonly partyId?: string | null
  readonly invoiceIds?: readonly string[] | null
  readonly salesOrderId?: string | null
  /**
   * Also what was open on the first day here (payments/from-before): what a customer owes is one sum. Only for a reader that counts or names it; never
   * for one that sends a paper, asks a bank or opens an invoice of ours: there is none. Its docType is FROM_BEFORE, its id its request's.
   */
  readonly fromBefore?: boolean
  /** Counted as of the end of this day on the clock of the invoice's company: credit notes issued and allocations made by then (default: its today). */
  readonly asOf?: BusinessDate | GroupToday
}

const ibanOf = (terms: unknown): string | null => {
  const installments = terms && typeof terms === 'object' ? (terms as { installments?: unknown }).installments : null
  if (!Array.isArray(installments)) return null
  for (const entry of installments) {
    const iban = entry && typeof entry === 'object' ? (entry as { iban?: unknown }).iban : null
    if (typeof iban === 'string' && iban.trim() !== '') return iban.trim()
  }
  return null
}

/**
 * The issued TD01/TD24 invoices (B-W2b-GB02, G150: and TD05 debit notes) that still ask money as of a day (gross − issued credit notes − allocations − B-W2b-393's
 * UNDERPAYMENT write-offs, the same sums as payments' open items), oldest first, each with its instalments and what is open on them. Row-level security
 * keeps them the tenant's; the caller filters by its grants (can()).
 *
 * `depositToCarry` (payments' `depositsToCarry`): also money of a deposit that came after the goods left or were invoiced; not on an invoice a
 * person took that money off again: it does not go onto it by itself, so its reminders do not wait for it.
 * B-W2b-21 (B-W2a-61's note): it marks an invoice of an order (its own salesOrderId, or the order of one of
 * its lines) that has a PAID deposit request issuing no deposit invoice (NONE: an EU business with a VIES proof) whose
 * allocations still hold money — the deposit is not carried onto an invoice yet (payments' carry reverses the request's
 * allocation and places the same money on the invoice, netting the request to 0). The ladder holds such an invoice.
 */
export async function openInvoices(db: Reader, filter: OpenFilter): Promise<OpenInvoiceRow[]> {
  const asked = filter.asOf ?? (await todays(db))
  const days = (await db.company.findMany({ where: filter.companyId ? { id: filter.companyId } : {}, select: { id: true, timezone: true } })).map(({ id, timezone }) => {
    const asOf = typeof asked === 'string' ? asked : asked.of(id)
    return { id, asOf, end: toUtcIso(businessDayRange(asOf, readableZone(timezone)).end) }
  })
  const ids = filter.invoiceIds && filter.invoiceIds.length > 0 ? [...filter.invoiceIds] : null
  const rows = await db.$queryRaw<
    { id: string; companyId: string; partyId: string; number: string | null; docType: string; issueDate: Date; currency: string; grossTotal: number; paymentTerms: unknown; salesOrderId: string | null; lineOrderIds: string[] | null; credited: bigint | null; allocated: bigint | null; written: bigint | null }[]
  >`
    SELECT i.id, i."companyId", i."buyerPartyId" AS "partyId", i.number, i."docType"::text AS "docType", i."issueDate", i.currency, i."grossTotal", i."paymentTerms", i."salesOrderId",
           ARRAY(SELECT DISTINCT o."orderId" FROM "InvoiceLine" l JOIN "SalesOrderLine" o ON o."tenantId" = l."tenantId" AND o.id = l."salesOrderLineId" WHERE l."invoiceId" = i.id) AS "lineOrderIds",
           c.credited, a.allocated, w.written
      FROM "Invoice" i
      JOIN unnest(${days.map((day) => day.id)}::uuid[], ${days.map((day) => day.asOf)}::date[], ${days.map((day) => day.end)}::timestamptz[]) AS d("companyId", "asOf", "end") ON d."companyId" = i."companyId"
      LEFT JOIN LATERAL (SELECT sum(cn."grossTotal") AS credited FROM "Invoice" cn
                          WHERE cn."creditOfId" = i.id AND cn."docType" = 'TD04' AND cn.status <> 'DRAFT' AND cn."issueDate" <= d."asOf") c ON true
      LEFT JOIN LATERAL (SELECT sum(pa.amount) AS allocated FROM "PaymentAllocation" pa
                          WHERE pa."invoiceId" = i.id AND pa."createdAt" < d."end") a ON true
      -- B-W2b-393: a small difference written off on the invoice's allocations (UNDERPAYMENT) is settled too.
      LEFT JOIN LATERAL (SELECT sum(wo.amount) AS written FROM "PaymentWriteOff" wo JOIN "PaymentAllocation" wa ON wa."tenantId" = wo."tenantId" AND wa.id = wo."allocationId"
                          WHERE wa."invoiceId" = i.id AND wo.kind = 'UNDERPAYMENT' AND wo."createdAt" < d."end") w ON true
     WHERE i."docType" IN ('TD01', 'TD24', 'TD05') AND i.status <> 'DRAFT' AND i."issueDate" <= d."asOf"
       AND (${filter.companyId ?? null}::uuid IS NULL OR i."companyId" = ${filter.companyId ?? null}::uuid)
       AND (${filter.partyId ?? null}::uuid IS NULL OR i."buyerPartyId" = ${filter.partyId ?? null}::uuid)
       AND (${filter.salesOrderId ?? null}::uuid IS NULL OR i."salesOrderId" = ${filter.salesOrderId ?? null}::uuid)
       AND (${ids}::uuid[] IS NULL OR i.id = ANY(${ids}::uuid[]))
       AND i."grossTotal" - coalesce(c.credited, 0) - coalesce(a.allocated, 0) - coalesce(w.written, 0) > 0
     ORDER BY i."issueDate", i.number, i.id`
  const old = filter.fromBefore && !ids && !filter.salesOrderId ? await openFromBefore(db, filter, days) : []
  const carrying = await depositsToCarry(db, rows.flatMap((row) => [...(row.salesOrderId ? [row.salesOrderId] : []), ...(row.lineOrderIds ?? [])]))
  const own = rows.map((row) => {
    const issueDate = businessDate(row.issueDate, 'UTC')
    const settled = Number(row.credited ?? 0n) + Number(row.allocated ?? 0n) + Number(row.written ?? 0n)
    const { instalments, dueDateKnown } = instalmentsOf(row.paymentTerms, row.grossTotal, issueDate)
    return {
      id: row.id,
      companyId: row.companyId,
      partyId: row.partyId,
      number: row.number ?? '',
      docType: row.docType,
      issueDate,
      currency: row.currency,
      gross: row.grossTotal,
      settled,
      dueDateKnown,
      instalments: openInstalments(instalments, settled),
      salesOrderId: row.salesOrderId,
      iban: ibanOf(row.paymentTerms),
      depositToCarry: [row.salesOrderId, ...(row.lineOrderIds ?? [])].some((orderId) => orderId !== null && (carrying.get(orderId) ?? []).some((entry) => !entry.notOnto.has(row.id))),
    }
  })
  return old.length === 0 ? own : [...own, ...old].sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.number.localeCompare(b.number) || a.id.localeCompare(b.id))
}

/** The invoices of before the first day here that a customer still owes (payments/from-before), as open invoices: what is open of each, due on its day. */
async function openFromBefore(db: Reader, filter: OpenFilter, days: readonly { readonly id: string; readonly asOf: string; readonly end: string }[]): Promise<OpenInvoiceRow[]> {
  return (await oldInvoicesOf(db, { companyIds: days.map((day) => day.id), partyId: filter.partyId })).flatMap((row) => {
    const day = days.find((entry) => entry.id === row.companyId)!
    const settled = row.placed.filter((entry) => entry.createdAt < new Date(day.end)).reduce((sum, entry) => sum + entry.amount, 0)
    if (row.day > day.asOf || row.amount - settled <= 0) return []
    const { id, companyId, partyId, number, currency, amount } = row
    return [{ id, companyId, partyId, number, currency, docType: OLD_INVOICE, issueDate: row.day, gross: amount, settled, dueDateKnown: true, instalments: openInstalments([{ dueDate: row.due, amount }], settled), salesOrderId: null, iban: null, depositToCarry: false }]
  })
}

// ---- reminders -------------------------------------------------------------------------------------------------------------

export const REMINDER_COLUMNS = {
  id: true,
  companyId: true,
  partyId: true,
  level: true,
  action: true,
  invoiceIds: true,
  amountDue: true,
  interestAmount: true,
  currency: true,
  oldestDueDate: true,
  language: true,
  subject: true,
  body: true,
  status: true,
  approvedAt: true,
  approvedById: true,
  sentAt: true,
  callNote: true,
  skippedAt: true,
  skippedById: true,
  skipReason: true,
  cancelledAt: true,
  cancelReason: true,
  version: true,
  createdAt: true,
  createdById: true,
  // The day it was prepared or sent is the company's.
  company: { select: { timezone: true } },
} as const satisfies Prisma.PaymentReminderSelect
export type ReminderRow = Prisma.PaymentReminderGetPayload<{ select: typeof REMINDER_COLUMNS }>

type ReminderMail = Pick<KnownReminder, 'mail' | 'leftOn'>

/**
 * What became of the mails of reminders that were sent: one that still waits (the mailbox rests, the day's number is reached), one that never
 * reached the customer (it failed, came back or was taken back), and the day one left when that was later than the press. A reminder without
 * a word here went as it was sent.
 */
export async function reminderMailsOf(db: Reader, reminders: readonly Pick<ReminderRow, 'id' | 'status' | 'action' | 'sentAt' | 'company'>[]): Promise<Map<string, ReminderMail>> {
  const sent = reminders.filter((row) => row.status === 'SENT' && row.action === 'EMAIL')
  const mails = sent.length === 0 ? [] : await db.emailOutbound.findMany({ where: { recordType: 'PaymentReminder', recordId: { in: sent.map((row) => row.id) } }, orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }], select: { id: true, recordId: true, status: true, sentAt: true, failureCode: true, to: true, cc: true, bcc: true } })
  const known = new Map<string, ReminderMail>()
  for (const row of sent) {
    // The newest: a mail that failed may have been sent again.
    const mail = mails.filter((entry) => entry.recordId === row.id).at(-1)
    if (!mail) continue
    if (mail.status === 'QUEUED' || mail.status === 'SENDING') known.set(row.id, { mail: 'WAITS' })
    // No answer came: it may have arrived. A person decides; it is never asked again by itself.
    else if (mail.status === 'FAILED' && mail.failureCode === 'NOT_SURE') continue
    // One of several addresses was wrong: who got it is not asked the same again. The mail says so, and goes to the corrected address only.
    else if (mail.status === 'FAILED' || mail.status === 'WITHDRAWN' || (mail.status === 'BOUNCED' && !(await reachedSomebody(db, mail)))) known.set(row.id, { mail: 'NOT_HEARD' })
    else {
      const leftOn = mail.sentAt ? businessDate(mail.sentAt, readableZone(row.company.timezone)) : null
      if (leftOn && row.sentAt && leftOn > businessDate(row.sentAt, readableZone(row.company.timezone))) known.set(row.id, { leftOn })
    }
  }
  return known
}

export const knownReminderOf = (row: Pick<ReminderRow, 'id' | 'level' | 'status' | 'invoiceIds' | 'amountDue' | 'currency' | 'createdAt' | 'createdById' | 'oldestDueDate' | 'company'> & { readonly sentAt?: Date | null }, mail?: ReminderMail): KnownReminder => ({
  ...mail,
  ...(row.sentAt ? { sentOn: businessDate(row.sentAt, readableZone(row.company.timezone)) } : {}),
  id: row.id,
  level: row.level,
  status: row.status as ReminderStatus,
  invoiceIds: row.invoiceIds,
  amountDue: row.amountDue,
  currency: row.currency,
  preparedOn: businessDate(row.createdAt, readableZone(row.company.timezone)),
  byHand: row.createdById !== null,
  oldestDueDate: businessDate(row.oldestDueDate, 'UTC'),
})

export async function readReminder(db: Reader, reminderId: string): Promise<ReminderRow | null> {
  if (!isUuid(reminderId)) return null
  return db.paymentReminder.findUnique({ where: { id: reminderId }, select: REMINDER_COLUMNS })
}

/** The reminder the office may see (else 404) and act on with `permission` (else 403). */
export async function officeReminder(caller: CommandCaller, reminderId: string, see: Permission, permission: Permission): Promise<ReminderRow> {
  const context = officeContextOf(caller)
  const row = await caller.withClient((client) => readReminder(client, reminderId))
  assertMay(context, see, permission, row, 'Reminder')
  return row!
}

/** The reminder locked for the command, at the version the caller read (409 when it moved on). */
export async function lockReminder(tx: CommandTx, reminderId: string, expectedVersion: number, path = 'version'): Promise<ReminderRow> {
  await tx.$queryRaw`SELECT id FROM "PaymentReminder" WHERE id = ${reminderId}::uuid FOR UPDATE`
  const row = await tx.paymentReminder.findUnique({ where: { id: reminderId }, select: REMINDER_COLUMNS })
  if (!row) throw new NotFoundError('Reminder not found.')
  if (row.version !== expectedVersion) {
    throw new DomainError('conflict', `This reminder changed since it was read (version ${expectedVersion}); it is now at version ${row.version}. Reload it and try again.`, [{ path, ...inWords(`The current version is ${row.version}.`, `La versione di adesso è ${row.version}.`) }], { en: `This reminder changed since it was read (version ${expectedVersion}); it is now at version ${row.version}. Reload it and try again.`, it: `Qualcuno ha cambiato questo sollecito proprio ora (versione ${expectedVersion}, adesso ${row.version}): apri di nuovo la pagina e riprova.` })
  }
  return row
}

/** The customer's reminders the ladder reads: every open one, and those that name one of its open invoices. */
export async function remindersOf(db: Reader, scope: CustomerScope, invoiceIds: readonly string[]): Promise<ReminderRow[]> {
  return db.paymentReminder.findMany({
    where: { companyId: scope.companyId, partyId: scope.partyId, OR: [{ status: { in: ['PREPARED', 'APPROVED'] } }, ...(invoiceIds.length > 0 ? [{ invoiceIds: { hasSome: [...invoiceIds] } }] : [])] },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: REMINDER_COLUMNS,
  })
}

/** The people named on rows, by id (office users). */
export async function peopleOf(db: Reader, ids: readonly (string | null)[]): Promise<Map<string, string | null>> {
  const wanted = [...new Set(ids.filter((value): value is string => value !== null))]
  if (wanted.length === 0) return new Map()
  const users = await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } })
  return new Map(users.map((user) => [user.id, user.displayName]))
}

/** The customer's contacts that receive invoices, with an address (a statement or reminder e-mail goes to them). */
export async function invoiceContactsOf(db: Reader, { companyId, partyId }: { readonly companyId: string; readonly partyId: string }): Promise<{ name: string; email: string }[]> {
  const contacts = await db.partyContact.findMany({ where: { partyId, status: 'ACTIVE', roles: { has: 'INVOICES' }, email: { not: null } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { name: true, email: true } })
  const may = await whoMayReadPrices(db, { companyId, partyId }, contacts)
  return may.filter((contact) => contact.email && contact.email.trim() !== '').map((contact) => ({ name: contact.name, email: contact.email!.trim() }))
}

export async function senderOf(db: Reader, context: OfficeContext) {
  const user = await db.user.findUnique({ where: { id: context.actorId }, select: { displayName: true, email: true } })
  return { userId: context.actorId, name: user?.displayName ?? 'Amministrazione', email: user?.email ?? null }
}

export const COMPANY_REF = { id: true, code: true, legalName: true, currency: true } as const
export const PARTY_REF = { id: true, code: true, legalName: true, tradeName: true, language: true, companyId: true } as const

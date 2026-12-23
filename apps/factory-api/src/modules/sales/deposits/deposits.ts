import type { CompanyAccount } from '@nexus/factory-domain/sales/deposits/bank'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { depositRequestFor, depositReference, paymentInstructions, type DepositDraft, type PaymentInstructions } from '@nexus/factory-domain/sales/deposits/deposits'
import { quoteDocumentNumber } from '@nexus/factory-domain/sales/quotes/document'
import type { DepositKind } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CustomerTaxProfile } from '@nexus/factory-domain/tax/vat-treatment'
import type { CommandTools, CommandTx } from '../../../core/command'

/**
 * Deposit requests (B-W1-24; SAL-195, FIN-066; Q12: an acconto paid by bank transfer): the sales module's commands on
 * DepositRequest (factory-db sales.prisma; the …_sales_guards trigger holds its states for every login).
 *
 *   request    `requestDepositInCommand`: the request of an ACCEPTED quote version, OPEN, from the version's percent,
 *              kind and amount, due DEPOSIT_DUE_DAYS after the acceptance, with the VAT rules' fiscal decision
 *              (factory-domain sales/deposits). Once per version: called by the system step after an acceptance
 *              (quotes/after-acceptance.ts), which the office role (factory_runtime) runs — a link session may not
 *              insert a request.
 *   paid       `markDepositPaid`: OPEN → PAID when the payments allocated cover it, inside the payments command that
 *              allocated (payments.ts allocateInCommand, under the request's money lock). Moved here from
 *              modules/payments (B-W1-28 kept it there until sales had its own).
 *   pay how    `depositBankDetailsFor` (= `companyBankDetails`, the Company row's bank account): the
 *              account for the instructions; null when the company has none (the page and the mail say they follow).
 *              The account itself is kept by bank.ts (a step-up each time).
 */

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

export const DEPOSIT_COLUMNS = {
  id: true,
  companyId: true,
  partyId: true,
  quoteVersionId: true,
  orderId: true,
  kind: true,
  depositPct: true,
  currency: true,
  amount: true,
  dueDate: true,
  fiscalDocument: true,
  fiscalRule: true,
  status: true,
  paidAt: true,
  version: true,
  createdAt: true,
} as const satisfies Prisma.DepositRequestSelect
export type DepositRow = Prisma.DepositRequestGetPayload<{ select: typeof DEPOSIT_COLUMNS }>

/**
 * B-W2a-F2: an order's deposit — a request no before-shipping step names. A BEFORE_SHIPPING step of the payment schedule
 * has a request of its own (the balance paid before the goods leave, invoiced as an advance), which is not the deposit
 * production waits for: every "is the deposit paid?" read (the release gate, the orders list's deposit state and filter,
 * Today's flow) takes only these. Requests made before the schedule existed are deposits.
 */
export const ORDER_DEPOSIT_ONLY = { milestones: { none: { kind: 'BEFORE_SHIPPING' } } } as const satisfies Prisma.DepositRequestWhereInput

const day = (value: Date): string => value.toISOString().slice(0, 10)

/** A deposit request as the office and its customer read it (the price grain marks the amount in the contracts). */
export function depositViewOf(row: DepositRow) {
  return {
    id: row.id,
    quoteVersionId: row.quoteVersionId,
    orderId: row.orderId,
    kind: row.kind as DepositKind,
    depositPct: row.depositPct === null ? null : decimalText(row.depositPct.toString()),
    currency: row.currency,
    amount: row.amount,
    dueDate: day(row.dueDate),
    fiscalDocument: row.fiscalDocument,
    fiscalRule: row.fiscalRule,
    status: row.status,
    paidAt: row.paidAt === null ? null : toUtcIso(row.paidAt),
    createdAt: toUtcIso(row.createdAt),
  }
}
export type DepositView = ReturnType<typeof depositViewOf>

/** The deposit request of a quote version, if one was made (one per version). */
export const depositOfVersion = (db: FactoryClient | CommandTx, versionId: string): Promise<DepositRow | null> =>
  db.depositRequest.findFirst({ where: { quoteVersionId: versionId }, select: DEPOSIT_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })

export interface AcceptedVersion {
  readonly id: string
  readonly quoteId: string
  readonly companyId: string
  readonly partyId: string
  readonly currency: string
  readonly depositPct: string | null
  readonly depositKind: DepositKind | null
  readonly depositAmount: number | null
  /** The acceptance's day (Europe/Rome): the due date counts from it. */
  readonly acceptedOn: string
  /** B-W2a-19: the days it is due after the acceptance (the quote's payment terms); default DEPOSIT_DUE_DAYS. */
  readonly depositDueDays?: number | undefined
}

/**
 * Inside a command of the office or system context: the version's deposit request, made OPEN when it asks one and none
 * exists yet (the caller holds the version's row lock). Returns the request (made now or before), or null when the
 * version asks no deposit.
 */
export async function requestDepositInCommand(tools: CommandTools, version: AcceptedVersion, profile: CustomerTaxProfile | null): Promise<{ row: DepositRow; created: boolean; draft: DepositDraft | null } | null> {
  const existing = await depositOfVersion(tools.tx, version.id)
  if (existing) return { row: existing, created: false, draft: null }
  const draft = depositRequestFor({ depositPct: version.depositPct, depositKind: version.depositKind, depositAmount: version.depositAmount, currency: version.currency }, version.acceptedOn, profile, version.depositDueDays)
  if (!draft) return null
  const id = newId()
  const row = await tools.tx.depositRequest.create({
    data: {
      id,
      companyId: version.companyId,
      partyId: version.partyId,
      quoteVersionId: version.id,
      kind: draft.kind,
      depositPct: draft.depositPct,
      currency: draft.currency,
      amount: draft.amount,
      dueDate: new Date(`${draft.dueDate}T00:00:00.000Z`),
      fiscalDocument: draft.fiscalDocument,
      fiscalRule: draft.fiscalRule,
      createdAt: tools.now,
      updatedAt: tools.now,
      createdById: actorIdOf(tools),
    },
    select: DEPOSIT_COLUMNS,
  })
  tools.audit({
    action: 'sales.deposits.request',
    recordType: 'DepositRequest',
    recordId: id,
    companyId: version.companyId,
    after: {
      quoteVersionId: version.id,
      kind: draft.kind,
      depositPct: draft.depositPct,
      currency: draft.currency,
      amount: markMoney('price', draft.amount),
      dueDate: draft.dueDate,
      fiscalDocument: draft.fiscalDocument,
      fiscalRule: draft.fiscalRule,
      reason: draft.reason,
      status: 'OPEN',
    },
  })
  tools.emit({
    type: 'deposit_request.created',
    subject: id,
    companyId: version.companyId,
    payload: { depositRequestId: id, quoteId: version.quoteId, versionId: version.id, partyId: version.partyId, fiscalDocument: draft.fiscalDocument, dueDate: draft.dueDate },
  })
  return { row, created: true, draft }
}

/**
 * The deposit request is PAID (its allocations cover it). Inside the command that allocated, under the request's money
 * lock (payments/locks.ts); the request's own version moves (an open edit of it sees the change). The …_sales_guards
 * trigger allows OPEN → PAID with its paidAt.
 */
export async function markDepositPaid(
  tools: CommandTools,
  request: { id: string; companyId: string; partyId: string; orderId: string | null },
  // B-OM-016 (order money tab, lead L1): PAID by hand with less than asked (accept short): the short part, why, in the audit.
  byHand: { readonly acceptedShort: Record<string, unknown> } | null = null,
): Promise<void> {
  const { count } = await tools.tx.depositRequest.updateMany({ where: { id: request.id, status: 'OPEN' }, data: { status: 'PAID', paidAt: tools.now, version: { increment: 1 } } })
  if (count !== 1) return
  tools.audit({ action: 'payments.depositPaid', recordType: 'DepositRequest', recordId: request.id, companyId: request.companyId, before: { status: 'OPEN' }, after: { status: 'PAID', paidAt: toUtcIso(tools.now), ...(byHand ? { acceptedShort: byHand.acceptedShort } : {}) } })
  tools.emit({ type: 'payment.deposit_paid', subject: request.id, companyId: request.companyId, payload: { depositRequestId: request.id, partyId: request.partyId, orderId: request.orderId } })
}

/**
 * A deposit said paid by mistake is asked for again (its money comes off it in the same command, and no deposit invoice of it stands: the
 * database holds both). Called before the money's rows are written: money only comes off a deposit that is not PAID. Its steps on the
 * order's plan open again with it. The step follows here, not by the worker: nobody reads a paid step of an unpaid deposit in between.
 */
export async function reopenDepositInCommand(tools: CommandTools, requestId: string, reason: string): Promise<boolean> {
  const request = await tools.tx.depositRequest.findUnique({ where: { id: requestId }, select: { id: true, companyId: true, partyId: true, orderId: true, status: true, paidAt: true } })
  if (!request || request.status !== 'PAID') return false
  // The database opens a paid deposit only for the command that names itself (…_deposit_money_onto_goods_invoice_guards).
  const why = reason.trim().length >= 3 ? reason.trim().slice(0, 500) : 'Its money was taken back.'
  await tools.tx.$queryRaw`SELECT "factory_override_allow"(ARRAY['TAKE_BACK_PAID']::text[], ${why}) AS ok`
  await tools.tx.depositRequest.update({ where: { id: request.id }, data: { status: 'OPEN', paidAt: null, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'payments.depositReopened', recordType: 'DepositRequest', recordId: request.id, companyId: request.companyId, reason, before: { status: 'PAID', paidAt: request.paidAt ? toUtcIso(request.paidAt) : null }, after: { status: 'OPEN' } })
  tools.emit({ type: 'payment.deposit_reopened', subject: request.id, companyId: request.companyId, payload: { depositRequestId: request.id, partyId: request.partyId, orderId: request.orderId } })
  const steps = await tools.tx.salesOrderMilestone.findMany({ where: { depositRequestId: request.id, status: 'PAID' }, select: { id: true, orderId: true, companyId: true, partyId: true, order: { select: { number: true } } }, orderBy: { id: 'asc' } })
  for (const step of steps) {
    await tools.tx.salesOrderMilestone.update({ where: { id: step.id }, data: { status: 'OPEN', paidAt: null, updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.scheduleReopened', recordType: 'SalesOrder', recordId: step.orderId, companyId: step.companyId, reason, before: { milestoneId: step.id, status: 'PAID' }, after: { milestoneId: step.id, status: 'OPEN', depositRequestId: request.id } })
    tools.emit({ type: 'sales_order.schedule_changed', subject: step.orderId, companyId: step.companyId, payload: { orderId: step.orderId, number: step.order.number, change: 'REOPENED', milestoneIds: [step.id], partyId: step.partyId } })
  }
  return true
}

export const REST_ON_INVOICE = 'The goods are invoiced: their invoice asks for the rest.'

/**
 * Inside a command that holds these requests' money locks: they stop asking (OPEN → WAIVED, with why), with the steps of the plan that name
 * them and those nobody asked for yet (`beforeShipping`: those of "pay before shipping" too); the invoice of the goods asks for the rest
 * (payments/deposit-asked decides when).
 */
export async function restOnGoodsInvoiceInCommand(tools: CommandTools, orderId: string, requestIds: readonly string[], beforeShipping: boolean): Promise<string[]> {
  const { tx, now } = tools
  const order = await tx.salesOrder.update({ where: { id: orderId }, data: { updatedAt: now, version: { increment: 1 } }, select: { id: true, number: true, companyId: true, partyId: true } })
  const requests = await tx.depositRequest.findMany({ where: { id: { in: [...requestIds] }, orderId, status: 'OPEN' }, select: { id: true }, orderBy: { id: 'asc' } })
  const steps = await tx.salesOrderMilestone.findMany({
    where: { orderId, status: 'OPEN', kind: { in: ['DEPOSIT', ...(beforeShipping ? (['BEFORE_SHIPPING'] as const) : [])] }, OR: [{ depositRequestId: null }, { depositRequestId: { in: requests.map((row) => row.id) } }] },
    select: { id: true, kind: true, depositRequestId: true },
    orderBy: { id: 'asc' },
  })
  for (const step of steps) await tx.salesOrderMilestone.update({ where: { id: step.id }, data: { status: 'WAIVED', statusNote: REST_ON_INVOICE, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  for (const request of requests) {
    const milestoneIds = steps.filter((step) => step.depositRequestId === request.id).map((step) => step.id)
    await tx.depositRequest.update({ where: { id: request.id }, data: { status: 'WAIVED', statusNote: REST_ON_INVOICE, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.waiveDeposit', recordType: 'DepositRequest', recordId: request.id, companyId: order.companyId, before: { status: 'OPEN' }, after: { status: 'WAIVED', orderId, milestoneIds }, reason: REST_ON_INVOICE })
    tools.emit({ type: 'deposit_request.waived', subject: request.id, companyId: order.companyId, payload: { depositRequestId: request.id, orderId, number: order.number, partyId: order.partyId, milestoneIds } })
  }
  const bare = steps.filter((step) => step.depositRequestId === null).map((step) => step.id)
  if (bare.length > 0) tools.audit({ action: 'orders.waiveStep', recordType: 'SalesOrder', recordId: orderId, companyId: order.companyId, before: { status: 'OPEN' }, after: { status: 'WAIVED', milestoneIds: bare }, reason: REST_ON_INVOICE })
  if (steps.length > 0) tools.emit({ type: 'sales_order.schedule_changed', subject: orderId, companyId: order.companyId, payload: { orderId, number: order.number, change: 'WAIVED', milestoneIds: steps.map((step) => step.id), partyId: order.partyId } })
  return requests.map((row) => row.id)
}

// ---- how to pay it -------------------------------------------------------------------------------------------------

/**
 * The company's bank account as stored (factory-db Company.bankAccountHolder, iban, bic, bankName), or null when it has
 * none. Read in the office or system scope only: the floor and partner roles cannot select these columns, so a deposit
 * page or a document reads it through the tenant's system caller. The invoicing XML (DatiPagamento MP05) can use it too.
 */
export const companyBankDetails = (client: FactoryClient | CommandTx, companyId: string): Promise<CompanyAccount | null> => companyAccount(client, companyId)

/** The company's account as an invoice's paper names it: its IBAN, or the number of an account without one. */
export async function companyAccount(client: FactoryClient | CommandTx, companyId: string): Promise<CompanyAccount | null> {
  const row = await client.company.findUnique({ where: { id: companyId }, select: { bankAccountHolder: true, iban: true, bankAccountNumber: true, bic: true, bankName: true } })
  if (!row || row.bankAccountHolder === null || (row.iban === null && row.bankAccountNumber === null)) return null
  return { accountHolder: row.bankAccountHolder, iban: row.iban, ...(row.bankAccountNumber ? { accountNumber: row.bankAccountNumber } : {}), bic: row.bic, bankName: row.bankName }
}

/** The company's bank account a deposit is paid to, or null when none is on record. Read in the office or system scope. */
export const depositBankDetailsFor = companyBankDetails

/**
 * The words for the transfer of each request (Q2 = A: the office's number of its quote and version, or of the order it was made on, and the
 * deposit's own code): ONE text for one deposit, the same on its page, in its mails, on the paper and in the portal. So it is made here only, and
 * in the language of its own quote or order, never of who reads it: the bank's line then says what the factory looks for. Read in the office or
 * system scope.
 */
export async function transferReferencesOf(client: FactoryClient | CommandTx, requestIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (requestIds.length === 0) return new Map()
  const rows = await client.depositRequest.findMany({
    where: { id: { in: [...requestIds] } },
    select: { id: true, order: { select: { number: true, language: true } }, quoteVersion: { select: { revision: true, language: true, quote: { select: { number: true } } } } },
  })
  return new Map(
    rows.map(({ id, order, quoteVersion: version }) => {
      const language: DocumentLanguage = ((version ?? order)?.language ?? 'it') === 'it' ? 'it' : 'en'
      return [id, depositReference(id, { quote: version ? quoteDocumentNumber(version.quote.number, version.revision) : null, order: order?.number ?? null }, language)]
    }),
  )
}
export async function transferReferenceOf(client: FactoryClient | CommandTx, requestId: string): Promise<string> {
  const reference = (await transferReferencesOf(client, [requestId])).get(requestId)
  if (reference === undefined) throw new Error('A deposit names its transfer once it is written.')
  return reference
}

/** The instructions of a request: amount, due date, the reference to write, the company's account (read in the office or system scope). */
export async function instructionsFor(client: FactoryClient | CommandTx, request: Pick<DepositRow, 'id' | 'companyId' | 'orderId' | 'quoteVersionId' | 'amount' | 'currency' | 'dueDate' | 'kind'>, language: DocumentLanguage): Promise<PaymentInstructions> {
  const bank = await depositBankDetailsFor(client, request.companyId)
  return paymentInstructions({ amount: request.amount, currency: request.currency, dueDate: day(request.dueDate), kind: request.kind as DepositKind, reference: await transferReferenceOf(client, request.id), bank, language })
}

// B-W2b-309 (SAL-248): the non-refundable deposit (caparra penitenziale, c.c. art. 1386), the new kind only ---------------

/**
 * Whether a company asks the caparra penitenziale now: its own sales settings row, else the tenant's row, else off (the
 * database's `factory_caparra_penitenziale_on`; GATE-ACCOUNTANT: shipped OFF, switched on only on the Owner's word once the
 * accountant gave its wording). Read in the office or system scope.
 */
export async function caparraPenitenzialeOn(db: FactoryClient | CommandTx, tenantId: string, companyId: string): Promise<{ on: boolean; source: 'COMPANY' | 'TENANT' | 'NONE' }> {
  const rows = await db.salesSettings.findMany({ where: { id: { in: [companyId, tenantId] } }, select: { id: true, companyId: true, caparraPenitenzialeEnabled: true } })
  const company = rows.find((row) => row.id === companyId && row.companyId === companyId)
  if (company) return { on: company.caparraPenitenzialeEnabled, source: 'COMPANY' }
  const tenant = rows.find((row) => row.id === tenantId && row.companyId === null)
  if (tenant) return { on: tenant.caparraPenitenzialeEnabled, source: 'TENANT' }
  return { on: false, source: 'NONE' }
}

/**
 * The fiscal decision of a caparra penitenziale while the accountant's wording is missing: no deposit invoice when it is paid
 * (it is the price of the right to withdraw, not a payment on the price), under a rule named UNCONFIRMED so that it is found
 * and replaced when the wording arrives. Only reached while the switch is on.
 */
export const penitentialFiscal = (reason: string): { fiscalDocument: 'NONE'; fiscalRule: string; reason: string } => ({ fiscalDocument: 'NONE', fiscalRule: 'CAPARRA_PENITENZIALE_UNCONFIRMED', reason })

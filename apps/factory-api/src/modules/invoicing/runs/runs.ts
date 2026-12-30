import type { Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, DomainError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { IssueProblem } from '@nexus/factory-domain/invoicing/checks'
import { INVOICES_ISSUE, INVOICES_MANAGE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { PRESS_REFUSED } from '@nexus/factory-domain/invoicing/presses/rules'
import { monthOfDay, monthStartOf, pickProblems, runIssuePlan, runMonthProblem, runWords, type RunStatus } from '@nexus/factory-domain/invoicing/runs/runs'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import type { FilesRuntime } from '../../../platform/files/service'
import { draftFromDdtsInCommand, draftPlanOf } from '../from-shipment/draft'
import { deferredDue } from '../from-shipment/deferred'
import { readDdts } from '../from-shipment/store'
import { NOTES_TO_BILL } from '../../shipping/warehouse-parts/store'
import { filesAfterIssue, issueChecks, issueInCommand } from '../issue'
import { sendToSdi } from '../sdi/send'
import type { SdiRuntime } from '../sdi/runtime'
import { mayOn, officeContextOf, type Reader } from '../store'
import { refusingInWords } from '../tax-codes/store'
import { assertEveryParty } from '../../production/work-orders/scope' // B-PR-10
import { goesThere, linkStops, taxOfficeOf, writeCustomerOnly } from '../tax-office'
import { companyDay } from '../../../core/zones'

/**
 * The monthly invoice run (B-W2b-396; FIN-068 "Monthly invoice run"; design finance.invoices ⋯ "Monthly invoice run":
 * customers with deferred invoicing, a preview per customer, a CheckList per invoice, "Issue and send n invoices"):
 *
 *   GET    /invoicing/runs                       the runs the caller may see (company, month, status)
 *   GET    /invoicing/runs/candidates            a company's customers whose DDTs of the month take a deferred invoice
 *                                                (W2a's deferred list: monthly customers, or several DDTs / past 12 days)
 *   POST   /invoicing/runs                       a PREVIEW run of a company and month with the customers picked: the run,
 *                                                then each customer's loose TD24 drafts of the month taken in and the TD24
 *                                                of the month's DDTs still to invoice made (W2a's
 *                                                deferred draft: goods, freight, fees, deposits, terms) naming the run, one
 *                                                command per customer (a customer with nothing to invoice is answered with
 *                                                why, and stays picked)
 *   GET    /invoicing/runs/:runId                the run: each customer's draft with its checks (the CheckList)
 *   PUT    /invoicing/runs/:runId/customers      pick again: the drafts of customers left out are let go (they stay
 *                                                drafts), the new customers' made
 *   POST   /invoicing/runs/:runId/issue          (invoices.issue, step-up) every draft whose checks pass is issued, its
 *                                                files made and sent to SDI (test mode while the company is in it); a
 *                                                draft that does not pass is let go from the run (it stays a draft); then
 *                                                the run is ISSUED (frozen). Each invoice is its own command (a refusal or a
 *                                                failed send never undoes the others); issuing again finishes a run left
 *                                                half done
 *   DELETE /invoicing/runs/:runId                a PREVIEW with nothing issued: its drafts let go (kept as drafts), the run
 * The customers' and the run's commands guard the run's version (one writer at a time); the database holds the rest (a
 * run picks 1–1000 parties, a draft names only a PREVIEW run that picks its customer, ISSUED only with no draft left, an
 * issued run is never changed or deleted). A customer is in one live preview of a month at a time.
 */

const RUN_COLUMNS = { id: true, companyId: true, month: true, partyIds: true, status: true, issuedAt: true, issuedById: true, version: true, createdAt: true } as const satisfies Prisma.InvoiceRunSelect
type RunRow = Prisma.InvoiceRunGetPayload<{ select: typeof RUN_COLUMNS }>

/** The scope columns of a run: its company. */
const RUN_SCOPE = { company: 'companyId' } as const

const monthOf = (row: Pick<RunRow, 'month'>): string => monthOfDay(row.month.toISOString().slice(0, 10))
const mayCompany = (context: OfficeContext, permission: Permission, companyId: string): boolean => can(actorOf(context), permission, { companyId })

function assertCompany(context: OfficeContext, permission: Permission, companyId: string): void {
  if (!mayCompany(context, INVOICES_VIEW, companyId)) throw new NotFoundError('Company not found.')
  if (!mayCompany(context, permission, companyId)) throw new DomainError('forbidden', 'You may not do this for invoices of this company.', undefined, { en: 'You may not do this for invoices of this company.', it: 'Per le fatture di questa società non hai il permesso.' })
}

async function readRun(db: Reader, runId: string): Promise<RunRow | null> {
  return isUuid(runId) ? db.invoiceRun.findUnique({ where: { id: runId }, select: RUN_COLUMNS }) : null
}

/** The run the caller may see (else 404) and act on with `permission` over its company (else 403). */
async function officeRun(caller: CommandCaller, runId: string, permission: Permission = INVOICES_VIEW): Promise<{ context: OfficeContext; run: RunRow }> {
  const context = officeContextOf(caller)
  // B-PR-10 (the brand wall): an invoice run invoices many customers at once: every customer only, before the run is read.
  assertEveryParty(actorOf(context), INVOICES_VIEW)
  const run = await caller.withClient((client) => readRun(client, runId))
  if (!run || !mayCompany(context, INVOICES_VIEW, run.companyId)) throw new NotFoundError('Invoice run not found.')
  if (!mayCompany(context, permission, run.companyId)) throw new DomainError('forbidden', 'You may not do this for invoices of this company.', undefined, { en: 'You may not do this for invoices of this company.', it: 'Per le fatture di questa società non hai il permesso.' })
  return { context, run }
}

/** Every customer picked must be one the caller may invoice (else 404 in words, naming the customer's place in the list). */
function assertCustomers(context: OfficeContext, companyId: string, partyIds: readonly string[], permission: Permission): void {
  const issues = pickProblems(partyIds)
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  partyIds.forEach((partyId, index) => {
    if (!mayOn(context, INVOICES_VIEW, { companyId, partyId })) throw new ValidationError('Not a customer of this company you may invoice.', [{ path: `body/partyIds/${index}`, ...inWords('Not a customer you may invoice.', 'Di questo cliente non puoi fare le fatture.') }], 'Questo cliente non è di questa società, o non puoi fare le sue fatture.')
    if (!mayOn(context, permission, { companyId, partyId })) throw new DomainError('forbidden', 'You may not invoice one of these customers.', [{ path: `body/partyIds/${index}`, ...inWords('Not yours to invoice.', 'Non lo segui tu.') }], { en: 'You may not invoice one of these customers.', it: 'Di uno di questi clienti non puoi fare le fatture.' })
  })
}

/** The customers another live preview of the month picks already (it would find their DDTs held by its drafts). */
async function pickedElsewhere(db: Reader, run: { readonly id: string | null; readonly companyId: string; readonly month: string }, partyIds: readonly string[]): Promise<string[]> {
  const others = await db.invoiceRun.findMany({ where: { companyId: run.companyId, month: new Date(`${monthStartOf(run.month)}T00:00:00.000Z`), status: 'PREVIEW', partyIds: { hasSome: [...partyIds] }, ...(run.id ? { id: { not: run.id } } : {}) }, select: { partyIds: true } })
  return partyIds.filter((partyId) => others.some((other) => other.partyIds.includes(partyId)))
}

// ---- reads ----------------------------------------------------------------------------------------------------------

async function runViewOf(caller: CommandCaller, context: OfficeContext, run: RunRow) {
  const { parties, invoices } = await caller.withClient(async (client) => ({
    parties: await client.party.findMany({ where: { id: { in: run.partyIds } }, select: { id: true, code: true, legalName: true, tradeName: true } }),
    invoices: await client.invoice.findMany({ where: { invoiceRunId: run.id }, select: { id: true, version: true, buyerPartyId: true, docType: true, status: true, number: true, currency: true, netTotal: true, grossTotal: true, lines: { where: { ddtId: { not: null } }, select: { ddtId: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
  }))
  const checked = new Map<string, IssueProblem[]>()
  for (const invoice of invoices.filter((row) => row.status === 'DRAFT')) checked.set(invoice.id, mayOn(context, INVOICES_VIEW, { companyId: run.companyId, partyId: invoice.buyerPartyId }) ? (await issueChecks(caller, invoice.id)).problems : [])
  const customers = run.partyIds.map((partyId) => {
    const party = parties.find((row) => row.id === partyId)
    const invoice = invoices.find((row) => row.buyerPartyId === partyId)
    const problems = invoice ? (checked.get(invoice.id) ?? []) : []
    return {
      partyId,
      code: party?.code ?? '',
      name: party ? partyNameOf(party) : '',
      legalName: party?.legalName ?? '',
      invoice: invoice
        ? {
            id: invoice.id,
            version: invoice.version,
            docType: invoice.docType,
            status: invoice.status,
            number: invoice.number,
            currency: invoice.currency,
            ddts: new Set(invoice.lines.map((line) => line.ddtId)).size,
            netTotal: asMoney('price', invoice.netTotal),
            grossTotal: asMoney('price', invoice.grossTotal),
            ready: invoice.status === 'DRAFT' && problems.length === 0,
            problems,
          }
        : null,
      words: invoice
        ? invoice.status === 'DRAFT'
          ? problems.length === 0
            ? 'Ready to issue.'
            : `${problems.length} thing${problems.length === 1 ? '' : 's'} to fix before it is issued: ${problems[0]!.message}`
          : `Issued as ${invoice.number}.`
        : run.status === 'ISSUED'
          ? 'No invoice in this run (left out, or nothing to invoice).'
          : 'No deferred invoice: nothing of this month waits to be invoiced, or its draft was let go.',
    }
  })
  const drafts = invoices.filter((row) => row.status === 'DRAFT')
  const counts = { customers: run.partyIds.length, drafts: drafts.length, ready: drafts.filter((row) => (checked.get(row.id) ?? []).length === 0).length, issued: invoices.length - drafts.length }
  const preview = run.status === 'PREVIEW'
  return {
    id: run.id,
    version: run.version,
    companyId: run.companyId,
    month: monthOf(run),
    status: run.status as RunStatus,
    issuedAt: run.issuedAt ? toUtcIso(run.issuedAt) : null,
    issuedById: run.issuedById,
    createdAt: toUtcIso(run.createdAt),
    customers,
    counts,
    words: runWords(run.status as RunStatus, monthOf(run), counts),
    can: {
      pick: preview && mayCompany(context, INVOICES_MANAGE, run.companyId),
      issue: preview && mayCompany(context, INVOICES_ISSUE, run.companyId),
      delete: preview && counts.issued === 0 && mayCompany(context, INVOICES_MANAGE, run.companyId),
    },
  }
}

/** GET /invoicing/runs. */
export async function listRuns(caller: CommandCaller, query: { companyId?: string | undefined; month?: string | undefined; status?: RunStatus | undefined }) {
  const context = officeContextOf(caller)
  const where: Prisma.InvoiceRunWhereInput = {
    AND: [
      scopeWhere(actorOf(context), INVOICES_VIEW, RUN_SCOPE) as Prisma.InvoiceRunWhereInput,
      query.companyId ? { companyId: query.companyId } : {},
      query.month ? { month: new Date(`${monthStartOf(query.month)}T00:00:00.000Z`) } : {},
      query.status ? { status: query.status } : {},
    ],
  }
  return caller.withClient(async (client) => {
    const rows = await client.invoiceRun.findMany({ where, select: { ...RUN_COLUMNS, _count: { select: { invoices: true } } }, orderBy: [{ month: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }], take: 200 })
    return { runs: rows.map((row) => ({ id: row.id, version: row.version, companyId: row.companyId, month: monthOf(row), status: row.status as RunStatus, customers: row.partyIds.length, invoices: row._count.invoices, issuedAt: row.issuedAt ? toUtcIso(row.issuedAt) : null, createdAt: toUtcIso(row.createdAt) })) }
  })
}

/** GET /invoicing/runs/candidates: the company's customers whose DDTs of the month take a deferred invoice. */
export async function runCandidates(caller: CommandCaller, query: { companyId: string; month: string }) {
  const context = officeContextOf(caller)
  assertCompany(context, INVOICES_VIEW, query.companyId)
  const due = await deferredDue(caller, { companyId: query.companyId })
  const groups = due.groups.filter((group) => group.companyId === query.companyId && group.month === query.month)
  const elsewhere = await caller.withClient((client) =>
    client.invoiceRun.findMany({ where: { companyId: query.companyId, month: new Date(`${monthStartOf(query.month)}T00:00:00.000Z`), status: 'PREVIEW', partyIds: { hasSome: groups.map((group) => group.partyId) } }, select: { id: true, partyIds: true } }),
  )
  return {
    asOf: due.asOf,
    companyId: query.companyId,
    month: query.month,
    customers: groups.map((group) => ({
      partyId: group.partyId,
      code: group.code,
      name: group.name,
      legalName: group.legalName,
      invoiceTiming: group.invoiceTiming,
      ddts: group.ddts.length,
      valueAmount: group.valueAmount,
      freightAmount: group.freightAmount,
      drafts: group.drafts,
      deadline: group.deadline,
      words: group.words,
      inRunId: elsewhere.find((run) => run.partyIds.includes(group.partyId))?.id ?? null,
    })),
  }
}

/** GET /invoicing/runs/:runId. */
export async function getRun(caller: CommandCaller, runId: string) {
  const { context, run } = await officeRun(caller, runId)
  return { run: await runViewOf(caller, context, run) }
}

// ---- writes ---------------------------------------------------------------------------------------------------------

const monthRange = (month: string): { gte: Date; lt: Date } => {
  const start = new Date(`${monthStartOf(month)}T00:00:00.000Z`)
  const end = new Date(start)
  end.setUTCMonth(end.getUTCMonth() + 1)
  return { gte: start, lt: end }
}

/**
 * One customer's deferred invoice of the month in the run, each step its own command on the run (its version bump keeps the
 * run a PREVIEW that picks the customer): first the customer's loose TD24 drafts of the month's DDTs (made by hand, in no
 * run) are taken into the run as they are; then the TD24 of what is left is made (W2a's deferred draft). Returns why when
 * the run holds no invoice of the customer after both.
 */
async function draftForCustomer(caller: CommandCaller, run: { readonly id: string; readonly companyId: string; readonly month: string }, partyId: string): Promise<string | null> {
  const where = { companyId: run.companyId, partyId, documentDate: monthRange(run.month), cancellations: { none: {} }, ...NOTES_TO_BILL }
  const ddts = await caller.withClient((client) => readDdts(client, where, 500))
  if (ddts.length === 0) return `No DDT of ${run.month} of this customer waits for an invoice (shipped, not cancelled).`
  const scope = { companyId: run.companyId, partyId }
  const ids = ddts.map((ddt) => ddt.id)
  const onRun = (name: `invoices.${string}`, work: (tools: CommandTools) => Promise<number>) =>
    refusingInWords(() =>
      command(caller, { name, input: { runId: run.id, partyId }, record: { type: 'InvoiceRun', id: run.id } }, async (tools) => {
        const current = (await tools.tx.invoiceRun.findUnique({ where: { id: run.id }, select: { status: true, partyIds: true } }))!
        if (current.status !== 'PREVIEW' || !current.partyIds.includes(partyId)) throw new ConflictError('The run changed meanwhile: read it again.', 'Il giro è cambiato proprio ora: guarda di nuovo.')
        return { taken: await work(tools) }
      }),
    )
  const loose = await caller.withClient((client) => client.invoice.findMany({ where: { companyId: run.companyId, buyerPartyId: partyId, docType: 'TD24', status: 'DRAFT', invoiceRunId: null, lines: { some: { ddtId: { in: ids } } } }, select: { id: true } }))
  let adopted = 0
  if (loose.length > 0) {
    adopted = (
      await onRun('invoices.runAdopt', async (tools) => {
        const { count } = await tools.tx.invoice.updateMany({ where: { id: { in: loose.map((row) => row.id) }, status: 'DRAFT', invoiceRunId: null }, data: { invoiceRunId: run.id } })
        tools.audit({ action: 'invoices.runAdopt', recordType: 'InvoiceRun', recordId: run.id, companyId: run.companyId, after: { partyId, invoiceIds: loose.map((row) => row.id), taken: count } })
        return count
      })
    ).result.taken
  }
  try {
    const plan = await draftPlanOf(caller, scope)
    await onRun('invoices.runDraft', async (tools) => {
      const answer = await draftFromDdtsInCommand(tools, scope, ids, { ddtIds: ids, docType: 'TD24' }, plan, 'invoices.runDraft')
      await tools.tx.invoice.update({ where: { id: answer.invoice.id }, data: { invoiceRunId: run.id }, select: { id: true } })
      tools.audit({ action: 'invoices.runDraft', recordType: 'InvoiceRun', recordId: run.id, companyId: run.companyId, after: { partyId, invoiceId: answer.invoice.id, ddts: ids.length } })
      return 1
    })
    return null
  } catch (error) {
    if (error instanceof DomainError && error.code !== 'forbidden' && error.code !== 'unauthenticated') return adopted > 0 ? null : error.message
    throw error
  }
}

async function draftsFor(caller: CommandCaller, run: { readonly id: string; readonly companyId: string; readonly month: string }, partyIds: readonly string[]): Promise<{ partyId: string; reason: string }[]> {
  const skipped: { partyId: string; reason: string }[] = []
  for (const partyId of partyIds) {
    const reason = await draftForCustomer(caller, run, partyId)
    if (reason) skipped.push({ partyId, reason })
  }
  return skipped
}

/** POST /invoicing/runs (invoices.manage over the company and each customer). */
export async function createRun(caller: CommandCaller, body: { companyId: string; month: string; partyIds: string[] }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  assertCompany(context, INVOICES_MANAGE, body.companyId)
  const today = await caller.withClient((client) => companyDay(client, body.companyId, serverClock.now()))
  const problem = runMonthProblem(body.month, today)
  if (problem) throw new ValidationError(problem.message, [problem])
  assertCustomers(context, body.companyId, body.partyIds, INVOICES_MANAGE)
  const busy = await caller.withClient((client) => pickedElsewhere(client, { id: null, companyId: body.companyId, month: body.month }, body.partyIds))
  if (busy.length > 0) throw new DomainError('conflict', `${busy.length} of these customers ${busy.length === 1 ? 'is' : 'are'} in another preview of ${body.month} already: issue or change that run first.`, busy.map((partyId) => ({ path: `body/partyIds/${body.partyIds.indexOf(partyId)}`, ...inWords('In another preview of this month.', 'È già in un altro giro di questo mese.') })), { en: `${busy.length} of these customers ${busy.length === 1 ? 'is' : 'are'} in another preview of ${body.month} already: issue or change that run first.`, it: `Di questi clienti, ${busy.length} sono già in un altro giro di ${body.month}: prima fai partire o cambia quello.` })
  const id = newId()
  await refusingInWords(() =>
    command(caller, { name: 'invoices.createRun', idempotencyKey, input: body }, async (tools) => {
      if (!(await tools.tx.company.findUnique({ where: { id: body.companyId }, select: { id: true } }))) throw new NotFoundError('Company not found.')
      const found = await tools.tx.party.count({ where: { id: { in: body.partyIds } } })
      if (found !== body.partyIds.length) throw new ValidationError('Not a customer you may invoice.', [{ path: 'body/partyIds', ...inWords('Customers of this tenant.', 'Scegli clienti di questa azienda.') }], 'Di questo cliente non puoi fare le fatture.')
      await tools.tx.invoiceRun.create({ data: { id, companyId: body.companyId, month: new Date(`${monthStartOf(body.month)}T00:00:00.000Z`), partyIds: body.partyIds, status: 'PREVIEW', createdById: context.actorId }, select: { id: true } })
      tools.audit({ action: 'invoices.createRun', recordType: 'InvoiceRun', recordId: id, companyId: body.companyId, after: { month: body.month, partyIds: body.partyIds, status: 'PREVIEW' } })
      return { id }
    }),
  )
  const skipped = await draftsFor(caller, { id, companyId: body.companyId, month: body.month }, body.partyIds)
  await announce(caller, (await caller.withClient((client) => readRun(client, id)))!, 'CREATED')
  return { run: await runViewOf(caller, context, (await caller.withClient((client) => readRun(client, id)))!), skipped }
}

/** The run's event, in a command of its own on the run (after the customers' drafts, with how many invoices it holds). */
async function announce(caller: CommandCaller, run: RunRow, action: 'CREATED' | 'PICKED'): Promise<void> {
  await command(caller, { name: 'invoices.runChanged', input: { runId: run.id, action }, record: { type: 'InvoiceRun', id: run.id } }, async (tools) => {
    const invoices = await tools.tx.invoice.count({ where: { invoiceRunId: run.id } })
    tools.audit({ action: 'invoices.runChanged', recordType: 'InvoiceRun', recordId: run.id, companyId: run.companyId, after: { action, invoices } })
    tools.emit({ type: 'invoice_run.changed', subject: run.id, companyId: run.companyId, payload: { invoiceRunId: run.id, companyId: run.companyId, month: monthOf(run), action, invoices } })
    return { invoices }
  })
}

/**
 * Lets a run's drafts of these customers (or every draft) go, inside a command on the run: they stay drafts the office may
 * issue or delete (a draft made by hand and taken in is never lost), and a later run takes them in again. Returns them.
 */
async function letGoDrafts(tools: CommandTools, runId: string, partyIds: readonly string[] | null): Promise<string[]> {
  const drafts = await tools.tx.invoice.findMany({ where: { invoiceRunId: runId, status: 'DRAFT', ...(partyIds ? { buyerPartyId: { in: [...partyIds] } } : {}) }, select: { id: true } })
  if (drafts.length > 0) await tools.tx.invoice.updateMany({ where: { id: { in: drafts.map((draft) => draft.id) }, status: 'DRAFT' }, data: { invoiceRunId: null } })
  return drafts.map((draft) => draft.id)
}

/** PUT /invoicing/runs/:runId/customers (invoices.manage): pick again. */
export async function pickRun(caller: CommandCaller, runId: string, body: { version: number; partyIds: string[] }, idempotencyKey?: string) {
  const { context, run } = await officeRun(caller, runId, INVOICES_MANAGE)
  if (run.status !== 'PREVIEW') throw new InvalidStateError(`The run of ${monthOf(run)} is issued: it changes no more.`, `Il giro di ${monthOf(run)} è partito: non cambia più.`)
  assertCustomers(context, run.companyId, body.partyIds, INVOICES_MANAGE)
  const removed = run.partyIds.filter((partyId) => !body.partyIds.includes(partyId))
  removed.forEach((partyId) => {
    if (!mayOn(context, INVOICES_MANAGE, { companyId: run.companyId, partyId })) throw new DomainError('forbidden', 'You may not take out a customer you may not invoice.', undefined, { en: 'You may not take out a customer you may not invoice.', it: 'Non puoi togliere un cliente di cui non fai le fatture.' })
  })
  const busy = await caller.withClient((client) => pickedElsewhere(client, { id: run.id, companyId: run.companyId, month: monthOf(run) }, body.partyIds))
  if (busy.length > 0) throw new ConflictError(`${busy.length} of these customers ${busy.length === 1 ? 'is' : 'are'} in another preview of ${monthOf(run)} already.`, `Di questi clienti, ${busy.length} sono già in un altro giro di ${monthOf(run)}.`)
  await refusingInWords(() =>
    command(caller, { name: 'invoices.pickRun', idempotencyKey, input: { runId, ...body }, record: { type: 'InvoiceRun', id: run.id, expectedVersion: body.version } }, async (tools) => {
      const current = (await tools.tx.invoiceRun.findUnique({ where: { id: run.id }, select: { status: true } }))!
      if (current.status !== 'PREVIEW') throw new InvalidStateError('The run is issued: it changes no more.', 'Il giro è partito: non cambia più.')
      const issued = removed.length > 0 ? await tools.tx.invoice.count({ where: { invoiceRunId: run.id, status: { not: 'DRAFT' }, buyerPartyId: { in: removed } } }) : 0
      if (issued > 0) throw new ConflictError('A customer taken out has an invoice issued in this run already: it stays in the run.', 'Un cliente che vuoi togliere ha già una fattura in questo giro: resta.')
      const letGo = await letGoDrafts(tools, run.id, removed)
      await tools.tx.invoiceRun.update({ where: { id: run.id }, data: { partyIds: body.partyIds, updatedAt: tools.now }, select: { id: true } })
      tools.audit({ action: 'invoices.pickRun', recordType: 'InvoiceRun', recordId: run.id, companyId: run.companyId, before: { partyIds: run.partyIds }, after: { partyIds: body.partyIds, removed, draftsLetGo: letGo } })
      return { letGo: letGo.length }
    }),
  )
  const added = body.partyIds.filter((partyId) => !run.partyIds.includes(partyId))
  const skipped = await draftsFor(caller, { id: run.id, companyId: run.companyId, month: monthOf(run) }, added)
  const fresh = (await caller.withClient((client) => readRun(client, run.id)))!
  await announce(caller, fresh, 'PICKED')
  return { run: await runViewOf(caller, context, (await caller.withClient((client) => readRun(client, run.id)))!), skipped, removed }
}

/** POST /invoicing/runs/:runId/issue (invoices.issue, step-up): issue and send what passes, let go the rest, then ISSUED. */
export async function issueRun(files: FilesRuntime, sdi: () => SdiRuntime, caller: CommandCaller, runId: string, body: { version?: number | undefined; send?: boolean | undefined }, stepUp: () => void) {
  const { context, run } = await officeRun(caller, runId, INVOICES_ISSUE)
  stepUp()
  if (run.status !== 'PREVIEW') throw new InvalidStateError(`The run of ${monthOf(run)} is issued already.`, `Il giro di ${monthOf(run)} è già partito.`)
  if (body.version !== undefined && body.version !== run.version) throw new DomainError('conflict', `This invoice run changed since it was read (version ${body.version}); it is now at version ${run.version}. Reload it and issue it again.`, [{ path: 'version', ...inWords(`The current version is ${run.version}.`, `La versione di adesso è ${run.version}.`) }], { en: `This invoice run changed since it was read (version ${body.version}); it is now at version ${run.version}. Reload it and issue it again.`, it: `Qualcuno ha cambiato questo giro proprio ora (versione ${body.version}, adesso ${run.version}): apri di nuovo la pagina e fallo partire.` })
  const drafts = await caller.withClient((client) => client.invoice.findMany({ where: { invoiceRunId: run.id, status: 'DRAFT' }, select: { id: true, buyerPartyId: true, status: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }))
  if (drafts.length === 0 && (await caller.withClient((client) => client.invoice.count({ where: { invoiceRunId: run.id } }))) === 0) {
    throw new ConflictError(`The run of ${monthOf(run)} holds no invoice to issue: pick customers with DDTs to invoice, or delete the preview.`, `Nel giro di ${monthOf(run)} non c’è una fattura da fare: scegli clienti con DDT da fatturare, o cancella il giro.`)
  }
  drafts.forEach((draft) => {
    if (!mayOn(context, INVOICES_ISSUE, { companyId: run.companyId, partyId: draft.buyerPartyId })) throw new DomainError('forbidden', 'The run holds an invoice of a customer you may not issue invoices to.', undefined, { en: 'The run holds an invoice of a customer you may not issue invoices to.', it: 'Nel giro c’è una fattura di un cliente di cui non fai le fatture.' })
  })
  const facts = []
  for (const draft of drafts) facts.push({ invoiceId: draft.id, partyId: draft.buyerPartyId, status: draft.status, problems: (await issueChecks(caller, draft.id)).problems })
  // The accountant gives them in: the run only issues them. A link that is there and does not work now is said BEFORE the first number, for the
  // whole run: a person switches it on, or issues for the customers only (`send` false), which is written down at each invoice.
  const way = await caller.withClient((client) => taxOfficeOf(client, run.companyId))
  const byAccountant = way === 'accountant'
  const stops = linkStops(way)
  if (stops && body.send !== false) throw new DomainError('conflict', PRESS_REFUSED[stops], [{ path: `press/${stops}`, message: PRESS_REFUSED[stops] }])
  const plan = runIssuePlan(facts)
  const held = [...plan.held]
  const issued: { invoiceId: string; number: string; filesPending: boolean; sent: boolean; sendProblem: string | null }[] = []
  for (const ready of plan.ready) {
    try {
      const { result } = await command(caller, { name: 'invoices.issue', input: { invoiceId: ready.invoiceId, runId: run.id }, record: { type: 'Invoice', id: ready.invoiceId } }, async (tools) => {
        if (body.send === false && (stops || goesThere(way))) writeCustomerOnly(tools, { id: ready.invoiceId, companyId: run.companyId }, way)
        return issueInCommand(tools, ready.invoiceId)
      })
      const outcome = await filesAfterIssue(files, caller, ready.invoiceId)
      let sent = false
      let sendProblem: string | null = null
      if (body.send !== false && !byAccountant) {
        try {
          const answer = await sendToSdi(files, sdi(), caller, ready.invoiceId, {}, undefined, () => undefined)
          sent = answer.sdi.sends.at(-1)?.status !== 'FAILED'
          if (!sent) sendProblem = 'It did not reach the tax office: send it from the invoice.'
        } catch (error) {
          sendProblem = error instanceof DomainError ? error.message : 'The send to SDI did not start: send it from the invoice.'
        }
      }
      issued.push({ invoiceId: ready.invoiceId, number: result.number, filesPending: outcome.filesPending, sent, sendProblem })
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      held.push({ ...ready, problems: error.issues?.length ? error.issues.map((issue) => ({ code: 'ISSUE', path: issue.path, message: issue.message })) : [{ code: 'ISSUE', path: 'invoice', message: error.message }] })
    }
  }
  await refusingInWords(() =>
    command(caller, { name: 'invoices.issueRun', input: { runId, ...body }, record: { type: 'InvoiceRun', id: run.id } }, async (tools) => {
      const letGo = held.map((entry) => entry.invoiceId)
      if (letGo.length > 0) await tools.tx.invoice.updateMany({ where: { id: { in: letGo }, invoiceRunId: run.id, status: 'DRAFT' }, data: { invoiceRunId: null } })
      const left = await tools.tx.invoice.count({ where: { invoiceRunId: run.id, status: 'DRAFT' } })
      if (left > 0) throw new ConflictError('A draft was added to the run meanwhile: read the run and issue it again.', 'Nel giro è entrata una bozza proprio ora: guarda di nuovo, poi fallo partire.')
      await tools.tx.invoiceRun.update({ where: { id: run.id }, data: { status: 'ISSUED', issuedAt: tools.now, issuedById: context.actorId, updatedAt: tools.now }, select: { id: true } })
      tools.audit({ action: 'invoices.issueRun', recordType: 'InvoiceRun', recordId: run.id, companyId: run.companyId, before: { status: 'PREVIEW' }, after: { status: 'ISSUED', issued: issued.map((entry) => entry.number), letGo, sent: issued.filter((entry) => entry.sent).length } })
      tools.emit({ type: 'invoice_run.changed', subject: run.id, companyId: run.companyId, payload: { invoiceRunId: run.id, companyId: run.companyId, month: monthOf(run), action: 'ISSUED', invoices: await tools.tx.invoice.count({ where: { invoiceRunId: run.id } }) } })
      return { letGo: letGo.length }
    }),
  )
  const fresh = (await caller.withClient((client) => readRun(client, run.id)))!
  return { run: await runViewOf(caller, context, fresh), issued, held: held.map((entry) => ({ invoiceId: entry.invoiceId, partyId: entry.partyId, problems: [...entry.problems] })) }
}

/** DELETE /invoicing/runs/:runId (invoices.manage): a preview with nothing issued; its drafts are let go (they stay drafts). */
export async function deleteRun(caller: CommandCaller, runId: string, query: { version?: number | undefined }, idempotencyKey?: string) {
  const { context, run } = await officeRun(caller, runId, INVOICES_MANAGE)
  if (run.status !== 'PREVIEW') throw new InvalidStateError(`The run of ${monthOf(run)} is issued: it is kept.`, `Il giro di ${monthOf(run)} è partito: resta.`)
  const holders = await caller.withClient((client) => client.invoice.findMany({ where: { invoiceRunId: run.id }, select: { buyerPartyId: true } }))
  holders.forEach((holder) => {
    if (!mayOn(context, INVOICES_MANAGE, { companyId: run.companyId, partyId: holder.buyerPartyId })) throw new DomainError('forbidden', 'The run holds a draft of a customer you may not invoice.', undefined, { en: 'The run holds a draft of a customer you may not invoice.', it: 'Nel giro c’è una bozza di un cliente di cui non fai le fatture.' })
  })
  const { result } = await refusingInWords(() =>
    command(caller, { name: 'invoices.deleteRun', idempotencyKey, input: { runId, ...query }, record: { type: 'InvoiceRun', id: run.id, ...(query.version === undefined ? {} : { expectedVersion: query.version }) } }, async (tools) => {
      const issued = await tools.tx.invoice.count({ where: { invoiceRunId: run.id, status: { not: 'DRAFT' } } })
      if (issued > 0) throw new ConflictError(`The run issued ${issued} invoice${issued === 1 ? '' : 's'} already: issue it to finish it instead.`, `Dal giro sono già partite ${issued} fatture: fallo partire di nuovo per finirlo.`)
      const letGo = await letGoDrafts(tools, run.id, null)
      await tools.tx.invoiceRun.delete({ where: { id: run.id }, select: { id: true } })
      tools.audit({ action: 'invoices.deleteRun', recordType: 'InvoiceRun', recordId: run.id, companyId: run.companyId, before: { month: monthOf(run), partyIds: run.partyIds, status: 'PREVIEW' }, after: { draftsLetGo: letGo } })
      tools.emit({ type: 'invoice_run.changed', subject: run.id, companyId: run.companyId, payload: { invoiceRunId: run.id, companyId: run.companyId, month: monthOf(run), action: 'DELETED', invoices: 0 } })
      return { draftsLetGo: letGo.length }
    }),
  )
  return { deleted: true as const, id: run.id, draftsLetGo: result.draftsLetGo }
}

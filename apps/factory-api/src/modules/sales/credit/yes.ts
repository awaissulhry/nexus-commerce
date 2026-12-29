import { APPROVALS_DECIDE } from '@nexus/factory-domain/approvals/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { findingsOf, overLimitBy, usedOf, type CreditFinding, type CreditReading } from '@nexus/factory-domain/sales/credit/credit'
import { actorOf, type OfficeContext } from '../../../core/context'
import { recheck } from '../../../platform/approvals/engine'
import { approverRolesOf, askersOfTask, decideCheck, decidersOf, peopleNames, TASK_COLUMNS } from '../../../platform/approvals/store'
import { companyDay } from '../../../core/zones'
import { openInvoices } from '../../receivables/store'
import { seesPrices } from './access'
import { newestCheck, noOn, planCredit, type CreditNo, type GateInput } from './check'
import { readCredit, type Reader } from './reading'

/**
 * Who says yes to goods that the app holds for their customer's credit, and whether this reader may say it now: what the page shows where the hold
 * stands. The same request and the same rule as Home › Approvals: the person the approval rules name, never the one who asked.
 *
 * Nobody asked yet (a shipment that was only planned), or somebody said no: the person who may say yes needs nobody to press "Ask" first. The app
 * then asks in the name of whoever asked last, else of whoever planned the goods (`askerId`), so that two people stand behind every yes. Goods the
 * reader planned and asked for alone wait for somebody else (`own`).
 */
export interface CreditYes {
  /** Why they are held, the first thing the check found; null: nothing any more. */
  readonly why: CreditFinding | null
  /** The yes is asked and waits: by whom (null: nobody we can name), since when, and their word to who decides (only for who may say it). */
  readonly asked: { readonly by: string | null; readonly at: string; readonly note: string | null } | null
  /** Somebody said no, and nothing was asked since. */
  readonly no: CreditNo | null
  /** The reader may say yes now. */
  readonly may: boolean
  /** The reader could say it, but asked for it or planned the goods alone: somebody else says it. */
  readonly own: boolean
  /** The reader could say it, but nobody asked and nobody is known who planned the goods: somebody asks first. */
  readonly askFirst: boolean
  /** Who may say it, by name, at most three. */
  readonly people: readonly string[]
  /** What is open, for who may see prices (null: everybody else, or nothing holds the goods). */
  readonly money: CreditMoney | null
}

/** Minor units of `currency`. */
export interface CreditMoney {
  readonly currency: string
  /** Open orders and invoices together, and the limit they are over. */
  readonly open: number
  readonly limit: number | null
  readonly overBy: number
  /** The invoices not paid yet. `since`: since when the oldest one is late, else the day it was written; `late`: which of the two. */
  readonly notPaid: number
  readonly since: string | null
  readonly late: boolean
}

export interface StandingYes {
  readonly view: CreditYes
  /** The request that waits and can still be answered; null: it is asked first. */
  readonly task: { readonly id: string; readonly version: number } | null
  /** Who the app asks for when nothing is asked. */
  readonly askerId: string | null
  /** The rule wants a fresh code for this yes. */
  readonly signed: boolean
  /** The credit lets the goods go by itself now: nobody needs to say anything. */
  readonly free: boolean
}

const NAMES_MAX = 3

/** `plannedById`: who planned the goods; `siteId`: where they are. */
export async function standingYesOf(db: Reader, context: OfficeContext, input: GateInput & { readonly siteId: string; readonly plannedById: string | null }, now: Date): Promise<StandingYes> {
  const partyId = input.partyIds[0]!
  const place = { companyId: input.companyId, siteId: input.siteId }
  const reading = await readCredit(db, { partyId, companyId: input.companyId, now })
  const nothing = { why: reading ? (findingsOf(reading)[0] ?? null) : null, asked: null, no: null, may: false, own: false, askFirst: false, people: [], money: reading && seesPrices(context) ? await moneyOf(db, reading, input.companyId, partyId, now) : null }
  const last = await newestCheck(db, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
  const found = last?.pendingTaskId ? await db.approvalTask.findUnique({ where: { id: last.pendingTaskId }, select: TASK_COLUMNS }) : null
  const roles = await approverRolesOf(db, context.actorId, now)
  // What was asked about goods that changed since is asked anew.
  if (found && (await recheck(db, found)).state === 'CURRENT') {
    const askers = await askersOfTask(db, found)
    const may = decideCheck(context, found, askers, roles).allowed
    const names = await peopleNames(db, [found.requestedById])
    const word = may ? await db.approvalEvent.findFirst({ where: { taskId: found.id, action: 'REQUESTED' }, select: { words: true } }) : null
    const people = await decidersOf(db, context.tenantId, found, found, askers, now, found)
    return {
      view: { ...nothing, asked: { by: (found.requestedById && names.get(found.requestedById)) || null, at: toUtcIso(found.requestedAt), note: word?.words ?? null }, no: null, may, own: !may && decideCheck(context, found, [], roles).allowed, people: people.slice(0, NAMES_MAX).map((person) => person.name) },
      task: { id: found.id, version: found.version },
      askerId: null,
      signed: found.requireStepUp,
      free: false,
    }
  }
  const asker = await askerFor(db, input, context.actorId)
  const plan = await planCredit(db, { step: input.step, partyId, companyId: input.companyId, now, askers: [asker.id ?? context.actorId] })
  if (!plan || plan.result !== 'HOLD') return { view: { ...nothing, may: can(actorOf(context), APPROVALS_DECIDE, place) }, task: null, askerId: null, signed: false, free: true }
  const no = last?.held ? await noOn(db, context, input, partyId) : null
  const approver = { approverRoleId: plan.approver?.roleId ?? null, approverUserId: plan.approver?.userId ?? null }
  const theirs = decideCheck(context, { status: 'PENDING', ...approver, ...place }, asker.id === null ? [] : [asker.id], roles).allowed
  // Whoever stands on the asking side answers nothing: neither the one the app asks for, nor a reader who asked before.
  const askers = [...(asker.id === null ? [] : [asker.id]), ...(asker.own ? [context.actorId] : [])]
  const people = await decidersOf(db, context.tenantId, approver, place, askers, now, { partyId })
  return {
    view: { ...nothing, no, may: theirs && asker.id !== null, own: theirs && asker.own, askFirst: theirs && asker.id === null && !asker.own, people: people.slice(0, NAMES_MAX).map((person) => person.name) },
    task: null,
    askerId: asker.id,
    signed: plan.approver?.signed ?? false,
    free: false,
  }
}

/** How much is open and since when: before the yes, for who may see prices. */
async function moneyOf(db: Reader, reading: CreditReading, companyId: string, partyId: string, now: Date): Promise<CreditMoney> {
  const asOf = await companyDay(db, companyId, now)
  const invoices = await openInvoices(db, { companyId, partyId, asOf })
  const late = invoices.flatMap((invoice) => invoice.instalments.filter((instalment) => instalment.open > 0).map((instalment) => instalment.dueDate)).filter((day) => day < asOf).sort()[0] ?? null
  return { currency: reading.currency, open: usedOf(reading), limit: reading.limit, overBy: overLimitBy(reading), notPaid: reading.openInvoices, since: late ?? invoices[0]?.issueDate ?? null, late: late !== null }
}

/**
 * Who asks when nobody pressed "Ask": the last person who did, else who planned the goods. A reader who asked about these goods themself answers
 * nothing here (`own`), also when the answer was no and another name could stand for them: nobody stands on both sides, by no detour. What they took
 * back again counts as never asked.
 */
async function askerFor(db: Reader, input: Pick<GateInput, 'step' | 'recordType' | 'recordId'> & { readonly plannedById: string | null }, readerId: string): Promise<{ readonly id: string | null; readonly own: boolean }> {
  const checks = await db.creditCheck.findMany({ where: { step: input.step, recordType: input.recordType, recordId: input.recordId, result: 'HOLD' }, select: { id: true } })
  const asked = checks.length === 0 ? [] : await db.approvalTask.findMany({ where: { kind: 'CREDIT_OVERRIDE', recordType: 'CreditCheck', recordId: { in: checks.map((check) => check.id) } }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], take: 50, select: { requestedById: true, createdById: true, status: true } })
  const stands = asked.filter((task) => task.status !== 'WITHDRAWN')
  if (stands.some((task) => task.requestedById === readerId && task.createdById !== null)) return { id: null, own: true }
  const ids = [...stands.map((task) => task.requestedById), input.plannedById].filter((id): id is string => id !== null)
  const other = ids.find((id) => id !== readerId) ?? null
  return { id: other, own: other === null && ids.length > 0 }
}

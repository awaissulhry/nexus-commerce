import { APPROVALS_DECIDE } from '@nexus/factory-domain/approvals/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { findingsOf, overLimitBy, usedOf, type CreditFinding, type CreditReading } from '@nexus/factory-domain/sales/credit/credit'
import { actorOf, type OfficeContext } from '../../../core/context'
import { recheck } from '../../../platform/approvals/engine'
import { approverRolesOf, askersOfTask, decideCheck, decidersOf, peopleNames, TASK_COLUMNS } from '../../../platform/approvals/store'
import { companyDay } from '../../../core/zones'
import { openInvoices } from '../../receivables/store'
import { countOf, newPieces, people, seenOf, type Covers } from '@nexus/factory-domain/shipping/holds/covers'
import { SALES_CREDIT_LIMITS } from '@nexus/factory-domain/sales/credit/permissions'
import { seesPrices } from './access'
import { piecesOn, readCovers } from './covers'
import { newestCheck, noOn, planCredit, type CreditNo, type GateInput } from './check'
import { readCredit, type Reader } from './reading'

/**
 * Who says yes to goods that the app holds for their customer's credit, and whether this reader may say it now: what the page shows where the hold
 * stands. The same request and the same rule as Home › Approvals: the person the approval rules name, never the one who asked.
 *
 * Nobody asked yet (a shipment that was only planned), or somebody said no: the person who may say yes needs nobody to press "Ask" first. The app
 * then asks in the name of whoever put the newest pieces there, or asked after that (`askerId`), so that two people stand behind every yes. Goods the
 * reader put there or asked for wait for somebody else (`own`); when there is nobody else, the page says so and what is open then (`alone`).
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
  /** The reader could say it, but put goods there or asked for them: somebody else says it. */
  readonly own: boolean
  /** The reader could say it, but nobody asked and nobody is known who planned the goods: somebody asks first. */
  readonly askFirst: boolean
  /** Who may say it, by name, at most three. */
  readonly people: readonly string[]
  /** The reader is the only one who may say it, and nobody says yes to their own ask. */
  readonly alone: boolean
  /** The customer, when the reader may change what they may owe: a higher limit lets the goods go by itself. */
  readonly raiseLimitOf: string | null
  /** So many pieces were put there after a yes: they need a new one (null: none, or there was no yes). */
  readonly added: number | null
  /** The pieces this page shows, for the press to send back. */
  readonly seen: string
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

/** `siteId`: where the goods are. */
export async function standingYesOf(db: Reader, context: OfficeContext, input: GateInput & { readonly siteId: string }, now: Date): Promise<StandingYes> {
  const partyId = input.partyIds[0]!
  const place = { companyId: input.companyId, siteId: input.siteId }
  const reading = await readCredit(db, { partyId, companyId: input.companyId, now })
  const covers = await readCovers(db, input.recordId)
  const pieces = await piecesOn(db, input.recordId)
  const nothing = {
    why: reading ? (findingsOf(reading)[0] ?? null) : null,
    asked: null,
    no: null,
    may: false,
    own: false,
    askFirst: false,
    people: [],
    alone: false,
    raiseLimitOf: can(actorOf(context), SALES_CREDIT_LIMITS, { companyId: input.companyId, partyId }) ? partyId : null,
    added: covers.yes ? countOf(newPieces(pieces, covers)) || null : null,
    seen: seenOf(pieces),
    money: reading && seesPrices(context) ? await moneyOf(db, reading, input.companyId, partyId, now) : null,
  }
  const last = await newestCheck(db, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
  const found = last?.pendingTaskId ? await db.approvalTask.findUnique({ where: { id: last.pendingTaskId }, select: TASK_COLUMNS }) : null
  const roles = await approverRolesOf(db, context.actorId, now)
  const side = await askingSide(db, input, covers, context.actorId)
  // What was asked about goods that changed since is asked anew.
  if (found && (await recheck(db, found)).state === 'CURRENT') {
    const askers = [...(await askersOfTask(db, found)), ...side.people]
    const may = decideCheck(context, found, askers, roles).allowed
    const names = await peopleNames(db, [found.requestedById])
    const word = may ? await db.approvalEvent.findFirst({ where: { taskId: found.id, action: 'REQUESTED' }, select: { words: true } }) : null
    const others = await decidersOf(db, context.tenantId, found, found, askers, now, found)
    const own = !may && decideCheck(context, found, [], roles).allowed
    return {
      view: {
        ...nothing,
        asked: { by: (found.requestedById && names.get(found.requestedById)) || null, at: toUtcIso(found.requestedAt), note: word?.words ?? null },
        may,
        own,
        people: others.slice(0, NAMES_MAX).map((person) => person.name),
        alone: own && others.length === 0 && (await decidersOf(db, context.tenantId, found, found, [], now, found)).length === 1,
      },
      task: { id: found.id, version: found.version },
      askerId: null,
      signed: found.requireStepUp,
      free: false,
    }
  }
  const asks = side.own ? null : side.asker
  const plan = await planCredit(db, { step: input.step, partyId, companyId: input.companyId, now, askers: asks ? [asks] : [] })
  if (!plan || plan.result !== 'HOLD') return { view: { ...nothing, may: can(actorOf(context), APPROVALS_DECIDE, place) }, task: null, askerId: null, signed: false, free: true }
  const no = last?.held ? await noOn(db, context, input, partyId) : null
  const approver = { approverRoleId: plan.approver?.roleId ?? null, approverUserId: plan.approver?.userId ?? null }
  const theirs = decideCheck(context, { status: 'PENDING', ...approver, ...place }, [], roles).allowed
  const others = await decidersOf(db, context.tenantId, approver, place, side.people, now, { partyId })
  return {
    view: {
      ...nothing,
      no,
      may: theirs && asks !== null,
      own: theirs && side.own,
      askFirst: theirs && !side.own && asks === null,
      people: others.slice(0, NAMES_MAX).map((person) => person.name),
      alone: theirs && side.own && others.length === 0 && (await decidersOf(db, context.tenantId, approver, place, [], now, { partyId })).length === 1,
    },
    task: null,
    askerId: asks,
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
 * Who stands on the asking side of goods that no yes covers: whoever put them there (planned them, added some, raised a number, moved them here), and
 * whoever asked about them. None of them says the yes, by no detour: also not after a no, and not where another name could stand for them. Only who
 * took their question back again counts as never asked.
 * `asker`: in whose name the app asks when nobody pressed "Ask": who put the newest pieces there, or who asked after that.
 */
async function askingSide(db: Reader, input: Pick<GateInput, 'step' | 'recordType' | 'recordId'>, covers: Covers, readerId: string): Promise<{ readonly people: readonly string[]; readonly asker: string | null; readonly own: boolean }> {
  const yes = covers.yes?.checkId ? await db.creditCheck.findUnique({ where: { id: covers.yes.checkId }, select: { checkedAt: true } }) : null
  const checks = await db.creditCheck.findMany({ where: { step: input.step, recordType: input.recordType, recordId: input.recordId, result: 'HOLD', ...(yes ? { checkedAt: { gt: yes.checkedAt } } : {}) }, select: { id: true } })
  const tasks = checks.length === 0 ? [] : await db.approvalTask.findMany({ where: { kind: 'CREDIT_OVERRIDE', recordType: 'CreditCheck', recordId: { in: checks.map((check) => check.id) }, status: { not: 'WITHDRAWN' } }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], take: 50, select: { requestedById: true, createdById: true, requestedAt: true } })
  // The app's own question in somebody's name (written by nobody) makes nobody an asker who was none.
  const asked = tasks.filter((task) => task.createdById !== null)
  const ids = people([...covers.since], asked.flatMap((task) => [task.createdById, task.requestedById]))
  // A floor worker, or a person of the customer, asks nobody in the office.
  const outside = new Set([...(await db.user.findMany({ where: { id: { in: ids }, audience: { not: 'OFFICE' } }, select: { id: true } })), ...(await db.worker.findMany({ where: { id: { in: ids } }, select: { id: true } }))].map((row) => row.id))
  const put = covers.since.filter((id) => !outside.has(id))
  const newest = tasks.find((task) => task.requestedById !== null && !outside.has(task.requestedById) && (covers.putAt === null || toUtcIso(task.requestedAt) >= covers.putAt))
  return { people: ids, asker: newest?.requestedById ?? put.at(-1) ?? null, own: ids.includes(readerId) }
}

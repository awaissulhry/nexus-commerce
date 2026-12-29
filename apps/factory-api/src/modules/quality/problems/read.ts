import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { QUALITY_NCR_MANAGE, QUALITY_NCR_RAISE } from '@nexus/factory-domain/quality/ncr/permissions'
import type { NcrStage } from '@nexus/factory-domain/quality/ncr/rules'
import { ANSWER_RIGHTS, answerHeld, CLOSE_RIGHT, mayAnswer, PROBLEM_ANSWERS, tabOf, YES_RIGHT, type ProblemAnswer, type ProblemTab } from '@nexus/factory-domain/quality/problems/rules'
import type { CommandCaller } from '../../../core/command'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { workerNames } from '../../production/scans/store'
import { officeOf } from '../ncr/ncr'
import { listNcrs } from '../ncr/reads'
import { NCR_RECORD, type NcrSummaryView, type Reader } from '../ncr/store'
import { holdersReader, mayAt } from './access'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * GET /quality/problems (quality.ncr.view): every problem of the factory in three lists — to decide, in work, done — with what a person needs
 * to answer it: what it is, whose goods, who told it, whether it is stopped. The problems are the nonconformances of quality/ncr, read
 * through its own list (its walls: company, site and customer); a worker who told it is named only where the site may name workers.
 */

export const ANSWERED = 'quality.problemAnswered' as const
const OPEN: readonly NcrStage[] = ['OPEN', 'CONTAINED', 'DECIDED']
const DONE_SHOWN = 100

type Facts = Awaited<ReturnType<typeof factsOf>>

async function factsOf(db: Reader, items: readonly NcrSummaryView[]) {
  const ids = items.map((item) => item.id)
  if (ids.length === 0) return null
  const rows = new Map((await db.nonconformance.findMany({ where: { id: { in: ids } }, select: { id: true, description: true, foundById: true, foundByWorkerId: true, sourceType: true, sourceId: true } })).map((row) => [row.id, row]))
  const decisions = await db.ncrDispositionLine.findMany({ where: { ncrId: { in: ids } }, orderBy: [{ seq: 'desc' }], select: { id: true, ncrId: true, quantity: true, approvalRequired: true, approvedAt: true, doneAt: true, note: true, decidedById: true, decidedAt: true, version: true, followUpType: true, followUpId: true } })
  const answers = await db.auditLog.findMany({ where: { recordType: NCR_RECORD, recordId: { in: ids }, action: ANSWERED }, orderBy: [{ at: 'desc' }], select: { recordId: true, after: true } })
  const links = await db.ncrLink.findMany({ where: { ncrId: { in: ids }, recordType: 'Bundle' }, select: { ncrId: true, recordId: true } })
  const basketOf = new Map<string, string>()
  for (const row of rows.values()) if (row.sourceType === 'Bundle' && row.sourceId) basketOf.set(row.id, row.sourceId)
  for (const link of links) if (!basketOf.has(link.ncrId)) basketOf.set(link.ncrId, link.recordId)
  const baskets = new Map((await db.bundle.findMany({ where: { id: { in: [...new Set(basketOf.values())] } }, select: { id: true, code: true } })).map((row) => [row.id, row]))
  const holds = new Set((await db.qualityHold.findMany({ where: { ncrId: { in: ids }, status: 'ACTIVE' }, select: { ncrId: true } })).map((row) => row.ncrId))
  const orders = new Map((await db.workOrder.findMany({ where: { id: { in: items.flatMap((item) => (item.workOrder ? [item.workOrder.id] : [])) } }, select: { id: true, party: { select: { legalName: true, tradeName: true } } } })).map((row) => [row.id, row]))
  const photos = new Map<string, { fileId: string }[]>()
  for (const file of await db.storedFile.findMany({ where: { recordType: NCR_RECORD, recordId: { in: ids }, status: 'AVAILABLE', kind: 'PHOTO' }, orderBy: [{ createdAt: 'asc' }], select: { id: true, recordId: true } })) photos.set(file.recordId, [...(photos.get(file.recordId) ?? []), { fileId: file.id }])
  const gates = await workerGatesFor(db, items.map((item) => item.siteId))
  const people = [...new Set([...items.map((item) => item.ownerId), ...[...rows.values()].map((row) => row.foundById), ...decisions.map((row) => row.decidedById)].filter((one): one is string => one !== null))]
  const users = new Map((await db.user.findMany({ where: { id: { in: people } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
  const siteOf = new Map(items.map((item) => [item.id, item.siteId]))
  const workers = await workerNames(db, [...rows.values()].flatMap((row) => gates.at(siteOf.get(row.id)).lookup([row.foundByWorkerId])))
  return { rows, decisions, answers, basketOf, baskets, holds, orders, photos, gates, users, workers }
}

/**
 * The standing answer, and what the person picked (kept on the answer's audit row). A problem answered in parts on its own page has several
 * decisions: the one that waits for a yes stands first, then one not carried out, then the newest.
 */
export function answeredOf(facts: NonNullable<Facts>, ncrId: string) {
  const own = facts.decisions.filter((row) => row.ncrId === ncrId)
  const decision = own.find((row) => row.doneAt === null && row.approvalRequired && row.approvedAt === null) ?? own.find((row) => row.doneAt === null) ?? own[0] ?? null
  if (!decision) return null
  const picked = facts.answers.map((row) => ({ ncrId: row.recordId, ...((row.after ?? {}) as { answer?: ProblemAnswer; decisionId?: string; stepId?: string | null }) })).find((row) => row.ncrId === ncrId && row.decisionId === decision.id) ?? null
  return { decision, answer: picked?.answer ?? null, stepId: picked?.stepId ?? null }
}

function rowOf(item: NcrSummaryView, facts: NonNullable<Facts>, readerId: string) {
  const row = facts.rows.get(item.id)
  const standing = answeredOf(facts, item.id)
  const waitsForYes = standing !== null && standing.decision.approvalRequired && standing.decision.approvedAt === null && standing.decision.doneAt === null
  const gate = facts.gates.at(item.siteId)
  const basketId = facts.basketOf.get(item.id)
  const party = item.workOrder ? facts.orders.get(item.workOrder.id)?.party : null
  const goods = item.style ? item.style.name : (item.item?.name ?? null)
  return {
    id: item.id,
    number: item.number,
    version: item.version,
    companyId: item.companyId,
    siteId: item.siteId,
    stage: item.stage,
    tab: tabOf({ stage: item.stage, left: Number(item.decided.left), waitsForYes }),
    title: item.title,
    description: row?.description ?? null,
    critical: item.severity === 'CRITICAL',
    what: [goods, sizeShown(item.size), item.lot?.code].filter(Boolean).join(' · ') || null,
    styleId: item.style?.id ?? null,
    quantity: item.quantityAffected,
    uom: item.uom,
    workOrder: item.workOrder,
    basket: basketId ? (facts.baskets.get(basketId) ?? null) : null,
    customer: party ? (party.tradeName ?? party.legalName) : null,
    supplier: item.supplier?.name ?? null,
    foundAt: item.foundAt,
    since: item.foundOn,
    toldBy: row?.foundById ? (facts.users.get(row.foundById) ?? null) : gate.name(row?.foundByWorkerId, facts.workers),
    workerHidden: gate.hidden(row?.foundByWorkerId),
    owner: item.ownerId ? { id: item.ownerId, name: facts.users.get(item.ownerId) ?? '' } : null,
    mine: item.ownerId === readerId,
    photos: (facts.photos.get(item.id) ?? []).slice(0, 6),
    stopped: facts.holds.has(item.id),
    answered: standing
      ? {
          answer: standing.answer,
          words: standing.decision.note,
          by: standing.decision.decidedById ? (facts.users.get(standing.decision.decidedById) ?? null) : null,
          mine: standing.decision.decidedById === readerId,
          at: toUtcIso(standing.decision.decidedAt),
          waitsForYes,
          done: standing.decision.doneAt !== null,
        }
      : null,
    closedAt: item.closedAt ?? item.cancelledAt,
  }
}
export type ProblemRow = ReturnType<typeof rowOf>

async function rowsOf(caller: CommandCaller, readerId: string, items: readonly NcrSummaryView[]): Promise<ProblemRow[]> {
  return caller.withClient(async (client) => {
    const facts = await factsOf(client as Reader, items)
    return facts ? items.map((item) => rowOf(item, facts, readerId)) : []
  })
}

export async function listProblems(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly tab: ProblemTab }) {
  const context = officeOf(caller)
  const site = query.siteId ? { siteId: query.siteId } : {}
  const open = await listNcrs(caller, { ...site, stage: OPEN.join(',') } as Parameters<typeof listNcrs>[1])
  const rows = await rowsOf(caller, context.actorId, open.items)
  const counts = { toDecide: rows.filter((row) => row.tab === 'TO_DECIDE').length, work: rows.filter((row) => row.tab === 'WORK').length }
  const sites = await caller.withClient((client) => client.site.findMany({ where: query.siteId ? { id: query.siteId } : {}, select: { id: true, companyId: true } }))
  const may = { raise: sites.some((one) => mayAt(context, { companyId: one.companyId, siteId: one.id })(QUALITY_NCR_RAISE)) }
  if (query.tab !== 'DONE') {
    // What is stopped first, then the oldest.
    const problems = rows.filter((row) => row.tab === query.tab).sort((a, b) => Number(b.stopped) - Number(a.stopped) || a.since.localeCompare(b.since) || a.id.localeCompare(b.id))
    return { problems, more: open.truncated, counts, may }
  }
  const done = await listNcrs(caller, { ...site, stage: 'CLOSED,CANCELLED' } as Parameters<typeof listNcrs>[1])
  const problems = await rowsOf(caller, context.actorId, [...done.items].sort((a, b) => (b.closedAt ?? b.cancelledAt ?? '').localeCompare(a.closedAt ?? a.cancelledAt ?? '')).slice(0, DONE_SHOWN))
  return { problems, more: done.truncated || done.items.length > DONE_SHOWN, counts, may }
}

/** One problem as the list shows it, with the facts behind its answers (the wall is the nonconformance's own). */
export async function problemFacts(caller: CommandCaller, problemId: string) {
  const context = officeOf(caller)
  // Its number, then the list's own walls on it: one the reader may not see is not found, as a made-up id is.
  const row = isUuid(problemId) ? await caller.withClient((client) => client.nonconformance.findUnique({ where: { id: problemId }, select: { siteId: true, number: true } })) : null
  if (!row) throw new NotFoundError('Problem not found.', 'Problema non trovato.')
  const list = await listNcrs(caller, { siteId: row.siteId, q: row.number, stage: 'OPEN,CONTAINED,DECIDED,CLOSED,CANCELLED' } as Parameters<typeof listNcrs>[1])
  const item = list.items.find((one) => one.id === problemId)
  if (!item) throw new NotFoundError('Problem not found.', 'Problema non trovato.')
  return caller.withClient(async (client) => {
    const facts = (await factsOf(client as Reader, [item]))!
    const problem = rowOf(item, facts, context.actorId)
    const outcomes = new Set((await client.dispositionCode.findMany({ where: { active: true }, select: { outcome: true, followUp: true } })).filter((code) => code.outcome !== 'REWORK' || code.followUp === 'REWORK_ORDER').map((code) => code.outcome as string))
    const steps = problem.workOrder ? await stepsOf(client, problem.workOrder.id) : []
    const openAction = (await client.ncrContainmentAction.count({ where: { ncrId: problemId, status: 'OPEN' } })) > 0
    return { context, item, problem, standing: answeredOf(facts, problemId), outcomes, steps, openAction }
  })
}

/** The steps of a work order a repair goes back to, the last one before the final check proposed. */
async function stepsOf(client: Pick<Reader, 'workOrderOperation' | 'workCentre'>, workOrderId: string) {
  const operations = await client.workOrderOperation.findMany({ where: { workOrderId } as Prisma.WorkOrderOperationWhereInput, orderBy: [{ seq: 'asc' }], select: { id: true, name: true, seq: true, workCentreId: true, outsourced: true } })
  const centres = new Map((await client.workCentre.findMany({ where: { id: { in: [...new Set(operations.map((row) => row.workCentreId))] } }, select: { id: true, name: true, kind: true } })).map((row) => [row.id, row]))
  const inside = operations.filter((row) => !row.outsourced)
  const making = inside.filter((row) => !/^(INSPECTION|PACKING|FINISHING)$/.test(String(centres.get(row.workCentreId)?.kind ?? '')))
  const proposed = (making.at(-1) ?? inside.at(-1))?.id ?? null
  return inside.map((row) => ({ id: row.id, name: row.name, department: centres.get(row.workCentreId)?.name ?? null, proposed: row.id === proposed }))
}

/** GET /quality/problems/:problemId: the problem and what the reader may answer. */
export async function readProblem(caller: CommandCaller, problemId: string) {
  const { context, problem, outcomes, steps, openAction } = await problemFacts(caller, problemId)
  const may = mayAt(context, problem)
  const holders = await holdersReader(caller, context, new Date())
  const open = problem.stage !== 'CLOSED' && problem.stage !== 'CANCELLED'
  const facts = { inWork: problem.workOrder !== null && steps.length > 0, wholePieces: problem.uom === 'PCS' && Number.isInteger(Number(problem.quantity)), critical: problem.critical, outcomes }
  const named = (people: ReturnType<typeof holders>) => people.slice(0, 3).map(({ id, name }) => ({ id, name }))
  const standing = problem.answered
  return {
    problem,
    answers: PROBLEM_ANSWERS.map((answer) => {
      const allowed = mayAnswer(answer, may)
      return { answer, may: open && allowed, held: answerHeld(answer, facts), ask: allowed ? [] : named(holders(ANSWER_RIGHTS[answer], problem.companyId)) }
    }),
    steps,
    yes: standing?.waitsForYes ? { may: may(YES_RIGHT) && !standing.mine, who: named(holders([YES_RIGHT], problem.companyId)) } : null,
    mayCarry: open && standing !== null && !standing.waitsForYes && !standing.done && standing.answer !== null && mayAnswer(standing.answer, may),
    mayTakeBack: open && standing !== null && standing.waitsForYes && may(QUALITY_NCR_MANAGE),
    mayClose: open && standing?.done === true && may(CLOSE_RIGHT),
    closes: open && may(CLOSE_RIGHT),
    closers: named(holders([CLOSE_RIGHT], problem.companyId)),
    openAction,
  }
}

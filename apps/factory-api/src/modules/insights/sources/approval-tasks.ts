import type { Prisma } from '@nexus/factory-db'
import { APPROVALS_RULES_MANAGE, APPROVALS_VIEW } from '@nexus/factory-domain/approvals/permissions'
import { events as approvalEvents } from '@nexus/factory-domain/approvals/events'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { AttentionCandidate, Viewer } from '@nexus/factory-domain/insights/attention'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { approvalTaskWords, yesChangedWords, yesLeftAloneWords } from '@nexus/factory-domain/insights/words'
import { PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import { kindOf } from '../../../platform/approvals/kinds'
import { recheckSubject } from '../../../platform/approvals/engine'
import { approverRolesOf, askedBy, askersOfTask, customerWall, decidersOf, peopleNames, reachesSubject, waitingFor, type Reader } from '../../../platform/approvals/store'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { capped, CHECK_LIMIT, SOURCE_LIMIT, type Source } from './common'

/**
 * The approval engine's requests that wait for the viewer's yes (B-W2b-307; B-W2b-282's gap "no Today/bell row"; design
 * home.approvals "Today and the bell show the same rows", home.today "Approvals"). A PENDING ApprovalTask addressed to the
 * viewer — by name, or to a role they hold over its company and site, with approvals.decide there — that they did not ask
 * or write (platform/approvals store `waitingFor` and `customerWall`: the inbox's WAITING_FOR_ME tile, the same rules). Its record is the
 * request itself (`ApprovalTask`): Today's review link and the bell open Home › Approvals' review (`?open=<id>`), where the
 * change, its re-check and the signature its rule asks are shown. Past its time (dueAt) it is urgent. Oldest first.
 *
 * Who asked is never told about their own request; its deciders are (`APPROVAL_TASK_NOTICES`, one line in
 * platform/notifications/rules): approval.requested → each person who may decide it and reaches Home (APPROVAL), and
 * approval.decided → the person who asked (APPROVAL, with the yes or the no), never the decider.
 */

const ROW = { id: true, fingerprint: true, preview: true, kind: true, recordType: true, recordId: true, companyId: true, siteId: true, summary: true, requestedAt: true, dueAt: true, requestedById: true, createdById: true, requestedByWorkerId: true } as const satisfies Prisma.ApprovalTaskSelect

/** The wall between customers for one load of Today: both sources below ask it for the same viewer, it is read once. */
const walls = new WeakMap<Viewer, ReturnType<typeof customerWall>>()
function wallOf(db: Reader, viewer: Viewer): ReturnType<typeof customerWall> {
  const wall = walls.get(viewer) ?? customerWall(db, viewer.actor)
  walls.set(viewer, wall)
  return wall
}

export const approvalTask: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const roles = await approverRolesOf(db, viewer.personId, viewer.now)
    const found = await db.approvalTask.findMany({ where: { AND: [waitingFor(viewer.actor, viewer.personId, roles), await wallOf(db, viewer)] }, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }], take: SOURCE_LIMIT + 1, select: ROW })
    const { rows, complete } = capped(found, SOURCE_LIMIT)
    let left: Set<string> | null = null
    const candidates: AttentionCandidate[] = []
    for (const [index, row] of rows.entries()) {
      const { label, changed } = index < CHECK_LIMIT ? await subjectNow(db, row) : { label: row.recordType, changed: false }
      // Who may take it back and send it again has that row (yesAgain): not a second one that says who must ask again.
      if (changed && row.kind === 'PURCHASE_ORDER' && (left ??= new Set((await othersOrders(db, viewer)).map((other) => other.id))).has(row.id)) continue
      candidates.push({
        kind: 'APPROVAL_TASK',
        // The engine's kind of request (PURCHASE_ORDER, PRICE_CHANGE …): the inbox groups and bulk-approves by it.
        state: row.kind,
        // It changed since: nobody can say yes or no to it, so it is not urgent for who decides; who asked has a row of their own (yesAgain).
        severity: changed ? 'LOW' : row.dueAt !== null && row.dueAt < viewer.now ? 'HIGH' : 'MEDIUM',
        record: { type: 'ApprovalTask', id: row.id, label },
        scope: { companyId: row.companyId, siteId: row.siteId, partyId: null },
        ...(changed ? yesChangedWords({ summary: row.summary, asker: await askerName(db, row.requestedById) }) : approvalTaskWords({ kind: row.kind, summary: row.summary })),
        due: row.dueAt === null || changed ? null : businessDate(row.dueAt, viewer.days.zone(row.companyId)),
        since: row.requestedAt,
        notBy: await askersOfTask(db, row),
        ...(changed ? { condition: ['CHANGED'] } : {}),
      })
    }
    return { kind: 'APPROVAL_TASK', candidates, complete }
  })

/**
 * The reader's own requests whose record changed since they asked: only they can ask again, and nobody else is told. One thing more: a purchase
 * order is taken back by anybody who may send it, so when who asked is gone, or did nothing for a day, those have the row too. (A sales order
 * says it in the list of orders, to everybody who manages it.)
 */
const LEFT_ALONE_MS = 24 * 60 * 60_000
export const yesAgain: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const found = await db.approvalTask.findMany({ where: { AND: [{ status: 'PENDING' }, askedBy(viewer.personId), await wallOf(db, viewer)] }, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }], take: CHECK_LIMIT + 1, select: ROW })
    const { rows, complete } = capped(found, CHECK_LIMIT)
    const candidates: AttentionCandidate[] = []
    for (const row of await othersOrders(db, viewer)) {
      const { label, changed } = await subjectNow(db, row)
      if (!changed) continue
      candidates.push({
        kind: 'YES_AGAIN',
        state: row.kind,
        severity: 'HIGH',
        record: { type: row.recordType, id: row.recordId, label },
        scope: { companyId: row.companyId, siteId: row.siteId, partyId: null },
        act: [PURCHASING_SEND],
        ...yesLeftAloneWords({ summary: row.summary, asker: await askerName(db, row.requestedById) }),
        due: null,
        since: row.requestedAt,
        subKey: row.id,
      })
    }
    for (const row of rows) {
      const { label, changed } = await subjectNow(db, row)
      if (!changed) continue
      // The thing itself: its page asks for the yes. (A change of an order opens on its order.)
      const parent = (await kindOf(row.kind)?.parent?.(db, row.recordId)) ?? null
      candidates.push({
        kind: 'YES_AGAIN',
        state: row.kind,
        severity: 'HIGH',
        record: { type: parent?.type ?? row.recordType, id: parent?.id ?? row.recordId, label },
        scope: { companyId: row.companyId, siteId: row.siteId, partyId: null },
        ...yesChangedWords({ summary: row.summary, asker: null }),
        due: null,
        since: row.requestedAt,
        subKey: row.id,
      })
    }
    return { kind: 'YES_AGAIN', candidates, complete }
  })

/** Purchase orders that wait for a yes somebody else asked for, and who asked is gone or did nothing for a day. */
async function othersOrders(db: Reader, viewer: Viewer) {
  if (!holds(viewer.actor, PURCHASING_SEND)) return []
  const asked = await db.approvalTask.findMany({ where: { AND: [{ status: 'PENDING', kind: 'PURCHASE_ORDER' }, { NOT: askedBy(viewer.personId) }, await customerWall(db, viewer.actor)] }, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }], take: CHECK_LIMIT, select: ROW })
  const askers = asked.flatMap((row) => (row.requestedById ? [row.requestedById] : []))
  const here = new Set((askers.length === 0 ? [] : await db.user.findMany({ where: { id: { in: askers }, status: 'ACTIVE' }, select: { id: true } })).map((user) => user.id))
  // Only an order that waits for this very request can be taken back.
  const orders = asked.length === 0 ? [] : await db.purchaseOrder.findMany({ where: { id: { in: asked.map((row) => row.recordId) }, status: 'PENDING_APPROVAL' }, select: { approvalTaskId: true, updatedAt: true } })
  // The day counts from the last time anybody touched the order, not from the asking: who asked may still be at it.
  const touched = new Map(orders.map((order) => [order.approvalTaskId, order.updatedAt.getTime()]))
  return asked.filter((row) => {
    const last = touched.get(row.id)
    if (last === undefined || !can(viewer.actor, PURCHASING_SEND, { companyId: row.companyId, siteId: row.siteId })) return false
    return !row.requestedById || !here.has(row.requestedById) || viewer.now.getTime() - Math.max(last, row.requestedAt.getTime()) > LEFT_ALONE_MS
  })
}

const askerName = async (db: Reader, id: string | null): Promise<string> => (id ? (await peopleNames(db, [id])).get(id) : undefined) ?? 'Who asked'

/** The request's subject read once: its words, and if it is still what was asked (a subject that is gone changed too). */
async function subjectNow(db: Reader, task: Prisma.ApprovalTaskGetPayload<{ select: typeof ROW }>): Promise<{ readonly label: string; readonly changed: boolean }> {
  const kind = kindOf(task.kind)
  if (!kind || kind.recordType !== task.recordType) return { label: task.recordType, changed: false }
  try {
    const subject = await kind.read(db, task.recordId)
    const { state } = recheckSubject(task, kind, subject)
    return { label: subject?.label ?? task.recordType, changed: state === 'CHANGED' || state === 'GONE' }
  } catch {
    return { label: task.recordType, changed: false }
  }
}

/** The request's subject in words ("SEED-PO-0002 · Conceria Seed"), read by its kind; its model name when the kind cannot. */
async function subjectLabel(db: Reader, task: { readonly kind: string; readonly recordType: string; readonly recordId: string }): Promise<string> {
  const kind = kindOf(task.kind)
  const subject = kind ? await kind.read(db, task.recordId).catch(() => null) : null
  return subject?.label ?? task.recordType
}

const payloadOf = (type: string) => approvalEvents.find((event) => event.type === type)!.payload

interface Requested {
  readonly taskId: string
}

async function taskOf(context: RuleContext, taskId: string) {
  return context.tx.approvalTask.findUnique({
    where: { id: taskId },
    select: { id: true, kind: true, recordType: true, recordId: true, companyId: true, siteId: true, summary: true, status: true, approverRoleId: true, approverUserId: true, requestedById: true, createdById: true, requestedByWorkerId: true, decidedById: true },
  })
}

/**
 * Nobody can say yes to it: its rule names a role or a person that is not there, asked it, or is kept to other customers. It would wait for ever in
 * silence, so who asked and who keeps the rules hear it, once, with the request itself. Only who can open what it is about.
 */
async function nobodyCan(context: RuleContext, task: NonNullable<Awaited<ReturnType<typeof taskOf>>>, label: string): Promise<Draft[]> {
  const place = { companyId: task.companyId, ...(task.siteId ? { siteId: task.siteId } : {}) }
  const drafts: Draft[] = []
  // Who asked is taken by name: they may be beyond the first people that are read.
  for (const userId of new Set([...(task.requestedById ? [task.requestedById] : []), ...(await context.people())])) {
    const reader = await context.reader(userId)
    if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, APPROVALS_VIEW, place)) continue
    if (userId !== task.requestedById && !can(reader.actor, APPROVALS_RULES_MANAGE, { companyId: task.companyId })) continue
    if (!(await reachesSubject(context.tx, reader.actor, task.recordType, task.recordId))) continue
    drafts.push({
      userId,
      category: 'APPROVAL',
      record: { type: 'ApprovalTask', id: task.id, label },
      companyId: task.companyId,
      anchor: `approval:${task.id}`,
      messageKey: 'notifications.approval.taskNobody',
      params: { title: task.summary, kind: task.kind, taskId: task.id },
      actorId: null,
    })
  }
  return drafts
}

export const APPROVAL_TASK_NOTICES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'insights.approvalTaskAsked',
    events: ['approval.requested'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = payloadOf('approval.requested').parse(raw) as unknown as Requested
      const task = await taskOf(context, payload.taskId)
      if (!task || task.status !== 'PENDING') return []
      const askers = await askersOfTask(context.tx, task)
      const deciders = await decidersOf(context.tx, context.tenantId, task, task, askers, context.now, task)
      const label = await subjectLabel(context.tx, task)
      if (deciders.length === 0) return nobodyCan(context, task, label)
      const drafts: Draft[] = []
      for (const decider of deciders) {
        const reader = await context.reader(decider.id)
        if (!reader || !holds(reader.actor, HOME_VIEW)) continue
        drafts.push({
          userId: decider.id,
          category: 'APPROVAL',
          record: { type: 'ApprovalTask', id: task.id, label },
          companyId: task.companyId,
          anchor: `approval:${task.id}`,
          messageKey: 'notifications.approval.taskAsked',
          params: { actorId: task.requestedById, title: task.summary, kind: task.kind, taskId: task.id },
          actorId: task.requestedById,
        })
      }
      return drafts
    },
  },
  {
    name: 'insights.approvalTaskDecided',
    events: ['approval.decided'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = payloadOf('approval.decided').parse(raw) as unknown as { taskId: string; status: 'APPROVED' | 'REJECTED'; decidedById: string }
      const task = await taskOf(context, payload.taskId)
      const asker = task?.requestedById ?? null
      if (!task || asker === null || asker === payload.decidedById) return []
      const reader = await context.reader(asker)
      if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, APPROVALS_VIEW, { companyId: task.companyId, ...(task.siteId ? { siteId: task.siteId } : {}) }) || !(await reachesSubject(context.tx, reader.actor, task.recordType, task.recordId))) return []
      return [
        {
          userId: asker,
          category: 'APPROVAL',
          record: { type: 'ApprovalTask', id: task.id, label: await subjectLabel(context.tx, task) },
          companyId: task.companyId,
          anchor: `approval:${task.id}`,
          messageKey: 'notifications.approval.taskDecided',
          params: { actorId: payload.decidedById, status: payload.status, title: task.summary, kind: task.kind, taskId: task.id },
          actorId: payload.decidedById,
        },
      ]
    },
  },
])

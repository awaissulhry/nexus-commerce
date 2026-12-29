import type { FactoryClient } from '@nexus/factory-db'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { eventFor } from '@nexus/factory-domain/events/define'
import { tellByHandWords, type TellByHand } from '@nexus/factory-domain/tasks/by-hand'
import { events as taskEvents } from '@nexus/factory-domain/tasks/events'
import type { CommandTools } from '../../core/command'
import { companyDay } from '../../core/zones'
import { derivedId } from '../email-out/delivery-status/tasks'
import { followInCommand } from '../threads/followers'
import { recordLabelOf } from '../threads/labels'
import { resolveRecord } from '../threads/records'
import { holdersOf } from './ask-holder'
import { mayBeAssigned } from './tasks'

/**
 * A mail the app sends by itself could not even be written (nobody to write to): one task for one person, on the customer or the supplier, due
 * today, so that it stands on their Today. The other half of delivery-status/tasks.ts, which does it for a mail that was written and did not go.
 * One task for one thing (`key`): made once, done by itself when the mail goes after all, and left alone when a person closed it.
 */
const [taskCreated, taskAssigned] = taskEvents
const taskCompleted = taskEvents.find((event) => event.type === 'task.completed')!

export const byHandTaskIdOf = (key: string): string => derivedId(`tell-by-hand|${key}`)

export interface ByHand {
  readonly key: string
  readonly what: TellByHand
  readonly companyId: string
  readonly partyId: string
  /** What it is about, in numbers ("INV-1, INV-2"). */
  readonly about: string
  readonly why?: string | null
  /** Asked first, in this order; then whoever holds `permission` there. */
  readonly first: readonly (string | null)[]
  readonly permission: Permission
}

/** Inside the command that found nobody to write to. Its id, or null: made before, or the party is no record. */
export async function tellByHand(tools: CommandTools, ask: ByHand): Promise<string | null> {
  const { tx, now, context } = tools
  const tenantId = 'tenantId' in context ? context.tenantId : null
  const taskId = byHandTaskIdOf(ask.key)
  if (!tenantId || (await tx.task.findUnique({ where: { id: taskId }, select: { id: true } }))) return null
  const record = { recordType: 'Party', recordId: ask.partyId }
  const [scope, label, party] = [await resolveRecord(tx, record.recordType, record.recordId), await recordLabelOf(tx, record.recordType, record.recordId), await tx.party.findUnique({ where: { id: ask.partyId }, select: { legalName: true, tradeName: true } })]
  if (!scope || label === null || !party) return null
  const where = { companyId: scope.companyId ?? ask.companyId, siteId: null }
  const holders = await holdersOf(tx as unknown as FactoryClient, { permission: ask.permission, roleFirst: null, companyId: ask.companyId, partyId: ask.partyId }, now)
  let assigneeId: string | null = null
  for (const userId of new Set([...ask.first, ...holders])) {
    if (userId && (await mayBeAssigned(tx, tenantId, userId, scope, true, now, record.recordType))) {
      assigneeId = userId
      break
    }
  }
  const locale = assigneeId ? (await tx.user.findUnique({ where: { id: assigneeId }, select: { locale: true } }))?.locale : null
  const words = tellByHandWords(locale, ask.what, { name: party.tradeName?.trim() || party.legalName, about: ask.about, why: ask.why ?? null })
  await tx.task.create({
    data: { id: taskId, ...where, partyId: ask.partyId, title: words.title, description: words.description, ...record, recordLabel: label, assigneeId, assignedById: assigneeId, assignedAt: assigneeId ? now : null, dueDate: new Date(`${await companyDay(tx, ask.companyId, now)}T00:00:00.000Z`), checklist: [], createdAt: now, updatedAt: now, createdById: null },
    select: { id: true },
  })
  tools.audit({ action: 'tasks.create', recordType: 'Task', recordId: taskId, ...where, after: { title: words.title, assigneeId, status: 'OPEN', ...record, by: 'tellByHand', what: ask.what } })
  const about = { taskId, ...record }
  tools.emit(eventFor(taskCreated, { subject: taskId, ...where, payload: { ...about, assigneeId } }))
  if (assigneeId) {
    tools.emit(eventFor(taskAssigned, { subject: taskId, ...where, payload: { ...about, assigneeId, assignedById: null } }))
    await followInCommand(tools, { type: record.recordType, id: record.recordId, ...where }, assigneeId, 'ASSIGNEE', null)
  }
  return taskId
}

/** Inside a command that writes again: whether its task still waits, held until the command is over. */
export async function stillOpenLocked(tools: CommandTools, key: string): Promise<boolean> {
  const rows = await tools.tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM "Task" WHERE id = ${byHandTaskIdOf(key)}::uuid FOR UPDATE`
  return rows[0]?.status === 'OPEN'
}

/** The mail went after all (`by`: or there is nothing to tell any more): its task is done. Inside the command that sends it. */
export async function toldAfterAll(tools: CommandTools, key: string, by: 'mail' | 'NOT_PAID' = 'mail'): Promise<void> {
  const { tx, now } = tools
  const task = await tx.task.findUnique({ where: { id: byHandTaskIdOf(key) }, select: { id: true, status: true, companyId: true, siteId: true, recordType: true, recordId: true } })
  if (task?.status !== 'OPEN') return
  const where = { companyId: task.companyId, siteId: task.siteId }
  await tx.task.update({ where: { id: task.id }, data: { status: 'DONE', closedAt: now, closedById: null, snoozedUntil: null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  tools.audit({ action: 'tasks.status', recordType: 'Task', recordId: task.id, ...where, before: { status: 'OPEN' }, after: { status: 'DONE', by } })
  tools.emit(eventFor(taskCompleted, { subject: task.id, ...where, payload: { taskId: task.id, recordType: task.recordType, recordId: task.recordId } }))
}

/** Of these keys, those whose task still waits for a person: only for them the mail is tried again (a person who closed it told them already). `since`: made
 * after that moment: an older one is a person's alone. */
export async function stillToTell(db: Pick<FactoryClient, 'task'>, keys: readonly string[], since?: Date): Promise<Set<string>> {
  const open = new Set((await db.task.findMany({ where: { id: { in: keys.map(byHandTaskIdOf) }, status: 'OPEN', ...(since ? { createdAt: { gt: since } } : {}) }, select: { id: true } })).map((row) => row.id))
  return new Set(keys.filter((key) => open.has(byHandTaskIdOf(key))))
}

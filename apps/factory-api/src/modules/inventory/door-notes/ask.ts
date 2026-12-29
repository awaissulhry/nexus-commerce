import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, reachesEveryParty, type Permission } from '@nexus/factory-domain/core/permissions'
import { eventFor } from '@nexus/factory-domain/events/define'
import { noteTaskWords, type NoteLine } from '@nexus/factory-domain/inventory/deliveries/note'
import { INVENTORY_RECEIVE } from '@nexus/factory-domain/inventory/permissions'
import { INVENTORY_UNPLANNED_DECIDE } from '@nexus/factory-domain/inventory/unplanned/permissions'
import { events as taskEvents } from '@nexus/factory-domain/tasks/events'
import type { CommandTools } from '../../../core/command'
import { companyDay } from '../../../core/zones'
import { heldRoles } from '../../../platform/auth/roles/access'
import { mayBeAssigned } from '../../../platform/tasks/tasks'
import { mayMakeMaterial, mayMakeSupplier } from '../deliveries/door'

/**
 * Who does something with a note at the door: the first active person by name who may add its supplier and its material and take the goods in.
 * One task for them keeps the note on their Today until it is used or closed. Nobody: the task waits without a person, and the note stands
 * under Deliveries. The task never names a worker (the privacy gate): it says that the warehouse wrote it.
 */
const [taskCreated, taskAssigned, taskCompleted] = taskEvents
type Tools = Pick<CommandTools, 'tx' | 'now' | 'audit' | 'emit' | 'context'>
interface Asked {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly supplierId: string | null
  readonly supplierName: string
  readonly lines: readonly NoteLine[]
  readonly writtenById: string | null
  readonly onFloor: boolean
}

/** Answers the name of who is asked. */
export async function askInCommand(tools: Tools, note: Asked): Promise<string | null> {
  const { tx, now } = tools
  const tenantId = tools.context.audience === 'platform' ? '' : tools.context.tenantId
  const scope = { companyId: note.companyId, siteId: note.siteId }
  let person: { readonly id: string; readonly displayName: string; readonly locale: string | null } | null = null
  for (const row of await tx.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: 200, select: { id: true, displayName: true, locale: true } })) {
    const actor = { audience: 'office' as const, tenantId, grants: sessionGrants({ requireMfa: false }, await heldRoles(tx, row.id, now), true) }
    // Who is asked must be able to open it: a right over this supplier, or over every one while it is only a typed name.
    const reaches = (permission: Permission) => (note.supplierId ? can(actor, permission, { ...scope, partyId: note.supplierId }) : reachesEveryParty(actor, permission, scope))
    if (!reaches(INVENTORY_RECEIVE) || !reaches(INVENTORY_UNPLANNED_DECIDE) || !mayMakeSupplier(actor, note.companyId) || !mayMakeMaterial(actor, note.companyId)) continue
    if (!(await mayBeAssigned(tx, tenantId, row.id, scope, false, now))) continue
    person = row
    break
  }
  const locale = person?.locale ?? (await tx.company.findUnique({ where: { id: note.companyId }, select: { locale: true } }))?.locale
  const english = (locale ?? '').toLowerCase().startsWith('en')
  const by = !note.onFloor && note.writtenById ? (await tx.user.findUnique({ where: { id: note.writtenById }, select: { displayName: true } }))?.displayName : null
  const words = noteTaskWords(locale, { supplier: note.supplierName, things: note.lines.map((line) => line.name), by: by ?? (english ? 'The warehouse' : 'il magazzino') })
  const taskId = newId()
  const author = note.onFloor ? null : note.writtenById
  await tx.task.create({
    data: { id: taskId, companyId: note.companyId, siteId: note.siteId, partyId: note.supplierId, title: words.title.slice(0, 200), description: words.description, recordType: 'DoorNote', recordId: note.id, recordLabel: note.supplierName.slice(0, 80), assigneeId: person?.id ?? null, assignedById: person ? (author ?? person.id) : null, assignedAt: person ? now : null, dueDate: new Date(`${await companyDay(tx, note.companyId, now)}T00:00:00.000Z`), checklist: [], createdAt: now, updatedAt: now, createdById: author },
    select: { id: true },
  })
  await tx.doorNote.update({ where: { id: note.id }, data: { taskId }, select: { id: true } })
  tools.audit({ action: 'tasks.create', recordType: 'Task', recordId: taskId, ...scope, after: { title: words.title, assigneeId: person?.id ?? null, status: 'OPEN', recordType: 'DoorNote', recordId: note.id, by: 'door-notes' } })
  const about = { taskId, recordType: 'DoorNote', recordId: note.id }
  tools.emit(eventFor(taskCreated, { subject: taskId, ...scope, payload: { ...about, assigneeId: person?.id ?? null } }))
  if (person) tools.emit(eventFor(taskAssigned, { subject: taskId, ...scope, payload: { ...about, assigneeId: person.id, assignedById: author } }))
  return person?.displayName ?? null
}

export async function endTaskInCommand(tools: Tools, note: { readonly taskId: string | null; readonly companyId: string; readonly siteId: string }, by: string | null): Promise<void> {
  if (!note.taskId) return
  const { tx, now } = tools
  const { count } = await tx.task.updateMany({ where: { id: note.taskId, status: 'OPEN' }, data: { status: 'DONE', closedAt: now, closedById: by, snoozedUntil: null, version: { increment: 1 }, updatedAt: now } })
  if (count === 0) return
  const row = await tx.task.findUniqueOrThrow({ where: { id: note.taskId }, select: { id: true, recordType: true, recordId: true } })
  tools.audit({ action: 'tasks.status', recordType: 'Task', recordId: row.id, companyId: note.companyId, siteId: note.siteId, before: { status: 'OPEN' }, after: { status: 'DONE', by: 'door-notes' } })
  tools.emit(eventFor(taskCompleted, { subject: row.id, companyId: note.companyId, siteId: note.siteId, payload: { taskId: row.id, recordType: row.recordType, recordId: row.recordId } }))
}

import { createHash } from 'node:crypto'
import type { FactoryClient } from '@nexus/factory-db'
import { businessDate } from '@nexus/factory-domain/core/time'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import { failureCodeOf } from '@nexus/factory-domain/email/mailbox'
import { notSentTaskWords } from '@nexus/factory-domain/email/mailbox-words'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as mailDepthEvents } from '@nexus/factory-domain/mail-depth/events'
import { bounceTaskWords, type BounceKind } from '@nexus/factory-domain/mail-depth/rules'
import { events as taskEvents } from '@nexus/factory-domain/tasks/events'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { sentAnew, type WrittenMail } from '../mailbox/still-true'
import { defineHandler, type EventHandler } from '../../outbox/dispatch'
import { mayBeAssigned } from '../../tasks/tasks'
import { followInCommand } from '../../threads/followers'
import { recordLabelOf } from '../../threads/labels'
import { resolveRecord } from '../../threads/records'

/**
 * A bounce makes a task (B-W2b-394; COL-031): the worker's handler `email.bounceTask` of email.status_changed (BOUNCED: a hard
 * bounce) and email.bounce_noted (a soft one). The person who sent the mail from a record's thread gets a task on that record,
 * due today, in their language: fix the address and send again (hard), or send again later or reach them another way (soft).
 * ONE command as the tenant's system; at most one task per mail and kind (its id is derived from them: a repeated event makes
 * none), audited, with task.created / task.assigned (their bell) and the assignee following the record. Mail without a thread
 * (sign-in mail, the digest) makes no task: the delivery log and the blocked list show it. A sender who may no longer be given
 * tasks on the record leaves the task unassigned on it.
 *
 * The handler `email.notSentTask` does the same for a mail that did not go at all (FAILED): it may have waited for days, and nobody looks
 * at it any more. One task for a mail: sent again and gone, the task is done by itself; failed once more, it opens again. None when who
 * sent it was told at once (a link that did not go while they stood there), when somebody disconnected the mailbox (they were told how
 * many), or when the same was sent anew.
 */

export const BOUNCE_TASK_HANDLER = 'email.bounceTask'
const [queued, statusChanged] = emailEvents
const [taskCreated, taskAssigned] = taskEvents
const taskCompleted = taskEvents.find((event) => event.type === 'task.completed')!
const taskChanged = taskEvents.find((event) => event.type === 'task.changed')!
const bounceNotedPayload = mailDepthEvents[3].payload

/** A UUID (version 8, RFC 9562) derived from a text: one task per mail and kind. */
export function derivedId(text: string): string {
  const hex = createHash('sha256').update(text).digest('hex')
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export const notSentTaskIdOf = (outboundId: string): string => derivedId(`email-not-sent|${outboundId}`)
export const bounceTaskIdOf = (outboundId: string, hard: boolean): string => derivedId(`email-bounce|${hard ? 'hard' : 'soft'}|${outboundId}`)

/** The task of one bounced mail, made once. Answers its id, or null when none is made. */
export async function bounceTask(caller: CommandCaller, tenantId: string, outboundId: string, kind: BounceKind, options: { readonly causationId?: string } = {}): Promise<string | null> {
  const hard = kind === 'PERMANENT'
  const taskId = bounceTaskIdOf(outboundId, hard)
  const { result } = await command(caller, { name: 'email.bounceTask', input: { outboundId, kind }, ...(options.causationId ? { causationId: options.causationId } : {}) }, async (tools) => {
    const { tx, now } = tools
    const mail = await tx.emailOutbound.findUnique({ where: { id: outboundId }, select: { id: true, companyId: true, threadId: true, recordType: true, recordId: true, subject: true, createdById: true, to: true, cc: true, bcc: true } })
    const skip = (why: string): null => {
      tools.audit({ action: 'email.bounceTaskSkipped', recordType: 'EmailOutbound', recordId: outboundId, companyId: mail?.companyId ?? null, after: { why, taskId } })
      return null
    }
    if (!mail?.threadId || !mail.recordType || !mail.recordId) return skip('NO_THREAD')
    if (await tx.task.findUnique({ where: { id: taskId }, select: { id: true } })) return skip('MADE')
    const scope = await resolveRecord(tx, mail.recordType, mail.recordId)
    const label = scope ? await recordLabelOf(tx, mail.recordType, mail.recordId) : null
    if (!scope || label === null) return skip('NO_RECORD')
    const assigneeId = mail.createdById && (await mayBeAssigned(tx, tenantId, mail.createdById, scope, true, now, mail.recordType)) ? mail.createdById : null
    const locale = assigneeId ? (await tx.user.findUnique({ where: { id: assigneeId }, select: { locale: true } }))?.locale : null
    const blocked = !hard || (await tx.suppression.count({ where: { address: { in: [...mail.to, ...mail.cc, ...mail.bcc].map((address) => address.toLowerCase()) }, liftedAt: null } })) > 0
    const words = bounceTaskWords(locale, { kind, subject: mail.subject, record: label, blocked })
    const where = { companyId: scope.companyId ?? null, siteId: scope.siteId ?? null }
    await tx.task.create({
      data: {
        id: taskId,
        ...where,
        partyId: scope.partyId ?? null,
        title: words.title,
        description: words.description,
        recordType: mail.recordType,
        recordId: mail.recordId,
        recordLabel: label,
        assigneeId,
        // Assignee, assigner and time come together (the table's rule); the system names nobody else, so the row names the
        // assignee as giving it (the event says the system did: their bell rings).
        assignedById: assigneeId,
        assignedAt: assigneeId ? now : null,
        dueDate: new Date(`${businessDate(now)}T00:00:00.000Z`),
        checklist: [],
        createdAt: now,
        updatedAt: now,
        createdById: null,
      },
      select: { id: true },
    })
    tools.audit({ action: 'tasks.create', recordType: 'Task', recordId: taskId, ...where, after: { title: words.title, assigneeId, status: 'OPEN', recordType: mail.recordType, recordId: mail.recordId, by: 'bounce', outboundId, bounceKind: kind } })
    const about = { taskId, recordType: mail.recordType, recordId: mail.recordId }
    tools.emit(eventFor(taskCreated, { subject: taskId, ...where, payload: { ...about, assigneeId } }))
    if (assigneeId) {
      tools.emit(eventFor(taskAssigned, { subject: taskId, ...where, payload: { ...about, assigneeId, assignedById: null } }))
      await followInCommand(tools, { type: mail.recordType, id: mail.recordId, ...where }, assigneeId, 'ASSIGNEE', null)
    }
    return taskId
  })
  return result
}

/** Somebody sent it to the corrected address: the task of the mail that came back is done. Inside their command. */
export async function bounceTaskDone(tools: CommandTools, outboundId: string): Promise<void> {
  const { tx, now } = tools
  const task = await tx.task.findUnique({ where: { id: bounceTaskIdOf(outboundId, true) }, select: { id: true, status: true, companyId: true, siteId: true, recordType: true, recordId: true } })
  if (task?.status !== 'OPEN') return
  const where = { companyId: task.companyId, siteId: task.siteId }
  await tx.task.update({ where: { id: task.id }, data: { status: 'DONE', closedAt: now, closedById: null, snoozedUntil: null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  tools.audit({ action: 'tasks.status', recordType: 'Task', recordId: task.id, ...where, before: { status: 'OPEN' }, after: { status: 'DONE', by: 'mail', outboundId } })
  tools.emit(eventFor(taskCompleted, { subject: task.id, ...where, payload: { taskId: task.id, recordType: task.recordType, recordId: task.recordId } }))
}

const TOLD: ReadonlySet<string> = new Set(['DISCONNECTED', 'SENT_ANEW'])
/** A mail that failed within this time after the press, and carried a link: its sender read it on the screen. */
const TOLD_AT_ONCE_MS = 60_000

/**
 * Somebody sent the same later: the same words or paper again; or, for a mail with a link (its words are always new), one more WITH A LINK on this
 * record to every person of it, and it went. A few words written by hand ("it follows") are not the purchase order.
 */
async function wentAnew(client: FactoryClient | CommandTx, mail: WrittenMail & { readonly textKept: boolean }): Promise<boolean> {
  if (mail.textKept) return sentAnew(client, mail)
  const later = await client.emailOutbound.findMany({ where: { recordType: mail.recordType, recordId: mail.recordId, id: { not: mail.id }, queuedAt: { gt: mail.queuedAt }, status: { in: ['SENT', 'DELIVERED'] }, to: { hasSome: [...mail.to] } }, orderBy: { queuedAt: 'desc' }, take: 20, select: { id: true, to: true } })
  // The worker makes a mail from its kept text by this event; one with a link was made in memory and never had it.
  const kept = new Set((await client.outboxEvent.findMany({ where: { type: queued.type, subject: { in: later.map((row) => row.id) } }, select: { subject: true } })).map((event) => event.subject))
  const reached = new Set(later.filter((row) => !kept.has(row.id)).flatMap((row) => row.to))
  return mail.to.every((address) => reached.has(address))
}

/**
 * The task of a mail that did not go, made, opened again, or done (it went, or the same was sent anew); what happened, or null. `absent`:
 * nobody was at the screen when it was sent (an approved purchase order), so nobody read it there.
 */
export async function notSentTask(caller: CommandCaller, tenantId: string, outboundId: string, options: { readonly causationId?: string; readonly absent?: boolean } = {}): Promise<'MADE' | 'OPENED' | 'DONE' | null> {
  const taskId = notSentTaskIdOf(outboundId)
  const FACTS = { id: true, companyId: true, threadId: true, recordType: true, recordId: true, subject: true, createdById: true, status: true, failureCode: true, lastError: true, textKept: true, queuedAt: true, failedAt: true, messageId: true, to: true, cc: true, bcc: true } as const
  const read = async (client: FactoryClient | CommandTx) => {
    const mail = await client.emailOutbound.findUnique({ where: { id: outboundId }, select: FACTS })
    const task = await client.task.findUnique({ where: { id: taskId }, select: { status: true, companyId: true, siteId: true } })
    return { mail, task, anew: mail?.status === 'FAILED' && (await wentAnew(client, mail)) }
  }
  const wanted = ({ mail, task, anew }: Awaited<ReturnType<typeof read>>): 'MADE' | 'OPENED' | 'DONE' | null => {
    if (!mail?.threadId || !mail.recordType || !mail.recordId) return null
    if (mail.status === 'SENT' || mail.status === 'DELIVERED') return task?.status === 'OPEN' ? 'DONE' : null
    if (mail.status !== 'FAILED' || TOLD.has(mail.failureCode ?? '')) return null
    if (anew) return task?.status === 'OPEN' ? 'DONE' : null
    if (options.absent !== true && !mail.textKept && mail.failedAt && mail.failedAt.getTime() - mail.queuedAt.getTime() < TOLD_AT_ONCE_MS && mail.createdById !== null) return null
    return !task ? 'MADE' : task.status === 'OPEN' ? null : 'OPENED'
  }
  if (wanted(await caller.withClient(read)) === null) return null
  const { result } = await command(caller, { name: 'email.notSentTask', input: { outboundId }, ...(options.causationId ? { causationId: options.causationId } : {}) }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT id FROM "EmailOutbound" WHERE id = ${outboundId}::uuid FOR UPDATE`
    const facts = await read(tx)
    const act = wanted(facts)
    const mail = facts.mail
    const scope = act && mail ? await resolveRecord(tx, mail.recordType!, mail.recordId!) : null
    const label = scope && mail ? await recordLabelOf(tx, mail.recordType!, mail.recordId!) : null
    if (!act || !mail || !scope || label === null) {
      tools.audit({ action: 'email.notSentTaskSkipped', recordType: 'EmailOutbound', recordId: outboundId, companyId: mail?.companyId ?? null, after: { why: act ? 'NO_RECORD' : 'NOTHING_TO_DO', taskId } })
      return null
    }
    const where = { companyId: scope.companyId ?? null, siteId: scope.siteId ?? null }
    const about = { taskId, recordType: mail.recordType, recordId: mail.recordId }
    if (act === 'DONE' || act === 'OPENED') {
      const open = act === 'OPENED'
      await tx.task.update({ where: { id: taskId }, data: { status: open ? 'OPEN' : 'DONE', closedAt: open ? null : now, closedById: null, snoozedUntil: null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'tasks.status', recordType: 'Task', recordId: taskId, ...where, before: { status: facts.task!.status }, after: { status: open ? 'OPEN' : 'DONE', by: 'mail', outboundId } })
      tools.emit(open ? eventFor(taskChanged, { subject: taskId, ...where, payload: { ...about, status: 'OPEN', fields: ['status'] } }) : eventFor(taskCompleted, { subject: taskId, ...where, payload: about }))
      return act
    }
    const assigneeId = mail.createdById && (await mayBeAssigned(tx, tenantId, mail.createdById, scope, true, now, mail.recordType!)) ? mail.createdById : null
    const locale = assigneeId ? (await tx.user.findUnique({ where: { id: assigneeId }, select: { locale: true } }))?.locale : null
    const words = notSentTaskWords(locale, { code: failureCodeOf(mail), subject: mail.subject, record: label })
    await tx.task.create({
      data: { id: taskId, ...where, partyId: scope.partyId ?? null, title: words.title, description: words.description, recordType: mail.recordType, recordId: mail.recordId, recordLabel: label, assigneeId, assignedById: assigneeId, assignedAt: assigneeId ? now : null, dueDate: new Date(`${businessDate(now)}T00:00:00.000Z`), checklist: [], createdAt: now, updatedAt: now, createdById: null },
      select: { id: true },
    })
    tools.audit({ action: 'tasks.create', recordType: 'Task', recordId: taskId, ...where, after: { title: words.title, assigneeId, status: 'OPEN', recordType: mail.recordType, recordId: mail.recordId, by: 'mail', outboundId, failureCode: mail.failureCode } })
    tools.emit(eventFor(taskCreated, { subject: taskId, ...where, payload: { ...about, assigneeId } }))
    if (assigneeId) {
      tools.emit(eventFor(taskAssigned, { subject: taskId, ...where, payload: { ...about, assigneeId, assignedById: null } }))
      await followInCommand(tools, { type: mail.recordType!, id: mail.recordId!, ...where }, assigneeId, 'ASSIGNEE', null)
    }
    return act
  })
  return result
}

export const NOT_SENT_TASK_HANDLER = 'email.notSentTask'

export function notSentTaskHandler(): EventHandler {
  return defineHandler({
    name: NOT_SENT_TASK_HANDLER,
    events: ['email.status_changed'],
    async handle(event, tools) {
      const { outboundId, status } = statusChanged.payload.parse(event.payload)
      if (status === 'FAILED' || status === 'SENT') await notSentTask(tools.caller, event.tenantId, outboundId, { causationId: event.eventId })
      if (status !== 'SENT') return
      // This one may be the same as one that did not go before: its task is done too.
      const before = await tools.caller.withClient(async (client) => {
        const sent = await client.emailOutbound.findUnique({ where: { id: outboundId }, select: { recordType: true, recordId: true, to: true, queuedAt: true } })
        if (!sent?.recordType || !sent.recordId) return []
        return client.emailOutbound.findMany({ where: { recordType: sent.recordType, recordId: sent.recordId, status: 'FAILED', to: { hasSome: [...sent.to] }, queuedAt: { lt: sent.queuedAt } }, orderBy: { queuedAt: 'desc' }, take: 20, select: { id: true } })
      })
      for (const { id } of before) await notSentTask(tools.caller, event.tenantId, id, { causationId: event.eventId })
    },
  })
}

/** The worker's handler (background.ts W2B_394_HANDLERS). A failure throws: BullMQ retries it. */
export function bounceTaskHandler(): EventHandler {
  return defineHandler({
    name: BOUNCE_TASK_HANDLER,
    events: ['email.status_changed', 'email.bounce_noted'],
    attempts: 5,
    async handle(event, tools) {
      if (event.type === 'email.status_changed') {
        const { outboundId, status } = statusChanged.payload.parse(event.payload)
        if (status === 'BOUNCED') await bounceTask(tools.caller, event.tenantId, outboundId, 'PERMANENT', { causationId: event.eventId })
        return
      }
      const { outboundId, bounceKind } = bounceNotedPayload.parse(event.payload)
      await bounceTask(tools.caller, event.tenantId, outboundId, bounceKind, { causationId: event.eventId })
    },
  })
}

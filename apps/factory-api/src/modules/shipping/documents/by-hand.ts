import { toUtcIso } from '@nexus/factory-domain/core/time'
import { newId } from '@nexus/factory-domain/core/ids'
import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { eventFor } from '@nexus/factory-domain/events/define'
import { linkState } from '@nexus/factory-domain/links/purposes'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import { byHandTaskWords, LINK_EXPIRY_DAYS, LINK_MAX_USES, type ByHandAlso } from '@nexus/factory-domain/shipping/documents/documents'
import { hasTestLabel } from '@nexus/factory-domain/shipping/exceptions/rules'
import { events as taskEvents } from '@nexus/factory-domain/tasks/events'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { siteDay } from '../../../core/zones'
import { companyMailReady } from '../../../platform/email-out/outbound'
import type { EmailRuntime } from '../../../platform/email-out/service'
import { mayBeAssigned } from '../../../platform/tasks/tasks'
import { followInCommand } from '../../../platform/threads/followers'
import { resolveRecord } from '../../../platform/threads/records'
import { readShipment, type ShipmentHeader } from '../store'
import { attachStateProblem } from './attach'
import { addressesOf, linkUrl, type Recipients, type SentLink } from './link'
import { contactsOf, documentsCommand, lockShipmentDocuments } from './read'

/**
 * The link to a shipment's papers while no mail can carry it: the company has no mail address yet (or its mailbox is paused, stopped or
 * silent), or nobody of the customer has one.
 *
 *   by hand   the office makes the link and gives it itself (WhatsApp, a printed page): answered ONCE, kept nowhere (only its hash); the
 *             older link of the same address ends. POST …/documents/link does it by itself when no mail can go.
 *   told      goods that left: the worker makes one task for who marked them handed over (`tellByHand`), since nobody looks at a job that
 *             cannot send. It names the tracking link and the shipping notice too when they would have gone by themselves (tracking-link/ and
 *             notices/ then send nothing): both are sent from the shipment. Making the link closes it.
 */

const DAY_MS = 24 * 60 * 60 * 1000
const [taskCreated, taskAssigned] = taskEvents
const taskCompleted = taskEvents.find((event) => event.type === 'task.completed')!

export type ByHandWhy = 'NO_MAIL' | 'NO_ADDRESS'

/** Why the link must be given by hand, or null: it can go by mail. */
export async function byHandWhy(caller: CommandCaller, shipment: Pick<ShipmentHeader, 'companyId' | 'partyId'>): Promise<ByHandWhy | null> {
  return caller.withClient(async (client) => {
    if (!(await companyMailReady(client, shipment.companyId))) return 'NO_MAIL'
    return addressesOf({ kind: 'default' }, await contactsOf(client, shipment.partyId)).length === 0 ? 'NO_ADDRESS' : null
  })
}

export async function makeLinksByHand(input: { readonly email: Pick<EmailRuntime, 'webOrigin'>; readonly caller: CommandCaller; readonly context: OfficeContext; readonly shipment: ShipmentHeader; readonly to: Recipients; readonly expiresInDays?: number | undefined; readonly idempotencyKey?: string | undefined }): Promise<readonly SentLink[]> {
  const { caller, context, shipment } = input
  // A blocked address gets no mail, but its person may well get the link by hand; and a customer without any address gets one link.
  const known = await caller.withClient(async (client) => addressesOf(input.to, await contactsOf(client, shipment.partyId)))
  const minted = (known.length > 0 ? known : [null]).map((email) => {
    const linkId = newId()
    return { email, linkId, token: mintLinkToken({ tenantId: context.tenantId, partyId: shipment.partyId, linkId }).value }
  })
  const { result, replayed } = await documentsCommand(
    caller,
    { name: 'shipping.makeDocumentLink', idempotencyKey: input.idempotencyKey, input: { shipmentId: shipment.id, to: input.to, expiresInDays: input.expiresInDays ?? LINK_EXPIRY_DAYS } },
    async (tools) => {
      const { tx, now } = tools
      await lockShipmentDocuments(tx, context.tenantId, shipment.id)
      const current = await readShipment(tx, shipment.id)
      if (!current) throw new InvalidStateError('The shipment is gone.', 'La spedizione non c’è più.')
      const stateProblem = attachStateProblem(current.status)
      if (stateProblem) throw new InvalidStateError(stateProblem)
      const existing = await tx.oneOffLink.findMany({ where: { recordType: 'Shipment', recordId: current.id, purpose: 'DOCUMENT_VIEW' }, select: { id: true, email: true, revokedAt: true, expiresAt: true, uses: true, maxUses: true } })
      const expiresAt = new Date(now.getTime() + (input.expiresInDays ?? LINK_EXPIRY_DAYS) * DAY_MS)
      const links: SentLink[] = []
      // Of the same address, and the one made while nobody had an address.
      const ending = existing.filter((entry) => (entry.email === null || minted.some((made) => made.email === entry.email)) && linkState(entry, now) === 'LIVE')
      for (const link of ending) {
        await tx.oneOffLink.updateMany({ where: { id: link.id, revokedAt: null }, data: { revokedAt: now, revokedById: context.actorId } })
        tools.audit({ action: 'links.revoke', recordType: 'OneOffLink', recordId: link.id, companyId: current.companyId, after: { revokedAt: toUtcIso(now) }, reason: 'Replaced by a new link given by hand.' })
      }
      for (const { email, linkId, token } of minted) {
        await tx.oneOffLink.createMany({
          data: [{ id: linkId, companyId: current.companyId, partyId: current.partyId, purpose: 'DOCUMENT_VIEW', recordType: 'Shipment', recordId: current.id, tokenHash: linkTokenHash(token), email, note: 'Given by hand.', expiresAt, maxUses: LINK_MAX_USES, createdAt: now, updatedAt: now, createdById: context.actorId }],
        })
        tools.audit({ action: 'links.create', recordType: 'OneOffLink', recordId: linkId, companyId: current.companyId, after: { purpose: 'DOCUMENT_VIEW', recordType: 'Shipment', recordId: current.id, partyId: current.partyId, email, expiresAt: toUtcIso(expiresAt), maxUses: LINK_MAX_USES, reason: 'OFFICE', byHand: true } })
        links.push({ linkId, email, expiresAt: toUtcIso(expiresAt), maxUses: LINK_MAX_USES, outboundId: null, delivery: 'BY_HAND', url: null })
      }
      await closeByHandTask(tools, current, context.actorId)
      return { links }
    },
  )
  // The link itself is in no row, receipt or log: only this answer has it, and a repeat of the same press has it no more.
  return result.links.map((link) => ({ ...link, url: replayed ? null : linkUrl(input.email, minted.find((entry) => entry.linkId === link.linkId)!.token) }))
}

/** What else goes by itself when goods leave, and did not: the tracking link (never one of a TEST label), and the notice where the site sends it. */
async function alsoNotSent(tx: CommandTools['tx'], shipment: ShipmentHeader): Promise<ByHandAlso[]> {
  const parcels = await tx.parcel.findMany({ where: { shipmentId: shipment.id }, select: { carrierParcelId: true, trackingNumber: true } })
  if (hasTestLabel(parcels)) return []
  const settings = await tx.shippingSettings.findUnique({ where: { id: shipment.siteId }, select: { customerNoticeOn: true } })
  return ['TRACKING', ...(settings?.customerNoticeOn ? (['NOTICE'] as const) : [])]
}

/** One task for a shipment, whatever asks for it. */
const SOURCE_NOTE = 'shipping.byHand'
const openTaskOf = (tx: Pick<CommandTools['tx'], 'auditLog' | 'task'>, shipmentId: string) =>
  tx.auditLog
    .findFirst({ where: { recordType: 'Shipment', recordId: shipmentId, action: SOURCE_NOTE }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
    .then((row) => (row?.after as { taskId?: string } | null)?.taskId ?? null)

/** The goods left and no mail can carry the link: a task for who marked them handed over. Once for a shipment. */
export async function tellByHand(caller: CommandCaller, tenantId: string, shipment: ShipmentHeader, why: ByHandWhy, causationId: string): Promise<string | null> {
  if (await caller.withClient((client) => openTaskOf(client as never, shipment.id))) return null
  const { result } = await documentsCommand(caller, { name: 'shipping.tellByHand', idempotencyKey: `ship-by-hand:${shipment.id}`, input: { shipmentId: shipment.id, why }, causationId }, async (tools) => {
    const { tx, now } = tools
    await lockShipmentDocuments(tx, tenantId, shipment.id)
    const scope = await resolveRecord(tx, 'Shipment', shipment.id)
    if (!scope) throw new InvalidStateError('The shipment is gone.', 'La spedizione non c’è più.')
    // Who marked it handed over: the last person of the office who changed this shipment before its goods were gone.
    const by = await tx.auditLog.findFirst({ where: { recordType: 'Shipment', recordId: shipment.id, audience: 'OFFICE', after: { path: ['status'], equals: 'SHIPPED' } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { actorId: true } })
    const assigneeId = by && (await mayBeAssigned(tx, tenantId, by.actorId, scope, true, now, 'Shipment')) ? by.actorId : null
    const locale = assigneeId ? (await tx.user.findUnique({ where: { id: assigneeId }, select: { locale: true } }))?.locale : null
    const also = await alsoNotSent(tx, shipment)
    const words = byHandTaskWords(locale, { number: shipment.number, why, also })
    const where = { companyId: scope.companyId ?? null, siteId: scope.siteId ?? null }
    const taskId = newId()
    await tx.task.create({
      data: { id: taskId, ...where, partyId: scope.partyId ?? null, title: words.title, description: words.description, recordType: 'Shipment', recordId: shipment.id, recordLabel: shipment.number, assigneeId, assignedById: assigneeId, assignedAt: assigneeId ? now : null, dueDate: new Date(`${await siteDay(tx, scope.siteId ?? shipment.siteId, now)}T00:00:00.000Z`), checklist: [], createdAt: now, updatedAt: now, createdById: null },
      select: { id: true },
    })
    tools.audit({ action: SOURCE_NOTE, recordType: 'Shipment', recordId: shipment.id, ...where, after: { taskId, why, assigneeId, notSent: ['DOCUMENTS', ...also] } })
    const about = { taskId, recordType: 'Shipment', recordId: shipment.id }
    tools.emit(eventFor(taskCreated, { subject: taskId, ...where, payload: { ...about, assigneeId } }))
    if (assigneeId) {
      tools.emit(eventFor(taskAssigned, { subject: taskId, ...where, payload: { ...about, assigneeId, assignedById: null } }))
      await followInCommand(tools, { type: 'Shipment', id: shipment.id, ...where }, assigneeId, 'ASSIGNEE', null)
    }
    return { taskId }
  })
  return result.taskId
}

/** The link was made: the task is done, by who made it. */
export async function closeByHandTask(tools: CommandTools, shipment: Pick<ShipmentHeader, 'id' | 'companyId' | 'siteId'>, byId: string | null): Promise<void> {
  const taskId = await openTaskOf(tools.tx, shipment.id)
  const { count } = taskId ? await tools.tx.task.updateMany({ where: { id: taskId, status: 'OPEN' }, data: { status: 'DONE', closedAt: tools.now, closedById: byId, snoozedUntil: null, version: { increment: 1 }, updatedAt: tools.now } }) : { count: 0 }
  if (!taskId || count === 0) return
  const where = { companyId: shipment.companyId, siteId: shipment.siteId }
  tools.audit({ action: 'tasks.status', recordType: 'Task', recordId: taskId, ...where, before: { status: 'OPEN' }, after: { status: 'DONE', by: 'link' } })
  tools.emit(eventFor(taskCompleted, { subject: taskId, ...where, payload: { taskId, recordType: 'Shipment', recordId: shipment.id } }))
}

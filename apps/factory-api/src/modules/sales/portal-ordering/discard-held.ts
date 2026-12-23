import type { FastifyInstance, FastifyRequest } from 'fastify'
import { HOLD_CAP_MS, holdWaitMs } from '@nexus/factory-domain/approvals-out/hold'
import { events } from '@nexus/factory-domain/portal-ordering/events'
import { ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { DISCARD_WORDS, discardAtOf } from '@nexus/factory-domain/sales/portal-ordering/discard'
import { COMMAND_SETTINGS, runCommand, type CommandCaller } from '../../../core/command'
import { serverClock, type Clock } from '../../../core/time'
import { untilDue } from '../../../platform/approvals-out/hold-give'
import { processFiles } from '../../../platform/files/service'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { commandOn } from '../../../platform/portal/tasks/clock'
import { eachItem, type BulkItem } from './bulk'
import { filesOfDraft, removeFilesOfDraft } from './draft-files'
import { deleteDraftInCommand, DISCARD_HELD, draftChanged, mayOn, ownRequestAsKept } from './requests'
import { lockRequest } from './store'
import { portalWriter } from './writer'

/**
 * A draft deleted in the portal can be brought back for some seconds, also when the page was closed meanwhile:
 *
 *   POST /portal/order-requests/discard {items [{id, version}]}   the drafts are gone from every list and page of the customer at once
 *                                                                 (`discardAt`), one answer for each
 *   POST /portal/order-requests/bring-back {ids}                  Undo: they are there again, as they were
 *
 * The worker deletes them when the time is over (the event `portal_order_request.discard_held`): the draft with its lines, people, sizes and
 * files; one that has a number (it was sent once and taken back) is kept as withdrawn instead, as every order that was ever sent.
 */

export async function holdDiscards(app: FastifyInstance, request: FastifyRequest, items: readonly BulkItem[], idempotencyKey?: string) {
  const writer = portalWriter(app, request)
  return eachItem(items, idempotencyKey, async (item, key) => {
    const row = await ownRequestAsKept(writer, item.id)
    if (row.discardAt !== null) return // deleted a moment ago (a second press, another tab): it is gone already
    if (!(await mayOn(writer, row)).discard) throw new ForbiddenError(DISCARD_HELD)
    await commandOn(app, request, { name: 'portalOrdering.holdDiscard', idempotencyKey: key, input: item }, async (tools) => {
      const current = await lockRequest(tools.tx, row.id, item.version)
      if (current.status !== 'DRAFT') throw new InvalidStateError(DISCARD_WORDS.NOT_A_DRAFT[writer.locale])
      const discardAt = discardAtOf(tools.now)
      await tools.tx.portalOrderRequest.update({ where: { id: row.id }, data: { discardAt, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { discardAt: null }, after: { discardAt: toUtcIso(discardAt) } })
      tools.emit({ type: 'portal_order_request.discard_held', subject: row.id, companyId: row.companyId, payload: { requestId: row.id, partyId: row.partyId, discardAt: toUtcIso(discardAt) } })
      draftChanged(tools, row)
      return null
    })
  })
}

export async function bringBack(app: FastifyInstance, request: FastifyRequest, ids: readonly string[], idempotencyKey?: string) {
  const writer = portalWriter(app, request)
  return eachItem(ids.map((id) => ({ id })), idempotencyKey, async ({ id }, key) => {
    const row = await ownRequestAsKept(writer, id)
    if (row.discardAt === null && row.status === 'DRAFT') return // brought back already
    if (!(await mayOn(writer, row)).discard) throw new ForbiddenError(DISCARD_HELD)
    await commandOn(app, request, { name: 'portalOrdering.bringBack', idempotencyKey: key, input: { id } }, async (tools) => {
      const current = await lockRequest(tools.tx, row.id, row.version)
      if (current.status !== 'DRAFT' || current.discardAt === null) throw new InvalidStateError(DISCARD_WORDS.GONE[writer.locale])
      await tools.tx.portalOrderRequest.update({ where: { id: row.id }, data: { discardAt: null, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { discardAt: toUtcIso(current.discardAt) }, after: { discardAt: null } })
      draftChanged(tools, row)
      return null
    })
  })
}

// ---- the end of the wait: the worker ------------------------------------------------------------------------------------------------

export const DISCARD_HELD_HANDLER = 'portalOrdering.discardHeld'

/** Deletes one draft whose time is over; false: it was brought back, sent, or is gone already. */
export async function finishDiscard(system: CommandCaller, requestId: string, clock: Clock = serverClock): Promise<boolean> {
  const row = await system.withClient((client) => client.portalOrderRequest.findUnique({ where: { id: requestId }, select: { id: true, companyId: true, partyId: true, number: true, status: true, discardAt: true } }))
  const due = (at: Date | null): boolean => at !== null && at.getTime() <= clock.now().getTime()
  if (!row || row.status !== 'DRAFT' || !due(row.discardAt)) return false
  const files = row.number === null ? await filesOfDraft(system, row) : []
  const { result: gone } = await runCommand(system, { name: 'portalOrdering.finishDiscard', input: { requestId } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT "id" FROM "PortalOrderRequest" WHERE "id" = ${requestId}::uuid FOR UPDATE`
    const current = await tools.tx.portalOrderRequest.findUnique({ where: { id: requestId }, select: { status: true, discardAt: true, number: true } })
    if (current?.status !== 'DRAFT' || !due(current.discardAt)) return false
    if (current.number === null) await deleteDraftInCommand(tools, row, { held: true })
    else {
      await tools.tx.portalOrderRequest.update({ where: { id: requestId }, data: { status: 'WITHDRAWN', withdrawnAt: tools.now, discardAt: null, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'portalOrdering.withdraw', recordType: 'PortalOrderRequest', recordId: requestId, companyId: row.companyId, before: { status: 'DRAFT' }, after: { status: 'WITHDRAWN', number: current.number, held: true } })
      tools.emit({ type: 'portal_order_request.withdrawn', subject: requestId, companyId: row.companyId, payload: { requestId, number: current.number, partyId: row.partyId } })
    }
    draftChanged(tools, row)
    return true
  }, { ...COMMAND_SETTINGS, clock })
  if (gone && files.length > 0) await removeFilesOfDraft(processFiles, system, files)
  return gone
}

const held = events.find((event) => event.type === 'portal_order_request.discard_held')!.payload

/** The sweep's part (the approvals' clock, every ten minutes): the drafts whose time is long over and that no job deleted. How many went. */
export async function finishLateDiscards(system: CommandCaller, clock: Clock, onError: (error: unknown, requestId: string) => void): Promise<number> {
  const late = await system.withClient((client) => client.portalOrderRequest.findMany({ where: { status: 'DRAFT', discardAt: { lt: new Date(clock.now().getTime() - HOLD_CAP_MS) } }, orderBy: [{ discardAt: 'asc' }, { id: 'asc' }], select: { id: true }, take: 200 }))
  let gone = 0
  for (const row of late) {
    try {
      if (await finishDiscard(system, row.id, clock)) gone += 1
    } catch (error) {
      onError(error, row.id)
    }
  }
  return gone
}

/** The worker's handler (background.ts). */
export function discardHeldHandler(options: { readonly clock?: Clock } = {}): EventHandler {
  const clock = options.clock ?? serverClock
  const discardAtOfEvent = (payload: unknown): unknown => (payload as { readonly discardAt?: unknown } | null)?.discardAt
  return defineHandler({
    name: DISCARD_HELD_HANDLER,
    events: ['portal_order_request.discard_held'],
    delayMs: (event, now) => holdWaitMs(discardAtOfEvent(event.payload), now),
    async handle(event, tools) {
      const { requestId, discardAt } = held.parse(event.payload) as { readonly requestId: string; readonly discardAt: string }
      await untilDue(discardAt, clock)
      await finishDiscard(tools.caller, requestId, clock)
    },
  })
}

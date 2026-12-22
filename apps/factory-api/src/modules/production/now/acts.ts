import type { Prisma } from '@nexus/factory-db'
import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { CALL_REFUSALS, OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { PRODUCTION_DISPATCH_MANAGE } from '@nexus/factory-domain/production/dispatch/permissions'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { command, StaleVersionError, type CommandCaller, type CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { liveAssignment } from '../../../platform/auth/roles/access'
import { createTask, mayBeAssigned } from '../../../platform/tasks/tasks'
import { assertMay } from '../../sales/orders/access'
import { emitFlagChanges, type SignalBasket } from '../baskets/flags'
import { auditUnchanged } from '../baskets/moves'
import { asUnknownBasket } from '../baskets/store'
import { assertMayCall, officeOf, refuse as refuseCall } from '../calls/access'
import { FROM_ITS_STATION, lockCall, readCall, scopeOfCall, type CallRow } from '../calls/store'
import { readOrder } from '../order-teams/read'
import { scanWorkOrder } from '../scans/access'
import type { Reader } from '../scans/store'

/**
 * The office's own acts on Production › Now that no other route has:
 *
 *   POST /production/now/first                     "Do this first" on baskets, set or taken off (production.dispatch.manage: who gives the work
 *                                                  out says what goes first). The same mark the team leader's phone sets (../baskets/flags.ts):
 *                                                  one open mark for each basket, the phones of the site read it at once
 *   POST /production/now/calls/:callId/reopen      a call solved by mistake waits again, as it was before it was solved (production.calls.answer,
 *                                                  the office only). A newer open call of the SAME sender's help refuses it (newerTwinOf). The time
 *                                                  the station waited ended with "solved" and is not counted further
 *   POST /production/now/orders/:orderId/ask-sales one card, due today, for the person in Sales who may answer for this customer: the customer's
 *                                                  own office person first, then who took the order, then anybody with the right
 *
 * Each basket, call and order is found inside the reader's customers (the brand wall): another customer's is "not found".
 */

/** The words of a basket nobody here may see. */
const NO_BASKET = 'Basket not found.'

export async function markFirst(caller: CommandCaller, body: { readonly bundleIds: readonly string[]; readonly on: boolean }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const wanted = [...new Set(body.bundleIds)]
  const rows = await caller.withClient((db: Reader) => db.bundle.findMany({ where: { id: { in: wanted }, status: 'ACTIVE' }, select: { id: true, code: true, siteId: true, workOrderId: true, workOrder: { select: { companyId: true, partyId: true } } } }))
  if (rows.length !== wanted.length) throw new NotFoundError(NO_BASKET)
  for (const workOrderId of new Set(rows.map((row) => row.workOrderId))) await asUnknownBasket(NO_BASKET, () => scanWorkOrder(caller, workOrderId, PRODUCTION_DISPATCH_MANAGE))
  const baskets: SignalBasket[] = rows.map((row) => ({ id: row.id, code: row.code, siteId: row.siteId, workOrderId: row.workOrderId, companyId: row.workOrder.companyId, partyId: row.workOrder.partyId }))
  const { result } = await command(caller, { name: 'production.markFirst', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "BasketFlag" WHERE "bundleId" = ANY(${wanted}::uuid[]) AND "kind"::text = 'FIRST' AND "clearedAt" IS NULL FOR UPDATE`
    const open = new Map((await tx.basketFlag.findMany({ where: { bundleId: { in: wanted }, kind: 'FIRST', clearedAt: null }, select: { id: true, bundleId: true } })).map((flag) => [flag.bundleId, flag.id]))
    const touched = baskets.filter((basket) => open.has(basket.id) !== body.on)
    for (const basket of touched) {
      const flagId = open.get(basket.id) ?? newId()
      if (body.on) await tx.basketFlag.create({ data: { id: flagId, companyId: basket.companyId, siteId: basket.siteId, workOrderId: basket.workOrderId, bundleId: basket.id, kind: 'FIRST', setAt: now, setByUserId: context.actorId }, select: { id: true } })
      else await tx.basketFlag.update({ where: { id: flagId }, data: { clearedAt: now, clearedByUserId: context.actorId, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'production.markFirst', recordType: 'Bundle', recordId: basket.id, companyId: basket.companyId, siteId: basket.siteId, before: { on: !body.on }, after: { flagId, kind: 'FIRST', on: body.on, at: toUtcIso(now) } })
    }
    emitFlagChanges(tools, touched, 'FIRST', body.on)
    if (touched.length === 0) auditUnchanged(tools, 'production.markFirst', baskets, { kind: 'FIRST', on: body.on })
    return { changed: touched.map((basket) => basket.id) }
  })
  return result
}

const NEWER_CALL = { code: 'NEWER_CALL', message: 'They called again for the same thing: that call is open now.', fix: 'Answer the newer call.' }
const NOT_SOLVED = { code: 'NOT_SOLVED', message: 'Only a solved call is opened again.', fix: 'Read the call again.' }

/**
 * The open call that stands for the same help as this one, as the database counts it (…_production_help_call_place_guards): a SAFETY call is
 * one person's, wherever they press; one that names nobody is a call of its own (it may be somebody else's); a team leader's ask is the
 * team's; a call from no station is the device's and the person's; every other one is the station's, or the basket's.
 */
async function newerTwinOf(tx: CommandTx, call: CallRow): Promise<boolean> {
  const teamId = (await tx.helpCall.findUnique({ where: { id: call.id }, select: { teamId: true } }))?.teamId ?? null
  if (call.perPerson && call.workerId === null) return false
  const same: Prisma.HelpCallWhereInput = call.perPerson
    ? { perPerson: true, workerId: call.workerId }
    : teamId !== null
      ? { teamId }
      : call.bundleId !== null
        ? { stationId: call.stationId, bundleId: call.bundleId }
        : call.standsElsewhere
          ? { standsElsewhere: true, perPerson: false, teamId: null, bundleId: null, deviceId: call.deviceId, workerId: call.workerId }
          : { stationId: call.stationId, bundleId: null, teamId: null, ...FROM_ITS_STATION }
  return (await tx.helpCall.findFirst({ where: { ...same, typeId: call.typeId, id: { not: call.id }, status: { in: [...OPEN_CALL_STATUSES] } }, select: { id: true } })) !== null
}

export async function reopenCall(caller: CommandCaller, callId: string, body: { readonly version?: number | undefined }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = isUuid(callId) ? await caller.withClient((db: Reader) => readCall(db, callId)) : null
  if (!known) throw new NotFoundError('Call not found.')
  assertMayCall(context, PRODUCTION_CALLS_ANSWER, known)
  const { result } = await command(caller, { name: 'production.reopenCall', idempotencyKey, input: { callId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const call = (await lockCall(tx, callId))!
    if (call.status === 'CANCELLED') refuseCall(CALL_REFUSALS.CANCELLED)
    if (call.status !== 'SOLVED') refuseCall(NOT_SOLVED)
    if (body.version !== undefined && body.version !== call.version) throw new StaleVersionError('HelpCall', call.id, call.version, body.version)
    if (await newerTwinOf(tx, call)) refuseCall(NEWER_CALL)
    const status = call.onTheWayAt ? ('ON_THE_WAY' as const) : call.seenAt ? ('SEEN' as const) : ('SENT' as const)
    await tx.helpCall.update({ where: { id: callId }, data: { status, solvedAt: null, solvedById: null, resolutionCode: null, resolutionNote: null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const scope = scopeOfCall(call)
    tools.audit({
      action: 'production.reopenCall',
      recordType: 'HelpCall',
      recordId: callId,
      ...scope,
      before: { status: call.status, solvedAt: call.solvedAt ? toUtcIso(call.solvedAt) : null, solvedById: call.solvedById, resolutionCode: call.resolutionCode, resolutionNote: call.resolutionNote },
      after: { status },
    })
    tools.emit({ type: 'help_call.changed', subject: callId, ...scope, payload: { callId, stationId: call.stationId, lineId: call.lineId, change: 'REOPENED', outcomeRecordType: null } })
    return { call: { id: callId, status, version: call.version + 1 } }
  }).catch((error: unknown) => {
    // Two presses at once: the database keeps one open call of a kind at a place.
    if (isUnique(error)) throw new ConflictError(NEWER_CALL.message)
    throw error
  })
  return result
}

const isUnique = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'

export async function askSales(caller: CommandCaller, orderId: string, body: { readonly title: string; readonly note?: string | undefined }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const order = await caller.withClient((db) => readOrder(db, orderId))
  assertMay(context, ORDERS_VIEW, order)
  const now = serverClock.now()
  const answerer = await caller.withClient(async (db) => {
    const scope = { companyId: order.companyId, siteId: null, partyId: order.partyId }
    const own = (await db.partyOfficePerson.findMany({ where: { partyId: order.partyId, companyId: order.companyId, endedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { userId: true } })).map((row) => row.userId)
    const maker = (await db.salesOrder.findUnique({ where: { id: order.id }, select: { createdById: true } }))?.createdById ?? null
    const holders = await db.roleAssignment.findMany({
      where: { ...liveAssignment(now), user: { status: 'ACTIVE' }, role: { audience: 'OFFICE', permissions: { has: ORDERS_MANAGE } }, AND: [{ OR: [{ allCompanies: true }, { companyIds: { has: order.companyId } }] }, { OR: [{ partyIds: { isEmpty: true } }, { partyIds: { has: order.partyId } }] }] },
      orderBy: [{ userId: 'asc' }],
      select: { userId: true, role: { select: { key: true } } },
      take: 200,
    })
    const may = new Set(holders.map((row) => row.userId))
    // Sales before the Owner: the Owner may answer everything, and is asked only when nobody else is there.
    const rest = [...holders].sort((a, b) => Number(b.role.key === 'sales') - Number(a.role.key === 'sales')).map((row) => row.userId)
    for (const userId of new Set([...own, ...(maker ? [maker] : []), ...rest])) {
      if (userId === context.actorId || !may.has(userId)) continue
      if (await mayBeAssigned(db, context.tenantId, userId, scope, true, now, 'SalesOrder')) return userId
    }
    return null
  })
  const site = await caller.withClient((db) => db.site.findFirst({ where: { companyId: order.companyId }, orderBy: { code: 'asc' }, select: { timezone: true } }))
  const { task } = await createTask(caller, { title: body.title, description: body.note ?? null, record: { type: 'SalesOrder', id: order.id }, assigneeId: answerer, dueDate: businessDate(now, site?.timezone ?? undefined) }, idempotencyKey)
  const name = answerer ? ((await caller.withClient((db) => db.user.findUnique({ where: { id: answerer }, select: { displayName: true } })))?.displayName ?? null) : null
  return { task: { id: task.id, version: task.version }, asked: name }
}

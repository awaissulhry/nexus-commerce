import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_ISSUE, INVENTORY_RECEIVE, INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { followPerson } from '../../production/calls/follow'
import { floorOf } from '../../production/scans/access'
import { standsAtWarehouse } from './stands'

/**
 * "I am at the warehouse", said on a phone (POST /floor/session/warehouse). The warehouse is no department of the factory: no basket passes
 * it, no route names it, no customer sees it. So it is a mark on the session, and the department and the station of before are cleared with
 * it: whoever runs to a person who calls for help never runs to the table where they stood in the morning. Picking a department ends it
 * (production/baskets/session.ts); it ends with the session.
 */
export async function standAtWarehouse(caller: CommandCaller, idempotencyKey?: string): Promise<{ readonly atWarehouse: true }> {
  const context = floorOf(caller)
  const facts = await caller.withClient(async (db) => ({
    device: await db.device.findUnique({ where: { id: context.deviceId }, select: { mode: true, currentSessionId: true } }),
    site: await db.site.findUniqueOrThrow({ where: { id: context.siteId }, select: { companyId: true } }),
  }))
  if (facts.device?.mode !== 'PHONE') throw new ForbiddenError('Only a person\u2019s own phone says where the person stands. A tablet of the warehouse has no station.')
  const place = { companyId: facts.site.companyId, siteId: context.siteId }
  if (!([INVENTORY_ISSUE, INVENTORY_RECEIVE, INVENTORY_TRANSFER] as const).some((right) => can(actorOf(context), right, place))) throw new ForbiddenError('The warehouse is for who gives, receives or moves material.')
  const sessionId = facts.device.currentSessionId
  if (!sessionId) throw new ForbiddenError('Sign in on this device first.')
  await command(
    caller,
    { name: 'floor.session.atWarehouse', idempotencyKey: idempotencyKey ?? `${context.deviceId}.warehouse.${sessionId}.${Math.floor(serverClock.now().getTime() / 60_000)}`, input: {} },
    async (tools) => {
      await tools.tx.floorSession.update({ where: { id: sessionId }, data: { departmentId: null, stationId: null, placeToldAt: null, atWarehouse: true }, select: { id: true } })
      tools.audit({ action: 'floor.session.atWarehouse', recordType: 'FloorSession', recordId: sessionId, companyId: facts.site.companyId, siteId: context.siteId, after: { atWarehouse: true, departmentId: null, stationId: null } })
      return { sessionId }
    },
  )
  // The open call for a person hurt stays where that person is; it says that who called stands here now.
  await followPerson(caller, context)
  return { atWarehouse: true }
}

/**
 * GET /floor/session/warehouse: does the person signed in on this device now stand at the warehouse (said in this session)? And if they said no
 * place yet: did they stand there the last time they used this phone (`lastTime`)? Then their first page is the warehouse's list. That is no
 * place said today: a call for help from here still asks where they are.
 */
export async function warehousePlace(caller: CommandCaller): Promise<{ readonly atWarehouse: boolean; readonly lastTime: boolean }> {
  const context = floorOf(caller)
  return caller.withClient(async (db) => {
    if (await standsAtWarehouse(db, context)) return { atWarehouse: true, lastTime: false }
    const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { mode: true, currentSessionId: true } })
    const now = device?.mode === 'PHONE' && device.currentSessionId ? await db.floorSession.findUnique({ where: { id: device.currentSessionId }, select: { id: true, workerId: true, departmentId: true } }) : null
    if (!now || now.workerId !== context.actorId || now.departmentId !== null) return { atWarehouse: false, lastTime: false }
    // The last session in which they said a place at all.
    const before = await db.floorSession.findFirst({ where: { deviceId: context.deviceId, workerId: context.actorId, id: { not: now.id }, OR: [{ atWarehouse: true }, { departmentId: { not: null } }] }, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], select: { atWarehouse: true } })
    return { atWarehouse: false, lastTime: before?.atWarehouse === true }
  })
}

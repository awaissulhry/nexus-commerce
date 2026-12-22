import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_ISSUE, INVENTORY_RECEIVE, INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { floorOf } from '../../production/scans/access'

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
  if (![INVENTORY_ISSUE, INVENTORY_RECEIVE, INVENTORY_TRANSFER].some((right) => can(actorOf(context), right, place))) throw new ForbiddenError('The warehouse is for who gives, receives or moves material.')
  const sessionId = facts.device.currentSessionId
  if (!sessionId) throw new ForbiddenError('Sign in on this device first.')
  await command(
    caller,
    { name: 'floor.session.atWarehouse', idempotencyKey: idempotencyKey ?? `${context.deviceId}.warehouse.${sessionId}.${Math.floor(serverClock.now().getTime() / 60_000)}`, input: {} },
    async (tools) => {
      await tools.tx.floorSession.update({ where: { id: sessionId }, data: { departmentId: null, stationId: null, atWarehouse: true }, select: { id: true } })
      tools.audit({ action: 'floor.session.atWarehouse', recordType: 'FloorSession', recordId: sessionId, companyId: facts.site.companyId, siteId: context.siteId, after: { atWarehouse: true, departmentId: null, stationId: null } })
      return { sessionId }
    },
  )
  return { atWarehouse: true }
}

/** GET /floor/session/warehouse: does the person signed in on this device now stand at the warehouse? */
export async function isAtWarehouse(caller: CommandCaller): Promise<boolean> {
  const context = floorOf(caller)
  return caller.withClient(async (db) => {
    const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { currentSessionId: true } })
    const session = device?.currentSessionId ? await db.floorSession.findUnique({ where: { id: device.currentSessionId }, select: { workerId: true, endedAt: true, atWarehouse: true } }) : null
    return session !== null && session.workerId === context.actorId && session.endedAt === null && session.atWarehouse
  })
}

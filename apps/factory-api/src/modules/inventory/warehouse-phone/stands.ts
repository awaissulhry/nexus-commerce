import type { Reader } from '../issue/store'

/** Does the person signed in on this device now stand at the warehouse (FloorSession.atWarehouse, ./place)? */
export async function standsAtWarehouse(db: Reader, context: { readonly deviceId: string; readonly actorId: string }): Promise<boolean> {
  const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { currentSessionId: true } })
  const session = device?.currentSessionId ? await db.floorSession.findUnique({ where: { id: device.currentSessionId }, select: { workerId: true, endedAt: true, atWarehouse: true } }) : null
  return session !== null && session.workerId === context.actorId && session.endedAt === null && session.atWarehouse
}

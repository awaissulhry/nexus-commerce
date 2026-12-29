import type { Prisma } from '@nexus/factory-db'
import type { CallRow, Reader } from '../store'

/** Whose call it is: the person it names; it names nobody: the owner of the phone that sent it. Null: a device of many. */
export async function callerIdOf(db: Reader, call: Pick<CallRow, 'workerId' | 'deviceId'>): Promise<string | null> {
  if (call.workerId !== null) return call.workerId
  if (call.deviceId === null) return null
  return (await db.device.findUnique({ where: { id: call.deviceId }, select: { personalWorkerId: true } }))?.personalWorkerId ?? null
}

/**
 * The lines of a call's rings without the own phone of who called: it rings when nobody comes (./caller.ts), so it is no phone that has the call. Counted among
 * them it would tell its owner "1 phone shows your call".
 */
export const ofHearers = (callerId: string | null): Prisma.CallRingWhereInput => (callerId === null ? {} : { OR: [{ phoneAlarmId: null }, { phoneAlarm: { workerId: { not: callerId } } }] })

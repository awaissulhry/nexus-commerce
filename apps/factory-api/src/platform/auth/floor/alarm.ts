import type { Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/**
 * A phone's alarm is over for good on it: its push address and its sealed keys go in the same moment (the row stays: the office sees why
 * the phone cannot ring). OFF: the phone was taken away, its person left, or they turned it off; LOST: the push service does not know the
 * phone any more. Inside a command of the office or of the tenant's system (the floor's own role may not touch these rows).
 */
export async function forgetPhoneAlarms(tx: CommandTx, where: Prisma.PhoneAlarmWhereInput, to: 'OFF' | 'LOST' | 'BLOCKED' | 'NEEDS_HOME_SCREEN' | 'NOT_SUPPORTED', now: Date): Promise<number> {
  const rows = await tx.phoneAlarm.findMany({ where: { AND: [where, { state: 'ON' }] }, select: { id: true, keysSecretId: true } })
  for (const row of rows) {
    await tx.phoneAlarm.update({ where: { id: row.id }, data: { state: to, endpoint: null, keysSecretId: null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    if (row.keysSecretId) await tx.secretValue.delete({ where: { id: row.keysSecretId }, select: { id: true } })
  }
  return rows.length
}

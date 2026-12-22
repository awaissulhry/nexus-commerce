import { FLOOR_SIGNING_RIGHTS } from '@nexus/factory-domain/auth/floor/first-pin'
import type { CommandTools } from '../../../core/command'
import { endSessions } from './store'

/**
 * A release gives a ready-made floor role a right that signs with the PIN: its holders start to sign without anybody giving them a role. They
 * may have chosen the PIN with the badge alone, so whoever held the badge that day may know it. As when somebody gets such a role by hand
 * (./workers.ts setWorkerRoles): the PIN stops and every sign-in ends; the office tells a new one (the list of people says who has none).
 * Whoever signed before, through another role, keeps theirs. How many.
 */
export async function clearPinsOfNewSigners(tools: Pick<CommandTools, 'tx' | 'now' | 'audit'>, role: { readonly id: string; readonly key: string }): Promise<number> {
  const { tx, now, audit } = tools
  const holders = await tx.worker.findMany({
    where: {
      pinHash: { not: null },
      AND: [{ roles: { some: { roleId: role.id, endedAt: null } } }, { roles: { none: { roleId: { not: role.id }, endedAt: null, role: { permissions: { hasSome: [...FLOOR_SIGNING_RIGHTS] } } } } }],
    },
    orderBy: { id: 'asc' },
    select: { id: true, companyId: true, siteId: true },
  })
  for (const worker of holders) {
    const ended = await endSessions(tx, { workerId: worker.id }, 'PIN_RESET', now)
    await tx.worker.update({ where: { id: worker.id }, data: { pinHash: null, pinMustChange: false, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null, version: { increment: 1 } }, select: { id: true } })
    audit({ action: 'workers.startsToSign', recordType: 'Worker', recordId: worker.id, companyId: worker.companyId, siteId: worker.siteId, after: { pin: 'cleared', role: role.key, sessionsEnded: ended.length } })
  }
  return holders.length
}

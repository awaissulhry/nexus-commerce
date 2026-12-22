import { choiceFor } from '@nexus/factory-domain/notifications/preferences/preferences'
import type { CommandCaller } from '../../../../core/command'
import { matrixOf } from '../../../../platform/notifications/preferences/store'
import type { Reader } from '../store'
import type { RingingPhone } from './phones'

/** One phone a call rings on: of a person of the floor, or a device of an office person. */
export interface RingTarget {
  readonly phoneAlarmId: string | null
  readonly pushSubscriptionId: string | null
  /** Whose it is: the worker, or the office user. */
  readonly personId: string
  readonly endpoint: string
  readonly keysSecretId: string
  readonly locale: string | null
  /** The page one tap opens: the call itself. */
  readonly url: string
}

export const targetKey = (target: Pick<RingTarget, 'phoneAlarmId' | 'pushSubscriptionId'>): string => target.phoneAlarmId ?? target.pushSubscriptionId ?? ''

/** The floor phones as targets, each in its person's language (Urdu only where the site offers it). */
export async function floorTargets(db: Reader, siteId: string, callId: string, phones: readonly RingingPhone[]): Promise<RingTarget[]> {
  if (phones.length === 0) return []
  const site = await db.site.findUnique({ where: { id: siteId }, select: { floorLocales: true } })
  const rows = await db.phoneAlarm.findMany({ where: { id: { in: phones.map((phone) => phone.phoneAlarmId) }, state: 'ON' }, select: { id: true, workerId: true, endpoint: true, keysSecretId: true, worker: { select: { locale: true } } } })
  return rows.flatMap((row) =>
    row.endpoint && row.keysSecretId
      ? [{ phoneAlarmId: row.id, pushSubscriptionId: null, personId: row.workerId, endpoint: row.endpoint, keysSecretId: row.keysSecretId, locale: row.worker.locale === 'ur' && !site?.floorLocales.includes('ur') ? null : row.worker.locale, url: `/floor?call=${callId}` }]
      : [],
  )
}

/**
 * The office's phones of a call: the people its bell told (./../notices.ts decides who that is, once for the bell, the mail and the phone),
 * who want such news on their phone and turned push on there.
 */
export async function officeTargets(caller: CommandCaller, call: { readonly id: string; readonly companyId: string }, now: Date): Promise<RingTarget[]> {
  return caller.withClient(async (db) => {
    const told = await db.notification.findMany({ where: { recordType: 'HelpCall', recordId: call.id, partyId: null }, distinct: ['userId'], select: { userId: true } })
    if (told.length === 0) return []
    const devices = await db.pushSubscription.findMany({
      where: { userId: { in: told.map((row) => row.userId) }, revokedAt: null, user: { status: 'ACTIVE' } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, userId: true, endpoint: true, keysSecretId: true, user: { select: { locale: true } } },
    })
    if (devices.length === 0) return []
    const company = await db.company.findUnique({ where: { id: call.companyId }, select: { code: true } })
    const wants = new Map<string, boolean>()
    for (const { userId } of devices) if (!wants.has(userId)) wants.set(userId, choiceFor((await matrixOf(db, userId, now)).cells, 'AREA_ALERT').pushNow)
    return devices.flatMap((device) =>
      device.keysSecretId && wants.get(device.userId)
        ? [{ phoneAlarmId: null, pushSubscriptionId: device.id, personId: device.userId, endpoint: device.endpoint, keysSecretId: device.keysSecretId, locale: device.user.locale, url: `/w/${encodeURIComponent(company?.code ?? 'all')}/production/calls?open=${call.id}` }]
        : [],
    )
  })
}

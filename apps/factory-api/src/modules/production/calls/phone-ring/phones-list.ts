import { PRODUCTION_CALLS_MANAGE } from '@nexus/factory-domain/production/calls/permissions'
import { phoneReadiness } from '@nexus/factory-domain/production/calls/phone-ring'
import type { CommandCaller } from '../../../../core/command'
import { serverClock } from '../../../../core/time'
import { keyPrintOf } from '../../../../platform/notifications/push/key-print'
import { processPush } from '../../../../platform/notifications/push/service'
import { officeOf, siteScopeOf } from '../access'
import { calledPeople } from '../heard'
import type { Reader } from '../store'
import { ringingPhones } from './phones'

/**
 * GET /production/calls/phones: which phones of the floor can ring when somebody calls for help, for the people who keep the site's help
 * calls (production.calls.manage). A phone each, with its person's name (whose phone it is, as Admin › Devices says it) and why it cannot
 * ring, never when they last used it; how many ring at this moment is a number, never who: who is at work now is not the office's to read here
 * (Statuto art. 4).
 */
export async function phonesList(caller: CommandCaller, query: { readonly siteId?: string | undefined }) {
  const context = officeOf(caller)
  const now = serverClock.now()
  const { vapid } = processPush()
  const keyPrint = vapid ? keyPrintOf(vapid.publicKey) : null
  return caller.withClient(async (db: Reader) => {
    const sites = await db.site.findMany({ where: { AND: [siteScopeOf(context, PRODUCTION_CALLS_MANAGE), query.siteId ? { id: query.siteId } : {}] }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true, code: true, name: true } })
    const answer = []
    for (const site of sites) {
      const called = new Set(await calledPeople(db, site.id, now))
      const devices = await db.device.findMany({
        where: { siteId: site.id, status: 'ACTIVE', mode: 'PHONE', personalWorkerId: { not: null }, personalWorker: { status: 'ACTIVE' } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, lastSeenAt: true, personalWorkerId: true, personalWorker: { select: { displayName: true } }, alarm: { select: { state: true, workerId: true, lastSentAt: true, lastFailedAt: true, lastShownAt: true, keyPrint: true } } },
      })
      const phones = devices
        .map((device) => ({
          deviceId: device.id,
          deviceName: device.name,
          person: device.personalWorker!.displayName,
          called: called.has(device.personalWorkerId!),
          readiness: phoneReadiness(device.alarm, device.personalWorkerId!, device.lastSeenAt, now, keyPrint),
        }))
        .sort((a, b) => a.person.localeCompare(b.person))
      const owners = new Set(devices.map((device) => device.personalWorkerId!))
      answer.push({
        site,
        phones,
        /** People who can be called and have no phone of their own here. */
        withoutPhone: [...called].filter((id) => !owners.has(id)).length,
        ringNow: (await ringingPhones(db, site.id, now, [...called])).length,
      })
    }
    return { ready: processPush().unavailable === null, sites: answer }
  })
}

import type { FastifyRequest } from 'fastify'
import { serverClock } from '../../../../core/time'
import { processPush } from '../../../../platform/notifications/push/service'
import { readShownWord } from '../../../../platform/notifications/push/shown'
import { systemContext } from '../../../../platform/outbox/system'
import { tellCaller } from './engine'
import { rangFor } from './rang'
import { callerIdOf } from './whose'

/**
 * POST /production/calls/phone/shown: a phone says that it showed a ring, or the test of its own alarm. No session: the page may be closed
 * and its person's sign-in asleep, so the word the push brought is the only proof (platform/notifications/push/shown.ts), and it says nothing
 * but this one ring. The first time counts; the answer is the same for a word that is not ours (nothing to find out here).
 */
export async function phoneShowed(caller: FastifyRequest, word: string): Promise<void> {
  const { vapid } = processPush()
  const said = vapid ? readShownWord(vapid, word) : null
  if (!said) return
  // The signed word proved the business: from here on it is that business's own system (as a webhook of a provider is).
  caller.factoryContext = systemContext(said.tenantId, String(caller.id))
  const now = serverClock.now()
  if (said.thing === 'PHONE') {
    await caller.withClient((db) => db.phoneAlarm.updateMany({ where: { id: said.id, state: 'ON' }, data: { lastShownAt: now, updatedAt: now } }))
    return
  }
  const first = await caller.withClient(async (db) => {
    const { count } = await db.callRing.updateMany({ where: { id: said.id, shownAt: null }, data: { shownAt: now, updatedAt: now } })
    const ring = await db.callRing.findUnique({ where: { id: said.id }, select: { phoneAlarmId: true, siteId: true, phoneAlarm: { select: { workerId: true } }, alarm: { select: { callId: true, call: { select: { workerId: true, deviceId: true } } } } } })
    // Each time: the office reads whether the last ring was shown.
    if (ring?.phoneAlarmId) await db.phoneAlarm.updateMany({ where: { id: ring.phoneAlarmId }, data: { lastShownAt: now, updatedAt: now } })
    if (count === 0 || !ring) return null
    // The phone of who called (./caller.ts): nothing changed for anybody who reads who has the call.
    if (ring.phoneAlarm && ring.phoneAlarm.workerId === (await callerIdOf(db, ring.alarm.call))) return null
    const rang = await rangFor(db, ring.siteId, ring.alarm.callId)
    return rang && { callId: ring.alarm.callId, rang }
  })
  if (first) await tellCaller(caller, first.callId, first.rang)
}

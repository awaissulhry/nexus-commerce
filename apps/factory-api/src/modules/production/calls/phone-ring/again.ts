import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { RING } from '@nexus/factory-domain/production/calls/phone-ring'
import { LIFE_MS, RING_EVERY_MS } from '@nexus/factory-domain/production/calls/ring'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { callerFor } from '../../../../core/command'
import { defineCron, type CronJob } from '../../../../core/cron'
import type { Log } from '../../../../core/queue'
import { serverClock, type Clock } from '../../../../core/time'
import { processPush, type PushRuntime } from '../../../../platform/notifications/push/service'
import { activeTenants, systemContext } from '../../../../platform/outbox/system'
import { tendCaller } from './caller'
import { tendAlarm } from './engine'

/**
 * The clock that rings again (scheduler only, one replica per tick, every few seconds): a person is hurt and nobody said "I am coming".
 *
 *   · the alarms whose next ring is due (nobody there two minutes after somebody said that they come: ../ring.ts rings, by its own clock)
 *   · a call for a person hurt that has no alarm yet: the worker, which rings the first time, may be down or behind
 *   · the own phone of who called, when somebody said that they come and nobody is there (./caller.ts)
 *
 * It asks one small question for each business and mostly finds nothing. Its ticks write no run of their own (core/cron-runs would write
 * thousands a day): what it did stands on the alarm itself. It claims the rings and does not wait until they are out: a push service that hangs
 * keeps nobody else waiting. Without the server's keys it does not even ask.
 */

export interface RingAgainOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
  readonly runtime?: PushRuntime
  /** The clock's own ticks do not wait for the push services (tests do): one that hangs would hold the rings of everybody else. */
  readonly wait?: boolean
}

/** A call whose alarm never began, at most this old: later the clock leaves it to the screens. */
const MISSED_MS = RING.startsWithinMs

export async function ringAgain(options: RingAgainOptions): Promise<{ readonly rang: number; readonly failed: number }> {
  const runtime = options.runtime ?? processPush()
  if (runtime.unavailable !== null) return { rang: 0, failed: 0 }
  const clock = options.clock ?? serverClock
  let rang = 0
  let failed = 0
  const later = options.wait === false ? (work: Promise<unknown>) => void work.catch((error) => options.log.error({ err: error }, 'a ring of a help call broke on its way')) : undefined
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, `call-ring-${newId()}`))
    const now = clock.now()
    const callIds = await caller.withClient(async (db) => {
      const due = await db.callAlarm.findMany({ where: { nextRoundAt: { lte: now } }, orderBy: { nextRoundAt: 'asc' }, take: 50, select: { callId: true } })
      const missed = await db.helpCall.findMany({ where: { perPerson: true, status: { in: ['SENT', 'SEEN'] }, createdAt: { gte: new Date(now.getTime() - MISSED_MS) }, OR: [{ alarm: null }, { alarm: { rounds: 0 } }] }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true } })
      // Somebody is on the way and everybody was called anew (../ring.ts): the worker rings the phones then, and if it is down, this does.
      const anew = await db.$queryRaw<{ callId: string }[]>`
        SELECT a."callId"::text AS "callId" FROM "CallAlarm" a JOIN "HelpCall" c ON c."tenantId" = a."tenantId" AND c."siteId" = a."siteId" AND c."id" = a."callId"
         WHERE c."perPerson" AND c."status" IN ('SENT', 'SEEN') AND c."rungAt" > a."lastRoundAt" AND c."rungAt" > ${new Date(now.getTime() - MISSED_MS)}
         ORDER BY c."rungAt" LIMIT 50`
      return [...new Set([...due.map((row) => row.callId), ...anew.map((row) => row.callId), ...missed.map((row) => row.id)])]
    })
    // Who called and waits in vain: a call that is alive (whatever keeps it alive writes it), and somebody said long enough ago that they come.
    const waiting = await caller.withClient((db) =>
      db.helpCall.findMany({
        where: { perPerson: true, status: { in: [...OPEN_CALL_STATUSES] }, updatedAt: { gte: new Date(now.getTime() - LIFE_MS - 60_000) }, comers: { some: { endedAt: null, comingAt: { lte: new Date(now.getTime() - RING_EVERY_MS) } } } },
        orderBy: [{ sentAt: 'desc' }, { id: 'asc' }],
        take: 100,
        select: { id: true },
      }),
    )
    const settings = { runtime, clock, log: options.log, ...(later ? { later } : {}) }
    // Side by side: one call with many phones never keeps another person waiting.
    const asked = [...callIds.map((callId) => ({ callId, tend: tendAlarm(caller, callId, settings) })), ...waiting.map(({ id }) => ({ callId: id, tend: tendCaller(caller, id, settings) }))]
    const done = await Promise.allSettled(asked.map((one) => one.tend))
    done.forEach((one, index) => {
      if (one.status === 'rejected') {
        failed++
        options.log.error({ err: one.reason, tenantId, callId: asked[index]!.callId }, 'the alarm of a help call could not ring again')
      } else if (one.value === 'rang') rang++
    })
  }
  if (rang + failed > 0) options.log.info({ rang, failed }, 'alarms of help calls rang again')
  return { rang, failed }
}

export function ringAgainClock(options: RingAgainOptions): CronJob {
  return defineCron({
    name: 'production.ringAgain',
    schedule: `*/${RING.tickSeconds} * * * * *`,
    // Shorter than the time between two ticks; a ring is claimed on its alarm as well, so two ticks never ring twice.
    lockTtlMs: RING.tickSeconds * 1_000 - 1_000,
    async run() {
      await ringAgain({ wait: false, ...options })
    },
  })
}

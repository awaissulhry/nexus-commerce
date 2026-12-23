import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { CHAT_WAIT_STUCK_MS } from '@nexus/factory-domain/threads/chat/waiting'
import { callerFor } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock } from '../../../core/time'
import { activeTenants, systemContext } from '../../outbox/system'
import { personNow, sendDue } from './waiting'

/**
 * No message is lost without a word: scheduler cron `threads.chatWaitSweep`, every minute, per ACTIVE tenant in its system scope. The worker's own job sends
 * a message when its ten seconds are over (./waiting.ts chatWaitHandler) and tries again when something fails; this finds what no job is left for — a
 * message that still waits half a minute after its time, or one taken up a minute ago and never finished (the server went down in that moment, the
 * database was away for longer than the job tried) — and sends it. One that went already is only marked as gone: the message's own key makes it one.
 */

const BATCH = 200
/** The worker's own job comes first. */
const LATE_MS = 30_000

export interface ChatWaitSweep {
  readonly sent: number
  readonly failed: number
}

export async function sweepChatWaits(options: { readonly database: FactoryDatabase; readonly log: Log }): Promise<ChatWaitSweep> {
  const now = serverClock.now()
  const result = { sent: 0, failed: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, `chat-wait-sweep-${newId()}`))
    try {
      const late = await caller.withClient((client) =>
        client.chatWait.findMany({
          where: { OR: [{ state: 'WAITS', goesAt: { lt: new Date(now.getTime() - LATE_MS) } }, { state: 'GOING', updatedAt: { lte: new Date(now.getTime() - CHAT_WAIT_STUCK_MS) } }] },
          orderBy: [{ goesAt: 'asc' }, { id: 'asc' }],
          take: BATCH,
          select: { id: true },
        }),
      )
      for (const { id } of late) {
        try {
          if ((await sendDue(caller, id, { person: personNow(options.database, tenantId) })) === 'SENT') result.sent += 1
        } catch (error) {
          result.failed += 1 // found again in a minute
          options.log.error({ err: error, tenantId, waitId: id }, 'a chat message whose time is over could not be sent')
        }
      }
    } catch (error) {
      result.failed += 1
      options.log.error({ err: error, tenantId }, 'the waiting chat messages of a tenant could not be read')
    }
  }
  return result
}

export function chatWaitSweepCron(options: { readonly database: FactoryDatabase; readonly log: Log }): CronJob {
  return defineCron({
    name: 'threads.chatWaitSweep',
    schedule: '* * * * *',
    lockTtlMs: 55_000,
    async run() {
      const result = await sweepChatWaits(options)
      if (result.sent + result.failed > 0) options.log.info({ ...result }, 'waiting chat messages swept')
    },
  })
}

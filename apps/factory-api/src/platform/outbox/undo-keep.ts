import { Redis } from 'ioredis'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { keptWaitMs, UNDO_KEEP_MORE_MS } from '@nexus/factory-domain/portal/notifications/undo-keep'
import { loadFactoryEnv } from '../../env'
import type { EventHandler } from './dispatch'

/**
 * Which acts a page still keeps open (a person is at the message with "Undo"), in Redis: one key for each request of the act, under its tenant, and
 * gone by itself. The API writes it (platform/shell/undo-keep.ts), the worker reads it before it runs what an act set going (./dispatch.ts). Redis
 * that does not answer keeps nothing: the act goes at its own time, and the page's button ends at its own time too.
 */
export interface UndoKeep {
  /** The first word counts: said again, nothing is renewed. */
  keep(tenantId: string, requestIds: readonly string[]): Promise<void>
  /** The message is gone: the act may go. */
  letGo(tenantId: string, requestIds: readonly string[]): Promise<void>
  keeps(tenantId: string, requestId: string): Promise<boolean>
}

/** The key outlives the longest hold of an act, so that no second one can begin after it. */
const KEY_MS = 2 * UNDO_KEEP_MORE_MS

export function redisUndoKeep(redis: Pick<Redis, 'get' | 'pipeline'>, prefix: string): UndoKeep {
  const keyOf = (tenantId: string, requestId: string): string => `${prefix}:undo-keep:${tenantId}:${requestId}`
  const all = async (many: ReturnType<Redis['pipeline']>): Promise<void> => {
    const failed = (await many.exec())?.find(([error]) => error !== null)?.[0]
    if (failed) throw failed
  }
  return {
    async keep(tenantId, requestIds) {
      const many = redis.pipeline()
      for (const requestId of new Set(requestIds)) many.set(keyOf(tenantId, requestId), 'kept', 'PX', KEY_MS, 'NX')
      await all(many)
    },
    async letGo(tenantId, requestIds) {
      const many = redis.pipeline()
      for (const requestId of new Set(requestIds)) many.set(keyOf(tenantId, requestId), 'gone', 'KEEPTTL', 'XX')
      await all(many)
    },
    keeps: async (tenantId, requestId) => (await redis.get(keyOf(tenantId, requestId))) === 'kept',
  }
}

/** How long a handler's job of this event still waits because a page keeps its act (0: run it). Only what waits by itself can be kept. */
export async function keptFor(keep: UndoKeep | undefined, handler: Pick<EventHandler, 'delayMs'>, event: EventEnvelope, now: Date): Promise<number> {
  if (!keep || !handler.delayMs) return 0
  const ownWaitMs = handler.delayMs(event, new Date(event.occurredAt))
  if (!(ownWaitMs > 0)) return 0
  try {
    return keptWaitMs({ occurredAt: event.occurredAt, ownWaitMs }, await keep.keeps(event.tenantId, event.correlationId), now)
  } catch {
    return 0
  }
}

let configured: UndoKeep | undefined
let fromEnv: UndoKeep | undefined
/** For tests, and a process that holds a connection already. */
export function useUndoKeep(keep: UndoKeep | undefined): void {
  configured = keep
}
/** The API's own, made on first use; it fails fast (the page then lets its seconds go on). */
export function processUndoKeep(): UndoKeep {
  if (configured) return configured
  if (!fromEnv) {
    const env = loadFactoryEnv()
    const redis = new Redis(env.FACTORY_REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 2_000 })
    redis.on('error', () => {})
    fromEnv = redisUndoKeep(redis, env.FACTORY_QUEUE_PREFIX)
  }
  return fromEnv
}

import { expect } from 'vitest'
import { Redis } from 'ioredis'
import { openQueues } from '../../../core/queue'
import type { Browser, Harness } from '../../auth/sessions/testing/harness'
import { startEventWorkers, type EventHandler } from '../dispatch'
import { queuePublisher, startRelay } from '../relay'
import { redisUndoKeep, useUndoKeep } from '../undo-keep'

/**
 * Test support: the worker as it runs on the server (relay, queue, dispatcher, handlers) beside a harness's app, on the local PostgreSQL and Redis, with
 * the real clock. For a proof that a call of a handler by hand cannot give: what waits, what a new start of the server does to it, how often it goes.
 */
const quiet = { info() {}, warn() {}, error() {} }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function startWorker(h: Pick<Harness, 'database' | 'redis' | 'redisPrefix'>, handlers: readonly EventHandler[]) {
  const connection = new Redis(h.redis.options.port!, h.redis.options.host!, { db: h.redis.options.db ?? 0, maxRetriesPerRequest: null })
  const kit = openQueues({ connection, prefix: h.redisPrefix })
  const relay = startRelay({ database: h.database, publish: queuePublisher(kit), log: quiet, pollMs: 200 })
  const workers = startEventWorkers({ kit, handlers, database: h.database, live: connection, log: quiet })
  return {
    failed: () => kit.queue('dead-letter').count(),
    async stop() {
      await relay.stop()
      await workers.close()
      await kit.close()
      connection.disconnect()
    },
  }
}

export interface KeptAct {
  /** Who acts, and somebody else of the same office. */
  readonly who: Browser
  readonly somebodyElse: Browser
  readonly handlers: readonly EventHandler[]
  /** The act; answered is the number of its request. */
  readonly act: () => Promise<string>
  /** How often it went to the outside by now. */
  readonly went: () => Promise<number>
  /** Instead of letting go: taken back while it waits. */
  readonly undo?: () => Promise<void>
}

/**
 * The whole way of the message with "Undo": the act, the person at the message, the server that starts anew meanwhile, and the end of the message. What
 * goes outside waits longer than its own twelve seconds, and goes once: not before, not twice, not never.
 */
export async function proveKept(h: Harness, { who, somebodyElse, handlers, act, went, undo }: KeptAct): Promise<void> {
  // What the tests before this one left is not this one's.
  await h.db.admin.query(`UPDATE "OutboxEvent" SET status = 'PUBLISHED', "publishedAt" = now() WHERE status = 'PENDING'`)
  useUndoKeep(redisUndoKeep(h.redis, h.redisPrefix))
  let worker = startWorker(h, handlers)
  const said = async (browser: Browser, requests: readonly string[], here: boolean) => (await browser.post('/shell/undo-keep', { requests, here })).body
  try {
    const from = Date.now()
    const until = (ms: number) => sleep(Math.max(0, from + ms - Date.now()))
    const request = await act()
    await until(1_500)
    // Somebody else knows the number: nothing is theirs to keep.
    expect(await said(somebodyElse, [request], true)).toEqual({ here: false })
    expect(await said(who, [request, 'request-of-nobody'], true)).toEqual({ here: true })
    // ... nor to let go.
    expect(await said(somebodyElse, [request], false)).toEqual({ here: false })
    // The server goes down before the act's own time is over, and comes back after it.
    await until(10_000)
    await worker.stop()
    await until(13_500)
    worker = startWorker(h, handlers)
    await until(18_000)
    expect(await went(), 'while its person is at the message').toBe(0)
    if (undo) await undo()
    expect(await said(who, [request], false)).toEqual({ here: false })
    const end = Date.now() + 15_000
    while (!undo && (await went()) === 0 && Date.now() < end) await sleep(100)
    await sleep(4_000)
    expect(await went(), 'after the message is gone').toBe(undo ? 0 : 1)
    expect(await worker.failed()).toBe(0)
  } finally {
    await worker.stop()
    useUndoKeep(undefined)
  }
}

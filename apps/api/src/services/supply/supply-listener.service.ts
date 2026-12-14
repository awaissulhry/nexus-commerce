/**
 * FBA v3 FB-5 — the one durable consumer of `supply.status_changed` (FB-4). Registered by the worker beside the oversell
 * watchdog (workers/event-relay.worker.ts), consumer group `supply-status-listener`. Delivery is at-least-once (a relay
 * retry, an outbox prune double-fire), so each part is idempotent:
 *
 *   a. Live pages   NOT here: a consumer group hands each event to ONE worker, which holds no browser connection. Every
 *                   API replica's inbound / outbound bus intake carries the fact to its own SSE (supply-live.ts).
 *   b. SKU recompute  skipped: Replenishment has only the whole-business recompute (suggestions.service.ts
 *                   recomputeStoredRecommendations; the nightly job and the auto-PO sweep run it). One per event would be
 *                   a whole-business read per SKU change, so the stored recommendation waits for the nightly recompute.
 *   c. On-low-stock FBA run  when the SKU turned Out / Critical / Low with its next step on Outbound › FBA (the FBA lane
 *                   acts: supply-status.ts supplyNext), or a receipt made it sellable again (cause `receive`, Out → not
 *                   Out): ONE BullMQ job per SKU per Rome day of the event, jobId
 *                   safeJobId('fba-low-stock', <business>, <product>, <YYYY-MM-DD>) (BullMQ refuses ":"), run by
 *                   workers/fba-low-stock.worker.ts → fba-automation/run.service.ts runLowStock: a PROPOSAL only, at
 *                   PROPOSE only. The run's dedupeKey (`low:<rule>:<product>:<day>`) is the second guard once the job is
 *                   gone from Redis.
 *
 * Gates for (c), all needed: NEXUS_ENABLE_FBA_LOW_STOCK_RUN on (default OFF), the FBA automation kill switch off, the
 * business level ('fba-send' switch under NEXUS_ENABLE_FBA_AUTOMATION_CRON) at PROPOSE, the event under
 * LOW_STOCK_MAX_AGE_MS old (a new consumer group reads the stream from its start). NEXUS_DISABLE_SUPPLY_STATUS=1 → nothing.
 * Never an Amazon call, a booking, a confirmation or an FBA quantity.
 */
import type { EventEnvelope, EventPayload } from '@nexus/events'
import { isAtRisk } from '@nexus/shared/supply-status'
import { subscribeEvents } from '../../lib/events/subscribe.js'
import type { EventBroker } from '../../lib/events/broker.js'
import { safeJobId } from '../../lib/job-id.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { envEnabled } from '../../utils/env-flag.js'
import { logger } from '../../utils/logger.js'

type Payload = EventPayload<'supply.status_changed'>

export const SUPPLY_LISTENER_GROUP = 'supply-status-listener'
export const FBA_LOW_STOCK_QUEUE = 'fba-low-stock'
/** An older event (a replay, a backlog) runs nothing: the nightly run has seen the SKU since. */
export const LOW_STOCK_MAX_AGE_MS = 6 * 60 * 60 * 1000

export interface FbaLowStockJobData {
  productId: string
  sku: string
  day: string
  level: string
  cause: string
  eventId: string | null
}

const supplyDisabled = () => process.env.NEXUS_DISABLE_SUPPLY_STATUS === '1'
export const lowStockRunEnabled = () => envEnabled('NEXUS_ENABLE_FBA_LOW_STOCK_RUN')

/** The Rome day (YYYY-MM-DD) of an instant. */
export function romeDayOf(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** One job per business, SKU and Rome day (BullMQ drops a second add with the same id). */
export const lowStockJobId = (workspaceId: string, productId: string, day: string): string => safeJobId('fba-low-stock', workspaceId, productId, day)

/** Does this change call for an FBA run? The FBA lane at risk, or a receipt that made the SKU sellable again. */
export function wantsLowStockRun(p: Payload): 'LOW_STOCK' | 'RECEIPT' | null {
  if (isAtRisk(p.to.level) && p.to.nextPage === 'outbound') return 'LOW_STOCK'
  if (p.cause === 'receive' && p.from?.level === 'OUT' && p.to.level !== 'OUT') return 'RECEIPT'
  return null
}

export interface SupplyListenerDeps {
  /** Kill switch off and business level PROPOSE (fba-automation/run.service.ts lowStockAllowed). */
  allowed: () => Promise<{ ok: boolean; why: string | null }>
  enqueue: (data: FbaLowStockJobData, jobId: string) => Promise<void>
  now: () => Date
}

let queue: import('../../lib/workspace-jobs.js').WorkspaceQueue<FbaLowStockJobData> | null = null
const DEFAULT_DEPS: SupplyListenerDeps = {
  allowed: async () => (await import('../fba-automation/run.service.js')).lowStockAllowed(),
  enqueue: async (data, jobId) => {
    const [{ WorkspaceQueue }, { redis }] = await Promise.all([import('../../lib/workspace-jobs.js'), import('../../lib/queue.js')])
    // Kept a day after it ran, so a second event the same day finds the id taken. attempts 2: the run row's dedupeKey
    // makes a retry after a half-done run harmless.
    queue ??= new WorkspaceQueue<FbaLowStockJobData>(FBA_LOW_STOCK_QUEUE, {
      connection: redis.connection,
      defaultJobOptions: { attempts: 2, backoff: { type: 'fixed', delay: 60_000 }, removeOnComplete: { age: 86_400 }, removeOnFail: { age: 86_400 } },
    })
    await queue.add('run', data, { jobId })
  },
  now: () => new Date(),
}
let deps: SupplyListenerDeps = DEFAULT_DEPS
/** Tests only: replace some deps (null puts the real ones back). */
export function setSupplyListenerDeps(partial: Partial<SupplyListenerDeps> | null): void {
  deps = partial ? { ...DEFAULT_DEPS, ...partial } : DEFAULT_DEPS
}

export type SupplyListenerResult = 'disabled' | 'run-off' | 'not-wanted' | 'too-old' | 'not-allowed' | 'enqueued'

/** One delivery. Throws only when the enqueue fails (the broker then redelivers the event). */
export async function handleSupplyStatusChanged(envelope: Pick<EventEnvelope, 'id' | 'type' | 'payload'>): Promise<SupplyListenerResult> {
  if (supplyDisabled()) return 'disabled'
  if (envelope.type !== 'supply.status_changed') return 'not-wanted'
  const p = envelope.payload as Payload
  // b. Single-SKU recompute: none exists (see the header); the nightly recompute refreshes the stored recommendation.
  // c. The on-low-stock FBA run.
  if (!lowStockRunEnabled()) return 'run-off'
  const why = wantsLowStockRun(p)
  if (!why) return 'not-wanted'
  const at = new Date(p.at)
  if (Number.isNaN(at.getTime()) || deps.now().getTime() - at.getTime() > LOW_STOCK_MAX_AGE_MS) return 'too-old'
  const gate = await deps.allowed()
  if (!gate.ok) return 'not-allowed'
  const day = romeDayOf(at)
  const jobId = lowStockJobId(workspaceIdForQuery(), p.productId, day)
  await deps.enqueue({ productId: p.productId, sku: p.sku, day, level: p.to.level, cause: why === 'RECEIPT' ? 'receive' : p.cause, eventId: envelope.id ?? null }, jobId)
  logger.info('supply listener: on-low-stock FBA run queued', { productId: p.productId, day, why })
  return 'enqueued'
}

/** The durable consumer (worker role). */
export async function startSupplyListener(broker: EventBroker): Promise<() => Promise<void>> {
  return subscribeEvents(broker, {
    group: SUPPLY_LISTENER_GROUP,
    types: ['supply.status_changed'],
    handler: async (envelope) => { await handleSupplyStatusChanged(envelope) },
  })
}

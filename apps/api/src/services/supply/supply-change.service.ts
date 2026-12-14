/**
 * FBA v3 FB-4 — `supply.status_changed` when a SKU's supply level (Out, Critical, Low, OK, Over) or the page of its next
 * step changes. The status is FB-3's (supply-status.service.ts readSupplyStatuses); this file only notices a change and
 * publishes it.
 *
 * Triggers (each a one-line `recheckSupply(ids, cause)` AFTER its commit; it never throws and never waits):
 *   movement          stock-movement.service.ts afterStockMovementCommit (every movement funnels through it)
 *   receive           inbound.service.ts receiveItems, after the lines booked
 *   fba_plan          fba-inbound/send.service.ts publishPlanChanged (see the note there: it is called inside the plan's
 *                     transaction, but the recheck runs ≥ RECHECK_DEBOUNCE_MS later, outside any transaction)
 *   amazon_inventory  amazon-inventory.service.ts, the end of a sweep's writes
 *   recompute         jobs/replenishment-recompute.job.ts, the nightly recompute: every SKU, awaited (recheckSupplyNow)
 *
 * Batching and debounce: FB-3's read computes Replenishment's suggestions for the WHOLE business, then filters to the
 * ids. One read per id would be N whole-business reads, so ids are collected per business (workspace) and read in ONE
 * call at most once per RECHECK_DEBOUNCE_MS (5 s) per process: the first id of a quiet business starts a 5 s timer;
 * every id that arrives meanwhile joins the batch. Batches of one business run one after another, never two at once.
 * A cause other than `movement` wins over `movement` for the same SKU in one batch (a receive or an Amazon sweep also
 * writes movements; the event names the more specific cause). Lost on a process exit: the nightly recompute is the
 * backstop (it rechecks every SKU).
 *
 * Change detection = the LAST `supply.status_changed` event of the product in the outbox (EventOutbox, read through its
 * `subject` index: subject = productId). Publish only when the level or the next page changed; numbers alone (cover
 * days, units, the words of the step) never publish. The read and the publish run in ONE short transaction of their
 * own under a per-business advisory lock, so two processes that notice the same change publish it once.
 *
 * No last event (a SKU never published, or its events were pruned — the outbox keeps published rows
 * EVENT_OUTBOX_RETENTION_DAYS, 7 by default): from = null, and it publishes ONLY when the level is at risk (Out,
 * Critical, Low). This is the silent first seed (P1 §4 "alert storm at switch-on"): the hundreds of OK / Over SKUs say
 * nothing when the event is switched on. Known gap, by design until a `SupplyStatusLast` table exists: a SKU whose last
 * event was pruned and that recovers to OK says nothing; an at-risk SKU that stays at risk longer than the retention is
 * published again (from = null) on its next trigger.
 *
 * Kill switch: NEXUS_DISABLE_SUPPLY_STATUS=1 (FB-3's switch) → nothing is read, collected or published.
 * Never an Amazon FBA quantity: nothing here writes stock.
 */
import { isAtRisk, isSupplyLevel, SUPPLY_PAGES, type SupplyLevel, type SupplyPage, type SupplyStatus } from '@nexus/shared/supply-status'
import type { EventPayload } from '@nexus/events'
import prisma from '../../db.js'
import { publishEvent } from '../../lib/events/publish.js'
import { outsideDatabaseTransaction } from '../../lib/database-context.js'
import { withWorkspace, workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'

export type SupplyChangeCause = EventPayload<'supply.status_changed'>['cause']
export type SupplyChangePayload = EventPayload<'supply.status_changed'>
export interface LastSupplyStatus { level: SupplyLevel; nextPage: SupplyPage | null }

/** Collect ids this long before ONE status read per business. */
export const RECHECK_DEBOUNCE_MS = 5_000
/** Statuses compared and published per transaction. */
const PUBLISH_CHUNK = 200
const NEXT_WORDS_MAX = 500

/**
 * FB-3's kill switch (supply-status.service.ts supplyStatusDisabled), read here directly: stock-movement.service.ts
 * imports this module, and the status service imports Replenishment, so a static import would close a cycle.
 */
const disabled = () => process.env.NEXUS_DISABLE_SUPPLY_STATUS === '1'

type Db = typeof prisma
/** The reads and writes this service uses; a test hands in fakes. */
export interface SupplyChangeDeps {
  /** FB-3's statuses for these ids (null = every judged SKU of the business). */
  readStatuses: (productIds: readonly string[] | null, now: Date) => Promise<SupplyStatus[]>
  /** Runs `work` in one short transaction of its own. */
  transaction: <T>(work: (db: Db) => Promise<T>) => Promise<T>
  /** Serialises the compare-and-publish of one business across processes (inside `transaction`). */
  lock: (db: Db, workspaceId: string) => Promise<void>
  /** The last published status per product id (absent = none in the outbox). */
  readLast: (db: Db, productIds: readonly string[]) => Promise<Map<string, LastSupplyStatus>>
  publish: (db: Db, payload: SupplyChangePayload) => Promise<void>
}

const DEFAULT_DEPS: SupplyChangeDeps = {
  readStatuses: async (productIds, now) => {
    const { readSupplyStatuses } = await import('./supply-status.service.js')
    return (await readSupplyStatuses({ productIds, now })).statuses
  },
  transaction: (work) => prisma.$transaction((tx) => work(tx as unknown as Db)),
  lock: async (db, workspaceId) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`supply.status_changed:${workspaceId}`}, 0))`
  },
  readLast: readLastSupplyStatuses,
  publish: async (db, payload) => { await publishEvent(db, 'supply.status_changed', payload) },
}
let deps: SupplyChangeDeps = DEFAULT_DEPS
/** Tests only: replace some deps (null puts the real ones back). */
export function setSupplyChangeDeps(partial: Partial<SupplyChangeDeps> | null): void {
  deps = partial ? { ...DEFAULT_DEPS, ...partial } : DEFAULT_DEPS
}

/**
 * The newest `supply.status_changed` payload per product, from the outbox (DISTINCT ON over the subject index; the
 * workspace filter is explicit as well as the row policy's). A payload that does not parse counts as none.
 */
export async function readLastSupplyStatuses(db: Db, productIds: readonly string[]): Promise<Map<string, LastSupplyStatus>> {
  const out = new Map<string, LastSupplyStatus>()
  if (productIds.length === 0) return out
  const rows = await db.$queryRaw<Array<{ subject: string; payload: unknown }>>`
    SELECT DISTINCT ON (subject) subject, payload
    FROM "EventOutbox"
    WHERE type = 'supply.status_changed' AND "workspaceId" = ${workspaceIdForQuery()} AND subject = ANY(${[...productIds]}::text[])
    ORDER BY subject, "occurredAt" DESC, "createdAt" DESC`
  for (const row of rows) {
    const to = (row.payload as { to?: { level?: unknown; nextPage?: unknown } } | null)?.to
    if (!to || !isSupplyLevel(to.level)) continue
    const page = (SUPPLY_PAGES as readonly unknown[]).includes(to.nextPage) ? (to.nextPage as SupplyPage) : null
    out.set(row.subject, { level: to.level, nextPage: page })
  }
  return out
}

/**
 * The event for one SKU, or null when nothing worth saying changed: same level and same next page → null; no last event
 * → only an at-risk level (Out, Critical, Low) publishes (silent first seed, see the header).
 */
export function supplyChangeFor(status: SupplyStatus, last: LastSupplyStatus | null | undefined, cause: SupplyChangeCause, at: Date): SupplyChangePayload | null {
  const to = { level: status.level, nextPage: status.next.page ?? null, nextWords: (status.next.words || '—').slice(0, NEXT_WORDS_MAX) }
  if (!last) {
    if (!isAtRisk(to.level)) return null
  } else if (last.level === to.level && last.nextPage === to.nextPage) {
    return null
  }
  return { productId: status.productId, sku: status.sku, from: last ? { level: last.level, nextPage: last.nextPage } : null, to, cause, at: at.toISOString() }
}

/**
 * Read the statuses now and publish the changes (awaited; for a job). `ids` null = every SKU of the business, all with
 * `cause`; a Map gives each id its own cause. Never throws: a failure is logged and 0 is returned.
 */
export async function recheckSupplyNow(ids: readonly string[] | ReadonlyMap<string, SupplyChangeCause> | null, cause: SupplyChangeCause = 'recompute'): Promise<number> {
  if (disabled()) return 0
  try {
    const causes = ids instanceof Map ? ids as ReadonlyMap<string, SupplyChangeCause> : null
    const list = ids === null ? null : causes ? [...causes.keys()] : [...new Set(ids as readonly string[])]
    if (list && list.length === 0) return 0
    const now = new Date()
    const statuses = await deps.readStatuses(list, now)
    const workspaceId = workspaceIdForQuery()
    let published = 0
    for (let i = 0; i < statuses.length; i += PUBLISH_CHUNK) {
      const chunk = statuses.slice(i, i + PUBLISH_CHUNK)
      published += await deps.transaction(async (db) => {
        await deps.lock(db, workspaceId)
        const last = await deps.readLast(db, chunk.map((s) => s.productId))
        let n = 0
        for (const s of chunk) {
          const payload = supplyChangeFor(s, last.get(s.productId), causes?.get(s.productId) ?? cause, now)
          if (!payload) continue
          await deps.publish(db, payload)
          n += 1
        }
        return n
      })
    }
    return published
  } catch (err) {
    logger.warn('supply.status_changed: recheck failed (the next trigger or the nightly recompute rechecks)', {
      ids: ids === null ? 'ALL' : ids instanceof Map ? ids.size : (ids as readonly string[]).length,
      err: err instanceof Error ? err.message : String(err),
    })
    return 0
  }
}

/* ── the debounced queue (hot paths) ──────────────────────────────────────────────────────────── */

interface Batch {
  ids: Map<string, SupplyChangeCause>
  timer: ReturnType<typeof setTimeout> | null
  /** The batches of this business run one after another. */
  chain: Promise<void>
}
const batches = new Map<string, Batch>()

function runBatch(workspaceId: string, batch: Batch): Promise<void> {
  if (batch.timer) { clearTimeout(batch.timer); batch.timer = null }
  const ids = batch.ids
  batch.ids = new Map()
  if (ids.size === 0) return batch.chain
  const system = { workspaceId, actorUserId: null, membershipId: null, roleKeys: [] as string[] }
  // The timer inherits the caller's async context: run as the business itself, never inside the caller's transaction.
  batch.chain = batch.chain
    .then(() => withWorkspace(system, () => outsideDatabaseTransaction(() => recheckSupplyNow(ids))))
    .then(() => undefined, () => undefined)
  return batch.chain
}

/**
 * Ask for a recheck of these SKUs after a committed change. Returns at once: the ids join the business's batch, read
 * and compared within RECHECK_DEBOUNCE_MS. Never throws (a hook must never break its caller).
 */
export function recheckSupply(productIds: Iterable<string | null | undefined>, cause: SupplyChangeCause): void {
  try {
    if (disabled()) return
    const ids = [...productIds].filter((id): id is string => typeof id === 'string' && id.length > 0)
    if (ids.length === 0) return
    const workspaceId = workspaceIdForQuery()
    let batch = batches.get(workspaceId)
    if (!batch) { batch = { ids: new Map(), timer: null, chain: Promise.resolve() }; batches.set(workspaceId, batch) }
    for (const id of ids) {
      const had = batch.ids.get(id)
      if (!had || had === 'movement') batch.ids.set(id, cause)
    }
    if (!batch.timer) {
      const b = batch
      b.timer = setTimeout(() => { b.timer = null; void runBatch(workspaceId, b) }, RECHECK_DEBOUNCE_MS)
      b.timer.unref?.()
    }
  } catch (err) {
    logger.warn('supply.status_changed: recheck not queued', { cause, err: err instanceof Error ? err.message : String(err) })
  }
}

/** Run every waiting batch now and wait for them (tests; a graceful stop may call it too). */
export async function flushSupplyRechecks(): Promise<void> {
  await Promise.all([...batches.entries()].map(([workspaceId, batch]) => runBatch(workspaceId, batch)))
}

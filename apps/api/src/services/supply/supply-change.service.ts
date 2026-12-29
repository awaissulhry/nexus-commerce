/**
 * FBA v3 FB-4 — `supply.status_changed` when a SKU's supply level (Out, Critical, Low, OK, Over) or the page of its next
 * step changes. The status is FB-3's (supply-status.service.ts readSupplyStatuses); this file only notices a change and
 * publishes it.
 *
 * Triggers (each a one-line `recheckSupply(ids, cause)` AFTER its commit; it never throws and never waits):
 *   movement          stock-movement.service.ts afterStockMovementCommit (every movement funnels through it)
 *   receive           inbound.service.ts receiveItems, after the lines booked
 *                     and every change of an inbound shipment (inbound-events.service.ts publishInboundEvent, the one place
 *                     all of them pass): made, sent, moved, cancelled, put in the bin or back. Before, the next step of
 *                     its SKUs stayed as it was until the night (recheckSupplyOfShipment)
 *   fba_plan          fba-inbound/send.service.ts publishPlanChanged (see the note there: it is called inside the plan's
 *                     transaction, but the recheck runs ≥ RECHECK_DEBOUNCE_MS later, outside any transaction)
 *   amazon_inventory  amazon-inventory.service.ts, the end of a sweep's writes
 *   recompute         jobs/replenishment-recompute.job.ts, the nightly recompute: every SKU, awaited (recheckSupplyNow)
 *
 * Batching and debounce: FB-3's read has a fixed cost beside the SKUs it is asked for (rules, events, the Amazon read), so
 * ids are collected per business (workspace) and read in ONE call at most once per RECHECK_DEBOUNCE_MS (5 s) per process: the first id of a quiet business starts a 5 s timer;
 * every id that arrives meanwhile joins the batch. Batches of one business run one after another, never two at once.
 * A cause other than `movement` wins over `movement` for the same SKU in one batch (a receive or an Amazon sweep also
 * writes movements; the event names the more specific cause). Lost on a process exit: the nightly recompute is the
 * backstop (it rechecks every SKU).
 *
 * Change detection = the product's row in `SupplyStatusLast` (FB-4b, ruling O10a): the level and next page last
 * published, or the silent first-seen state. Publish only when the level or the next page changed; numbers alone (cover
 * days, units, the words of the step) never publish. The read, the publish AND the row's upsert run in ONE short
 * transaction of their own under a per-business advisory lock, so two processes that notice the same change publish it
 * once, and an event is never published without its row (nor a row moved without its event).
 *
 * No row: the last `supply.status_changed` event in the outbox (EventOutbox, read through its `subject` index) stands in
 * ONCE — the SKUs published before the table existed; the row is written on that check. The outbox keeps events only
 * EVENT_OUTBOX_RETENTION_DAYS (7), which is why the table, not the outbox, is the source of truth.
 *
 * Neither (a SKU never seen): from = null, and it publishes ONLY when the level is at risk (Out, Critical, Low). This is
 * the silent first seed (P1 §4 "alert storm at switch-on"): the hundreds of OK / Over SKUs say nothing when the event is
 * switched on, but their row IS written (eventId null), so a later drop to Low is a real change with from = OK.
 *
 * AN AMAZON NUMBER THAT WAS NOT READ (`where.fbaNotRead`: the stock read gave the product no number to trust). The level
 * is then the own lane's alone, so it says nothing about the last one: it publishes ONLY when the own stock is at risk
 * and worse than the last level; else nothing is published and no row is written (no alert starts or closes).
 * The same for every SKU when the whole Amazon read fails for one check; the rows then keep their last levels, so the
 * next check compares with those.
 * Readable again: its first level is no drop, so a change publishes with from = null (the pages re-read, the alert
 * sender keeps silent: FIRST SEEN). "Again" = a stock read that named the product was still the newest good one after
 * the row was last written (`readUnreadUntil`, from the runs' own summaries). An unchanged row is written once more, so
 * that the product's next change counts as a change.
 *
 * Kill switch: NEXUS_DISABLE_SUPPLY_STATUS=1 (FB-3's switch) → nothing is read, collected or published.
 * Never an Amazon FBA quantity: nothing here writes stock.
 */
import { isAtRisk, isSupplyLevel, supplySeverity, SUPPLY_PAGES, type SupplyLevel, type SupplyPage, type SupplyStatus } from '@nexus/shared/supply-status'
import type { EventPayload } from '@nexus/events'
import { randomUUID } from 'node:crypto'
import prisma from '../../db.js'
import { publishEvent } from '../../lib/events/publish.js'
import { outsideDatabaseTransaction } from '../../lib/database-context.js'
import { withWorkspace, workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { notReadOf } from '../fba-read-summary.js'

export type SupplyChangeCause = EventPayload<'supply.status_changed'>['cause']
export type SupplyChangePayload = EventPayload<'supply.status_changed'>
export interface LastSupplyStatus {
  level: SupplyLevel
  nextPage: SupplyPage | null
  /** Where it was read: the `SupplyStatusLast` row, or the outbox fallback (no row yet). Absent = the row. */
  source?: 'row' | 'outbox'
  /** The event that published it: the row's, or the outbox fallback's (copied into the new row). */
  eventId?: string | null
  publishedAt?: Date | null
  /** When the row was last written; absent for the outbox fallback. */
  updatedAt?: Date
}
/** One `SupplyStatusLast` row to write (insert or update). */
export interface SupplyStatusLastWrite {
  productId: string
  level: SupplyLevel
  nextPage: SupplyPage | null
  /** null = a silent first-seen row. */
  eventId: string | null
  publishedAt: Date | null
}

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
  /** The products on the lines of these inbound shipments, by link or by SKU (the arrivals are counted by SKU, atp.service.ts). */
  productsOfShipments: (shipmentIds: readonly string[]) => Promise<string[]>
  /** Runs `work` in one short transaction of its own. */
  transaction: <T>(work: (db: Db) => Promise<T>) => Promise<T>
  /** Serialises the compare-and-publish of one business across processes (inside `transaction`). */
  lock: (db: Db, workspaceId: string) => Promise<void>
  /** The last state per product id: its SupplyStatusLast row, else its last outbox event (absent = neither). */
  readLast: (db: Db, productIds: readonly string[]) => Promise<Map<string, LastSupplyStatus>>
  /** Until when each product had no Amazon number to trust (ended spells only; absent = none on record). */
  readUnreadUntil: (db: Db) => Promise<Map<string, Date>>
  /** Publishes the event; returns its event id. */
  publish: (db: Db, payload: SupplyChangePayload) => Promise<string | null | void>
  /** Upserts the SupplyStatusLast rows (inside `transaction`, after the publishes). */
  saveLast: (db: Db, rows: readonly SupplyStatusLastWrite[]) => Promise<void>
}

const DEFAULT_DEPS: SupplyChangeDeps = {
  readStatuses: async (productIds, now) => {
    const { readSupplyStatuses } = await import('./supply-status.service.js')
    const { statuses, fbaFailed } = await readSupplyStatuses({ productIds, now })
    // The whole Amazon read failed: for every SKU the missing Amazon lane is "not read", never "no Amazon".
    return fbaFailed ? statuses.map((s) => ({ ...s, where: { ...s.where, fbaNotRead: s.where.fbaNotRead ?? 'Amazon FBA numbers could not be read' } })) : statuses
  },
  productsOfShipments: async (shipmentIds) => {
    if (shipmentIds.length === 0) return []
    const lines = await prisma.inboundShipmentItem.findMany({ where: { inboundShipmentId: { in: [...shipmentIds] } }, select: { productId: true, sku: true } })
    const found = await prisma.product.findMany({ where: { OR: [{ id: { in: lines.flatMap((l) => l.productId ?? []) } }, { sku: { in: lines.map((l) => l.sku) } }] }, select: { id: true } })
    return found.map((p) => p.id)
  },
  transaction: (work) => prisma.$transaction((tx) => work(tx as unknown as Db)),
  lock: async (db, workspaceId) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`supply.status_changed:${workspaceId}`}, 0))`
  },
  readLast: readLastSupplyStatuses,
  readUnreadUntil,
  publish: async (db, payload) => (await publishEvent(db, 'supply.status_changed', payload)).id,
  saveLast: saveSupplyStatusLast,
}
let deps: SupplyChangeDeps = DEFAULT_DEPS
/** Tests only: replace some deps (null puts the real ones back). */
export function setSupplyChangeDeps(partial: Partial<SupplyChangeDeps> | null): void {
  deps = partial ? { ...DEFAULT_DEPS, ...partial } : DEFAULT_DEPS
}

const pageOf = (value: unknown): SupplyPage | null => (SUPPLY_PAGES as readonly unknown[]).includes(value) ? (value as SupplyPage) : null

/**
 * The last state per product: its `SupplyStatusLast` row (ONE query for the batch); for the ids without a row, the newest
 * `supply.status_changed` payload in the outbox (DISTINCT ON over the subject index), marked `source: 'outbox'`. The
 * workspace filter is explicit as well as the row policy's. A row or payload whose level does not parse counts as none.
 */
export async function readLastSupplyStatuses(db: Db, productIds: readonly string[]): Promise<Map<string, LastSupplyStatus>> {
  const out = new Map<string, LastSupplyStatus>()
  if (productIds.length === 0) return out
  const workspaceId = workspaceIdForQuery()
  const rows = await db.$queryRaw<Array<{ productId: string; level: string; nextPage: string | null; eventId: string | null; publishedAt: Date | null; updatedAt: Date }>>`
    SELECT "productId", level, "nextPage", "eventId", "publishedAt", "updatedAt"
    FROM "SupplyStatusLast"
    WHERE "workspaceId" = ${workspaceId} AND "productId" = ANY(${[...productIds]}::text[])`
  for (const row of rows) {
    if (!isSupplyLevel(row.level)) continue
    out.set(row.productId, { level: row.level, nextPage: pageOf(row.nextPage), source: 'row', eventId: row.eventId, publishedAt: row.publishedAt, updatedAt: row.updatedAt })
  }
  const missing = productIds.filter((id) => !out.has(id))
  if (missing.length === 0) return out
  // Backfill: the SKUs published before the table existed (their row is written on this check).
  const events = await db.$queryRaw<Array<{ subject: string; payload: unknown; eventId: string; occurredAt: Date }>>`
    SELECT DISTINCT ON (subject) subject, payload, "eventId", "occurredAt"
    FROM "EventOutbox"
    WHERE type = 'supply.status_changed' AND "workspaceId" = ${workspaceId} AND subject = ANY(${missing}::text[])
    ORDER BY subject, "occurredAt" DESC, "createdAt" DESC`
  for (const event of events) {
    const to = (event.payload as { to?: { level?: unknown; nextPage?: unknown } } | null)?.to
    if (!to || !isSupplyLevel(to.level)) continue
    out.set(event.subject, { level: to.level, nextPage: pageOf(to.nextPage), source: 'outbox', eventId: event.eventId, publishedAt: event.occurredAt })
  }
  return out
}

/**
 * Until when a stock read that named the product stayed the newest good one: the end of the next good read. The runs'
 * own summaries are the record (kept 90 days). A read that fetched nothing, or had no FBA location, ends no spell; a
 * spell that has not ended is left out.
 */
export async function readUnreadUntil(db: Db): Promise<Map<string, Date>> {
  const spells = await db.$queryRaw<Array<{ named: string; until: Date }>>`
    SELECT named, max(until) AS until
    FROM (
      SELECT substring("outputSummary" from 'notRead=\\S+') AS named,
             lead(COALESCE("finishedAt", "startedAt")) OVER (ORDER BY "startedAt") AS until
      FROM "CronRun"
      WHERE "workspaceId" = ${workspaceIdForQuery()} AND "jobName" = 'amazon-inventory-sync' AND status = 'SUCCESS'
        AND "outputSummary" NOT LIKE '%fetched=0 %' AND "outputSummary" NOT LIKE '%config=missing%'
    ) runs
    WHERE named IS NOT NULL AND until IS NOT NULL
    GROUP BY named`
  const out = new Map<string, Date>()
  for (const { named, until } of spells) {
    for (const id of Object.keys(notReadOf(named))) if (until > (out.get(id) ?? new Date(0))) out.set(id, until)
  }
  return out
}

/**
 * Upsert the `SupplyStatusLast` rows of one transaction in ONE statement (unique workspaceId + productId). The business
 * is explicit as well as the column default's; the row policy checks it.
 */
export async function saveSupplyStatusLast(db: Db, rows: readonly SupplyStatusLastWrite[]): Promise<void> {
  if (rows.length === 0) return
  // Times travel as UTC ISO text: a timestamp(3) column (Prisma's UTC) drops the zone suffix on the cast.
  const at = new Date().toISOString()
  await db.$executeRaw`
    INSERT INTO "SupplyStatusLast" ("workspaceId", id, "productId", level, "nextPage", "publishedAt", "eventId", "updatedAt")
    SELECT ${workspaceIdForQuery()}, r.id, r."productId", r.level, r."nextPage", r."publishedAt"::timestamp(3), r."eventId", ${at}::timestamp(3)
    FROM unnest(${rows.map(() => randomUUID())}::text[], ${rows.map((r) => r.productId)}::text[], ${rows.map((r) => r.level)}::text[],
                ${rows.map((r) => r.nextPage)}::text[], ${rows.map((r) => r.publishedAt?.toISOString() ?? null)}::text[], ${rows.map((r) => r.eventId)}::text[])
      AS r(id, "productId", level, "nextPage", "publishedAt", "eventId")
    ON CONFLICT ("workspaceId", "productId") DO UPDATE SET
      level = EXCLUDED.level, "nextPage" = EXCLUDED."nextPage", "publishedAt" = EXCLUDED."publishedAt",
      "eventId" = EXCLUDED."eventId", "updatedAt" = EXCLUDED."updatedAt"`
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

/** With Amazon not known: is our OWN stock at risk, and worse than the last level? Only that is news. */
const ownDrop = (s: SupplyStatus, last: LastSupplyStatus | undefined): boolean =>
  isAtRisk(s.level) && (!last || supplySeverity(s.level) < supplySeverity(last.level))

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
        const unreadUntil = last.size > 0 ? await deps.readUnreadUntil(db) : new Map<string, Date>()
        const writes: SupplyStatusLastWrite[] = []
        let n = 0
        for (const s of chunk) {
          const had = last.get(s.productId)
          if (s.where.fbaNotRead && !ownDrop(s, had)) continue
          const until = unreadUntil.get(s.productId)
          const readableAgain = !s.where.fbaNotRead && !!had && !!until && until > (had.updatedAt ?? had.publishedAt ?? new Date(0))
          const change = supplyChangeFor(s, had, causes?.get(s.productId) ?? cause, now)
          const payload = change && readableAgain ? { ...change, from: null } : change
          if (payload) {
            const eventId = await deps.publish(db, payload)
            writes.push({ productId: s.productId, level: payload.to.level, nextPage: payload.to.nextPage, eventId: eventId || null, publishedAt: now })
            n += 1
          } else if (!had) {
            // First seen at OK / Over: silent, but remembered, so a later drop is a real change.
            writes.push({ productId: s.productId, level: s.level, nextPage: s.next.page ?? null, eventId: null, publishedAt: null })
          } else if (had.source === 'outbox' || readableAgain) {
            // Unchanged since an event from before the table (the row takes it over, once), or since it was readable.
            writes.push({ productId: s.productId, level: had.level, nextPage: had.nextPage, eventId: had.eventId ?? null, publishedAt: had.publishedAt ?? null })
          }
          // Else unchanged against its row: nothing is written.
        }
        await deps.saveLast(db, writes)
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
  /** Inbound shipments that changed: their SKUs are looked up when the batch runs. */
  shipments: Set<string>
  timer: ReturnType<typeof setTimeout> | null
  /** The batches of this business run one after another. */
  chain: Promise<void>
}
const batches = new Map<string, Batch>()

function runBatch(workspaceId: string, batch: Batch): Promise<void> {
  if (batch.timer) { clearTimeout(batch.timer); batch.timer = null }
  const { ids, shipments } = batch
  batch.ids = new Map()
  batch.shipments = new Set()
  if (ids.size === 0 && shipments.size === 0) return batch.chain
  const system = { workspaceId, actorUserId: null, membershipId: null, roleKeys: [] as string[] }
  // The timer inherits the caller's async context: run as the business itself, never inside the caller's transaction.
  batch.chain = batch.chain
    .then(() => withWorkspace(system, () => outsideDatabaseTransaction(async () => {
      const arriving = await deps.productsOfShipments([...shipments]).catch((err: unknown) => { logger.warn('supply.status_changed: the lines of a shipment could not be read', { err: err instanceof Error ? err.message : String(err) }); return [] })
      for (const id of arriving) if (!ids.has(id) || ids.get(id) === 'movement') ids.set(id, 'receive')
      return recheckSupplyNow(ids)
    })))
    .then(() => undefined, () => undefined)
  return batch.chain
}

/**
 * Ask for a recheck of these SKUs after a committed change. Returns at once: the ids join the business's batch, read
 * and compared within RECHECK_DEBOUNCE_MS. Never throws (a hook must never break its caller).
 */
export function recheckSupply(productIds: Iterable<string | null | undefined>, cause: SupplyChangeCause): void {
  queue([...productIds].filter((id): id is string => typeof id === 'string' && id.length > 0), [], cause)
}
/** The same for every SKU of an inbound shipment that changed. */
export function recheckSupplyOfShipment(shipmentId: string): void {
  queue([], [shipmentId], 'receive')
}

function queue(ids: readonly string[], shipmentIds: readonly string[], cause: SupplyChangeCause): void {
  try {
    if (disabled()) return
    if (ids.length === 0 && shipmentIds.length === 0) return
    const workspaceId = workspaceIdForQuery()
    let batch = batches.get(workspaceId)
    if (!batch) { batch = { ids: new Map(), shipments: new Set(), timer: null, chain: Promise.resolve() }; batches.set(workspaceId, batch) }
    for (const id of ids) {
      const had = batch.ids.get(id)
      if (!had || had === 'movement') batch.ids.set(id, cause)
    }
    for (const id of shipmentIds) batch.shipments.add(id)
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

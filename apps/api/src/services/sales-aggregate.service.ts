/**
 * F.1 — Sales aggregate service.
 *
 * Materializes OrderItem rows into the DailySalesAggregate fact table, one
 * row per (sku, channel, marketplace, day). Replenishment / forecasting
 * code reads from this table — never live OrderItem.groupBy — so reads
 * stay sub-50ms even at 3K SKUs × 5 marketplaces × 365 days.
 *
 * Two entrypoints:
 *   - refreshSalesAggregates({ from, to })  — re-aggregate a date window
 *   - recordOrderItem(orderItemId)           — incremental write for a
 *                                              single new OrderItem
 *
 * Both are idempotent (upsert on the unique (sku, channel, marketplace,
 * day) key). Re-running over the same window yields the same rows.
 *
 * Source-precedence rule:
 *   ORDER_ITEM rows are written by this service. SP-API report ingestion
 *   (F.3) writes with source = AMAZON_REPORT (or EBAY_REPORT, etc.). When
 *   a report-derived row exists, this service preserves it — it ONLY
 *   overwrites rows whose existing source is ORDER_ITEM or unset. The
 *   forecaster always reads the canonical row regardless of source.
 *
 * The parcel of a swap (Order.replacesReturnId) is no order and no sale, but its piece leaves the shelf: its new size needs
 * stock as after a sale. So `unitsSold` holds the piece (the forecast, the reorder pages and the days of stock read it, and
 * they take no return off either), `ordersCount` does not count it, and a page that says "sold" takes it off: `swapPieces`.
 * The old size of that swap is counted too, on the day it was bought; who asks what is NEEDED takes it off: `piecesNotWanted`.
 */

import type { PrismaClient } from '@nexus/database'
import { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { lineValueSql } from './orders/line-money.js'

interface RefreshArgs {
  /** Inclusive start date (UTC, day boundary). */
  from: Date
  /** Inclusive end date (UTC, day boundary). */
  to: Date
  /** When true, even rows already populated by SP-API reports are
   *  recomputed from OrderItem and overwritten. Default false — report
   *  data is canonical and shouldn't be clobbered by webhook-derived
   *  numbers. */
  overrideReportSources?: boolean
}

interface RefreshResult {
  daysProcessed: number
  rowsWritten: number
  rowsSkipped: number
  durationMs: number
}

/**
 * Re-aggregate OrderItem rows in a date window into DailySalesAggregate.
 *
 * The aggregate query groups by `(sku, channel, marketplace, day)` and
 * sums the pieces and what was paid. Marketplace coalesces to 'GLOBAL' for
 * legacy Order rows where the column is null.
 *
 * Postgres `INSERT ... ON CONFLICT DO UPDATE` ensures we don't trample
 * report-sourced rows: the WHERE filter on the UPDATE clause skips rows
 * whose existing `source` already names a higher-priority origin.
 */
export async function refreshSalesAggregates(
  args: RefreshArgs,
): Promise<RefreshResult> {
  const startTime = Date.now()
  // DA-RT.2 — TZ-aware day boundaries. See startOfRomeDay note below.
  const fromDay = startOfRomeDay(args.from)
  const toDay = startOfRomeDay(args.to)

  if (toDay < fromDay) {
    throw new Error(
      `refreshSalesAggregates: 'to' (${toDay.toISOString()}) must be >= 'from' (${fromDay.toISOString()})`,
    )
  }

  // Aggregate via raw SQL for the speed boost — Prisma's groupBy doesn't
  // support DATE_TRUNC and can't UPSERT in one round-trip. Single
  // INSERT...SELECT does the whole window in one statement.
  //
  // Source precedence: when a row already exists with source IN
  // ('AMAZON_REPORT','EBAY_REPORT','SHOPIFY_REPORT'), keep it. Only
  // overwrite ORDER_ITEM-sourced rows or fresh inserts. The
  // overrideReportSources flag lets manual recompute bypass this if
  // the report data is known stale.
  const overrideClause = args.overrideReportSources
    ? '' // unconditional update
    : `WHERE "DailySalesAggregate"."source" IN ('ORDER_ITEM')`

  // DA-RT.2 / DA-RT.14 / DA-RT.16 — three corrections vs the
  // original AR.1 SQL:
  //
  // 1. TZ-aware day bucketing (DA-RT.14). `DATE(timestamptz)` uses
  //    UTC, which shifts the calendar day by 1–2 hours every day for
  //    Europe/Rome (CET = UTC+1, CEST = UTC+2). Switch to
  //    `date_trunc('day', ... AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome')::date`
  //    so the aggregate's calendar matches the dashboard + Seller Central.
  //
  // 2. Order.totalPrice apportionment as PRIMARY (DA-RT.16). Per-item
  //    CTE establishes per-order quantity total, then for each item:
  //      - o.totalPrice > 0      → apportion totalPrice by qty share
  //                                (PRIMARY — includes shipping/tax
  //                                so DailySalesAggregate.grossRevenue
  //                                actually means *gross*)
  //      - else oi.price > 0     → use the value of the line (orders/line-money.ts)
  //                                (FALLBACK for the SHIPPED+€0 long
  //                                tail where SP-API withheld OrderTotal
  //                                but item prices are real)
  //      - else                  → 0 (no estimate at this layer;
  //                                runtime callers can layer the
  //                                ChannelListing estimate on top via
  //                                the central computeOrderRevenue
  //                                helper from DA-RT.1)
  //
  //    The tier order was swapped 2026-05-23 to align with compute.ts
  //    Tier 1 (Order.totalPrice). Pre-swap the aggregate diverged from
  //    Order.totalPrice by the shipping/tax delta on every order with
  //    extras — surfacing as small drifts that were technically "right
  //    on both sides" but confusing for operators.
  //
  // The CTE keeps the single-roundtrip INSERT...SELECT shape so the
  // wallclock cost stays minimal even at scale.
  const result = await prisma.$executeRawUnsafe(
    `
    WITH "items_with_share" AS (
      SELECT
        oi.sku,
        oi.quantity,
        oi.price,
        ${lineValueSql('o', 'oi').sql} AS line_value,
        o.id AS order_id,
        o."replacesReturnId" IS NOT NULL AS is_swap,
        o.channel::text AS channel,
        COALESCE(o.marketplace, 'GLOBAL') AS marketplace,
        o."totalPrice" AS order_total,
        SUM(oi.quantity) OVER (PARTITION BY o.id) AS order_qty_total,
        date_trunc(
          'day',
          COALESCE(o."purchaseDate", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome'
        )::date AS day
      FROM "OrderItem" oi
      JOIN "Order" o ON o.id = oi."orderId"
      WHERE date_trunc(
              'day',
              COALESCE(o."purchaseDate", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome'
            )::date >= $1::date
        AND date_trunc(
              'day',
              COALESCE(o."purchaseDate", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome'
            )::date <= $2::date
        AND o.status != 'CANCELLED'
    )
    INSERT INTO "DailySalesAggregate" (
      id, sku, channel, marketplace, day,
      "unitsSold", "grossRevenue", "ordersCount", source,
      "createdAt", "updatedAt"
    )
    SELECT
      gen_random_uuid()::text AS id,
      sku,
      channel,
      marketplace,
      day,
      SUM(quantity)::int AS "unitsSold",
      SUM(
        CASE
          WHEN order_total IS NOT NULL AND order_total > 0 AND order_qty_total > 0
            THEN order_total * (quantity::numeric / order_qty_total)
          WHEN price IS NOT NULL AND price > 0
            THEN line_value
          ELSE 0
        END
      )::numeric(14,2) AS "grossRevenue",
      (COUNT(DISTINCT order_id) FILTER (WHERE NOT is_swap))::int AS "ordersCount",
      'ORDER_ITEM' AS source,
      NOW() AS "createdAt",
      NOW() AS "updatedAt"
    FROM "items_with_share"
    GROUP BY sku, channel, marketplace, day
    ON CONFLICT ("workspaceId", sku, channel, marketplace, day) DO UPDATE SET
      "unitsSold"    = EXCLUDED."unitsSold",
      "grossRevenue" = EXCLUDED."grossRevenue",
      "ordersCount"  = EXCLUDED."ordersCount",
      source         = 'ORDER_ITEM',
      "updatedAt"    = NOW()
    ${overrideClause}
    `,
    fromDay,
    toDay,
  )

  // Days that had zero orders need explicit deletion of any prior
  // ORDER_ITEM aggregate so cancellations / order deletions zero out
  // correctly. We only touch rows our window owns and never report-
  // sourced rows. Bounded by date range so it's fast even at scale.
  //
  // DA-RT.2 — `DATE(...)` → `date_trunc('day', ... AT TZ 'Europe/Rome')
  // ::date` here too, otherwise the NOT EXISTS check uses UTC day
  // and stale aggregates from yesterday-UTC-but-today-Rome don't get
  // deleted when their underlying orders were cancelled.
  const deleted = await prisma.$executeRaw`
    DELETE FROM "DailySalesAggregate"
    WHERE source = 'ORDER_ITEM'
      AND day >= ${fromDay}::date
      AND day <= ${toDay}::date
      AND NOT EXISTS (
        SELECT 1
        FROM "OrderItem" oi
        JOIN "Order" o ON o.id = oi."orderId"
        WHERE oi.sku = "DailySalesAggregate".sku
          AND o.channel::text = "DailySalesAggregate".channel
          AND COALESCE(o.marketplace, 'GLOBAL') = "DailySalesAggregate".marketplace
          AND date_trunc(
                'day',
                COALESCE(o."purchaseDate", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome'
              )::date = "DailySalesAggregate".day
          AND o.status != 'CANCELLED'
      )
  `

  const daysProcessed =
    Math.floor((toDay.getTime() - fromDay.getTime()) / 86400000) + 1
  const durationMs = Date.now() - startTime

  logger.info('F.1 sales-aggregate refresh complete', {
    from: fromDay.toISOString(),
    to: toDay.toISOString(),
    rowsWritten: Number(result) || 0,
    rowsDeleted: Number(deleted) || 0,
    durationMs,
  })

  return {
    daysProcessed,
    rowsWritten: Number(result) || 0,
    rowsSkipped: Number(deleted) || 0,
    durationMs,
  }
}

export interface SwapPieces { sku: string; channel: string; marketplace: string; /** The row's own day, YYYY-MM-DD. */ day: string; pieces: number }
/**
 * The pieces in `unitsSold` that nobody bought: the new size of a swap, per row of the table. Only what the row holds already: a parcel
 * made after the row was written is not in it yet.
 */
export async function swapPieces(db: Pick<PrismaClient, '$queryRaw'>, skus: readonly string[], since: Date): Promise<SwapPieces[]> {
  if (!skus.length) return []
  return db.$queryRaw<SwapPieces[]>`
    SELECT d.sku, d.channel, d.marketplace, to_char(d.day, 'YYYY-MM-DD') AS day, SUM(i.quantity)::int AS pieces
      FROM "Order" o
      JOIN "OrderItem" i ON i."orderId" = o.id
      JOIN "DailySalesAggregate" d ON d.sku = i.sku AND d.channel = o.channel::text AND d.marketplace = COALESCE(o.marketplace, 'GLOBAL')
       AND d.day = date_trunc('day', COALESCE(o."purchaseDate", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome')::date
     WHERE o."replacesReturnId" IS NOT NULL AND o.status <> 'CANCELLED' AND d.source = 'ORDER_ITEM' AND o."createdAt" <= d."updatedAt"
       AND i.sku IN (${Prisma.join([...skus])}) AND d.day >= ${since}::date
     GROUP BY d.id, d.sku, d.channel, d.marketplace, d.day`
}

/**
 * The pieces in `unitsSold` of a size that nobody wanted, per row of the table: what a buyer needs is one piece, of the size they keep. Two
 * ways lead there, and in both the piece of the other size is counted too:
 *   a swap in a return     the old size comes back, and the new one went out as an order of its own (`unitsSold` of that day);
 *   another size sent      the order's line says the new size, so the sums made from orders are right by themselves; but a row that a report
 *                          of Amazon wrote keeps the size that was ordered.
 * Only for who asks "how much do we need?" (the forecast, the suggestions). What was sold stays what was sold: the saved sums and the pages
 * that show them do not change.
 */
export async function piecesNotWanted(db: Pick<PrismaClient, '$queryRaw'>, skus: readonly string[], since: Date): Promise<SwapPieces[]> {
  if (!skus.length) return []
  const list = [...new Set(skus)]
  return db.$queryRaw<SwapPieces[]>`
    WITH gone AS (
      SELECT COALESCE(i.sku, w."fromSku") AS sku, o.id AS "orderId", w.quantity AS pieces, FALSE AS reported
        FROM "ReturnSwap" w
        JOIN "Return" r ON r.id = w."returnId"
        JOIN "Order" o ON o.id = r."orderId"
        JOIN "Order" n ON n.id = w."newOrderId" AND n.status <> 'CANCELLED'
        LEFT JOIN "ReturnItem" ri ON ri.id = w."returnItemId"
        LEFT JOIN "OrderItem" i ON i.id = ri."orderItemId"
       WHERE w.state = 'SENT'
      UNION ALL
      SELECT i."orderedSku", i."orderId", i.quantity, TRUE FROM "OrderItem" i WHERE i."orderedSku" = ANY(${list}::text[]) AND i."orderedSku" <> i.sku
    )
    SELECT d.sku, d.channel, d.marketplace, to_char(d.day, 'YYYY-MM-DD') AS day, LEAST(SUM(g.pieces), d."unitsSold")::int AS pieces
      FROM gone g
      JOIN "Order" o ON o.id = g."orderId"
      JOIN "DailySalesAggregate" d ON d.sku = g.sku AND d.channel = o.channel::text AND d.marketplace = COALESCE(o.marketplace, 'GLOBAL')
       AND d.day = date_trunc('day', COALESCE(o."purchaseDate", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome')::date
     WHERE o.status <> 'CANCELLED' AND g.sku = ANY(${list}::text[]) AND d.day >= ${since}::date AND (NOT g.reported OR d.source <> 'ORDER_ITEM')
     GROUP BY d.id, d.sku, d.channel, d.marketplace, d.day, d."unitsSold"
    HAVING LEAST(SUM(g.pieces), d."unitsSold") > 0`
}

/**
 * Incremental aggregate update for a single OrderItem write. Recomputes
 * exactly the (sku, channel, marketplace, day) row that was affected.
 *
 * Call this from the order-creation paths (Amazon sync, eBay sync, manual
 * order creation, etc.) so today's data stays current without waiting for
 * the nightly cron. The full refresh is the safety net.
 */
export async function recordOrderItem(orderItemId: string): Promise<void> {
  const item = await prisma.orderItem.findUnique({
    where: { id: orderItemId },
    select: {
      sku: true,
      order: {
        select: {
          channel: true,
          marketplace: true,
          purchaseDate: true,
          createdAt: true,
          status: true,
        },
      },
    },
  })
  if (!item) return
  if (item.order.status === 'CANCELLED') return

  // DA-RT.2 — match the SQL's TZ-aware day bucketing. startOfDay
  // was setting UTCHours to 0 — the UTC calendar day. But the refresh
  // SQL groups by Europe/Rome calendar day. A late-evening Rome order
  // (e.g. 23:00 local = 21:00 UTC during CEST) sat at UTC-day N while
  // SQL bucketed it under Rome-day N+1; the scan window [N..N] missed
  // it. Now both sides use the local calendar day so the bounded
  // single-row update lands on the right partition.
  const day = startOfRomeDay(item.order.purchaseDate ?? item.order.createdAt)
  // Recompute just this row's aggregate from OrderItem so we never drift
  // from the source-of-truth. Bounded query — single (sku, channel,
  // marketplace, day) tuple — ~milliseconds.
  await refreshSalesAggregates({ from: day, to: day })
}

/**
 * UTC midnight of the calendar day in Europe/Rome that contains `d`.
 * Used to align JS-side day boundaries with the SQL's
 * `date_trunc('day', ... AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome')::date` bucket.
 *
 * Example: 2026-05-23T23:00:00Z (= 2026-05-24 01:00 in Rome under
 * CEST) → returns 2026-05-24T00:00:00Z.
 */
function startOfRomeDay(d: Date): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
  // Parse "YYYY-MM-DD" as UTC midnight so Postgres ::date coerces it
  // back to the same calendar date without further TZ math.
  return new Date(`${ymd}T00:00:00Z`)
}

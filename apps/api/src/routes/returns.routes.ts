// Returns routes. R0.2 extracted them out of the 8358-line
// fulfillment.routes.ts; R0.3 layers on bug fixes — idempotency on
// create (B7), pagination on list (B6), AuditLog on every state
// transition (B1/B2/B8), and a post-restock scrap path that emits a
// real WRITE_OFF stock movement (the only B1 case where stock was
// ever credited).

import { PaperRefused } from '../services/fiscal-paper.js'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import prisma from '../db.js'
import { generateReturnLabel, removeReturnLabel } from '../services/returns/return-label.service.js'
import { auditLogService } from '../services/audit-log.service.js'
import {
  authorizeRequestedReturn, bulkReceiveReturn, CONDITION_GRADES, createReturn, DISPOSITIONS, gradingClosed, inspectReturn, receiveReturn, rejectRequestedReturn, restockReturn, scrapReturn,
  updateReturnWarranty, type CreateReturnBody, type InspectBody, type WarrantyBody,
} from '../services/returns/return-actions.service.js'
import { labelIsTest } from '../services/returns/return-facts.js'
import {
  exportReturnsCsv, listReturns, readReturn, readReturnFull, readReturnPolicy, returnActivity, returnRefunds, returnsCommandCenter, type ReturnsQuery,
} from '../services/returns/return-read.service.js'
import { issueRefund, type RefundBody } from '../services/refunds/issue-refund.service.js'
import { confirmRefundPaid, type ConfirmPaidBody } from '../services/refunds/settle-refund.service.js'
import { sendReturnMail, type ReturnMailBody } from '../services/return-comms/send-return-mail.service.js'

// Who does it, for the audit log and the refund: the signed-in person of the session, never a header a client can
// write (24 December 2026: it was read from x-user-id, which no page sends, so no step had a name). An API key acts
// for nobody by name. Auditing is fail-open: a missing person never blocks a write.
function auditCtx(req: FastifyRequest): { userId: string | null; ip: string | null } {
  return { userId: req.authUser?.id ?? null, ip: req.ip ?? null }
}

const returnsRoutes: FastifyPluginAsync = async (fastify) => {
  // O.76: returns analytics. The returns surface had per-return
  // detail but no aggregate view — operators couldn't tell at a
  // glance which channel was generating the most returns or what
  // reasons dominated. Powers a KPI strip at the top of the
  // workspace; intentionally narrow set so it stays cheap on every
  // page load.
  fastify.get('/fulfillment/returns/analytics', async (_request, reply) => {
    try {
      const since = new Date(Date.now() - 30 * 86_400_000)
      const priorSince = new Date(Date.now() - 60 * 86_400_000)
      // R7.1 — additive: keep the original shape (workspace KPI
      // strip + audit/dashboard consumers depend on it) and append
      // returnRateByChannel / topReturnSkus / avgProcessingDays /
      // dailyTrend. The /fulfillment/returns/analytics page reads
      // the new fields; old consumers ignore them.
      const [last30, prior30, byChannelRows, byReasonRows, fbaCount, totalCount, ordersByChannel, topSkuRows, processingTimeAgg, dailyRows] = await Promise.all([
        prisma.return.count({ where: { createdAt: { gte: since } } }),
        prisma.return.count({
          where: { createdAt: { gte: priorSince, lt: since } },
        }),
        prisma.return.groupBy({
          by: ['channel'],
          _count: { _all: true },
          where: { createdAt: { gte: since } },
        }),
        prisma.return.groupBy({
          by: ['reason'],
          _count: { _all: true },
          where: { createdAt: { gte: since }, reason: { not: null } },
          orderBy: { _count: { reason: 'desc' } },
          take: 5,
        }),
        prisma.return.count({ where: { isFbaReturn: true } }),
        prisma.return.count(),
        // R7.1 — orders-per-channel for the rate-% denominator.
        prisma.order.groupBy({
          by: ['channel'],
          _count: { _all: true },
          where: { createdAt: { gte: since } },
        }),
        // R7.1 — top 10 SKUs by return count in the last 30d.
        prisma.returnItem.groupBy({
          by: ['sku'],
          _count: { _all: true },
          _sum: { quantity: true },
          where: { return: { createdAt: { gte: since } } },
          orderBy: { _count: { sku: 'desc' } },
          take: 10,
        }),
        // R7.1 — avg processing time (createdAt → refundedAt) in
        // ms, for refunded-only rows in the window. Used as a
        // basic SLA indicator on the page.
        prisma.$queryRaw<Array<{ avg_ms: number | null; n: bigint }>>`
          SELECT
            AVG(EXTRACT(EPOCH FROM ("refundedAt" - "createdAt"))) * 1000 AS avg_ms,
            COUNT(*)::bigint AS n
          FROM "Return"
          WHERE "refundedAt" IS NOT NULL
            AND "createdAt" >= ${since}
        `,
        // R7.1 — daily counts for the trend chart (last 30 days).
        // groupBy on day-truncated createdAt requires raw SQL because
        // Prisma's groupBy doesn't have a date_trunc helper.
        // DA-RT.4 — TZ-aware bucketing. Without AT TZ 'Europe/Rome' the
        // group key is UTC, which buckets late-evening returns into the
        // next day for CET/CEST. Matches all other Order/Return surfaces.
        prisma.$queryRaw<Array<{ day: Date; count: bigint }>>`
          SELECT date_trunc('day', "createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome') AS day, COUNT(*)::bigint AS count
          FROM "Return"
          WHERE "createdAt" >= ${since}
          GROUP BY day
          ORDER BY day ASC
        `,
      ])
      // % change vs prior window. null when prior window is 0 to
      // avoid divide-by-zero "+Infinity%" in the UI.
      const trendPct = prior30 > 0 ? ((last30 - prior30) / prior30) * 100 : null

      // R7.1 — fold orders count into the per-channel return rows.
      // Order.channel is an enum but the values are strings ('AMAZON'
      // / 'EBAY' / etc.) — coerce both sides to a string Map key.
      const ordersByCh = new Map<string, number>(
        ordersByChannel.map((r) => [String(r.channel), r._count._all]),
      )
      const returnRateByChannel = byChannelRows.map((r) => {
        const orders = ordersByCh.get(String(r.channel)) ?? 0
        const ratePct = orders > 0 ? (r._count._all / orders) * 100 : null
        return { channel: r.channel, returns: r._count._all, orders, ratePct }
      }).sort((a, b) => (b.ratePct ?? 0) - (a.ratePct ?? 0))

      const avgMs = processingTimeAgg[0]?.avg_ms ?? null
      const avgProcessingDays = avgMs != null ? Number(avgMs) / 86_400_000 : null

      // R7.1 — fill in zero-count days so the chart has a continuous
      // x-axis. Otherwise sparse-day periods misrepresent the trend.
      // DA-RT.4 — both sides use the local-tz calendar date as key.
      // Mirrors GA-RT.1's fix for the Global Snapshot sparkline:
      // dt.toISOString().slice(0,10) returns the UTC date of the
      // local-midnight instant — which is the PREVIOUS calendar day
      // for any zone ahead of UTC. Intl.DateTimeFormat gives the
      // local-tz date so JS keys align with the SQL date_trunc-AT-TZ
      // bucketed r.day.
      const isoLocalDay = (d: Date): string =>
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/Rome',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(d)
      const trendByDay = new Map<string, number>()
      for (const r of dailyRows) {
        trendByDay.set(isoLocalDay(r.day), Number(r.count))
      }
      const dailyTrend: Array<{ date: string; count: number }> = []
      for (let d = 29; d >= 0; d--) {
        const dt = new Date(Date.now() - d * 86_400_000)
        const key = isoLocalDay(dt)
        dailyTrend.push({ date: key, count: trendByDay.get(key) ?? 0 })
      }

      return {
        windowDays: 30,
        last30,
        prior30,
        trendPct,
        byChannel: byChannelRows
          .map((r) => ({ channel: r.channel, count: r._count._all }))
          .sort((a, b) => b.count - a.count),
        topReasons: byReasonRows.map((r) => ({
          reason: r.reason ?? 'Unspecified',
          count: r._count._all,
        })),
        fbaCount,
        warehouseCount: totalCount - fbaCount,
        totalCount,
        // R7.1 — new fields. Workspace KPI strip ignores; analytics
        // page consumes.
        returnRateByChannel,
        topReturnSkus: topSkuRows.map((r) => ({
          sku: r.sku,
          returnCount: r._count._all,
          unitsReturned: r._sum.quantity ?? 0,
        })),
        avgProcessingDays,
        avgProcessingSampleSize: Number(processingTimeAgg[0]?.n ?? 0),
        dailyTrend,
      }
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // RX.5 — returns intelligence: customer-level serial-returner risk
  // (who, not what — complements the SKU-level risk-scores) plus the
  // refund leakage / retention ratio and a cost-of-returns estimate.
  // Read-only; window configurable.
  fastify.get('/fulfillment/returns/intelligence', async (request, reply) => {
    try {
      const q = request.query as { windowDays?: string }
      const windowDays = q.windowDays ? Number(q.windowDays) : 90
      const { computeReturnsIntelligence } = await import(
        '../services/returns-intelligence.service.js'
      )
      return reply.send(await computeReturnsIntelligence({ windowDays }))
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // RX.6a — defect → recall signals (migration-free). Clusters defect
  // returns (DAMAGED/UNUSABLE grade or SCRAP/QUARANTINE disposition) by
  // product and lists the product's active lots as recall candidates,
  // for hand-off to the L-series recall workflow.
  fastify.get('/fulfillment/returns/defect-recall', async (request, reply) => {
    try {
      const q = request.query as { windowDays?: string }
      const windowDays = q.windowDays ? Number(q.windowDays) : 90
      const { computeDefectRecallSignals } = await import(
        '../services/returns-defect-recall.service.js'
      )
      return reply.send(await computeDefectRecallSignals({ windowDays }))
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // The list, its numbers and the export share one set of filters (services/returns/return-read.service.ts):
  //   status · channel · fbaOnly · refundStatus · goods · money · queue (QUEUE_NAMES; decides over status)
  //   q        — RMA, reason, notes, the buyer's words, tracking, channel return number, order number, buyer, SKU
  //   sortBy / sortDir / page / pageSize
  fastify.get('/fulfillment/returns', async (request, reply) => {
    try {
      return await listReturns(request.query as ReturnsQuery)
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.get('/fulfillment/returns/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const ret = await readReturn(id)
    return ret ?? reply.code(404).send({ error: 'Return not found' })
  })

  // RX.0 — everything the return's window shows, in one round-trip.
  fastify.get('/fulfillment/returns/:id/full', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const full = await readReturnFull(id)
      return full ? reply.send(full) : reply.code(404).send({ error: 'Return not found' })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // RX.1 — the numbers above the list, each by the filter of the queue it opens; `channel` and `q` narrow both.
  fastify.get('/fulfillment/returns/command-center', async (request, reply) => {
    try {
      return reply.send(await returnsCommandCenter(request.query as ReturnsQuery))
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // B7 — Idempotency. Operators on flaky mobile networks were double-
  // tapping "Create" on the new-return modal and getting two RMAs
  // for the same physical return. Pattern: client sends an
  // Idempotency-Key header (UUID); we look up Return.idempotencyKey
  // first; if found, return the existing row (HTTP 200) and skip the
  // create. Otherwise create with the key persisted, so a subsequent
  // retry with the same key short-circuits.
  fastify.post('/fulfillment/returns', async (request, reply) => {
    const idemKey = (request.headers['idempotency-key'] as string | undefined)?.trim() || null
    const answer = await createReturn(request.body as CreateReturnBody, idemKey, auditCtx(request), fastify.log)
    return reply.headers(answer.headers).code(answer.status).send(answer.body)
  })

  // B2 — Receive emits no StockMovement (the units aren't in our
  // inventory yet — they're customer property until inspection +
  // restock decides their fate). The fix is audit visibility: log
  // the state transition + receivedAt timestamp so operators can
  // answer "when did this come back?". Stock semantics unchanged.
  //
  // F1.3 — also records a per-item RETURN_RECEIVED StockMovement
  // (change=0, audit-only) so the canonical movement ledger captures
  // "items landed at warehouse" before inspection. Without this the
  // audit jumps from AUTHORIZED to RESTOCKED and operators can't
  // answer "when did the unit physically arrive?" from the movement
  // log alone.
  fastify.post('/fulfillment/returns/:id/receive', async (request, reply) => {
    const { id } = request.params as { id: string }
    const answer = await receiveReturn(id, (request.body ?? {}) as { warehouseId?: string }, auditCtx(request), request.log)
    return reply.code(answer.status).send(answer.body)
  })

  // R3.2 — accepts per-item disposition + scrapReason. Auto-derives
  // disposition from grade when operator omits it (NEW/LIKE_NEW/GOOD
  // → SELLABLE; DAMAGED/UNUSABLE → SCRAP). Restock route uses
  // disposition to route per-item to the matching warehouse kind.
  fastify.post('/fulfillment/returns/:id/inspect', async (request, reply) => {
    const { id } = request.params as { id: string }
    const answer = await inspectReturn(id, request.body as InspectBody, auditCtx(request))
    return reply.code(answer.status).send(answer.body)
  })

  fastify.post('/fulfillment/returns/:id/restock', async (request, reply) => {
    const { id } = request.params as { id: string }
    const answer = await restockReturn(id, (request.body ?? {}) as { warehouseId?: string }, auditCtx(request), fastify.log)
    return reply.code(answer.status).send(answer.body)
  })

  /**
   * H.14 — refund publish: the refund goes to the return's channel. The answer says what became of the money:
   *   channelOutcome OK                                   paid; the return is REFUNDED
   *   channelOutcome OK_MANUAL_REQUIRED, NOT_IMPLEMENTED  nothing paid: `money` is to_be_paid, `moneyPage` says where
   *   channelOutcome UNKNOWN (502)                        no clear answer: `money` is unknown, never sent again unseen
   *   channelOutcome FAILED (502)                         a clear no; nothing moved
   * `beforeGoods` is true when the goods were not here yet. A rejected return is refused.
   *
   * Body:
   *   refundCents      — number, the amount in cents to refund.
   *   skipChannelPush  — true records a refund that was made at the channel already ("Mark only"); on a refund that
   *                      waits to be paid it means "I have paid it".
   *   reason           — optional text the channel shows the buyer.
   */
  // R5.1 — refund engine cutover.
  //
  // Every /refund call (skip-channel + channel-push + failed)
  // creates a Refund row and a RefundAttempt row. Refund table
  // becomes the source of truth; Return.refund* columns are kept
  // as a write-through cache for fast list rendering. Multi-refund
  // history (partials, retries that finally posted, store-credit
  // alongside cash) all sit on the same Return as separate Refund
  // rows.
  //
  // Body shape:
  //   refundCents      number — amount to refund. Required (or stage
  //                     on Return.refundCents first).
  //   kind             'CASH' | 'STORE_CREDIT' | 'EXCHANGE'.
  //                     Defaults to CASH.
  //   skipChannelPush  true when the operator already refunded in
  //                     the channel back office and just wants
  //                     Nexus to reflect.
  //   reason           channel-reason text override (for eBay's
  //                     `comment` field, etc.).
  fastify.post('/fulfillment/returns/:id/refund', async (request, reply) => {
    const { id } = request.params as { id: string }
    const who = auditCtx(request)
    const answer = await issueRefund(id, (request.body ?? {}) as RefundBody, who.userId, who, request.log)
    return reply.code(answer.status).send(answer.body)
  })

  // "I have paid it": closes a refund that waits to be paid on the channel's own page, or one without a clear answer.
  // Body: { paidAt?, amountCents?, reference? }.
  fastify.post('/fulfillment/returns/:id/refund/confirm-paid', async (request, reply) => {
    const { id } = request.params as { id: string }
    const answer = await confirmRefundPaid(id, (request.body ?? {}) as ConfirmPaidBody, auditCtx(request), request.log)
    return reply.code(answer.status).send(answer.body)
  })

  // A look at the channel for a refund without a clear answer. Never sends anything.
  fastify.post('/fulfillment/returns/:id/refund/check', async (request, reply) => {
    const { id } = request.params as { id: string }
    const { checkRefund } = await import('../services/refunds/retry.service.js')
    const answer = await checkRefund(id, auditCtx(request), request.log)
    return reply.code(answer.status).send(answer.body)
  })

  // Return label workflow — operator-driven for v0. The carrier
  // generates the actual label (Sendcloud dashboard, DHL portal,
  // etc.); operator pastes URL + tracking back here so the label
  // is auditable + customer-shareable + the "did we email it?"
  // status is tracked. Native Sendcloud return-label API
  // integration is the v1 follow-up — same data shape.
  //
  // POST /fulfillment/returns/:id/label
  //   Body: { url, carrier, trackingNumber }
  //   Stamps returnLabelGeneratedAt; does NOT mark emailed.
  //
  // POST /fulfillment/returns/:id/label/mark-emailed
  //   Records returnLabelEmailedAt without sending — assumes the
  //   operator emailed via their own channel (operator's own mail
  //   client). Real send-label-to-customer email is also v1.
  fastify.post<{
    Params: { id: string }
    Body: {
      url?: string
      carrier?: string
      trackingNumber?: string
    }
  }>('/fulfillment/returns/:id/label', async (request, reply) => {
    try {
      const { id } = request.params
      const body = request.body ?? {}
      if (!body.url?.trim()) {
        return reply.code(400).send({ error: 'url required' })
      }
      const updated = await prisma.return.update({
        where: { id },
        data: {
          returnLabelUrl: body.url.trim(),
          returnLabelCarrier: body.carrier?.trim() ?? null,
          returnTrackingNumber: body.trackingNumber?.trim() ?? null,
          returnLabelGeneratedAt: new Date(),
          returnLabelIsTest: false,
        },
      })
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'Return',
        entityId: id,
        action: 'attach-label',
        after: {
          carrier: updated.returnLabelCarrier,
          tracking: updated.returnTrackingNumber,
          source: 'operator-paste',
        },
      })
      return reply.send({ success: true, return: updated })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('Record to update not found')) {
        return reply.code(404).send({ error: 'Return not found' })
      }
      fastify.log.error({ err }, '[returns/:id/label] failed')
      return reply.code(500).send({ error: msg })
    }
  })

  fastify.post<{ Params: { id: string } }>(
    '/fulfillment/returns/:id/label/mark-emailed',
    async (request, reply) => {
      try {
        const { id } = request.params
        const now = await prisma.return.findUnique({ where: { id }, select: { returnLabelUrl: true, returnLabelIsTest: true, returnTrackingNumber: true } })
        if (now && !now.returnLabelUrl) return reply.code(409).send({ error: 'This return has no label.', code: 'NO_LABEL' })
        if (now && labelIsTest(now)) return reply.code(409).send({ error: 'This is a test label: no carrier takes it. Do not send it to a buyer.', code: 'TEST_LABEL' })
        const updated = await prisma.return.update({
          where: { id },
          data: { returnLabelEmailedAt: new Date() },
        })
        void auditLogService.write({
          ...auditCtx(request),
          entityType: 'Return',
          entityId: id,
          action: 'mark-label-emailed',
          after: { returnLabelEmailedAt: updated.returnLabelEmailedAt },
        })
        return reply.send({ success: true, return: updated })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('Record to update not found')) {
          return reply.code(404).send({ error: 'Return not found' })
        }
        return reply.code(500).send({ error: msg })
      }
    },
  )

  fastify.delete<{ Params: { id: string } }>(
    '/fulfillment/returns/:id/label',
    async (request, reply) => {
      try {
        const answer = await removeReturnLabel(request.params.id, { onlyHere: (request.query as { onlyHere?: string }).onlyHere === '1' }, auditCtx(request))
        return reply.code(answer.status).send(answer.body)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('Record to update not found')) {
          return reply.code(404).send({ error: 'Return not found' })
        }
        return reply.code(500).send({ error: msg })
      }
    },
  )

  // O.75: native Sendcloud return-label generation. Replaces the
  // operator-pastes-from-Sendcloud-dashboard flow with a one-click
  // call. dryRun-default via NEXUS_ENABLE_SENDCLOUD_REAL — when
  // false the parcel client returns a structurally-identical mock
  // (createParcel handles the branching), so this endpoint runs
  // end-to-end in CI without touching Sendcloud. Real mode requires
  // sandbox/production creds via /carriers/SENDCLOUD/connect.
  //
  // Sendcloud return semantics: the parcel "to" address is the
  // *customer* (whose box we want shipped back); is_return=true
  // tells Sendcloud to swap that with the integration's default
  // sender_address on the printed label so the customer sees a
  // pre-paid label going to our warehouse.
  fastify.post('/fulfillment/returns/:id/generate-label', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const answer = await generateReturnLabel(id, fastify.log, auditCtx(request))
      return reply.code(answer.status).send(answer.body)
    } catch (err: any) {
      fastify.log.error({ err }, '[returns/:id/generate-label] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // B1 — Scrap stock semantics. The pre-R0.3 code only flipped the
  // status; if items had previously been restocked (operator put
  // them back in inventory then later realized they were defective)
  // those units stayed on the StockLevel and overstated stock. The
  // common path is REQUESTED → INSPECTING → SCRAPPED with no restock
  // step — items never enter our inventory, so no movement is
  // needed (the rare case is what gets fixed here).
  //
  // Post-restock-scrap path (rare): when status was already
  // RESTOCKED when scrap fires, we emit one WRITE_OFF stock movement
  // per item with a negative delta to remove the units from stock.
  // applyStockMovement rejects change=0 so we only emit for the
  // grades that were restockable (NEW/LIKE_NEW/GOOD); damaged grades
  // were never restocked and don't need a write-off here.
  fastify.post('/fulfillment/returns/:id/scrap', async (request, reply) => {
    const { id } = request.params as { id: string }
    const answer = await scrapReturn(id, auditCtx(request), fastify.log)
    return reply.code(answer.status).send(answer.body)
  })

  // ─── R6.3 — Italian customer comms ──────────────────────────────
  //
  // Two surfaces:
  //   1. GET /returns/:id/modulo-recesso.pdf
  //      Streams an A4 Italian withdrawal form (D.Lgs. 21/2014 +
  //      Direttiva 2011/83/UE) with the order's details pre-filled.
  //      Bilingual IT/EN copy. The drawer renders a "Download
  //      Modulo" button for direct-channel returns (Shopify);
  //      Amazon/eBay don't need it because those marketplaces
  //      enforce withdrawal rights independently.
  //
  //   2. POST /returns/:id/send-email
  //      Body: { kind, locale?: 'it' | 'en', reason? } → services/return-comms/send-return-mail.service.ts.
  //      `sent` says whether the mail went out. dryRun (not sent) until NEXUS_ENABLE_OUTBOUND_EMAILS=true +
  //      RESEND_API_KEY are set in production.

  fastify.get('/fulfillment/returns/:id/modulo-recesso.pdf', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const ret = await prisma.return.findUnique({
        where: { id },
        include: {
          items: true,
          order: {
            select: {
              channelOrderId: true,
              customerName: true,
              customerEmail: true,
              shippingAddress: true,
              purchaseDate: true,
              deliveredAt: true,
            },
          },
        },
      })
      if (!ret) return reply.code(404).send({ error: 'Return not found' })

      const { buildModuloRecessoPdf } = await import(
        '../services/return-comms/modulo-recesso.service.js'
      )
      const pdf = await buildModuloRecessoPdf({
        rmaNumber: ret.rmaNumber,
        channelOrderId: ret.order?.channelOrderId ?? null,
        customerName: ret.order?.customerName ?? null,
        customerEmail: ret.order?.customerEmail ?? null,
        shippingAddress: (ret.order?.shippingAddress ?? null) as Record<string, unknown> | null,
        items: ret.items.map((it) => ({
          sku: it.sku,
          quantity: it.quantity,
          productName: null,
        })),
        orderDate: ret.order?.purchaseDate ?? null,
        deliveredAt: ret.order?.deliveredAt ?? null,
      })
      const filename = `modulo-recesso-${ret.rmaNumber ?? id.slice(-6)}.pdf`
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(pdf)
    } catch (error: any) {
      fastify.log.error({ err: error }, '[returns/:id/modulo-recesso] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post('/fulfillment/returns/:id/send-email', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const answer = await sendReturnMail(id, (request.body ?? {}) as ReturnMailBody, auditCtx(request))
      return reply.code(answer.status).send(answer.body)
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // R7.2 — predictive risk: per-SKU return-rate scoring with
  // within-productType z-scores. Surfaces SKUs > category mean +
  // 2σ as candidates for PIM content review (wrong size chart,
  // bad photos, defective batch). The analytics page renders the
  // flagged subset; PIM can consume the same endpoint for inline
  // badges (follow-up).
  fastify.get('/fulfillment/returns/risk-scores', async (request, reply) => {
    try {
      const q = request.query as { windowDays?: string }
      const windowDays = q.windowDays ? Math.max(7, Math.min(365, Number(q.windowDays))) : 90
      const { computeReturnRiskScores } = await import(
        '../services/return-policies/risk-scores.service.js'
      )
      const result = await computeReturnRiskScores({ windowDays })
      return reply.send(result)
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // R6.2 — refund-deadline summary. Returns approaching/overdue
  // counts + 5-row preview lists so the workspace KPI strip can
  // render an "Italian compliance: X overdue" tile without a
  // second fetch.
  fastify.get('/fulfillment/returns/refund-deadline-summary', async (_request, reply) => {
    try {
      const { summarizeRefundDeadlines } = await import(
        '../services/return-policies/deadline-tracker.service.js'
      )
      const summary = await summarizeRefundDeadlines()
      return reply.send(summary)
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // R5.3 — a person's next try of a refund. `force` (default) skips only the waiting time between tries: a refund
  // without a clear answer is looked up at the channel first, and the cap and the locks are those of a first try.
  // FAILED and UNKNOWN answer 502, REFUSED (nothing was sent, `code` says why) 409, the rest 200.
  fastify.post('/fulfillment/returns/:id/refund/retry', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = (request.body ?? {}) as { force?: boolean }
      const { retryRefund } = await import('../services/refunds/retry.service.js')
      const who = auditCtx(request)
      const result = await retryRefund(id, { force: body.force !== false, actor: who.userId, who, log: request.log })
      if (result.outcome === 'FAILED' || result.outcome === 'UNKNOWN') return reply.code(502).send(result)
      return reply.code(result.outcome === 'REFUSED' ? 409 : 200).send(result)
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // R5.3 — retry status (used by the drawer to render "next retry
  // in 23m" badges + "give up" UI when max attempts reached).
  fastify.get('/fulfillment/returns/:id/refund/retry-status', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const { isRetryReady } = await import('../services/refunds/retry.service.js')
      const decision = await isRetryReady(id)
      return reply.send(decision)
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // R5.2 — refund-adapter status diagnostic.
  //
  // Tells operators which channels' refund button actually posts to
  // the channel vs returns a mock vs forces them to finish in the
  // back office. Surfaced in a settings/diagnostics tab so a
  // mocked-Shopify-refund situation is one click away from the
  // truth, not buried in source. Cheap pure read — no DB hit.
  fastify.get('/fulfillment/returns/refund-channel-status', async (_request, reply) => {
    try {
      const { getRefundChannelAdapterStatus } = await import(
        '../services/refunds/refund-publisher.service.js'
      )
      const items = getRefundChannelAdapterStatus()
      // Group by mode for the UI's "what's real / what's mocked"
      // summary card. Keep the raw list too.
      const byMode = items.reduce<Record<string, number>>((acc, it) => {
        acc[it.mode] = (acc[it.mode] ?? 0) + 1
        return acc
      }, {})
      return reply.send({ items, byMode })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─── R6.1 — Return policies CRUD + window resolution ─────────────
  //
  // ReturnPolicy rows drive: 14-day window enforcement (Italian
  // consumer law), refund-deadline tracking (R6.2), restocking-fee
  // math, and auto-approval rules. Seeded by R0.1 with EU defaults
  // for AMAZON / EBAY / SHOPIFY; operators add per-marketplace or
  // per-productType overrides through these endpoints.

  fastify.get('/fulfillment/return-policies', async (_request, reply) => {
    try {
      const items = await prisma.returnPolicy.findMany({
        orderBy: [{ channel: 'asc' }, { marketplace: 'asc' }, { productType: 'asc' }],
      })
      return { items }
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post('/fulfillment/return-policies', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as {
        channel?: string
        marketplace?: string | null
        productType?: string | null
        windowDays?: number
        refundDeadlineDays?: number
        buyerPaysReturn?: boolean
        restockingFeePct?: number | null
        autoApprove?: boolean
        highValueThresholdCents?: number | null
        notes?: string | null
      }
      if (!body.channel) return reply.code(400).send({ error: 'channel required' })
      // The unique key does not hold for "all markets" or "all products" (NULL is never equal to NULL): two such rows, and nobody
      // could say which one counts.
      if (await prisma.returnPolicy.count({ where: { channel: body.channel.toUpperCase(), marketplace: body.marketplace ?? null, productType: body.productType ?? null } })) {
        return reply.code(409).send({ error: 'There is a rule for this channel, market and product type already. Change that one.', code: 'POLICY_EXISTS' })
      }
      const created = await prisma.returnPolicy.create({
        data: {
          channel: body.channel.toUpperCase(),
          marketplace: body.marketplace ?? null,
          productType: body.productType ?? null,
          windowDays: typeof body.windowDays === 'number' ? body.windowDays : 14,
          refundDeadlineDays: typeof body.refundDeadlineDays === 'number' ? body.refundDeadlineDays : 14,
          buyerPaysReturn: !!body.buyerPaysReturn,
          restockingFeePct: body.restockingFeePct ?? null,
          autoApprove: !!body.autoApprove,
          highValueThresholdCents: body.highValueThresholdCents ?? null,
          notes: body.notes ?? null,
        },
      })
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'ReturnPolicy',
        entityId: created.id,
        action: 'create',
        after: created as any,
      })
      return reply.send(created)
    } catch (error: any) {
      // P2002 = unique-constraint violation on (channel, marketplace, productType)
      if (error?.code === 'P2002') {
        return reply.code(409).send({
          error: 'A policy already exists for that (channel, marketplace, productType) tuple — edit it instead of creating a new one',
        })
      }
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.patch('/fulfillment/return-policies/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = (request.body ?? {}) as Record<string, unknown>
      const allowed = [
        'windowDays', 'refundDeadlineDays', 'buyerPaysReturn',
        'restockingFeePct', 'autoApprove', 'highValueThresholdCents',
        'isActive', 'notes',
      ] as const
      const data: Record<string, unknown> = {}
      for (const k of allowed) if (k in body) data[k] = body[k]
      const updated = await prisma.returnPolicy.update({
        where: { id },
        data,
      })
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'ReturnPolicy',
        entityId: id,
        action: 'update',
        after: { changedKeys: Object.keys(data) },
      })
      return reply.send(updated)
    } catch (error: any) {
      const msg = error instanceof Error ? error.message : String(error)
      if (msg.includes('Record to update not found')) {
        return reply.code(404).send({ error: 'Policy not found' })
      }
      return reply.code(500).send({ error: msg })
    }
  })

  fastify.delete('/fulfillment/return-policies/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      // Don't let operators delete the seeded baseline policies —
      // those are the "EU default" anchor; deleting them would
      // make the resolver fall back to the hard-coded baseline,
      // which is not what an operator typing "delete" wants.
      const row = await prisma.returnPolicy.findUnique({
        where: { id },
        select: { id: true, marketplace: true, productType: true },
      })
      if (!row) return reply.code(404).send({ error: 'Policy not found' })
      if (id.startsWith('seed_')) {
        return reply.code(409).send({
          error: 'Seeded baseline policy — toggle isActive instead of deleting',
        })
      }
      await prisma.returnPolicy.delete({ where: { id } })
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'ReturnPolicy',
        entityId: id,
        action: 'delete',
      })
      return reply.send({ ok: true })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // Resolution helper exposed for the frontend so the create-return
  // modal can show "this return is 18 days post-delivery — outside
  // 14-day window" before the operator submits.
  fastify.get('/fulfillment/return-policies/resolve', async (request, reply) => {
    try {
      const q = request.query as {
        channel?: string
        marketplace?: string
        productType?: string
        deliveredAt?: string
      }
      if (!q.channel) return reply.code(400).send({ error: 'channel required' })
      const { resolveReturnPolicy, checkReturnWindow } = await import(
        '../services/return-policies/resolver.service.js'
      )
      const policy = await resolveReturnPolicy({
        channel: q.channel,
        marketplace: q.marketplace ?? null,
        productType: q.productType ?? null,
      })
      const window = await checkReturnWindow({
        channel: q.channel,
        marketplace: q.marketplace ?? null,
        productType: q.productType ?? null,
        deliveredAt: q.deliveredAt ? new Date(q.deliveredAt) : null,
      })
      return reply.send({ policy, window })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // Per-return policy view: the matched policy, whether the return was asked for in time, and what is due.
  fastify.get('/fulfillment/returns/:id/policy', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const view = await readReturnPolicy(id)
      return view ? reply.send({ window: view.window, deadline: view.deadline }) : reply.code(404).send({ error: 'Return not found' })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─── R2.1 — Per-return audit log (drawer activity timeline) ─────
  fastify.get('/fulfillment/returns/:id/audit-log', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      return { items: await returnActivity(id) }
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─── R2.2 — Operator notes + per-item PATCH + photo gallery ─────
  fastify.patch<{ Params: { id: string }; Body: { notes?: string | null } }>(
    '/fulfillment/returns/:id',
    async (request, reply) => {
      try {
        const { id } = request.params
        const body = request.body ?? {}
        const updated = await prisma.return.update({
          where: { id },
          data: { notes: body.notes ?? null, version: { increment: 1 } },
        })
        void auditLogService.write({
          ...auditCtx(request),
          entityType: 'Return',
          entityId: id,
          action: 'edit-notes',
          after: { notes: updated.notes },
        })
        return updated
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('Record to update not found')) return reply.code(404).send({ error: 'Return not found' })
        return reply.code(500).send({ error: msg })
      }
    },
  )

  fastify.patch<{
    Params: { id: string; itemId: string }
    Body: {
      notes?: string | null
      conditionGrade?: string | null
      inspectionChecklist?: Record<string, unknown> | null
      disposition?: string | null
      scrapReason?: string | null
      lotId?: string | null
    }
  }>('/fulfillment/returns/:id/items/:itemId', async (request, reply) => {
    try {
      const { id, itemId } = request.params
      const body = request.body ?? {}
      const item = await prisma.returnItem.findUnique({ where: { id: itemId }, select: { returnId: true, return: { select: { status: true, restockedAt: true, scrappedAt: true } } } })
      if (!item) return reply.code(404).send({ error: 'Item not found' })
      if (item.returnId !== id) return reply.code(400).send({ error: 'Item does not belong to this return' })
      if (body.conditionGrade && !(CONDITION_GRADES as readonly string[]).includes(body.conditionGrade)) return reply.code(400).send({ error: `${body.conditionGrade} is not a grade`, code: 'BAD_GRADE' })
      if (body.disposition && !(DISPOSITIONS as readonly string[]).includes(body.disposition)) return reply.code(400).send({ error: `${body.disposition} is not a place`, code: 'BAD_PLACE' })
      // Grade and place decided what went into stock: they do not change after that.
      const closed = 'conditionGrade' in body || 'disposition' in body ? gradingClosed(item.return) : null
      if (closed) return reply.code(409).send(closed)
      const data: Record<string, unknown> = {}
      for (const k of ['notes', 'conditionGrade', 'inspectionChecklist', 'disposition', 'scrapReason', 'lotId'] as const) {
        if (k in body) data[k] = body[k]
      }
      const updated = await prisma.returnItem.update({ where: { id: itemId }, data })
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'Return',
        entityId: id,
        action: 'edit-item',
        after: { itemId, sku: updated.sku, changedKeys: Object.keys(data) },
      })
      return updated
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // RX.6b — warranty track. WARRANTY/DEFECT returns run a diagnosis →
  // repair/replace/refund/reject routing instead of the straight refund
  // flow. This patches the warranty fields + audits the transition. The
  // money side (if resolution=REFUND) still goes through the normal,
  // human-clicked refund path — this only records the warranty decision.
  fastify.patch('/fulfillment/returns/:id/warranty', async (request, reply) => {
    const { id } = request.params as { id: string }
    const answer = await updateReturnWarranty(id, (request.body ?? {}) as WarrantyBody, auditCtx(request))
    return reply.code(answer.status).send(answer.body)
  })

  fastify.post('/fulfillment/returns/:id/items/:itemId/upload-photo', async (request, reply) => {
    try {
      const { id, itemId } = request.params as { id: string; itemId: string }
      const { isCloudinaryConfigured, uploadBufferToCloudinary } = await import(
        '../services/cloudinary.service.js'
      )
      if (!isCloudinaryConfigured()) {
        return reply.code(503).send({ error: 'Cloudinary not configured (CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET)' })
      }
      const data = await (request as any).file?.()
      if (!data) return reply.code(400).send({ error: 'multipart file required' })
      const buffer = await data.toBuffer()
      if (buffer.length > 10 * 1024 * 1024) return reply.code(413).send({ error: 'file too large (max 10MB)' })
      const item = await prisma.returnItem.findUnique({
        where: { id: itemId },
        select: { id: true, returnId: true, photoUrls: true },
      })
      if (!item) return reply.code(404).send({ error: 'Item not found' })
      if (item.returnId !== id) return reply.code(400).send({ error: 'Item does not belong to this return' })
      if (item.photoUrls.length >= 10) return reply.code(409).send({ error: 'Photo cap reached (10 per item)' })
      const result = await uploadBufferToCloudinary(buffer, { folder: `returns/${id}/items/${itemId}` })
      const updated = await prisma.returnItem.update({
        where: { id: itemId },
        data: { photoUrls: { push: result.url } },
      })
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'Return', entityId: id, action: 'upload-item-photo',
        after: { itemId, sku: updated.sku, photoCount: updated.photoUrls.length },
      })
      return { ok: true, url: result.url, photoUrls: updated.photoUrls }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[returns/:id/items/:id/upload-photo] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.delete<{ Params: { id: string; itemId: string }; Body: { url: string } }>(
    '/fulfillment/returns/:id/items/:itemId/photos',
    async (request, reply) => {
      try {
        const { id, itemId } = request.params
        const body = request.body ?? ({} as any)
        if (!body.url) return reply.code(400).send({ error: 'url required' })
        const item = await prisma.returnItem.findUnique({
          where: { id: itemId },
          select: { returnId: true, photoUrls: true, sku: true },
        })
        if (!item) return reply.code(404).send({ error: 'Item not found' })
        if (item.returnId !== id) return reply.code(400).send({ error: 'Item does not belong to this return' })
        const next = item.photoUrls.filter((u) => u !== body.url)
        const updated = await prisma.returnItem.update({ where: { id: itemId }, data: { photoUrls: next } })
        void auditLogService.write({
          ...auditCtx(request),
          entityType: 'Return', entityId: id, action: 'remove-item-photo',
          after: { itemId, sku: item.sku, photoCount: updated.photoUrls.length },
        })
        return { ok: true, photoUrls: updated.photoUrls }
      } catch (error: any) {
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ─── R1.2 — Bulk operations + CSV export ────────────────────────
  type BulkBody = { ids: string[] }

  async function bulkApply(
    request: FastifyRequest,
    body: BulkBody,
    apply: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>,
    auditAction: string,
  ) {
    const ids = Array.isArray(body.ids) ? body.ids.filter((s) => typeof s === 'string') : []
    if (ids.length === 0) return { ok: 0, failed: 0, results: [] as any[] }
    const ctx = auditCtx(request)
    const results: Array<{ id: string; ok: boolean; error?: string }> = []
    for (const id of ids) {
      try {
        const r = await apply(id)
        if (r.ok === true) {
          results.push({ id, ok: true })
          void auditLogService.write({
            ...ctx, entityType: 'Return', entityId: id,
            action: auditAction, metadata: { bulk: true },
          })
        } else {
          results.push({ id, ok: false, error: (r as { ok: false; error: string }).error })
        }
      } catch (e) {
        results.push({ id, ok: false, error: e instanceof Error ? e.message : String(e) })
      }
    }
    return {
      ok: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    }
  }

  fastify.post<{ Body: BulkBody }>('/fulfillment/returns/bulk/approve', async (request) =>
    bulkApply(request, request.body, authorizeRequestedReturn, 'bulk-approve'),
  )

  fastify.post<{ Body: BulkBody }>('/fulfillment/returns/bulk/deny', async (request) =>
    bulkApply(request, request.body, rejectRequestedReturn, 'bulk-deny'),
  )

  fastify.post<{ Body: BulkBody }>('/fulfillment/returns/bulk/receive', async (request) =>
    bulkApply(request, request.body, bulkReceiveReturn, 'bulk-receive'),
  )

  // ─── RX.4 — Automation engine (guardrailed, diff-then-apply) ────
  // Preview is read-only: it computes what WOULD auto-approve without
  // mutating anything. Apply advances only the operator-confirmed IDs
  // REQUESTED → AUTHORIZED (reusing the bulk approve transition). No
  // refunds are ever auto-issued.
  fastify.get('/fulfillment/returns/automation/preview', async (_request, reply) => {
    try {
      const { previewReturnAutomation } = await import(
        '../services/return-automation.service.js'
      )
      return reply.send(await previewReturnAutomation())
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post<{ Body: BulkBody }>('/fulfillment/returns/automation/apply', async (request) =>
    bulkApply(request, request.body, authorizeRequestedReturn, 'auto-approve'),
  )

  // The rows of the list, with the list's own filters (also the queue).
  fastify.get('/fulfillment/returns/export.csv', async (request, reply) => {
    const csv = await exportReturnsCsv(request.query as ReturnsQuery)
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="returns-export-${new Date().toISOString().slice(0, 10)}.csv"`)
      .send(csv)
  })

  // ─── R5.1 — Refund history (read-only list of Refund rows) ──────
  fastify.get('/fulfillment/returns/:id/refunds', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      return { items: await returnRefunds(id) }
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ─── R4.2 / R4.3 — Channel webhook test endpoints (env-gated) ──
  fastify.post('/fulfillment/returns/ebay/ingest-test', async (request, reply) => {
    if ((process.env.NEXUS_ENV ?? '').toLowerCase() === 'production') {
      return reply.code(404).send({ error: 'Not found' })
    }
    try {
      const { ingestEbayReturn } = await import('../services/ebay-returns/ingest.service.js')
      const out = await ingestEbayReturn(request.body as any)
      return reply.send({ success: true, ...out })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post('/fulfillment/returns/ebay/poll-test', async (request, reply) => {
    if ((process.env.NEXUS_ENV ?? '').toLowerCase() === 'production') {
      return reply.code(404).send({ error: 'Not found' })
    }
    try {
      const body = (request.body ?? {}) as { members?: unknown[] }
      const members = (Array.isArray(body.members) ? body.members : []) as Array<{ returnId?: string }>
      const { pollEbayReturns } = await import('../services/ebay-returns/ingest.service.js')
      const result = await pollEbayReturns({ read: { search: async () => ({ members, total: members.length }), get: async () => null } })
      return reply.send({ success: true, ...result })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post('/fulfillment/returns/amazon/ingest-test', async (request, reply) => {
    if ((process.env.NEXUS_ENV ?? '').toLowerCase() === 'production') {
      return reply.code(404).send({ error: 'Not found' })
    }
    try {
      const body = (request.body ?? {}) as { row?: unknown; isFba?: boolean; marketplace?: string }
      const { ingestAmazonReturnRow } = await import('../services/amazon-returns/ingest.service.js')
      const out = await ingestAmazonReturnRow(body.row as any, {
        isFba: !!body.isFba,
        marketplace: body.marketplace,
      })
      return reply.send({ success: true, ...out })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── F1.4 — Italian nota di credito (credit note) routes ─────────────
  //
  // GET /api/fulfillment/refunds/:id/credit-note
  //   Lookup-only. 200 with the assignment if one exists, 404 otherwise.
  //
  // POST /api/fulfillment/refunds/:id/credit-note/assign
  //   Idempotent: assigns a new gap-free fiscal-year-scoped sequence
  //   on first call, returns the existing assignment thereafter.
  //   Body: { causale?: string } — overrides default "Resa merce — RMA"
  //
  // GET /api/fulfillment/refunds/:id/credit-note/xml
  //   Generate FatturaPA TD04 XML (B2B only). Lazy-assigns the number
  //   if not yet allocated. Returns 400 when the order is not B2B
  //   or the original invoice doesn't exist.

  fastify.get('/fulfillment/refunds/:id/credit-note', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      const { getCreditNoteForRefund } = await import(
        '../services/credit-note.service.js'
      )
      const cn = await getCreditNoteForRefund(id)
      if (!cn) return reply.code(404).send({ error: 'No credit note issued for this refund' })
      return reply.send(cn)
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post('/fulfillment/refunds/:id/credit-note/assign', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = (request.body ?? {}) as { causale?: string }
    try {
      const refund = await prisma.refund.findUnique({
        where: { id },
        select: { id: true, channelStatus: true },
      })
      if (!refund) return reply.code(404).send({ error: 'Refund not found' })
      // Only credit POSTED refunds — pending/failed don't represent
      // realised value movements and would burn a fiscal sequence
      // number for nothing.
      if (refund.channelStatus !== 'POSTED') {
        return reply.code(409).send({
          error: `Refund is ${refund.channelStatus}; credit note can only be issued after POSTED. Issue or skip-channel-publish the refund first.`,
        })
      }
      const { assignCreditNoteNumber } = await import(
        '../services/credit-note.service.js'
      )
      const cn = await assignCreditNoteNumber(id, { causale: body.causale })
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'Refund',
        entityId: id,
        action: 'credit-note-assign',
        after: {
          creditNoteNumber: cn.creditNoteNumber,
          fiscalYear: cn.fiscalYear,
          sequenceNumber: cn.sequenceNumber,
          newlyAssigned: cn.newlyAssigned,
        },
      })
      return reply.send(cn)
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.get('/fulfillment/refunds/:id/credit-note/xml', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      const { generateCreditNoteXml } = await import(
        '../services/fattura-pa.service.js'
      )
      const result = await generateCreditNoteXml(id)
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'Refund',
        entityId: id,
        action: 'credit-note-xml-download',
        after: { creditNoteNumber: result.creditNoteNumber },
      })
      return reply
        .header('Content-Type', 'application/xml; charset=utf-8')
        .header(
          'Content-Disposition',
          `attachment; filename="${result.filename}"`,
        )
        .send(result.xml)
    } catch (error: any) {
      const msg = error?.message ?? String(error)
      // B2B-only / missing-invoice errors are 400 (bad request) so
      // the UI can show a meaningful message without surfacing 500s.
      const status =
        error instanceof PaperRefused || msg.includes('not B2B') || msg.includes('missing partitaIva') || msg.includes('no FiscalInvoice')
          ? 400
          : 500
      return reply.code(status).send({ error: msg })
    }
  })

  fastify.post('/fulfillment/refunds/:id/credit-note/dispatch', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      const { dispatchCreditNoteToSdi } = await import(
        '../services/fattura-pa.service.js'
      )
      const result = await dispatchCreditNoteToSdi(id)
      void auditLogService.write({
        ...auditCtx(request),
        entityType: 'Refund',
        entityId: id,
        action: 'credit-note-dispatch',
        after: { status: result.status, creditNoteNumber: result.creditNoteNumber },
      })
      return reply.send(result)
    } catch (error: any) {
      const msg = error?.message ?? String(error)
      const status =
        error instanceof PaperRefused || msg.includes('not B2B') || msg.includes('missing partitaIva') || msg.includes('no FiscalInvoice')
          ? 400
          : 500
      return reply.code(status).send({ error: msg })
    }
  })

  fastify.post('/fulfillment/returns/amazon/poll-test', async (request, reply) => {
    if ((process.env.NEXUS_ENV ?? '').toLowerCase() === 'production') {
      return reply.code(404).send({ error: 'Not found' })
    }
    try {
      const body = (request.body ?? {}) as {
        fbmRows?: unknown[]
        fbaRows?: unknown[]
        marketplaceId?: string
      }
      const { pollAmazonReturns } = await import('../services/amazon-returns/ingest.service.js')
      const result = await pollAmazonReturns({
        fbmRows: Array.isArray(body.fbmRows) ? (body.fbmRows as any[]) : undefined,
        fbaRows: Array.isArray(body.fbaRows) ? (body.fbaRows as any[]) : undefined,
        marketplaceId: body.marketplaceId,
      })
      return reply.send({ success: true, ...result })
    } catch (error: any) {
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })
}

export default returnsRoutes

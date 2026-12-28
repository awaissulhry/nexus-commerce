import { getAmazonSellerId } from '../lib/amazon-sp-client.js'
import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * IS.2 — Real-time Amazon order detection via SP-API Notifications + SQS.
 *
 * Runs every 30 seconds (two ticks per cron minute using setInterval inside
 * the cron handler). When Amazon places or updates a FBM order it pushes an
 * ORDER_CHANGE notification to the configured SQS queue; this job drains
 * that queue so the stock cascade fires in ~30–90 seconds rather than waiting
 * for the 15-min polling cron.
 *
 * Gate: NEXUS_ENABLE_AMAZON_SQS_POLL=1 AND AMAZON_SQS_QUEUE_URL set.
 *
 * For setup instructions see docs/IS-SETUP.md.
 */

import cron, { schedulePlatform } from '../lib/cron/clustered.js'
import { verifiedChannelWorkspace, withIngressWorkspace, amazonNotificationSeller, legacyIngress } from '../lib/workspace-ingress.js'
import { isSqsConfigured, pollSqsMessages, deleteSqsMessage, type SqsOrderMessage } from '../services/amazon-sqs.service.js'
import { amazonOrdersService } from '../services/amazon-orders.service.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import prisma from '../db.js'
import { completeInbound, inboundNotRecorded, recordInbound } from '../services/cx/ingress/ledger.js'
import { LEGACY_WORKSPACE_ID } from '../lib/workspace-context.js'

/** When Amazon sent the notice; null = it does not say. */
function providerTimestampOf(raw: any): Date | null {
  const said = raw?.EventTime ?? raw?.eventTime ?? raw?.Payload?.EventTime ?? null
  return typeof said === 'string' && !Number.isNaN(Date.parse(said)) ? new Date(said) : null
}
/** The states of an order whose parcel can still be here. */
const NOT_LEFT: readonly string[] = ['PENDING', 'PROCESSING', 'ON_HOLD', 'PARTIALLY_SHIPPED', 'AWAITING_PAYMENT']

let scheduledTask: ReturnType<typeof cron.schedule> | null = null
let running = false

async function runSqsPoll(): Promise<void> {
  if (running) return   // skip if previous tick is still in flight
  if (!isSqsConfigured()) return
  if (process.env.NEXUS_WORKSPACES_ENABLED !== '1' && !(await amazonOrdersService.isConfigured())) return

  running = true
  try {
    await recordCronRun('amazon-sqs-poll', async () => {
      // RT.3 — continuous long-poll: instead of one 1s short-poll per tick,
      // drain the queue with 20s SQS long-polls for ~55s of each minute. A
      // notification arriving mid-wait is returned by SQS immediately, so
      // delivery→ingest is effectively instant; idle cost is 3 requests/min.
      const TICK_BUDGET_MS = 55_000
      const LONG_POLL_SECONDS = 20
      const tickStarted = Date.now()
      let totalMessages = 0
      const tally = { processed: 0, skipped: 0 }

      // Drain loop — the `for` body below is the pre-RT.3 per-message
      // processing, unchanged (indentation preserved to keep the diff exact).
      while (true) {
      const messages = await pollSqsMessages(10, LONG_POLL_SECONDS)
      totalMessages += messages.length

      for (const message of messages) await handleSqsMessage(message, tally)

      // Stop when another full long-poll wouldn't fit in this tick's budget;
      // the next cron minute continues seamlessly.
      if (Date.now() - tickStarted >= TICK_BUDGET_MS - LONG_POLL_SECONDS * 1000) break
      }

      return totalMessages === 0
        ? 'no messages'
        : `messages=${totalMessages} processed=${tally.processed} skipped=${tally.skipped}`
    })
  } finally {
    running = false
  }
}

/**
 * One SQS message: route it to its business profile, record it in the inbound ledger, handle it.
 * Exported for tests (P0.6); the poll loop above is its only production caller.
 */
export async function handleSqsMessage(message: SqsOrderMessage, tally: { processed: number; skipped: number }): Promise<void> {
  if (message.credentialBody !== undefined) { await handleCredentialOnNotificationsQueue(message, tally); return }
  const processMessage = async () => { for (const msg of [message]) {
        // P3.4 — Persist to WebhookEvent so the message appears in
        // /sync-logs/webhooks and can be replayed. Upsert on (channel, externalId)
        // so polling the same message twice (before ack) is idempotent.
        //
        // RT.3 — capture the SP-API EventTime (when Amazon emitted the
        // notification) so /api/admin/push-latency can compute the
        // (ingestedAt - providerTimestamp) percentile per source.
        let webhookEventId: string | null = null
        let notRecorded = inboundNotRecorded({})
        {
          const raw = msg.rawPayload as any
          // P2.2 — dedupe on AMAZON's id for the notification, which is what the plan
          // asks for and what survives a redelivery Amazon publishes twice. The SQS
          // `MessageId` used before is the QUEUE's id for one send: stable while a
          // message sits unacked, but a second publish of the same notification gets a
          // new one and lands as a second row. All 1,413 stored ORDER_CHANGE payloads
          // carry `NotificationMetadata.NotificationId`, so this is not a hopeful read.
          //
          // The MessageId stays as the fallback rather than being replaced: a
          // notification Amazon sends without metadata would otherwise fall through to
          // a body digest and lose the queue-level idempotency the poller already had.
          const amazonNotificationId =
            raw?.NotificationMetadata?.NotificationId ?? raw?.notificationMetadata?.notificationId ?? null
          const providerTimestamp = providerTimestampOf(raw)
          try {
            // CX.4a — through the shared ledger so Amazon and eBay arrivals are the
            // same kind of record. Behaviour is unchanged for this path: a redelivery
            // still does not overwrite the original row, it now counts itself.
            const written = await recordInbound({
              channel: 'AMAZON',
              eventType: msg.notificationType,
              externalId: amazonNotificationId || msg.messageId || undefined,
              payload: msg.rawPayload,
              // SP-API notifications arrive as plain JSON on a queue we own; there is
              // no signature on them, and the queue's IAM policy is what establishes
              // trust (research R1). `null` says exactly that — `false` would claim a
              // check failed, `true` would claim one happened.
              signatureOk: null,
              verifiedBy: 'sqs_iam',
              providerTimestamp,
              status: 'pending',
            })
            webhookEventId = written.id
            notRecorded = inboundNotRecorded(written)
          } catch {
            webhookEventId = null
          }
        }
        // P0.6 — ledger first. Without a row, nothing is handled and nothing is deleted: the message
        // stays on the queue and comes back after its visibility timeout.
        if (!webhookEventId) {
          logger.error(`[SQS poll] message retained for retry: ${notRecorded}`, { messageId: msg.messageId, type: msg.notificationType })
          tally.skipped++
          continue
        }
        // P0.6 — a message we cannot act on is recorded with its reason, then acked.
        if (msg.unhandled) {
          await completeInbound(webhookEventId, false, msg.unhandled)
          await deleteSqsMessage(msg.receiptHandle)
          tally.skipped++
          continue
        }

        // RT.16 — CRITICAL: account-health change. Always emits the
        // SSE event regardless of resolved/unresolved status so the
        // global banner can reflect the latest state. UI decides
        // whether to render based on the accountStatus value
        // (HEALTHY → hide banner, anything else → show).
        if (msg.accountStatusChangedNotification) {
          const note = msg.accountStatusChangedNotification
          const { publishOrderEvent } = await import(
            '../services/order-events.service.js'
          )
          publishOrderEvent({
            type: 'account.health.changed',
            accountStatus: note.accountStatus,
            marketplaceId: note.marketplaceId,
            message: note.message,
            ts: Date.now(),
          })
          // Log at error level so it shows up in any error monitor
          // alongside crashes — account health is THE critical signal.
          logger.error('[SQS poll] account status changed', {
            accountStatus: note.accountStatus,
            marketplaceId: note.marketplaceId,
            message: note.message,
          })
          await deleteSqsMessage(msg.receiptHandle)
          await completeInbound(webhookEventId, true)
          tally.processed++
          continue
        }

        // P3.2 — the listing's issues changed. Amazon pushes the issues it currently
        // holds for one SKU; they go onto that SKU's listing in Amazon's own words.
        // This is the fastest path a rejection has to a listing, and the one that makes
        // the "within one minute" done-when reachable without a poll.
        if (msg.listingsItemIssuesNotification) {
          const note = msg.listingsItemIssuesNotification
          try {
            const { recordNotificationIssues } = await import(
              '../services/listing-issue-recorder.service.js'
            )
            const result = await recordNotificationIssues({
              sellerSku: note.sku,
              marketplaceId: note.marketplaceId,
              sellerId: note.sellerId || null,
              issues: note.issues,
              occurredAt: note.eventTime ? new Date(note.eventTime) : null,
            })
            logger.info('[SQS poll] listing issues recorded', {
              sku: note.sku, marketplaceId: note.marketplaceId,
              issues: note.issues.length, placed: result?.listings ?? 0,
            })
          } catch (err) {
            logger.warn('[SQS poll] listing-issues handler failed', {
              sku: note.sku,
              error: err instanceof Error ? err.message : String(err),
            })
          }
          await deleteSqsMessage(msg.receiptHandle)
          await completeInbound(webhookEventId, true)
          tally.processed++
          continue
        }

        // RT.15 — feed processing finished. Resolves the matching
        // AmazonImageFeedJob row (if any) by feedId and fires the
        // feed.processing.finished SSE event so the images-tab UI
        // can stop polling that job and refresh from the push.
        if (msg.feedProcessingFinishedNotification) {
          const note = msg.feedProcessingFinishedNotification
          try {
            const job = note.feedId
              ? await prisma.amazonImageFeedJob.findFirst({
                  where: { feedId: note.feedId },
                  select: { id: true, productId: true, status: true },
                })
              : null
            if (job) {
              const terminal =
                note.processingStatus === 'DONE' ||
                note.processingStatus === 'CANCELLED' ||
                note.processingStatus === 'FATAL'
              if (terminal) {
                // Finalize from the push: poll Amazon, fetch the processing report,
                // and flip DRAFT → PUBLISHED/ERROR — so the job resolves without
                // anyone keeping the images tab open to drive the FE poll.
                const { pollAndUpdateFeedJob } = await import(
                  '../services/images/amazon-image-feed.service.js'
                )
                await pollAndUpdateFeedJob(job.id).catch(() => {})
              } else if (job.status !== note.processingStatus) {
                await prisma.amazonImageFeedJob.update({
                  where: { id: job.id },
                  data: { status: note.processingStatus, completedAt: null },
                })
              }
            }
            // P3.2 — a FLAT-FILE feed finishing was pushed here and ignored: this
            // handler only ever looked at AmazonImageFeedJob, so a JSON_LISTINGS_FEED
            // result was learned only from the poll cron, whose backoff grows with the
            // poll count. Reconciling on the push is what puts a rejection on its
            // listing within a minute rather than within the backoff.
            if (!job && note.feedId) {
              const flatFile = await prisma.amazonFlatFileFeedJob.findFirst({
                where: { feedId: note.feedId },
                select: { id: true },
              })
              if (flatFile) {
                const { reconcileFeedJob } = await import(
                  '../services/amazon-flat-file-feed.service.js'
                )
                await reconcileFeedJob(note.feedId).catch((e) =>
                  logger.warn('[SQS poll] flat-file reconcile from push failed', {
                    feedId: note.feedId, error: e instanceof Error ? e.message : String(e),
                  }),
                )
              }
            }
            const { publishOrderEvent } = await import(
              '../services/order-events.service.js'
            )
            publishOrderEvent({
              type: 'feed.processing.finished',
              feedId: note.feedId,
              processingStatus: note.processingStatus,
              jobId: job?.id ?? null,
              productId: job?.productId ?? null,
              ts: Date.now(),
            })
            logger.info('[SQS poll] feed processing finished', {
              feedId: note.feedId,
              status: note.processingStatus,
              jobId: job?.id,
            })
          } catch (err) {
            logger.warn('[SQS poll] feed-finished handler failed', {
              feedId: note.feedId,
              error: err instanceof Error ? err.message : String(err),
            })
          }
          await deleteSqsMessage(msg.receiptHandle)
          await completeInbound(webhookEventId, true)
          tally.processed++
          continue
        }

        // RT.14 — listing status change. Fires `listing.suppressed`
        // SSE event when a listing transitions to a suppressed /
        // non-buyable state so the operator can investigate within
        // minutes instead of waiting for the next listings sweep.
        if (msg.listingsItemStatusNotification) {
          const note = msg.listingsItemStatusNotification
          if (note.isSuppressed && note.asin) {
            const { publishOrderEvent } = await import(
              '../services/order-events.service.js'
            )
            publishOrderEvent({
              type: 'listing.suppressed',
              asin: note.asin,
              sku: note.sku,
              marketplaceId: note.marketplaceId,
              status: note.status,
              ts: Date.now(),
            })
            logger.warn('[SQS poll] listing suppressed', {
              asin: note.asin,
              sku: note.sku,
              status: note.status,
            })
          }
          await deleteSqsMessage(msg.receiptHandle)
          await completeInbound(webhookEventId, true)
          tally.processed++
          continue
        }

        // RT.13 — Buy Box / competing-offer change. Fires the
        // competitive.buyBoxLost SSE event when our seller is no
        // longer the buy-box winner so the global competitive
        // banner can ping the operator. Alert only — auto-reprice
        // lives in CE-series.
        if (msg.anyOfferChangedNotification) {
          const note = msg.anyOfferChangedNotification
          const ourSellerId =
            (await getAmazonSellerId())
          const winnerIsUs =
            note.buyBoxWinner !== null &&
            ourSellerId !== '' &&
            note.buyBoxWinner.sellerId === ourSellerId

          if (!winnerIsUs && note.asin) {
            // We don't fire on "we never had it" — that's just life,
            // not a regression. We only ping when we have a current
            // offer (so we WERE in the running) but lost.
            if (note.ourOffer) {
              const { publishOrderEvent } = await import(
                '../services/order-events.service.js'
              )
              publishOrderEvent({
                type: 'competitive.buyBoxLost',
                asin: note.asin,
                marketplaceId: note.marketplaceId,
                ourPrice: note.ourOffer.price ?? null,
                winnerPrice: note.buyBoxWinner?.price ?? null,
                currency: note.buyBoxWinner?.currency ?? note.ourOffer.currency ?? 'EUR',
                winnerSellerId: note.buyBoxWinner?.sellerId ?? null,
                winnerFulfillmentType: note.buyBoxWinner?.fulfillmentType ?? null,
                ts: Date.now(),
              })
              logger.info('[SQS poll] buy box lost', {
                asin: note.asin,
                ourPrice: note.ourOffer.price,
                winnerPrice: note.buyBoxWinner?.price,
              })
            }
          }
          await deleteSqsMessage(msg.receiptHandle)
          await completeInbound(webhookEventId, true)
          tally.processed++
          continue
        }

        // RT.9 — FBA inventory availability change. Each per-SKU
        // delta becomes one ChannelStockEvent row; the recorder is
        // idempotent on (channel, channelEventId) so retries collapse
        // safely. Drift surfaces on /fulfillment/stock/channel-drift
        // in ~30s instead of waiting for the CS ingester sweep.
        // 08 S2b — no location is passed: the service compares the number with the FBA mirror and never applies it
        // (only the FBA inventory sync writes FBA stock; an own warehouse never moves on an FBA number).
        if (msg.inventoryNotification) {
          let recordedCount = 0
          let recordedErrors = 0
          try {
            const { recordChannelStockEvent } = await import(
              '../services/channel-stock-event.service.js'
            )
            // S7 — the seller account the notification names: a listing's own seller SKU there is matched first.
            const { amazonAccountIdFor } = await import('../services/listings/reported-sku.js')
            const channelConnectionId = await amazonAccountIdFor(amazonNotificationSeller(msg.rawPayload))
            for (const change of msg.inventoryNotification.changes) {
              if (!change.sku) continue
              try {
                // Composite channelEventId so the same SKU pushed
                // twice in a window collapses on the unique constraint.
                const channelEventId = `${msg.messageId}:${change.sku}`
                await recordChannelStockEvent({
                  channel: 'AMAZON',
                  channelEventId,
                  sku: change.sku,
                  channelConnectionId,
                  channelReportedQty: Math.max(0, change.fulfillableQty),
                  rawPayload: change,
                })
                recordedCount++
              } catch (innerErr) {
                recordedErrors++
                logger.warn('[SQS poll] FBA inventory delta record failed', {
                  sku: change.sku,
                  error: innerErr instanceof Error ? innerErr.message : String(innerErr),
                })
              }
            }
            await deleteSqsMessage(msg.receiptHandle)
            await completeInbound(webhookEventId, recordedErrors === 0, `${recordedErrors} sku(s) failed`)
            tally.processed++
            logger.info('[SQS poll] processed FBA_INVENTORY_AVAILABILITY_CHANGES', {
              recordedCount,
              recordedErrors,
            })
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err)
            logger.warn('[SQS poll] FBA inventory handler failed', { error: errMsg })
            await completeInbound(webhookEventId, false, errMsg)
            // Don't delete — let SQS retry.
          }
          continue
        }

        // RT.6 — FBA Outbound (Multi-Channel Fulfillment) shipment
        // status path. Calls syncMCFStatus inline so MCF status updates
        // land in ~30s instead of waiting for the 15-min cron tick.
        // FCF.5 — shares the centralised resolveMcfAdapter: the real
        // SP-API adapter when AMAZON_MCF_LIVE=1, else the stub (which
        // throws "not configured" and is acked below).
        if (msg.mcfNotification) {
          const { sellerFulfillmentOrderId, status } = msg.mcfNotification
          try {
            if (sellerFulfillmentOrderId) {
              const { syncMCFStatus, resolveMcfAdapter } = await import(
                '../services/amazon-mcf.service.js'
              )
              await syncMCFStatus(resolveMcfAdapter(), sellerFulfillmentOrderId)
            }
            await deleteSqsMessage(msg.receiptHandle)
            await completeInbound(webhookEventId, true)
            tally.processed++
            logger.info('[SQS poll] processed FBA_OUTBOUND_SHIPMENT_STATUS', {
              sellerFulfillmentOrderId,
              status,
            })
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err)
            // unconfiguredAdapter throws by design — log + ack so we
            // don't loop. Production adapter will replace this.
            const isUnconfigured = /not configured|unconfigured/i.test(errMsg)
            if (isUnconfigured) {
              await deleteSqsMessage(msg.receiptHandle)
              await completeInbound(webhookEventId, false, 'MCF adapter not configured — see AMAZON_MCF_LIVE')
              tally.skipped++
              logger.info('[SQS poll] MCF adapter unconfigured — acked', {
                sellerFulfillmentOrderId,
              })
            } else {
              logger.warn('[SQS poll] MCF status sync failed', {
                sellerFulfillmentOrderId,
                error: errMsg,
              })
              await completeInbound(webhookEventId, false, errMsg)
              // Don't delete — let SQS retry (visibility timeout will expire)
            }
          }
          continue
        }

        if (!msg.notification) {
          // Defensive — unknown notification shape. Persisted to
          // WebhookEvent for forensics; ack so we don't loop.
          await completeInbound(webhookEventId, false, 'The notification had no shape Nexus can handle.')
          await deleteSqsMessage(msg.receiptHandle)
          tally.skipped++
          continue
        }
        const { amazonOrderId, orderStatus } = msg.notification

        // P2.2 — an `if (fulfillmentType === 'AFN') skip` stood here, and it had never
        // run. The parser read `FulfillmentType` one level too high in the payload, so
        // it answered 'MFN' for all 1,413 stored ORDER_CHANGE notifications while the
        // truth was AFN for 1,071 of them. Every FBA order has therefore been synced on
        // its notification since the day the branch was written.
        //
        // Fixing the parse would have switched that skip on for three quarters of
        // Amazon's order traffic, and FBA orders would have stopped appearing in Nexus
        // until the next cron tick. The Owner's decision (2026-09-20) is to keep
        // today's behaviour: every order notification syncs. So the branch is removed
        // rather than left to spring into life — dead code that silently changes
        // meaning when an unrelated bug is fixed is worse than no code.
        //
        // `fulfillmentType` is still parsed, and now correctly, in amazon-sqs.service.ts;
        // nothing here reads it any more. Skipping FBA to save SP-API quota stays
        // available as its own decision, taken deliberately, with its own proof.

        try {
          // syncNewOrders with a very short window covers this specific order
          // (SP-API returns it by LastUpdatedAfter). Idempotent — the service
          // upserts on (channel, channelOrderId).
          const since = new Date(Date.now() - 5 * 60 * 1000) // last 5 min
          await amazonOrdersService.syncNewOrders(since, { limit: 50 })

          // GS-RT.4 — if the DB row for this specific order is still at
          // `totalPrice=0` after the ListOrders pass, fall through to a
          // direct getOrder call. SP-API ListOrders sometimes returns a
          // partial snapshot for orders that JUST transitioned out of
          // PENDING — getOrder always has the canonical OrderTotal once
          // Amazon releases it. Without this, the only path to recover
          // the price is the 15-min backfill cron (GS-RT.2).
          if (amazonOrderId) {
            const row = await prisma.order.findUnique({
              where: {
                channel_channelOrderId: workspaceKey({
                  channel: 'AMAZON',
                  channelOrderId: amazonOrderId,
                }),
              },
              select: { id: true, totalPrice: true, status: true, channelConnectionId: true },
            })
            // A notice that comes late (the first try was refused, the worker stood still) is about a change BEFORE that
            // window, and the poll starts at the newest order: nobody would read it. For an order that has not left yet that
            // can be the buyer's wish to cancel, so it is read by its number. At most one more reading of the order.
            const saidAt = providerTimestampOf(msg.rawPayload)
            if (row && saidAt && saidAt < since && NOT_LEFT.includes(row.status)) {
              const missed = await amazonOrdersService.readOne(amazonOrderId, row.channelConnectionId)
              if (missed) await amazonOrdersService.takeOne(missed.raw, missed.accountId)
            }
            if (row && Number(row.totalPrice) === 0) {
              try {
                // GS-RT.4 — target THIS order specifically via the
                // channelOrderIds filter (added to backfillZeroTotals
                // for this push path). Without the filter we'd risk
                // re-fetching some other older €0 row whose
                // purchaseDate is earlier, missing the operationally
                // important transition that just landed.
                const repair = await amazonOrdersService.backfillZeroTotals({
                  limit: 1,
                  includePending: true,
                  channelOrderIds: [amazonOrderId],
                })
                if (repair.repaired > 0) {
                  logger.info('[SQS poll] GS-RT.4 backfill repaired €0 row', {
                    amazonOrderId,
                    repaired: repair.repaired,
                  })
                }
              } catch (repairErr) {
                logger.warn('[SQS poll] GS-RT.4 backfill nudge failed', {
                  amazonOrderId,
                  error: repairErr instanceof Error ? repairErr.message : String(repairErr),
                })
                // Non-fatal — the regular syncNewOrders flow already
                // succeeded; the order status updated. Price will
                // catch up via GS-RT.2 cron in <=15 min.
              }
            }
          }

          tally.processed++
          logger.info('[SQS poll] processed ORDER_CHANGE', { amazonOrderId, orderStatus })

          await completeInbound(webhookEventId, true)
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err)
          logger.warn('[SQS poll] order sync failed', { amazonOrderId, error: errMsg })

          await completeInbound(webhookEventId, false, errMsg)
          // Don't delete — let SQS retry (visibility timeout will expire)
          continue
        }

        await deleteSqsMessage(msg.receiptHandle)
  } }
  if (process.env.NEXUS_WORKSPACES_ENABLED !== '1') { await processMessage(); return }
  let owner: Awaited<ReturnType<typeof verifiedChannelWorkspace>>
  try {
    owner = await verifiedChannelWorkspace('AMAZON', amazonNotificationSeller(message.rawPayload))
  } catch (error) {
    await quarantineUnroutable(message, error)
    return
  }
  try {
    await withIngressWorkspace(owner.workspaceId, processMessage)
  } catch (error) {
    logger.error('Amazon notification retained for retry: processing failed', { messageId: message.messageId, error: String(error) })
  }
}

/**
 * P6.1 — an app-credential notification on the notifications queue (the Owner may register one queue
 * for both). It belongs to the platform, not a profile: recorded in the legacy profile with a
 * REDACTED payload (it can carry the new secret), handed to the rotation handler, and deleted only
 * when the handler is done with it — a new secret that could not be tested or stored stays queued.
 */
async function handleCredentialOnNotificationsQueue(message: SqsOrderMessage, tally: { processed: number; skipped: number }): Promise<void> {
  const written = await legacyIngress(() => recordInbound({
    channel: 'AMAZON',
    eventType: message.notificationType,
    externalId: message.messageId || undefined,
    payload: message.rawPayload,
    signatureOk: null,
    verifiedBy: 'sqs_iam',
    status: 'pending',
  }))
  if (!written.id) {
    logger.error(`[SQS poll] credential notification retained: ${inboundNotRecorded(written)}`, { messageId: message.messageId })
    tally.skipped++
    return
  }
  const { handleAmazonCredentialMessage } = await import('../services/cx/amazon-secret-rotation.service.js')
  const outcome = await withIngressWorkspace(LEGACY_WORKSPACE_ID, () => handleAmazonCredentialMessage(message.credentialBody!))
  const kept = outcome === 'test_failed' || outcome === 'store_failed'
  await legacyIngress(() => completeInbound(written.id, !kept && outcome !== 'ignored', kept ? `The new secret could not be ${outcome === 'test_failed' ? 'verified' : 'stored'}; kept on the queue.` : outcome === 'ignored' ? 'Not for this app.' : undefined))
  if (kept) { tally.skipped++; return }
  await deleteSqsMessage(message.receiptHandle)
  tally.processed++
}

/**
 * P0.6 — a message no business profile owns (no seller id, an unknown seller, or two profiles with
 * the same seller). Before P0.6 it left only a log line. Now it is recorded in the legacy profile
 * (the platform's own) as `failed` with the reason, so it can be found and replayed. A message
 * Nexus could not act on anyway is then acked; any other one stays on the queue, so connecting the
 * seller later still processes it (each redelivery counts itself on the same ledger row).
 */
async function quarantineUnroutable(message: SqsOrderMessage, error: unknown): Promise<void> {
  const reason = `Not routed to a business profile: ${error instanceof Error ? error.message : String(error)}`
  const written = await legacyIngress(() => recordInbound({
    channel: 'AMAZON',
    eventType: message.notificationType,
    externalId: message.messageId || undefined,
    payload: message.rawPayload,
    signatureOk: null,
    verifiedBy: 'sqs_iam',
    status: 'failed',
    lastError: (message.unhandled ? `${reason} ${message.unhandled}` : reason).slice(0, 500),
  }))
  if (written.id && message.unhandled) {
    await deleteSqsMessage(message.receiptHandle)
    return
  }
  logger.error('Amazon notification retained for retry: no business profile owns it', { messageId: message.messageId, recorded: !!written.id, error: String(error) })
}

export function startAmazonSqsPollCron(): void {
  if (!process.env.NEXUS_ENABLE_AMAZON_SQS_POLL || process.env.NEXUS_ENABLE_AMAZON_SQS_POLL !== '1') return
  if (!isSqsConfigured()) {
    logger.info('amazon-sqs-poll: AMAZON_SQS_QUEUE_URL not configured — skipping')
    return
  }
  if (scheduledTask) {
    logger.warn('amazon-sqs-poll: already started')
    return
  }

  // RT.3 — every minute the tick runs a ~55s continuous long-poll drain
  // (20s SQS waits), so coverage is effectively gapless and a delivered
  // notification is ingested within ~1s. The old double-fire setTimeout
  // (two 1s short-polls per minute) is gone.
  scheduledTask = schedulePlatform('* * * * *', async () => {
    await runSqsPoll()
  })

  logger.info('amazon-sqs-poll: started (continuous long-poll)')
}

export function stopAmazonSqsPollCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

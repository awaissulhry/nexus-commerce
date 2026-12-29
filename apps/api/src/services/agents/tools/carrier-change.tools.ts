/**
 * Claude tools for fulfilment, PR 10 — what reaches a shop or Amazon (plan: mcp-tools/plan.md):
 *
 *   resend-tracking       send a tracking number to the shop again, or the first time when its upload is missing
 *   update-mcf-shipment   read the state of an order Amazon ships for us from Amazon, or cancel it there
 *
 * They write through the services the Outbound pages use (tracking-upload-read.service.ts, amazon-mcf.service.ts), only in
 * the caller's business. A person always decides both (`alwaysPerson`). The label and pickup tools are in shipping.tools.ts.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { cancelMCFShipment, isAmazonRefusal, MCF_DONE_STATUSES, McfCancelError, resolveMcfAdapter, syncMCFStatus, unconfiguredAdapter } from '../../amazon-mcf.service.js'
import { amazonFulfilledRefusal } from '../../fulfillment/amazon-fulfilled-order.js'
import { ACTIVE_TRACKING_STATUSES, TRACKING_UPLOAD_CHANNELS, trackingUploadMode } from '../../fulfillment/tracking-upload.service.js'
import { LEFT_STATUSES, MAX_IDS_PER_CALL, RETRYABLE_STATUSES, retryTrackingUploads, sendMissingTrackingUploads } from '../../fulfillment/tracking-upload-read.service.js'
import type { AgentTool, ToolResult } from '../tool-types.js'
import { readAsks } from './ask-first.js'
import { staleRefusal } from './stale-preview.js'

const no = (error: string): ToolResult => ({ ok: false, error })
const words = (error: unknown) => (error instanceof Error ? error.message : String(error))
const contract = {
  category: 'fulfillment' as const, readOnly: false, alwaysAsk: true, alwaysPerson: true as const, openWorld: true, reversibility: 'none' as const, maxClaudeTrust: 'ask' as const,
}

/* ── resend-tracking ──────────────────────────────────────────────────────────────────────────── */

const idList = (what: string) => z.array(z.string().trim().min(1).max(64)).min(1).max(MAX_IDS_PER_CALL).optional().describe(`${what} (at most ${MAX_IDS_PER_CALL} in one request)`)
interface ResendArgs { uploadIds?: string[]; shipmentIds?: string[] }
type Upload = { id: string; shipmentId: string; channel: string; status: string; lastError: string | null; lastErrorCode: string | null }
type Sending = { uploadId: string | null; shipmentId: string; orderNumber: string; channel: string; trackingNumber: string; lastError: string | null }

/**
 * Could the shop have the number although the upload failed? Amazon updates the same order and Shopify is asked first, so
 * only eBay and Etsy would get a second confirmation. True when the last failure is not a clear no: a time-out, a lost
 * connection, a 5xx, or an error nobody can read.
 */
export function shopMayHaveIt(upload: Pick<Upload, 'channel' | 'lastError' | 'lastErrorCode'>): boolean {
  if (upload.channel !== 'EBAY' && upload.channel !== 'ETSY') return false
  const said = upload.lastError ?? ''
  if (/HTTP 4\d\d/.test(said)) return false
  if (/HTTP 5\d\d|did not answer|timed?[ -]?out|system error|internal error/i.test(said)) return true
  const code = upload.lastErrorCode
  return !code || code === 'UNHANDLED' || /^(?:E[A-Z]{4,}|UND_ERR_\w+)$/.test(code)
}

/** The shop itself said that the whole order is shipped (what Nexus last read from it). */
function shopSaysShipped(order: { channel: string; ebayMetadata: unknown; etsyMetadata: unknown }): boolean {
  if (order.channel === 'EBAY') return (order.ebayMetadata as { fulfillmentStatus?: unknown } | null)?.fulfillmentStatus === 'FULFILLED'
  if (order.channel === 'ETSY') return (order.etsyMetadata as { receipt?: { isShipped?: unknown } } | null)?.receipt?.isShipped === true
  return false
}

async function previewResend(a: ResendArgs): Promise<ToolResult> {
  const uploadIds = a.uploadIds ?? []
  const shipmentIds = a.shipmentIds ?? []
  if (!uploadIds.length && !shipmentIds.length) return no('Name the failed uploads (uploadIds) or the parcels without an upload (shipmentIds). Nothing was queued.')
  if (new Set(uploadIds).size !== uploadIds.length || new Set(shipmentIds).size !== shipmentIds.length) return no('An upload or a parcel is named twice. Nothing was queued.')
  const uploadFields = { id: true, shipmentId: true, channel: true, status: true, lastError: true, lastErrorCode: true } as const
  const uploads: Upload[] = uploadIds.length ? await prisma.trackingMessageLog.findMany({ where: { id: { in: uploadIds } }, select: uploadFields }) : []
  const shipments = await prisma.shipment.findMany({
    where: { id: { in: [...shipmentIds, ...uploads.map((u) => u.shipmentId)] }, deletedAt: null },
    select: {
      id: true, status: true, trackingNumber: true,
      order: { select: { id: true, channel: true, channelOrderId: true, fulfillmentMethod: true, ebayMetadata: true, etsyMetadata: true } },
      trackingMessageLogs: { select: uploadFields },
    },
  })
  if (!shipments.length) return no('Upload or shipment not found. Nothing was queued.')
  const send: Sending[] = []
  const skipped: Array<{ id: string; reason: string }> = []
  const judge = async (id: string, upload: Upload | null, shipmentId: string | undefined) => {
    const skip = (reason: string) => { skipped.push({ id, reason }) }
    const shipment = shipments.find((s) => s.id === shipmentId)
    if (!shipment) return skip('not found')
    const { order } = shipment
    if (!order) return skip('the shipment has no order')
    const others = shipment.trackingMessageLogs.filter((u) => u.channel === order.channel && u.id !== upload?.id)
    if (upload?.status === 'SUCCESS' || others.some((u) => u.status === 'SUCCESS')) return skip('the shop has this tracking number already')
    if (upload && !(RETRYABLE_STATUSES as readonly string[]).includes(upload.status)) return skip('it is on its way to the shop now')
    if (others.some((u) => (ACTIVE_TRACKING_STATUSES as readonly string[]).includes(u.status))) return skip(upload ? 'a newer upload of this parcel is open' : 'it has an upload already: name the upload (uploadIds)')
    if (!upload && others.length) return skip('its upload was given up: name the upload (uploadIds)')
    if (!shipment.trackingNumber) return skip('it has no tracking number')
    if (!(LEFT_STATUSES as readonly string[]).includes(shipment.status)) return skip(`it has not left yet (${shipment.status})`)
    if (!(TRACKING_UPLOAD_CHANNELS as readonly string[]).includes(order.channel)) return skip(`Nexus sends no tracking numbers to ${order.channel}`)
    if (await amazonFulfilledRefusal(prisma, order)) return skip('Amazon ships this order')
    if (trackingUploadMode(order.channel).startsWith('off')) return skip(`sending to ${order.channel} is switched off: nothing would be sent`)
    if (shopSaysShipped(order)) return skip(`${order.channel} says the order is shipped already: a second confirmation could reach the buyer`)
    if (upload && shopMayHaveIt(upload)) return skip(`${order.channel} gave no clear answer the last time, so it may have the number already: a person looks at the order there first, then sends it from Outbound › Tracking`)
    send.push({ uploadId: upload?.id ?? null, shipmentId: shipment.id, orderNumber: order.channelOrderId, channel: order.channel, trackingNumber: shipment.trackingNumber, lastError: upload?.lastError ?? null })
  }
  for (const id of uploadIds) {
    const upload = uploads.find((u) => u.id === id) ?? null
    await judge(id, upload, upload?.shipmentId)
  }
  for (const id of shipmentIds) {
    if (send.some((s) => s.shipmentId === id)) skipped.push({ id, reason: 'its upload is named too' })
    else await judge(id, null, id)
  }
  if (!send.length) return no(`Nothing to send: ${skipped.slice(0, 10).map((s) => `${s.id} (${s.reason})`).join('; ')}${skipped.length > 10 ? `; and ${skipped.length - 10} more` : ''}. Nothing was queued.`)
  return {
    ok: true,
    preview: {
      action: 'resend-tracking', send, skipped, count: send.length,
      modes: Object.fromEntries([...new Set(send.map((s) => s.channel))].sort().map((channel) => [channel, trackingUploadMode(channel)])),
      note: 'Nexus puts each tracking number in its queue and sends it to the shop in the next minutes. The shop can tell the buyer. It cannot be taken back.',
    },
  }
}

const resendTracking: AgentTool = {
  ...contract,
  name: 'resend-tracking',
  title: 'Send tracking numbers to the shop again',
  input: z.object({
    uploadIds: idList('failed uploads to send again: uploadId from outbound-today, view tracking'),
    shipmentIds: idList('parcels that left but have no upload: shipmentId from outbound-today, view tracking_missing'),
  }),
  requires: [F.outboundManage] as const,
  riskTier: 'medium',
  description:
    'Send tracking numbers of this business to the shop (Amazon, eBay, Shopify, Etsy) again: uploads that failed, and parcels that left with no upload. A parcel is '
    + 'skipped, with the reason, when the shop has its number already, when the shop may have it (no clear answer the last time), when it has not left, and when Amazon '
    + 'ships the order. Always waits for a person to approve it in Nexus; it cannot be undone, because the shop can tell the buyer. After it ran, read outbound-today '
    + '(view tracking) to see what the shop answered.',
  handler: (args) => previewResend(args as ResendArgs),
  async execute(args, ctx) {
    const fresh = await previewResend(args as ResendArgs)
    if (!fresh.ok) return fresh
    const stale = staleRefusal(ctx.approvedPreview, fresh.preview, ['send', 'modes'], 'an upload')
    if (stale) return no(stale)
    const { send } = fresh.preview as { send: Sending[] }
    const by = ctx.userId ?? 'claude'
    const again = send.flatMap((s) => s.uploadId ?? [])
    const first = send.flatMap((s) => (s.uploadId ? [] : [s.shipmentId]))
    const failed: Array<{ id: string; error: string }> = []
    if (again.length) failed.push(...(await retryTrackingUploads(again, by)).skipped.map((s) => ({ id: s.id, error: s.reason })))
    if (first.length) failed.push(...(await sendMissingTrackingUploads(first, by)).results.flatMap((r) => (r.queued ? [] : [{ id: r.shipmentId, error: (r as { reason: string }).reason }])))
    const queued = send.filter((s) => !failed.some((f) => f.id === (s.uploadId ?? s.shipmentId)))
    if (!queued.length) return no(`Nothing was sent: ${failed.map((f) => `${f.id} (${f.error})`).join('; ')}`)
    return {
      ok: true,
      data: { queued: queued.length, failed, note: 'Queued. Nexus sends them in the next minutes: read outbound-today (view tracking) for the answer of the shop.' },
      change: { before: { uploads: again }, after: { queued: queued.map((s) => ({ shipmentId: s.shipmentId, channel: s.channel, trackingNumber: s.trackingNumber })) } },
    }
  },
}

/* ── update-mcf-shipment ──────────────────────────────────────────────────────────────────────── */

const MCF_ACTIONS = ['refresh', 'cancel'] as const
interface McfArgs { action: (typeof MCF_ACTIONS)[number]; mcfShipmentId: string; reason?: string }
type McfView = { mcfShipmentId: string; orderNumber: string; channel: string; amazonOrderId: string; status: string; shippedAt: string | null; trackingNumber: string | null }

async function readMcf(id: string): Promise<McfView | null> {
  const row = await prisma.mCFShipment.findFirst({
    where: { id },
    select: { id: true, amazonFulfillmentOrderId: true, status: true, shippedAt: true, trackingNumber: true, order: { select: { channel: true, channelOrderId: true } } },
  })
  return row && { mcfShipmentId: row.id, orderNumber: row.order.channelOrderId, channel: row.order.channel, amazonOrderId: row.amazonFulfillmentOrderId, status: row.status, shippedAt: row.shippedAt?.toISOString() ?? null, trackingNumber: row.trackingNumber }
}

async function previewMcf(a: McfArgs): Promise<ToolResult> {
  const shipment = await readMcf(a.mcfShipmentId)
  if (!shipment) return no('MCF shipment not found. Nothing was queued.')
  if (a.action === 'refresh' && a.reason) return no('reason is only for cancel. Nothing was queued.')
  if ((MCF_DONE_STATUSES as readonly string[]).includes(shipment.status)) return no(`This Amazon order is ended already (${shipment.status}). Nothing was queued.`)
  if (resolveMcfAdapter() === unconfiguredAdapter) return no('Nexus is not connected to Amazon Multi-Channel Fulfilment, so Amazon cannot be asked. Nothing was queued.')
  // After a cancel the order is ours to ship: why a person must look at it is said here.
  const order = a.action === 'cancel' ? (await prisma.mCFShipment.findFirst({ where: { id: a.mcfShipmentId }, select: { order: { select: { id: true, channelOrderId: true } } } }))?.order : null
  const asks = await readAsks([order])
  if (order) asks.goesOn(order)
  return {
    ok: true,
    preview: {
      action: a.action, shipment, ...(a.reason ? { reason: a.reason } : {}), ...asks.fields(),
      summary: a.action === 'refresh'
        ? `Nexus reads order ${shipment.orderNumber} from Amazon and writes down its state, carrier and tracking number.`
        : `Amazon is asked to cancel order ${shipment.orderNumber}. It can say no when it packs the order already.`,
      note: a.action === 'refresh'
        ? 'When Amazon says it shipped the order, Nexus takes the units out of the FBA stock it counts. When Amazon says it is cancelled, the order goes back to your own warehouse, which then holds units for it.'
        : 'After the cancel, the order goes back to your own warehouse, which holds units for it: you ship it yourself. Claude cannot give it to Amazon again. No FBA quantity is sent to Amazon.',
    },
  }
}

/** A cancel that failed: what is known about it, in plain words. */
function cancelFailure(error: unknown): string {
  if (error instanceof McfCancelError && error.code === 'AMAZON_REFUSED') return `Amazon refused the cancel: ${error.message}. Nothing changed.`
  if ((error as { name?: string } | null)?.name === 'GatewayRefusal' || /^HTTP 429\b/.test(words(error))) return `Amazon was not asked or had no room for the request: ${words(error)}. Nothing changed: try later.`
  return `Amazon gave no clear answer: ${words(error)}. The order can be cancelled at Amazon or not. Use action refresh to read its state before anybody cancels it again or ships it.`
}

const updateMcfShipment: AgentTool = {
  ...contract,
  name: 'update-mcf-shipment',
  title: 'Update an order Amazon ships for us',
  input: z.object({
    action: z.enum(MCF_ACTIONS).describe('refresh (read its state from Amazon now) or cancel (ask Amazon to stop it)'),
    mcfShipmentId: z.string().trim().min(1).max(64).describe('mcfShipmentId from mcf-shipments'),
    reason: z.string().trim().min(1).max(200).optional().describe('cancel: why, kept in Nexus'),
  }),
  requires: [F.inventoryAdjust] as const,
  riskTier: 'high',
  description:
    'One order of this business from another shop that Amazon ships from FBA stock (Multi-Channel Fulfilment). refresh: read its state, carrier and tracking number from Amazon now '
    + '(Nexus does this by itself every 15 minutes). cancel: ask Amazon to stop it; then the order goes back to the own warehouse. Read mcf-shipments first. Always waits for a '
    + 'person to approve it in Nexus; it cannot be undone. No tool makes such an order.',
  handler: (args) => previewMcf(args as unknown as McfArgs),
  async execute(args, ctx) {
    const a = args as unknown as McfArgs
    const fresh = await previewMcf(a)
    if (!fresh.ok) return fresh
    const stale = staleRefusal(ctx.approvedPreview, fresh.preview, ['action', 'shipment', 'reason'], 'the order')
    if (stale) return no(stale)
    const before = (fresh.preview as { shipment: McfView }).shipment
    let warning: string | undefined
    if (a.action === 'refresh') {
      try {
        await syncMCFStatus(resolveMcfAdapter(), before.amazonOrderId)
      } catch (error) {
        return no(`${isAmazonRefusal(error) ? 'Amazon refused the read' : 'Amazon gave no answer'}: ${words(error)}. The state in Nexus is as it was.`)
      }
    } else {
      try {
        await cancelMCFShipment(resolveMcfAdapter(), before.amazonOrderId, a.reason)
      } catch (error) {
        if (!(error instanceof McfCancelError) || error.code !== 'HANDBACK_FAILED') return no(cancelFailure(error))
        warning = `Amazon cancelled the order, but Nexus could not give it back to your warehouse: ${error.message}. Check the order and its held units before you ship it.`
      }
    }
    const after = (await readMcf(before.mcfShipmentId)) ?? before
    if (a.action === 'cancel' && !warning && after.status !== 'CANCELLED') return no(`Not cancelled: the order is ${after.status} at Amazon now.`)
    return { ok: true, data: { action: a.action, shipment: after, ...(warning ? { warning } : {}) }, change: { before: { action: a.action, shipment: before }, after: { shipment: after } } }
  },
}

export const CARRIER_CHANGE_TOOLS: AgentTool[] = [resendTracking, updateMcfShipment]

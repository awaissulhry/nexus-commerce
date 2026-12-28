/**
 * "Send 12 changes again?" — the look before: how many go and where, how many stay behind and why, some of those by name. It
 * asks the very same rules as the press (`queue-retry.service.ts`, `POST /api/outbound-queue/bulk-retry`), and reads only.
 */
import { placeName } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import { planQueueRetryNamed, type LeftOutReason, type QueueRetryFilter } from '../sync-logs/queue-retry.service.js'
import { channelName } from './cause.js'
import { changeOfRow, marketCurrencies } from './faults.js'

export interface SendAgainAsk { ids?: string[]; filter?: QueueRetryFilter }
export interface LeftLine { id: string; reason: LeftOutReason; name: string; photo: string | null; label: string; from: string | null; to: string | null; currency: string | null; at: string }
export interface SendAgainLook {
  count: number
  kinds: { price: number; stock: number; other: number }
  /** "eBay · Main shop". */
  goesTo: string[]
  leftOut: Partial<Record<LeftOutReason, number>>
  left: LeftLine[]
  more: boolean
  /** Send it back with the press: only rows that had failed by now go. */
  askedAt: string
}
const LEFT_SHOWN = 5

export async function lookSendAgain(ask: SendAgainAsk): Promise<SendAgainLook> {
  const askedAt = new Date()
  const plan = await planQueueRetryNamed({ ...ask, askedAt })
  const [goes, left, currencies] = await Promise.all([
    prisma.outboundSyncQueue.findMany({ where: { id: { in: plan.goes } }, select: { targetChannel: true, channelConnectionId: true, channelListing: { select: { channelConnection: { select: { accountLabel: true, displayName: true } } } } } }),
    prisma.outboundSyncQueue.findMany({ where: { id: { in: plan.stays.slice(0, LEFT_SHOWN).map((s) => s.id) } }, select: { id: true, targetChannel: true, targetRegion: true, syncType: true, payload: true, createdAt: true, productId: true, channelListing: { select: { productId: true, marketplace: true } } } }),
    marketCurrencies(),
  ])
  const accounts = await prisma.channelConnection.findMany({ where: { id: { in: goes.map((g) => g.channelConnectionId).filter((id): id is string => !!id) } }, select: { id: true, accountLabel: true, displayName: true } })
  const faces = await lineProducts(left.map((l) => l.channelListing?.productId ?? l.productId))
  const label = { price: 'Price', stock: 'Stock', other: 'Texts and data' } as const
  return {
    count: plan.count, kinds: plan.kinds, leftOut: plan.leftOut, more: plan.more, askedAt: askedAt.toISOString(),
    goesTo: [...new Set(goes.map((g) => { const a = accounts.find((x) => x.id === g.channelConnectionId) ?? g.channelListing?.channelConnection; const name = a?.accountLabel?.trim() || a?.displayName?.trim(); return [channelName(g.targetChannel), name].filter(Boolean).join(' · ') }))],
    left: left.map((l) => {
      const market = l.channelListing?.marketplace ?? l.targetRegion
      const face = productOf(faces, l.channelListing?.productId ?? l.productId), change = changeOfRow(l, currencies.get(`${l.targetChannel}|${market}`) ?? null)
      return { id: l.id, reason: plan.stays.find((s) => s.id === l.id)!.reason, name: face.title ?? placeName(l.targetChannel, market), photo: face.thumbnailUrl, label: label[change.kind], from: change.from, to: change.to, currency: change.currency, at: l.createdAt.toISOString() }
    }),
  }
}

/**
 * Discounts that were ended in Nexus and still run on eBay: until 24 December 2026 "End" changed only the row here, and
 * buyers kept the discount. They are SHOWN on Sales and offers and wait for a person; nothing ends them by itself.
 */
import prisma from '../../../db.js'
import { auditLogService } from '../../audit-log.service.js'
import { endMarkdownOnEbay, stillOnEbay } from '../../ebay-markdown.service.js'
import { endVolumePromotion } from '../../ebay-volume-pricing-push.service.js'
import { forgetPrices } from '../prices/prices-read.js'
import { offerMoments } from '../sale-days.js'
import { followMarkdown } from './sale-records.js'

export interface Leftovers { count: number; ids: string[]; names: string[]; words: string }
const OURS = { status: { in: ['ENDED', 'CANCELLED'] }, externalPromotionId: { not: null } }

export async function findLeftovers(now = new Date()): Promise<Leftovers | null> {
  const [markdowns, volumes] = await Promise.all([
    prisma.ebayMarkdown.findMany({ where: OURS, select: { id: true, status: true, externalPromotionId: true, endDate: true, channelListing: { select: { product: { select: { name: true } } } } }, take: 1000 }),
    prisma.ebayVolumePromotion.findMany({ where: OURS, select: { id: true, status: true, externalPromotionId: true, startDate: true, endDate: true, marketplace: true, name: true }, take: 1000 }),
  ])
  const left = [
    ...markdowns.filter((m) => stillOnEbay(m, now)).map((m) => ({ id: `markdown:${m.id}`, name: m.channelListing.product?.name ?? 'A listing' })),
    ...volumes.filter((v) => stillOnEbay({ ...v, ...offerMoments(v, v.marketplace) }, now)).map((v) => ({ id: `volume:${v.id}`, name: v.name })),
  ]
  if (!left.length) return null
  return { count: left.length, ids: left.map((l) => l.id), names: [...new Set(left.map((l) => l.name))].slice(0, 5), words: left.length === 1 ? '1 discount still runs on eBay although it ended here.' : `${left.length} discounts still run on eBay although they ended here.` }
}

/** "End them": on eBay, one after the other. What eBay does not end stays in the list, with its words. */
export async function endLeftovers(ids: readonly string[], by: string | null, now = new Date()): Promise<{ ended: number; failed: string[] }> {
  const wanted = new Set(ids)
  const failed: string[] = []
  let ended = 0
  for (const id of ((await findLeftovers(now))?.ids ?? []).filter((own) => wanted.has(own))) {
    const [kind, own] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
    const answer = kind === 'markdown' ? await endMarkdownOnEbay(prisma as never, own, 'ENDED', now) : await endVolumePromotion(prisma as never, own, now)
    if (answer.ok === false) failed.push(answer.error)
    else { ended++; if (kind === 'markdown') await followMarkdown(own, now) }
  }
  if (ended || failed.length) await auditLogService.write({ userId: by, entityType: 'PriceSale', entityId: 'leftovers', action: 'end', before: null, after: { ended, failed } } as never)
  if (ended) forgetPrices()
  return { ended, failed }
}

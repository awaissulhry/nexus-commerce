/**
 * "End now" and its Undo for the rows of the list that are no `PriceSale`: a sale typed on listings, an event that has not
 * begun, "buy more" on eBay, and a price change planned for a later day. Each one ends where it lives.
 */
import prisma from '../../../db.js'
import { auditLogService } from '../../audit-log.service.js'
import { endVolumePromotion } from '../../ebay-volume-pricing-push.service.js'
import { priceTable } from '../prices/prices-read.js'
import { endPromotion, PromotionError } from '../promotion.service.js'
import { cancelScheduledChange, ScheduledChangeError } from '../scheduled-price.service.js'
import { SaleAskError } from './sale-plan.js'
import { adoptTyped } from './sale-records.js'
import { endSale, type EndAnswer, type SaleAnswer } from './sale-write.js'

const EVENT = 'RetailEvent'

export async function endOther(id: string, listingIds: readonly string[], by: string | null, now = new Date()): Promise<EndAnswer | null> {
  const at = id.indexOf(':')
  const [kind, own] = [id.slice(0, at), id.slice(at + 1)]
  const words = (error: unknown): never => { if (error instanceof PromotionError || error instanceof ScheduledChangeError) throw new SaleAskError(error.message); throw error }
  switch (kind) {
    // It becomes a sale of the list first: so it ends the same way and can be started again.
    case 'typed': return endSale(await adoptTyped(listingIds, await priceTable({ fresh: true, now }), by), by, now)
    case 'event': {
      const running = await prisma.retailEventPriceAction.findMany({ where: { eventId: own, isActive: true }, select: { id: true } })
      await endPromotion(own).catch(words)
      // Kept for the Undo: only the discounts that ran.
      await auditLogService.write({ userId: by, entityType: EVENT, entityId: own, action: 'end', before: null, after: { discounts: running.length }, metadata: { ended: running.map((d) => d.id) } })
      return { ended: true, undoId: id, failed: [] }
    }
    case 'change': await cancelScheduledChange(own).catch(words); return { ended: true, undoId: id, failed: [] }
    case 'buymore': {
      const ended = await endVolumePromotion(prisma as never, own, now)
      if (ended.ok === false) return ended.status === 404 ? null : { ended: false, undoId: null, failed: [{ sku: '', column: 'EBAY', words: ended.error }] }
      return { ended: true, undoId: null, failed: [] }
    }
    default: return null
  }
}

export async function undoOther(id: string, by: string | null, now = new Date()): Promise<SaleAnswer | null> {
  const at = id.indexOf(':')
  const [kind, own] = [id.slice(0, at), id.slice(at + 1)]
  const back: SaleAnswer = { saleId: null, count: 1, left: [], low: [], refused: [] }
  if (kind === 'change') {
    const { count } = await prisma.scheduledProductChange.updateMany({ where: { id: own, status: 'CANCELLED', scheduledFor: { gt: now } }, data: { status: 'PENDING' } })
    if (!count) throw new SaleAskError('Its day is over. Plan it again.')
    return back
  }
  if (kind === 'event') {
    const kept = await prisma.auditLog.findFirst({ where: { entityType: EVENT, entityId: own, action: 'end' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { metadata: true } })
    const ended = (kept?.metadata as { ended?: string[] } | null)?.ended
    if (!ended) throw new SaleAskError('Nexus does not know any more which discounts of this event ran. Make a new sale.')
    const { count } = await prisma.retailEvent.updateMany({ where: { id: own, isActive: false, endDate: { gte: new Date(now.getTime() - 86_400_000) } }, data: { isActive: true } })
    if (!count) throw new SaleAskError('This event is over. Make a new sale.')
    await prisma.retailEventPriceAction.updateMany({ where: { eventId: own, id: { in: ended } }, data: { isActive: true } })
    await auditLogService.write({ userId: by, entityType: EVENT, entityId: own, action: 'undo-end', before: null, after: { discounts: ended.length } })
    return back
  }
  return null
}

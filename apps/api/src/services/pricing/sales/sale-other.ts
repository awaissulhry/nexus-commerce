/**
 * "End now" and its Undo for the rows of the list that are no `PriceSale`: a sale typed on listings, an event that has not
 * begun, "buy more" on eBay, and a price change planned for a later day. Each one ends where it lives.
 */
import prisma from '../../../db.js'
import { endVolumePromotion } from '../../ebay-volume-pricing-push.service.js'
import { priceTable } from '../prices/prices-read.js'
import { endPromotion, PromotionError } from '../promotion.service.js'
import { cancelScheduledChange, ScheduledChangeError } from '../scheduled-price.service.js'
import { SaleAskError } from './sale-plan.js'
import { adoptTyped } from './sale-records.js'
import { endSale, type EndAnswer, type SaleAnswer } from './sale-write.js'

export async function endOther(id: string, listingIds: readonly string[], by: string | null, now = new Date()): Promise<EndAnswer | null> {
  const at = id.indexOf(':')
  const [kind, own] = [id.slice(0, at), id.slice(at + 1)]
  const words = (error: unknown): never => { if (error instanceof PromotionError || error instanceof ScheduledChangeError) throw new SaleAskError(error.message); throw error }
  switch (kind) {
    // It becomes a sale of the list first: so it ends the same way and can be started again.
    case 'typed': return endSale(await adoptTyped(listingIds, await priceTable({ fresh: true, now }), by), by, now)
    case 'event': await endPromotion(own).catch(words); return { ended: true, undoId: id, failed: [] }
    case 'change': await cancelScheduledChange(own).catch(words); return { ended: true, undoId: id, failed: [] }
    case 'buymore': {
      const ended = await endVolumePromotion(prisma as never, own, now)
      if (!ended.ok && ended.status === 404) return null
      return ended.ok ? { ended: true, undoId: null, failed: [] } : { ended: false, undoId: null, failed: [{ sku: '', column: 'EBAY', words: ended.error }] }
    }
    default: return null
  }
}

export async function undoOther(id: string, _by: string | null, now = new Date()): Promise<SaleAnswer | null> {
  const at = id.indexOf(':')
  const [kind, own] = [id.slice(0, at), id.slice(at + 1)]
  const back: SaleAnswer = { saleId: null, count: 1, left: [], low: [], refused: [] }
  if (kind === 'change') {
    const { count } = await prisma.scheduledProductChange.updateMany({ where: { id: own, status: 'CANCELLED', scheduledFor: { gt: now } }, data: { status: 'PENDING' } })
    if (!count) throw new SaleAskError('Its day is over. Plan it again.')
    return back
  }
  if (kind === 'event') {
    const { count } = await prisma.retailEvent.updateMany({ where: { id: own, isActive: false, endDate: { gte: new Date(now.getTime() - 86_400_000) } }, data: { isActive: true } })
    if (!count) throw new SaleAskError('This event is over. Make a new sale.')
    await prisma.retailEventPriceAction.updateMany({ where: { eventId: own }, data: { isActive: true } })
    return back
  }
  return null
}

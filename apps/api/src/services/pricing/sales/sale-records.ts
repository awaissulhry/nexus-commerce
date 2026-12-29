/**
 * Sales that were not made in the sale window, written down as sales all the same, so that there is ONE list and one truth:
 *   - an event's price action, when the promotion timer puts it on a listing (`promotion-scheduler.service.ts`);
 *   - an eBay markdown from the old page or from Claude (`EbayMarkdown`): copied once, by its id; running it again copies nothing;
 *   - a sale typed on a listing (the Studio, a file), when a person ends it from the list: then its Undo works too.
 * Nothing here sends anything.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import type { PriceSize, PriceTable } from '../prices/prices-read.js'
import { SaleAskError } from './sale-plan.js'

export async function noteEventSale(input: {
  action: { id: string; action: string; value: unknown }
  event: { id: string; name: string; startDate: Date; endDate: Date }
  listing: { id: string; productId: string; channel: string; marketplace: string; sku: string; currency: string; was: number; sale: number }
}): Promise<void> {
  const { action, event, listing } = input
  const madeFrom = `action:${action.id}`
  const percent = action.action === 'PERCENT_OFF'
  const known = await prisma.priceSale.findFirst({ where: { madeFrom }, select: { id: true, lines: { where: { channelListingId: listing.id }, select: { id: true } } } })
  const line = {
    channelListingId: listing.id, productId: listing.productId, sku: listing.sku, channel: listing.channel, marketplace: listing.marketplace, currency: listing.currency, way: 'AMAZON',
    wasPrice: listing.was, salePrice: listing.sale, state: 'SENT', startedAt: event.startDate,
  }
  if (known) { if (!known.lines.length) await prisma.priceSaleLine.create({ data: { ...line, saleId: known.id } }); return }
  await prisma.priceSale.create({ data: {
    name: event.name, how: percent ? 'PERCENT' : 'PRICE', value: Number(action.value), currency: percent ? null : listing.currency, firstDay: event.startDate, lastDay: event.endDate, source: 'EVENT', eventId: event.id, madeFrom,
    lines: { create: line },
  } })
}

export async function noteEventSaleEnd(eventId: string, listingId: string, now = new Date()): Promise<void> {
  await prisma.priceSaleLine.updateMany({ where: { channelListingId: listingId, state: { in: ['PLANNED', 'SENT', 'ON'] }, sale: { eventId } }, data: { state: 'ENDED', endedAt: now } })
  await prisma.priceSale.updateMany({ where: { eventId, endedAt: null, lines: { none: { state: { in: ['PLANNED', 'SENT', 'ON'] } } } }, data: { endedAt: now } })
}

const STATE: Record<string, { state: string; words: string | null }> = {
  DRAFT: { state: 'REFUSED', words: 'A draft. It was never sent to eBay.' }, FAILED: { state: 'REFUSED', words: null }, SCHEDULED: { state: 'SENT', words: null }, ACTIVE: { state: 'SENT', words: null },
  ENDED: { state: 'ENDED', words: null }, CANCELLED: { state: 'ENDED', words: null },
}
/** eBay markdowns without a sale get one. Counted; a second run copies 0. */
export async function adoptMarkdowns(): Promise<{ copied: number }> {
  const lost = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT m.id FROM "EbayMarkdown" m
     WHERE NOT EXISTS (SELECT 1 FROM "PriceSaleLine" l WHERE l."markdownId" = m.id) AND NOT EXISTS (SELECT 1 FROM "PriceSale" s WHERE s."madeFrom" = 'markdown:' || m.id)
     ORDER BY m."createdAt" LIMIT 500`
  if (!lost.length) return { copied: 0 }
  const rows = await prisma.ebayMarkdown.findMany({ where: { id: { in: lost.map((r) => r.id) } }, include: { channelListing: { select: { id: true, productId: true, marketplace: true, product: { select: { sku: true, name: true } } } } } })
  let copied = 0
  for (const m of rows) {
    const s = STATE[m.status] ?? { state: 'REFUSED', words: m.status }
    const never = m.status === 'SCHEDULED' && !m.externalPromotionId
    const ended = s.state === 'ENDED' || (m.endDate !== null && m.endDate <= new Date())
    const percent = m.discountType === 'PERCENTAGE'
    try {
      await prisma.priceSale.create({ data: {
        name: `Markdown ${m.channelListing.product?.sku ?? ''}`.trim(), how: percent ? 'PERCENT' : 'PRICE', value: m.discountValue, currency: percent ? null : m.currency, firstDay: m.startDate, lastDay: m.endDate, source: 'BEFORE', madeFrom: `markdown:${m.id}`,
        createdAt: m.createdAt, ...(ended ? { endedAt: m.endDate ?? m.updatedAt } : {}),
        lines: { create: {
          channelListingId: m.channelListing.id, productId: m.channelListing.productId, sku: m.channelListing.product?.sku ?? '', channel: 'EBAY', marketplace: m.channelListing.marketplace, currency: m.currency, way: 'EBAY', wasPrice: m.originalPrice, salePrice: m.markdownPrice,
          state: never ? 'REFUSED' : ended ? 'ENDED' : s.state, words: never ? 'It was never sent to eBay.' : m.lastSyncError ?? s.words, markdownId: m.id, startedAt: m.externalPromotionId ? m.startDate : null, endedAt: ended ? m.endDate ?? m.updatedAt : null,
        } },
      } as Prisma.PriceSaleUncheckedCreateInput })
      copied++
    } catch (error) {
      // Two people opened the list at once: the other one copied it.
      if ((error as { code?: string }).code !== 'P2002') throw error
    }
  }
  return { copied }
}

/**
 * A markdown was made, sent or ended by the old page or by Claude: its sale says the same at once. The one place that keeps
 * `PriceSaleLine` and `EbayMarkdown` together for writers that do not go through `sale-write.ts`.
 */
export async function followMarkdown(id: string, now = new Date()): Promise<void> {
  const lines = await prisma.priceSaleLine.findMany({ where: { markdownId: id }, select: { id: true, saleId: true, state: true } })
  if (!lines.length) { await adoptMarkdowns(); return }
  const m = await prisma.ebayMarkdown.findUnique({ where: { id } })
  if (!m) return
  const s = STATE[m.status] ?? { state: 'REFUSED', words: m.status }
  const state = m.status === 'SCHEDULED' && !m.externalPromotionId ? 'REFUSED' : s.state
  await prisma.priceSaleLine.updateMany({ where: { markdownId: id }, data: { state, words: state === 'REFUSED' ? m.lastSyncError ?? s.words ?? 'It was never sent to eBay.' : m.lastSyncError, endedAt: state === 'ENDED' ? m.endDate ?? now : null } })
  for (const saleId of new Set(lines.map((l) => l.saleId))) {
    await prisma.priceSale.updateMany({ where: { id: saleId }, data: { lastDay: m.endDate } })
    if (state === 'ENDED') await prisma.priceSale.updateMany({ where: { id: saleId, endedAt: null, lines: { none: { state: { in: ['PLANNED', 'SENT', 'ON'] } } } }, data: { endedAt: now } })
  }
}
/** A draft that was thrown away: it was never a sale. */
export async function forgetMarkdown(id: string): Promise<void> {
  await prisma.priceSale.deleteMany({ where: { madeFrom: `markdown:${id}` } })
}

/** A sale typed on listings becomes a sale of the list. All of them must have the same days. */
export async function adoptTyped(listingIds: readonly string[], table: PriceTable, by: string | null): Promise<string> {
  const wanted = new Set(listingIds)
  const found = table.rows.flatMap((row) => row.sizes.flatMap((size: PriceSize) => Object.entries(size.cells).filter(([, c]) => wanted.has(c.listingId) && (c.sale ? !c.sale.saleId : c.next && !c.next.name)).map(([key, cell]) => ({ row, size, key, cell }))))
  if (!found.length) throw new SaleAskError('This sale is not there any more. Read the page again.')
  const windows = await (await import('../../pim/sale-window.js')).readSaleWindows(prisma as never, found.map((f) => f.cell.listingId))
  const days = windows.get(found[0].cell.listingId)
  if (!days?.start || !days.end) throw new SaleAskError('This sale has no days. Take it out on the product.')
  const currencyOf = new Map(table.columns.map((c) => [c.key, c.currency]))
  const sale = await prisma.priceSale.create({ data: {
    name: found[0].row.name.slice(0, 120), how: 'PRICE', value: (found[0].cell.sale ?? found[0].cell.next)!.priceCents / 100, currency: currencyOf.get(found[0].key) ?? 'EUR', firstDay: new Date(`${days.start}T00:00:00Z`), lastDay: new Date(`${days.end}T00:00:00Z`), source: 'PERSON', createdBy: by,
    lines: { create: found.filter((f) => { const w = windows.get(f.cell.listingId); return w?.start === days.start && w.end === days.end }).map((f) => ({
      channelListingId: f.cell.listingId, productId: f.size.productId, sku: f.size.sku, channel: f.key.split(':')[0], marketplace: f.key.split(':')[1], currency: currencyOf.get(f.key) ?? 'EUR', way: 'AMAZON',
      wasPrice: (f.cell.normalCents ?? 0) / 100, salePrice: (f.cell.sale ?? f.cell.next)!.priceCents / 100, state: 'SENT', startedAt: new Date(`${days.start}T00:00:00Z`),
    })) },
  } })
  return sale.id
}

/**
 * Change history › Product events — what the shop itself wrote down about products, listings, stock and orders (`ProductEvent`),
 * with the product by name. READ ONLY.
 */
import { Prisma } from '@prisma/client'
import { placeName } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { namesOf, whoOf, type Who } from '../channel-desk/people.js'
import { familyLineProducts, productOf } from '../supply/inbound-line-product.js'
import { fieldName, MONEY_FIELD, valueWords } from './history-words.js'

export interface EventRow { id: string; at: string; type: string; words: string; tone: 'plain' | 'good' | 'bad'; title: string; detail: string; photo: string | null; href: string | null; facts: Array<{ label: string; value: string }>; who: Who | null }
export interface EventsPage { rows: EventRow[]; total: number; page: number; pageSize: number; counts: Array<{ type: string; words: string; count: number }> }
export interface EventsQuery { type?: string; q?: string; days?: number; page?: number; pageSize?: number }

const WORDS: Record<string, string> = {
  PRODUCT_CREATED: 'Product made', PRODUCT_UPDATED: 'Product changed', PRODUCT_DELETED: 'Product deleted', IMAGES_UPDATED: 'Photos changed', BULK_OP_APPLIED: 'Changed with many others', SYNC_QUEUED: 'Waits to go to a channel', SYNC_SUCCEEDED: 'Arrived at a channel', SYNC_FAILED: 'Did not arrive',
  CHANNEL_LISTING_PUBLISHED: 'Listing published', CHANNEL_LISTING_SUPPRESSED: 'Listing hidden by the channel', FLAT_FILE_IMPORTED: 'File read in', PRICE_UPDATED: 'Price changed', STOCK_UPDATED: 'Stock changed', STOCK_ADJUSTED: 'Stock changed',
}
const GOOD = /SUCCEEDED|PUBLISHED/, BAD = /FAILED|SUPPRESSED/
export const eventWords = (type: string) => WORDS[type] ?? fieldName(type.toLowerCase())
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

export async function listProductEvents(q: EventsQuery, viewer: { userId: string | null; seesMoney: boolean }, now = new Date()): Promise<EventsPage> {
  const pageSize = Math.min(Math.max(Math.trunc(Number(q.pageSize) || 25), 1), 200), page = Math.max(1, Math.trunc(Number(q.page) || 1))
  const since = new Date(now.getTime() - Math.min(Math.max(Number(q.days) || 7, 1), 730) * 86_400_000)
  const like = q.q?.trim() ? `%${q.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null
  const where = Prisma.sql`e."createdAt" >= ${since} ${like ? Prisma.sql`AND (e."aggregateId" IN (SELECT p.id FROM "Product" p WHERE p.sku ILIKE ${like} OR p.name ILIKE ${like}) OR e."aggregateId" IN (SELECT l.id FROM "ChannelListing" l JOIN "Product" p ON p.id = l."productId" WHERE p.sku ILIKE ${like} OR p.name ILIKE ${like}) OR e.metadata->>'fileName' ILIKE ${like})` : Prisma.empty}`
  const [counted, rows] = await Promise.all([
    prisma.$queryRaw<Array<{ type: string; n: number }>>(Prisma.sql`SELECT e."eventType" AS type, COUNT(*)::int AS n FROM "ProductEvent" e WHERE ${where} GROUP BY 1 ORDER BY 2 DESC`),
    prisma.$queryRaw<Array<{ id: string; aggregateId: string; aggregateType: string; eventType: string; data: unknown; metadata: unknown; createdAt: Date }>>(Prisma.sql`SELECT e.id, e."aggregateId", e."aggregateType", e."eventType", e.data, e.metadata, e."createdAt" FROM "ProductEvent" e WHERE ${where} ${q.type ? Prisma.sql`AND e."eventType" = ${q.type}` : Prisma.empty} ORDER BY e."createdAt" DESC, e.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`),
  ])
  const ids = (type: string) => rows.filter((r) => r.aggregateType === type).map((r) => r.aggregateId)
  const listings = new Map((ids('ChannelListing').length ? await prisma.channelListing.findMany({ where: { id: { in: ids('ChannelListing') } }, select: { id: true, productId: true, channel: true, marketplace: true } }) : []).map((l) => [l.id, l]))
  const productIds = [...ids('Product'), ...[...listings.values()].map((l) => l.productId)]
  const actors = rows.map((r) => { const m = bag(r.metadata); return typeof m.userId === 'string' ? m.userId : typeof m.actor === 'string' ? m.actor : null })
  const [faces, skus, names] = await Promise.all([familyLineProducts(productIds), prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true } }).then((l) => new Map(l.map((p) => [p.id, p.sku]))), namesOf(actors)])
  const total = q.type ? counted.find((c) => c.type === q.type)?.n ?? 0 : counted.reduce((n, c) => n + c.n, 0)
  return {
    total, page, pageSize, counts: counted.map((c) => ({ type: c.type, words: eventWords(c.type), count: c.n })),
    rows: rows.map((r, i): EventRow => {
      const listing = listings.get(r.aggregateId), productId = r.aggregateType === 'Product' ? r.aggregateId : listing?.productId ?? null
      const face = productOf(faces, productId), meta = bag(r.metadata), place = listing ? placeName(listing.channel, listing.marketplace) : typeof meta.channel === 'string' ? placeName(meta.channel, typeof meta.marketplace === 'string' ? meta.marketplace : null) : null
      const facts = Object.entries({ ...bag(r.data), ...(typeof meta.fileName === 'string' ? { file: meta.fileName } : {}) }).filter(([k, v]) => v !== null && v !== '' && !/Id$|^id$|password|token|secret/i.test(k) && (viewer.seesMoney || !MONEY_FIELD.test(k)))
        .map(([k, v]) => ({ label: fieldName(k), value: v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v as Record<string, unknown>).filter(([key]) => viewer.seesMoney || !MONEY_FIELD.test(key)).map(([key, x]) => `${fieldName(key)} ${valueWords(x) ?? 'empty'}`).join(', ').slice(0, 200) : valueWords(v) ?? 'empty' })).slice(0, 12)
      return {
        id: r.id, at: r.createdAt.toISOString(), type: r.eventType, words: eventWords(r.eventType), tone: BAD.test(r.eventType) ? 'bad' : GOOD.test(r.eventType) ? 'good' : 'plain',
        title: face.title ?? (r.aggregateType === 'Order' ? 'Order' : 'Not here any more'), detail: [productId ? skus.get(productId) : null, face.variant, place].filter(Boolean).join(' · '), photo: face.thumbnailUrl,
        href: r.aggregateType === 'Order' ? `/orders?order=${encodeURIComponent(r.aggregateId)}` : productId && skus.has(productId) ? `/products/${productId}/edit/studio` : null, facts,
        who: actors[i] ? whoOf({ actor: actors[i], source: null }, names, viewer.userId) : null,
      }
    }),
  }
}

/**
 * Ads settings › Connections: every market of Amazon and eBay with what Nexus reads there, how many campaigns it may change, and when it
 * last read and changed something. Reads only: a market is read, opened and closed by the routes of the connection
 * (`/advertising/connection/…`), a campaign is let in by `/advertising/campaigns/live-writes/bulk`.
 */
import type { AdsConnectionPlace, AdsConnectionsAnswer } from '@nexus/shared/ads-settings'
import prisma from '../../../db.js'
import { listActiveConnections } from '../../connection-resolver.service.js'
import { adsMarketCode } from '../ads-markets.service.js'
import { amazonPlaces } from '../places/amazon.js'
import { ebayMarketCode, ebayPlaces } from '../places/ebay.js'

interface Counted { campaigns: number; letIn: number }
type Counts = ReadonlyMap<string, Counted>
const add = (into: Map<string, Counted>, market: string | null, campaigns: number, letIn: number) => { if (market) { const had = into.get(market) ?? { campaigns: 0, letIn: 0 }; into.set(market, { campaigns: had.campaigns + campaigns, letIn: had.letIn + letIn }) } }

/** The campaigns of Amazon that still exist: an archived one takes no change any more, let in or not. */
async function amazonCounts(): Promise<Counts> {
  const out = new Map<string, Counted>()
  for (const r of await prisma.campaign.groupBy({ by: ['marketplace', 'liveBidWritesEnabled'], where: { status: { not: 'ARCHIVED' } }, _count: { _all: true } })) add(out, adsMarketCode(r.marketplace), r._count._all, r.liveBidWritesEnabled ? r._count._all : 0)
  return out
}
/** eBay has no door for a single campaign: where changes are on, they are on for all. */
async function ebayCounts(): Promise<Counts> {
  const out = new Map<string, Counted>()
  for (const r of await prisma.ebayCampaign.groupBy({ by: ['marketplace'], where: { status: { notIn: ['ENDED', 'DELETED', 'ARCHIVED'] } }, _count: { _all: true } })) add(out, ebayMarketCode(r.marketplace), r._count._all, r._count._all)
  return out
}
async function lastChanges(channel: 'AMAZON' | 'EBAY'): Promise<ReadonlyMap<string, Date>> {
  if (channel === 'AMAZON') return new Map((await prisma.amazonAdsConnection.findMany({ where: { lastWriteAt: { not: null } }, select: { marketplace: true, lastWriteAt: true }, orderBy: { lastWriteAt: 'asc' } })).flatMap((r) => (adsMarketCode(r.marketplace) ? [[adsMarketCode(r.marketplace), r.lastWriteAt!] as const] : [])))
  const rows = await prisma.campaignAction.findMany({ where: { channel: 'EBAY', channelResponseStatus: { in: ['SUCCESS', 'PARTIAL'] }, payloadAfter: { path: ['_mode'], equals: 'live' }, entityType: 'CAMPAIGN' }, select: { entityId: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 200 }), out = new Map<string, Date>()
  const markets = new Map((await prisma.ebayCampaign.findMany({ where: { OR: [{ id: { in: rows.map((r) => r.entityId) } }, { externalCampaignId: { in: rows.map((r) => r.entityId) } }] }, select: { id: true, externalCampaignId: true, marketplace: true } })).flatMap((c) => [[c.id, c.marketplace], [c.externalCampaignId, c.marketplace]] as const))
  for (const r of rows) { const m = ebayMarketCode(markets.get(r.entityId)); if (m && !out.has(m)) out.set(m, r.createdAt) }
  return out
}

export async function readConnections(): Promise<AdsConnectionsAnswer> {
  const unread: string[] = [], part = async <T>(what: string, does: () => Promise<T>, else_: T): Promise<T> => { try { return await does() } catch { unread.push(what); return else_ } }
  const of = async (channel: 'AMAZON' | 'EBAY', source: typeof amazonPlaces, counts: () => Promise<Counts>): Promise<AdsConnectionPlace[]> => {
    const places = await source.places(), [details, counted, changed] = await Promise.all([source.details(places), counts(), part(`The last change on ${source.card.label}`, () => lastChanges(channel), new Map<string, Date>())])
    return places.filter((p) => p.market).map((p) => {
      const d = details.get(p.id), c = counted.get(p.market!) ?? { campaigns: 0, letIn: 0 }
      return { id: p.id, channel, market: p.market!, write: d?.access === 'write', why: d?.whyReadOnly ?? null, ...c, lastReadAt: d?.lastReadAt?.toISOString() ?? null, readThrough: d?.readThrough ?? null, lastChangeAt: changed.get(p.market!)?.toISOString() ?? null }
    }).sort((a, b) => b.campaigns - a.campaigns || a.market.localeCompare(b.market))
  }
  const [amazon, ebay, shops] = await Promise.all([part('The markets of Amazon', () => of('AMAZON', amazonPlaces, amazonCounts), []), part('The markets of eBay', () => of('EBAY', ebayPlaces, ebayCounts), []), part('The login of eBay', () => listActiveConnections('EBAY'), [])])
  return { places: [...amazon, ...ebay], ebay: shops.map((s) => ({ id: s.id, name: s.accountLabel ?? s.ebayStoreName ?? s.ebaySignInName ?? 'eBay', error: s.lastSyncError ?? null, readAt: s.lastSyncAt?.toISOString() ?? null })), unread }
}

/** Which campaign, ad group or portfolio an address names, and in which place it stands. */
import prisma from '../../../db.js'
import { adsPlaceId } from '@nexus/shared/ads-places'
import { adsMarketCode } from '../ads-markets.service.js'
import { storedPortfolioMarket } from '../ads-portfolio-picker.js'
import { ebayMarketCode } from '../places/ebay.js'

export interface OneAt { channel: 'AMAZON' | 'EBAY'; /** The place, `amazon-IT`. */ place: string; market: string; /** Nexus' own id of the campaign. */ campaignId: string; /** Its id at the shop. */ shopId: string | null; readAt: Date | null; groupId?: string; groupName?: string }

/** By Nexus' own id; an old link can carry the number of the shop. */
export async function campaignAt(id: string): Promise<OneAt | null> {
  const [a, e] = await Promise.all([
    prisma.campaign.findFirst({ where: { OR: [{ id }, { externalCampaignId: id }] }, select: { id: true, marketplace: true, externalCampaignId: true, lastSyncedAt: true } }),
    prisma.ebayCampaign.findFirst({ where: { OR: [{ id }, { externalCampaignId: id }] }, select: { id: true, marketplace: true, externalCampaignId: true, lastEntitySyncAt: true } }),
  ])
  if (a) { const market = adsMarketCode(a.marketplace); return market ? { channel: 'AMAZON', place: adsPlaceId('AMAZON', market), market, campaignId: a.id, shopId: a.externalCampaignId, readAt: a.lastSyncedAt } : null }
  const market = e && ebayMarketCode(e.marketplace)
  return e && market ? { channel: 'EBAY', place: adsPlaceId('EBAY', market), market, campaignId: e.id, shopId: e.externalCampaignId, readAt: e.lastEntitySyncAt } : null
}

export async function groupAt(id: string): Promise<OneAt | null> {
  const [a, e] = await Promise.all([
    prisma.adGroup.findFirst({ where: { OR: [{ id }, { externalAdGroupId: id }] }, select: { id: true, name: true, campaignId: true } }),
    prisma.ebayAdGroup.findFirst({ where: { OR: [{ id }, { externalAdGroupId: id }] }, select: { id: true, name: true, campaignId: true } }),
  ])
  const g = a ?? e
  const at = g && await campaignAt(g.campaignId)
  return at ? { ...at, groupId: g.id, groupName: g.name } : null
}

export async function portfolioAt(id: string): Promise<{ id: string; place: string; market: string; readAt: Date | null } | null> {
  const p = await prisma.amazonAdsPortfolio.findFirst({ where: { externalPortfolioId: id }, orderBy: { updatedAt: 'desc' }, select: { profileId: true, lastSyncedAt: true } })
  if (!p) return null
  const [profiles, inside] = await Promise.all([
    prisma.amazonAdsConnection.findMany({ select: { profileId: true, marketplace: true } }),
    prisma.campaign.findFirst({ where: { portfolioId: id }, select: { marketplace: true } }),
  ])
  const market = adsMarketCode(storedPortfolioMarket(p.profileId, new Map(profiles.map((c) => [c.profileId, c.marketplace]))) ?? inside?.marketplace)
  return market ? { id, place: adsPlaceId('AMAZON', market), market, readAt: p.lastSyncedAt } : null
}

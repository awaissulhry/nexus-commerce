/**
 * The default bid of a Sponsored Products ad group, read from Amazon (v3 `/sp/adGroups/list`, through the channel gateway
 * like every ads call: ads-api-client.ts).
 *
 * The export the other syncs read does not carry it, so an ad group made in Seller Central got a guess of 50 cents in
 * Nexus. The first stop remembered the guess, and the first give-back sent it to Amazon as the bid.
 * Now a new ad group is read when it arrives (ads-v1-sync.service.ts) and every ad group once an hour with its keywords
 * (ads-keyword-list-sync.service.ts). One not read yet holds 0, which every writer reads as "not known": it is neither
 * lowered nor remembered until it is read.
 *
 * An edit on its way is held back (ads-sync-hold-back.ts), and a stop's low bid is never taken for the normal one
 * (low-bid-memory.ts keepStopMemory).
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { listAdGroupsV3, type AdsRegion } from './ads-api-client.js'
import { syncHoldBack } from './ads-sync-hold-back.js'
import { SYNC_BID_SELECT_AD_GROUP, keepStopMemory } from './low-bid-memory.js'

const CHUNK = 40

/** Read these campaigns' ad group default bids at Amazon and keep them. Never throws: what cannot be read stays as it is. */
export async function syncAdGroupDefaultBids(opts: { profileId: string; region: AdsRegion; externalCampaignIds: readonly string[] }): Promise<{ read: number; updated: number }> {
  const ids = [...new Set(opts.externalCampaignIds)]
  const out = { read: 0, updated: 0 }
  for (let i = 0; i < ids.length; i += CHUNK) {
    try {
      const listed = await listAdGroupsV3({ profileId: opts.profileId, region: opts.region }, { campaignIds: ids.slice(i, i + CHUNK), states: ['ENABLED', 'PAUSED'] })
      const bidOf = new Map(listed.flatMap((g) => {
        const cents = Math.round(Number(g.defaultBid) * 100)
        return g.adGroupId && Number.isFinite(cents) && cents > 0 ? [[String(g.adGroupId), cents] as const] : []
      }))
      if (!bidOf.size) continue
      out.read += bidOf.size
      const rows = await prisma.adGroup.findMany({
        where: { externalAdGroupId: { in: [...bidOf.keys()] }, campaign: { adProduct: 'SPONSORED_PRODUCTS' } },
        select: { id: true, externalAdGroupId: true, updatedAt: true, bidsSuppressedFloorCents: true, campaign: { select: { bidsSuppressedFloorCents: true } }, ...SYNC_BID_SELECT_AD_GROUP },
      })
      const hb = await syncHoldBack('AD_GROUP')
      for (const g of rows) {
        const cents = bidOf.get(g.externalAdGroupId!)!
        if (cents === g.defaultBidCents) continue
        const data: Record<string, unknown> = await hb.without(g.id, g.updatedAt, { defaultBidCents: cents })
        await keepStopMemory('AD_GROUP', { ...g, bidCents: g.defaultBidCents }, cents, [g.bidsSuppressedFloorCents, g.campaign.bidsSuppressedFloorCents], data)
        if (!Object.keys(data).length) continue
        out.updated += (await prisma.adGroup.updateMany({ where: { id: g.id, updatedAt: g.updatedAt }, data })).count
      }
    } catch (e) {
      logger.warn('[ad-group-bids] default bids could not be read — kept as they are, read again next time', { profileId: opts.profileId, campaigns: ids.length, error: String(e).slice(0, 160) })
    }
  }
  if (out.updated) logger.info('[ad-group-bids] default bids read from Amazon', { profileId: opts.profileId, ...out })
  return out
}

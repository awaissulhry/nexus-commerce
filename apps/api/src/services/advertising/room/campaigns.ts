/**
 * GET /advertising/room/campaigns — what the list of campaigns in the Control room says beside the numbers of the Ad Manager: the limit
 * for a person's own bids, and who locked a part, when and why. Only campaigns that have one of them; no limit on how many.
 */
import type { AdsRoomCampaigns } from '@nexus/shared/ads-room'
import prisma from '../../../db.js'
import { actorNames } from '../waste/hold.js'

interface Setting { enabled?: unknown; multiple?: unknown }
/** The part of the usual price of a click that a person's own bid may reach; null: no such limit. Pure. */
export function ownLimitOf(dynamicBidding: unknown): number | null {
  const c = (dynamicBidding as { cpcCeiling?: Setting } | null)?.cpcCeiling
  return c?.enabled === true ? Number(c.multiple) || 1.5 : null
}
export async function roomCampaigns(): Promise<AdsRoomCampaigns> {
  const rows = await prisma.campaign.findMany({
    where: { status: { not: 'ARCHIVED' }, OR: [{ dynamicBidding: { path: ['cpcCeiling', 'enabled'], equals: true } }, { pinBids: true }, { pinPlacement: true }, { pinBudget: true }] },
    select: { id: true, dynamicBidding: true, pinBids: true, pinPlacement: true, pinBudget: true, pinnedBy: true, pinnedAt: true, pinNote: true },
  })
  const names = await actorNames(rows.map((r) => r.pinnedBy).filter((x): x is string => !!x)), out: AdsRoomCampaigns = { own: {}, locks: {} }
  for (const r of rows) {
    const own = ownLimitOf(r.dynamicBidding)
    if (own !== null) out.own[r.id] = own
    if (r.pinBids || r.pinPlacement || r.pinBudget) out.locks[r.id] = { by: r.pinnedBy ? names.get(r.pinnedBy) ?? null : null, at: r.pinnedAt?.toISOString() ?? null, note: r.pinNote }
  }
  return out
}

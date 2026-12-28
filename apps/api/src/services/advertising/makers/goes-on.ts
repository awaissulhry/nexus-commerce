/**
 * A start at Amazon whose server ended in the middle, taken up again. What it made stands, at Amazon and in Nexus, and is never
 * made a second time; what is missing is made by the same launch, with the same checks:
 *
 *   a campaign  that stands is used as it is. The one that was being made when the server ended may be at Amazon without a row
 *               in Nexus: Amazon is asked for its name, and that campaign is taken. When Amazon cannot be read, nothing is sent
 *   its parts   an ad group, an ad, a keyword, a target or a "no" word that is there is not made again
 *   its rules   a rule this start made already is used
 *
 * `launchWrites` gives a launch the create functions (ads-create.service.ts): the plain ones, or these. A start that has no such
 * past goes through none of this.
 */
import { amazonSafeName, campaignNameKey } from '@nexus/shared/ads-campaign-name'
import prisma from '../../../db.js'
import type * as Creates from '../ads-create.service.js'

type Writes = typeof Creates
interface Stood { id: string; name: string; shopId: string | null; why: string | null; /** It has parts, and its bids are not the lowest: a person raised them since. */ raised: boolean }
export interface Standing {
  since: Date
  byName: ReadonlyMap<string, Stood>
  byId: ReadonlyMap<string, Stood>
  /** At Amazon, and not in Nexus yet. */
  atShop: ReadonlyMap<string, { shopId: string; budgetEur: number | null; enabled: boolean }>
}
/** Amazon could not be read, so nobody knows whether the campaign that was being made is there. */
export class CannotLook extends Error {}

const keyOf = (name: string) => campaignNameKey(amazonSafeName(name))

/**
 * What stands of a start. `ids`: what its record names; `names`: all it was asked for; `making`: the campaign it was making when
 * its server ended. `look` false: a look before the press, which asks Amazon nothing.
 */
export async function whatStands(q: { market: string; names: readonly string[]; ids: readonly string[]; since: Date; making: string | null; look?: boolean }): Promise<Standing> {
  const asked = new Set(q.names.map(keyOf))
  const rows = (await prisma.campaign.findMany({
    where: { marketplace: q.market, status: { not: 'ARCHIVED' }, OR: [{ id: { in: [...q.ids] } }, { createdAt: { gte: q.since }, OR: [...new Set(q.names.map((n) => amazonSafeName(n)))].map((n) => ({ name: { equals: n, mode: 'insensitive' as const } })) }] },
    select: { id: true, name: true, externalCampaignId: true, lastSyncError: true, bidsSuppressedAt: true, _count: { select: { adGroups: true } } }, orderBy: { createdAt: 'asc' },
  })).filter((c) => asked.has(campaignNameKey(c.name)) || q.ids.includes(c.id))
  const stood = rows.map((c): Stood => ({ id: c.id, name: c.name, shopId: c.externalCampaignId, why: c.lastSyncError, raised: c._count.adGroups > 0 && c.bidsSuppressedAt == null }))
  const byName = new Map(stood.map((c) => [campaignNameKey(c.name), c])), atShop = new Map<string, { shopId: string; budgetEur: number | null; enabled: boolean }>()
  const open = q.making && !byName.has(keyOf(q.making)) ? q.making : null
  if (open && q.look !== false) {
    const [{ adsClientContextFor }, { adsMode, listCampaignsV3 }] = await Promise.all([import('../ads-profile-resolver.js'), import('../ads-api-client.js')])
    const ctx = adsMode() === 'live' ? await adsClientContextFor(q.market) : null
    if (ctx) {
      const list = await listCampaignsV3(ctx, { states: ['ENABLED', 'PAUSED'] }).catch((e: unknown) => {
        throw new CannotLook(`Nexus ended while it made “${open}”, and Amazon cannot be read now, so nobody knows whether it is there. Nothing was sent. Try again in a minute. (${e instanceof Error ? e.message : String(e)})`)
      })
      const found = list.find((c) => c.name && campaignNameKey(c.name) === keyOf(open))
      if (found) atShop.set(keyOf(open), { shopId: String(found.campaignId), budgetEur: found.budget?.budget ?? null, enabled: String(found.state ?? '').toLowerCase() !== 'paused' })
    }
  }
  return { since: q.since, byName, byId: new Map(stood.map((c) => [c.id, c])), atShop }
}

/** The names that are taken by the start itself: no refusal. */
export const isOwn = (stands: Standing | undefined, name: string): boolean => !!stands && (stands.byName.has(keyOf(name)) || stands.atShop.has(keyOf(name)))
/** The bids of this campaign are as the start asked for them; false when a person raised them since. */
export const asStarted = (stands: Standing | undefined, campaignId: string): boolean => !stands?.byId.get(campaignId)?.raised
/** A rule this start made before its server ended. */
export const ruleOf = async (stands: Standing | undefined, name: string): Promise<{ id: string; name: string } | null> =>
  (stands ? prisma.automationRule.findFirst({ where: { name, domain: 'advertising', createdAt: { gte: stands.since } }, select: { id: true, name: true } }) : null)

export async function launchWrites(stands: Standing | undefined): Promise<Writes> {
  const own = await import('../ads-create.service.js')
  if (!stands) return own
  return {
    ...own,
    createCampaignLocal: async (input) => {
      const there = stands.byName.get(keyOf(input.name)), at = stands.atShop.get(keyOf(input.name))
      if (there) return { id: there.id, externalCampaignId: there.shopId, mode: there.shopId ? 'live' : 'local', reason: there.shopId ? null : there.why }
      return own.createCampaignLocal(at ? { ...input, standsAs: at.shopId, startEnabled: at.enabled, ...(at.budgetEur != null ? { dailyBudgetEur: at.budgetEur } : {}) } : input)
    },
    createAdGroupLocal: async (input) => {
      const g = stands.byId.has(input.campaignId) ? await prisma.adGroup.findFirst({ where: { campaignId: input.campaignId }, orderBy: { createdAt: 'asc' }, select: { id: true, externalAdGroupId: true } }) : null
      return g ? { id: g.id, externalAdGroupId: g.externalAdGroupId, notSent: g.externalAdGroupId ? null : { outcome: 'failed', reason: 'It is in Nexus, and not at Amazon' } } : own.createAdGroupLocal(input)
    },
    createProductAdLocal: async (input) => {
      const by = [...(input.asin ? [{ asin: input.asin }] : []), ...(input.sku ? [{ sku: input.sku }] : [])]
      const ad = by.length ? await prisma.adProductAd.findFirst({ where: { adGroupId: input.adGroupId, OR: by }, select: { id: true, externalAdId: true } }) : null
      return ad ? { id: ad.id, externalAdId: ad.externalAdId, notSent: ad.externalAdId ? null : { outcome: 'failed', reason: 'It is in Nexus, and not at Amazon' } } : own.createProductAdLocal(input)
    },
  }
}

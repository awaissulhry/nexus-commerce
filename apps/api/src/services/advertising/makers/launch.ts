/**
 * The start of new Amazon campaigns from a maker's page: the launch services as they are, with what a person may choose on a
 * page and nothing else. The route calls these, so three things hold for every maker of a screen, whatever its request says:
 *
 *   · the campaigns bid "down only" (ads-launch-guards.ts);
 *   · how they start is the person's own choice: at the lowest bid with the planned bids kept, at the planned bids, or paused;
 *   · the press is kept as one start (starts.ts), so it can be looked at, raised and taken back as one.
 */
import { isAdsMaker, isAdsStartAt, type AdsMaker, type AdsStartAt, type AdsStartPart } from '@nexus/shared/ads-makers'
import type { AdsActor } from '../ads-mutation.service.js'
import { SUPPRESSION_FLOOR_CENTS } from '../ads-bid-suppression.service.js'
import { campaignNamedInMarket, createCampaignLocal, createSbAdLocal, type NewCampaign, type NewSbAd } from '../ads-create.service.js'
import { downOnlyCampaigns, SCREEN_BIDDING } from '../ads-launch-guards.js'
import type { SpwLaunchBody } from '../ads-sp-wizard-launch.service.js'
import type { SingleLaunchBody } from '../ads-single-launch.service.js'
import { beginStart, endStart, keptStart, START_PARTS } from './starts.js'

/** What a page adds to a launch body. A body without `startAt` starts at its planned bids, as every launch of a screen did. */
export interface MakerPress { maker?: unknown; startAt?: unknown; key?: string | null }
const atOf = (p: MakerPress): AdsStartAt => (isAdsStartAt(p.startAt) ? p.startAt : 'full')
const makerOr = (p: MakerPress, other: AdsMaker): AdsMaker => (isAdsMaker(p.maker) ? p.maker : other)
const bornAt = (at: AdsStartAt, by: AdsActor) => (at === 'low' ? { bornSuppressed: { floorCents: SUPPRESSION_FLOOR_CENTS, by } } : at === 'paused' ? { startPaused: true } : {})
const asinsOf = (products: SpwLaunchBody['products']): string[] => [...new Set((products ?? []).flatMap((p) => (p?.asin ? [p.asin] : [])))].slice(0, 200)

export async function launchCampaigns(sent: SpwLaunchBody & MakerPress, actor: AdsActor, key: string | null) {
  const { spWizardLaunch } = await import('../ads-sp-wizard-launch.service.js')
  const { maker: _maker, startAt: _startAt, key: _key, ...plain } = sent
  const body = downOnlyCampaigns(plain) as SpwLaunchBody
  if (body.dryRun) return spWizardLaunch(body, actor)
  const asked = (body.campaigns ?? []).filter((c) => c?.name).length, at = atOf(sent)
  if (!asked) return spWizardLaunch(body, actor)
  return keptStart(
    { maker: makerOr(sent, 'super-wizard'), name: body.productGroupName?.trim() || body.campaigns![0]!.name, market: String(body.market ?? '').trim(), startAt: at, actor, asked, asins: asinsOf(body.products), key },
    (moved) => spWizardLaunch(body, actor, { ...bornAt(at, actor), onProgress: (p) => moved({ done: p.done, total: p.total, campaign: p.campaign, campaignIds: p.campaignIds }) }),
  )
}

export async function launchSingle(sent: SingleLaunchBody & MakerPress, actor: AdsActor, key: string | null) {
  const { singleLaunch } = await import('../ads-single-launch.service.js')
  const { maker: _maker, startAt: _startAt, key: _key, ...plain } = sent
  // `down` is this body's word for the strategy of `SCREEN_BIDDING`.
  const body: SingleLaunchBody = { ...plain, biddingStrategy: 'down' }
  // CC-7 — a screen launch puts its new campaign on the live-write allowlist at birth, as the other makers do; Claude's
  // create-ad-campaign (the same service) still creates it off the list.
  if (body.dryRun || !body.name?.trim()) return singleLaunch(body, actor, { allowlistAtBirth: true })
  const at = atOf(sent)
  return keptStart(
    { maker: 'single', name: body.name.trim(), market: String(body.market ?? '').trim(), startAt: at, actor, asked: 1, asins: asinsOf(body.products), key },
    () => singleLaunch(body, actor, { allowlistAtBirth: true, ...bornAt(at, actor) }),
  )
}


/**
 * The campaign itself, made alone: Sponsored Brands and Display are made piece by piece from their page (campaign, ad group,
 * ad, targets, each a keyed write of its own). With `start`, the press is kept with the parts it will need, all but the
 * campaign waiting, and the answer names the record; the page then says what became of each part.
 *
 * A look before it (`dryRun`) answers `checks` as the other launches do, and what Amazon would get: the name, the brand and,
 * for Sponsored Brands, the banner (`start.creative`), so nothing is begun that cannot be finished.
 */
export async function createFirstPart(sent: Record<string, unknown>, actor: AdsActor, key: string | null) {
  const { start, ...plain } = sent
  const input = { ...plain, biddingStrategy: SCREEN_BIDDING, userId: actor } as unknown as NewCampaign
  const press = (start && typeof start === 'object' ? start : null) as { maker?: unknown; parts?: unknown; creative?: unknown } | null
  if (input.dryRun && press) return firstPartLook(input, press.creative)
  const out = await createCampaignLocal(input)
  if (input.dryRun || !press || !isAdsMaker(press.maker) || !out.externalCampaignId) return out
  const parts = START_PARTS.safeParse([{ part: 'Campaign', state: 'made', why: null }, ...(Array.isArray(press.parts) ? press.parts : [])])
  const id = await beginStart({ maker: press.maker, name: input.name, market: input.marketplace, startAt: input.startEnabled ? 'full' : 'paused', actor, asked: 1, key })
  await endStart(id, { campaignIds: [out.id], arrived: 1, asked: 1, ...(parts.success ? { parts: parts.data as AdsStartPart[], problems: parts.data.length > 1 ? ['Its other parts are being made'] : [] } : {}) })
  return id ? { ...out, startId: id } : out
}

async function firstPartLook(input: NewCampaign, creative: unknown) {
  const refusals: string[] = [], letters: unknown[] = [], market = input.marketplace
  const taken = await campaignNamedInMarket(market, input.name)
  if (taken) refusals.push(`${market} already has a campaign named "${taken.name}"`)
  try { letters.push((await createCampaignLocal(input)).dryRun) } catch (e) {
    const why = (e as Error).message
    refusals.push(/brandEntityId/.test(why) ? `No Sponsored Brands campaign in ${market} yet, so Nexus does not know your brand there: make the first one at Amazon` : why)
  }
  if (input.type === 'SB' && creative && typeof creative === 'object') {
    const look = await createSbAdLocal({ ...(creative as NewSbAd), adGroupId: undefined, marketplace: market, dryRun: true })
    refusals.push(...(look.problems ?? []))
    if (look.wouldSend) letters.push(look.wouldSend)
  }
  return { mode: 'dry-run' as const, dryRun: true, checks: { refusals, warnings: [] }, letters }
}

/** The campaigns of an AI goal. The goal keeps what it made itself; its press stands beside the others in "Started before". */
export async function launchGoal(goalId: string, userId: string | undefined, startAt?: unknown) {
  const { materializeProductGoal } = await import('../ai-goal-materialize.service.js')
  const by = (userId ?? 'user:anonymous') as AdsActor, low = startAt === 'low'
  const result = await materializeProductGoal(goalId, userId, low ? { bornSuppressed: { floorCents: SUPPRESSION_FLOOR_CENTS, by } } : {})
  const made = result.launch.campaigns.filter((c) => c.campaignId)
  if (!made.length) return result
  const id = await beginStart({ maker: 'ai-goal', name: result.goal.name, market: result.goal.marketplace ?? '', startAt: low ? 'low' : 'full', actor: by, asked: result.launch.campaigns.length })
  await endStart(id, {
    campaignIds: made.map((c) => c.campaignId!), notAtShop: made.filter((c) => !c.externalCampaignId).map((c) => c.campaignId!),
    arrived: made.filter((c) => c.externalCampaignId).length, asked: result.launch.campaigns.length,
    problems: result.launch.campaigns.flatMap((c) => (c.status === 'live' ? [] : [`${c.name}: ${c.reason ?? c.status}`])),
  })
  return id ? { ...result, startId: id } : result
}

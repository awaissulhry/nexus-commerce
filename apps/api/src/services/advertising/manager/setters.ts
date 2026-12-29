/**
 * Who sets the bids of a line now, by the same facts and the same order as the Bids page (bid-rows.service.ts loadOwnerFacts,
 * bid-owner.ts resolveBidOwner): the hourly plan, a rule at Auto, the brain, an engine, a person, or nobody. The Bids page
 * also puts a writer first that wrote the bid in the last 7 days; a list shows who is SET UP to write it, so that a filter
 * ("who sets it: the plan") and its lines can never disagree.
 *
 * eBay has its own words: a campaign follows eBay's daily rate, a rule on autopilot, the rate finder, or nobody.
 */
import type { AdsManagerLow, AdsManagerSetBy, AdsManagerSetter } from '@nexus/shared/ads-manager'
import prisma from '../../../db.js'
import { personBidTargetIds } from '../bid-grid.service.js'
import { authorOf, resolveBidOwner, type AuthorNames, type BidOwnerKind } from '../bid-owner.js'
import { loadOwnerFacts, type TargetRow } from '../bid-rows.service.js'
import { isLifting, isStopped } from '../normal-bid.js'
import { marketsHeld } from '../../marketing/ebay-month-limit.js'
import type { Narrowed } from './line-sql.js'

const KIND: Record<BidOwnerKind, AdsManagerSetter> = { BRAIN: 'brain', RULE: 'rule', PLAN: 'plan', PERSON: 'person', ENGINE: 'engine', NONE: 'nobody' }
const named = (w: { kind: BidOwnerKind; name: string; id: string | null }) => ({ kind: KIND[w.kind], name: w.kind === 'PERSON' || w.kind === 'NONE' ? null : w.name, id: w.kind === 'PERSON' ? null : w.id })
type Owner = ReturnType<typeof resolveBidOwner>
const setBy = (o: Owner): AdsManagerSetBy => ({ ...named(o), also: o.alsoWrites.map(named) })
export const NOBODY: AdsManagerSetBy = { kind: 'nobody', name: null, id: null, also: [] }

const CAMPAIGN = { id: true, name: true, status: true, marketplace: true, portfolioId: true, adProduct: true, pinBids: true, dailyBudgetCurrency: true, liveBidWritesEnabled: true, dynamicBidding: true } as const
const GROUP = { id: true, status: true, campaign: { select: CAMPAIGN } } as const
type GroupRow = TargetRow['adGroup']
/** A bid that runs in this ad group and that no person holds by itself. */
const anyBid = (g: GroupRow): TargetRow => ({ id: `group:${g.id}`, status: 'ENABLED', adGroup: g })

async function factsOf(targets: TargetRow[], now: Date) {
  return loadOwnerFacts(targets, [...new Set(targets.map((t) => t.adGroup.campaign.id))], [...new Set(targets.map((t) => t.adGroup.id))], now)
}

/** The groups of these campaigns; a campaign without one stands as one, so that a pin or a plan on it still shows. */
async function groupsOf(where: { campaignId?: { in: string[] }; id?: { in: string[] } }): Promise<GroupRow[]> {
  return (await prisma.adGroup.findMany({ where, select: GROUP })) as GroupRow[]
}

export async function setByOfGroups(groupIds: string[], now = new Date()): Promise<Map<string, AdsManagerSetBy>> {
  if (!groupIds.length) return new Map()
  const targets = (await groupsOf({ id: { in: groupIds } })).map(anyBid)
  const facts = await factsOf(targets, now)
  return new Map(targets.map((t) => [t.adGroup.id, setBy(resolveBidOwner(facts.of(t)))]))
}

export async function setByOfKeywords(targetIds: string[], now = new Date()): Promise<Map<string, AdsManagerSetBy>> {
  if (!targetIds.length) return new Map()
  const targets = (await prisma.adTarget.findMany({ where: { id: { in: targetIds } }, select: { id: true, status: true, adGroup: { select: GROUP } } })) as TargetRow[]
  const facts = await factsOf(targets, now)
  return new Map(targets.map((t) => [t.id, setBy(resolveBidOwner(facts.of(t)))]))
}

/** Pure: the ad groups of one campaign → the campaign. The setter of most of them; all others are named. */
export function ofCampaign(groups: AdsManagerSetBy[]): AdsManagerSetBy {
  if (!groups.length) return NOBODY
  const key = (s: { kind: string; id: string | null }) => `${s.kind}|${s.id ?? ''}`
  const count = new Map<string, number>()
  for (const g of groups) count.set(key(g), (count.get(key(g)) ?? 0) + 1)
  // A setter counts before "nobody": a campaign where a plan sets one of two groups is not nobody's.
  const first = [...groups].sort((a, b) => Number(a.kind === 'nobody') - Number(b.kind === 'nobody') || count.get(key(b))! - count.get(key(a))!)[0]!
  const others = new Map(groups.flatMap((g) => [{ kind: g.kind, name: g.name, id: g.id }, ...g.also]).filter((s) => s.kind !== 'nobody' && key(s) !== key(first)).map((s) => [key(s), s]))
  return { kind: first.kind, name: first.name, id: first.id, also: [...others.values()] }
}

async function amazonCampaigns(campaignIds: string[], now: Date): Promise<Map<string, AdsManagerSetBy>> {
  const [groups, campaigns] = await Promise.all([
    groupsOf({ campaignId: { in: campaignIds } }),
    prisma.campaign.findMany({ where: { id: { in: campaignIds }, adGroups: { none: {} } }, select: CAMPAIGN }),
  ])
  const targets = [...groups, ...campaigns.map((c) => ({ id: `none:${c.id}`, status: 'ENABLED', campaign: c }) as unknown as GroupRow)].map(anyBid)
  const facts = await factsOf(targets, now)
  const byCampaign = new Map<string, AdsManagerSetBy[]>()
  for (const t of targets) {
    const id = t.adGroup.campaign.id
    byCampaign.set(id, [...(byCampaign.get(id) ?? []), setBy(resolveBidOwner(facts.of(t)))])
  }
  return new Map([...byCampaign].map(([id, list]) => [id, ofCampaign(list)]))
}

interface EbayRow { id: string; marketplace: string; adRateStrategy: string | null; status: string }
interface EbayFacts {
  posture: string; protected: boolean; finder: boolean
  /** The rules on autopilot, which write by themselves · every rule that is on. */
  rules: Array<{ id: string; name: string }>; allRules: Array<{ id: string; name: string }>
}

/** Pure: eBay's facts → who sets it. */
/** eBay's switch, and the markets that their month limit holds: there no rule sets anything. */
interface EbayAccount { mode: string; halted: boolean; held?: { has: (marketplace: string) => boolean } }
export function ebaySetBy(c: EbayRow, f: EbayFacts, account: EbayAccount): AdsManagerSetBy {
  const on = !f.protected && !account.halted && !account.held?.has(c.marketplace) && account.mode === 'AUTO' && f.posture !== 'OFF' && f.posture !== 'SUGGEST'
  const writers = [
    ...(c.adRateStrategy === 'DYNAMIC' ? [{ kind: 'shop' as const, name: null, id: null }] : []),
    ...(on && f.finder ? [{ kind: 'engine' as const, name: 'Rate finder', id: 'rate-finder' }] : []),
    ...(on ? f.rules.map((r) => ({ kind: 'rule' as const, name: r.name, id: r.id })) : []),
  ]
  const [first, ...also] = writers
  if (first) return { ...first, also }
  return f.protected ? { ...NOBODY, kind: 'person' } : NOBODY
}

export async function ebayFacts(campaigns: EbayRow[]): Promise<{ of: (id: string) => EbayFacts; account: EbayAccount }> {
  const ids = campaigns.map((c) => c.id)
  const [policies, rules, finders, state, held] = await Promise.all([
    prisma.ebayCampaignAutomationPolicy.findMany({ where: { campaignId: { in: ids } }, select: { campaignId: true, posture: true, protected: true } }),
    prisma.ebayAdsRule.findMany({ where: { enabled: true }, select: { id: true, name: true, mode: true, marketplace: true, scope: true }, orderBy: { createdAt: 'asc' } }),
    prisma.ebayRateDiscoveryPlan.findMany({ where: { campaignId: { in: ids }, status: 'ACTIVE' }, select: { campaignId: true } }),
    prisma.marketingAutomationState.findFirst({ where: { channel: 'EBAY' }, select: { globalMode: true, halted: true } }),
    marketsHeld(),
  ])
  const policy = new Map(policies.map((p) => [p.campaignId, p]))
  const finder = new Set(finders.map((f) => f.campaignId))
  const market = new Map(campaigns.map((c) => [c.id, c.marketplace]))
  // A rule reaches the campaigns it names, else every campaign of its market (ebay-ads-read.service.ts ruleCountFor).
  const reach = (id: string) => rules.filter((r) => {
    const own = (r.scope as { campaignIds?: string[] } | null)?.campaignIds ?? []
    return own.length ? own.includes(id) : !r.marketplace || r.marketplace === market.get(id)
  })
  const ref = (r: { id: string; name: string }) => ({ id: r.id, name: r.name })
  return {
    account: { mode: state?.globalMode ?? 'OFF', halted: state?.halted ?? false, held },
    of: (id) => ({ posture: policy.get(id)?.posture ?? 'INHERIT', protected: policy.get(id)?.protected ?? false, finder: finder.has(id), rules: reach(id).filter((r) => r.mode === 'AUTOPILOT').map(ref), allRules: reach(id).map(ref) }),
  }
}

async function ebayCampaigns(campaignIds: string[]): Promise<Map<string, AdsManagerSetBy>> {
  if (!campaignIds.length) return new Map()
  const rows = await prisma.ebayCampaign.findMany({ where: { id: { in: campaignIds } }, select: { id: true, marketplace: true, adRateStrategy: true, status: true } })
  const { of, account } = await ebayFacts(rows)
  return new Map(rows.map((c) => [c.id, ebaySetBy(c, of(c.id), account)]))
}

/** By campaign, both shops. Google and Meta set their bids themselves: nothing is said for them. */
export async function setByOfCampaigns(ids: { amazon: string[]; ebay: string[] }, now = new Date()): Promise<Map<string, AdsManagerSetBy>> {
  const [a, e] = await Promise.all([ids.amazon.length ? amazonCampaigns(ids.amazon, now) : new Map<string, AdsManagerSetBy>(), ebayCampaigns(ids.ebay)])
  return new Map([...a, ...e])
}

// ── As a filter ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** "Who sets it" over everything the business has, as ids for the statement of a list. */
export async function whoSets(kinds: readonly AdsManagerSetter[], level: string, now = new Date()): Promise<Narrowed> {
  const wanted = new Set<string>(kinds)
  const ebay = async () => [...await ebayCampaigns((await prisma.ebayCampaign.findMany({ select: { id: true } })).map((c) => c.id))].filter(([, s]) => wanted.has(s.kind)).map(([id]) => id)
  if (level !== 'keywords' && level !== 'groups') {
    const all = (await prisma.campaign.findMany({ select: { id: true } })).map((c) => c.id)
    const [amazon, others] = await Promise.all([amazonCampaigns(all, now), ebay()])
    return { campaigns: [...[...amazon].filter(([, s]) => wanted.has(s.kind)).map(([id]) => id), ...others] }
  }
  const targets = (await groupsOf({})).map(anyBid)
  const [facts, held, others] = await Promise.all([factsOf(targets, now), level === 'keywords' ? personBidTargetIds({ now }) : new Set<string>(), ebay()])
  const groups = (personHold: boolean) => targets.filter((t) => { const f = facts.of(t); return wanted.has(KIND[resolveBidOwner({ ...f, personHold: personHold || f.personHold }).kind]) }).map((t) => t.adGroup.id)
  const free = groups(false)
  return level === 'groups' ? { groups: free, ebayCampaigns: others }
    : { setter: { free, held: groups(true), heldTargets: [...held], nobody: wanted.has('nobody'), person: wanted.has('person') }, ebayCampaigns: others }
}

// ── Who holds the bids low ───────────────────────────────────────────────────────────────────────────────────────────

export interface LowMark { id: string; at: Date; by: string | null; floorCents: number | null; goingBack?: true }

/** A stop's columns on a campaign or an ad group, for a select. */
export const STOP = { bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, bidsGiveBackAt: true, bidsGiveBackBy: true } as const
type Stop = { bidsSuppressedAt: Date | null; bidsSuppressedBy: string | null; bidsSuppressedFloorCents: number | null; bidsGiveBackAt: Date | null; bidsGiveBackBy: string | null }
/**
 * The stop that holds a line: the ad group's own, else the campaign's; with none in force, the one that is over and whose bids
 * are still on their way back (`nowCents`: the line's own bid while it is low). Asked only for a line that the list counts as
 * low (`SqlLine.low`).
 */
export const stopOf = (id: string, nowCents: number | null, ...stops: Array<Stop | null | undefined>): LowMark[] => {
  const s = stops.find((x) => x && isStopped(x))
  if (s) return [{ id, at: s.bidsSuppressedAt!, by: s.bidsSuppressedBy, floorCents: s.bidsSuppressedFloorCents }]
  const over = stops.find((x) => x && isLifting(x))
  return over ? [{ id, at: over.bidsGiveBackAt!, by: over.bidsGiveBackBy, floorCents: nowCents, goingBack: true }] : []
}

/** Since when a stop holds the bids low, and who made it; or since when it is over, and who ended it (`goingBack`). */
export async function lowOf(marks: LowMark[]): Promise<Map<string, AdsManagerLow>> {
  if (!marks.length) return new Map()
  const ids = [...new Set(marks.flatMap((m) => (m.by ? [m.by.replace(/^(automation:)+/, '').replace(/^(rank-defend|rank-plan|dayparting|autopilot|rule)-/, '')] : [])))]
  const [rules, schedules, autopilots] = await Promise.all([
    prisma.automationRule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    prisma.adSchedule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, group: { select: { id: true, name: true } } } }),
    prisma.autopilotPlan.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
  ])
  const names: AuthorNames = {
    rules: new Map(rules.map((r) => [r.id, r.name])),
    plans: new Map(schedules.map((s) => [s.id, { id: s.group?.id ?? s.id, name: s.group?.name ?? s.name }])),
    autopilots: new Map(autopilots.map((a) => [a.id, a.name])),
  }
  return new Map(marks.map((m) => {
    const { kind, name } = named(authorOf(m.by, names))
    return [m.id, { since: m.at.toISOString(), by: { kind, name }, floorCents: m.floorCents, ...(m.goingBack ? { goingBack: true as const } : {}) }]
  }))
}

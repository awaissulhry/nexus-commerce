/**
 * One new campaign at eBay, from the press to the last listing, in steps that are written down one by one.
 *
 * eBay makes a campaign in many calls, and money can run from the first one. So:
 *   1. every listing is judged first (its rate, what a sale earns, the campaign it stands in). Only what may go in is touched;
 *   2. the record of the start is written BEFORE eBay is asked for anything ("Started before"), and each step after it;
 *   3. an answer that got lost, or a server that ended, never leads to a second campaign: Nexus looks at eBay for the name first,
 *      and goes on with the campaign that stands there;
 *   4. a listing that came out of another campaign and is not taken by the new one goes back, with its old rate; when that fails
 *      too, the answer says that it has no ad now.
 * After the campaign stands, nothing throws: the answer says what is there and what is missing, and "Finish it" goes on from
 * the last step that was written down.
 */
import { isEbayMaker, type AdsMaker, type AdsStartPart } from '@nexus/shared/ads-makers'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { EBAY_MANAGED_STATUSES } from '../ads-core/campaign-status.js'
import { EBAY_MARKETPLACE_SHORT } from '../ads-core/ebay-marketplace.js'
import { MAKER_SOURCE } from '../advertising/makers/starts.js'
import * as writes from './ebay-ads-write.service.js'
import type { EbayCampaignDTO } from './ebay-ads-api.service.js'
import type { ItemOutcome, OpContext, WriteMode } from './ebay-ads-write.service.js'

export interface EbayLaunchBody {
  goal: string; name: string; marketplace: string
  ratePct?: number; dailyBudgetCents?: number; maxCpcCents?: number; targetingType?: 'MANUAL' | 'SMART'
  endDate?: string | null
  /** YYYY-MM-DD; empty: now. */
  startDate?: string | null
  /** Manual Priority: the ad group that takes the listings (the first one when it is not said). */
  attachAdGroupName?: string
  items: Array<{ listingId: string; ratePct?: number; resolution?: 'include' | 'skip' | 'move' }>
  keywords?: Array<{ text: string; matchType: string; bidCents?: number }>
  criterion?: { autoSelectFutureInventory?: boolean; selectionRules: unknown[] }
  adRateStrategy?: 'FIXED' | 'DYNAMIC'
  dynamicCapPct?: number
  adGroups?: Array<{ name: string; defaultBidCents?: number; keywords: Array<{ text: string; matchType: string; bidCents?: number }>; negatives?: Array<{ text: string; matchType: 'EXACT' | 'PHRASE' }> }>
  rateDiscovery?: { floorPct: number; capPct: number; stepPct: number; dwellDays: number }
  rulePacks?: string[]
  override?: { reason: string }
}
export interface EbayGoal { strategy: 'CPS' | 'CPC'; fallbackRatePct: number }

/** Where a listing stood before. `taking`: Nexus was about to take it out · `out`: it is out · `in`: the new campaign has it · `back`: it is back · `none`: it has no ad now. */
interface Moved { from: string; fromName: string; ratePct: number | null; state: 'taking' | 'out' | 'in' | 'back' | 'none'; /** eBay was asked to take it out. */ asked?: true; why?: string }
interface GroupStep { id?: string; keywords?: number; negatives?: number; error?: string }
/** What is written down of a start at eBay, beside the record of every maker. */
export interface EbaySteps {
  body: EbayLaunchBody
  goal: EbayGoal
  /** eBay was asked to make it. Without `campaign` nobody knows yet whether it did. */
  asked?: true
  /** The last look at eBay did not find it, or could not look. */
  unsure?: string
  campaign?: { id: string; externalId: string; mode: WriteMode }
  /** What eBay has otherwise than it was asked for, and what stays so. */
  keeps?: string
  endDate?: { error: string | null }
  moved: Record<string, Moved>
  listings: Record<string, { ok: boolean; why: string | null; blocked?: true; /** eBay gave no answer about it. */ unknown?: true; warning?: string | null; id?: string | null }>
  groups: Record<string, GroupStep>
  keywords: ItemOutcome[]
  discovery?: true
  packs: string[]
}
export interface EbayMoveResult { listingId: string; ok: boolean; error?: string | null; /** Where it is now, when the new campaign did not take it. */ now?: 'old' | 'none' }
export interface EbayLaunchAnswer {
  ok: true; mode: WriteMode; campaignId: string; externalCampaignId: string; startId: string
  endDateError: string | null
  /** It stood at eBay with another daily budget than asked for: that one stays. */
  keeps: string | null
  moveResults: EbayMoveResult[]
  promoteResults: ItemOutcome[]
  keywordResults: ItemOutcome[]
  groupResults: Array<{ name: string; adGroupId?: string; keywords: number; negatives: number; error?: string }>
  rateDiscoveryArmed: boolean
  rulePacksBound: string[]
}
/** `sure`: nothing was made. Else nobody knows, and the record says so. */
export class EbayLaunchRefused extends Error {
  constructor(message: string, readonly status: number, readonly sure: boolean, readonly startId: string | null = null) { super(message); this.name = 'EbayLaunchRefused' }
}

// ── the record ───────────────────────────────────────────────────────────────

const RUNNING = 'STARTING'
/** A start whose last step is older than this runs no more: one call to eBay takes seconds. */
export const EBAY_SILENT_MS = 3 * 60_000
const stepsOf = (options: unknown): EbaySteps | null => (options as { ebay?: EbaySteps } | null)?.ebay ?? null
const heardAt = (progress: unknown, or: Date): number => { const at = (progress as { at?: unknown } | null)?.at; return typeof at === 'string' ? Date.parse(at) : or.getTime() }
const nameKey = (name: string) => name.trim().toLowerCase()

/** The start as it goes, and what is written of it after each step. */
class Start {
  constructor(readonly id: string, readonly steps: EbaySteps, private options: Record<string, unknown>) {}
  /** After each step. A step that cannot be written down stops the start: what nobody can find again must not go on. */
  async keep(): Promise<void> {
    // What stands so far is said at each step: a server that ends now leaves a record that knows which listing is out.
    this.options = { ...this.options, ebay: this.steps, parts: partsOf(this.steps) }
    await prisma.adBlueprintApplication.update({
      where: { id: this.id },
      data: { options: this.options as object, createdCampaignIds: this.steps.campaign ? [this.steps.campaign.id] : [], progress: { done: 0, total: 1, campaign: this.steps.body.name, at: new Date().toISOString() } as object },
    })
  }
  async end(): Promise<void> {
    const parts = partsOf(this.steps), missing = parts.filter((p) => p.state !== 'made')
    this.options = { ...this.options, ebay: this.steps, parts }
    await prisma.adBlueprintApplication.update({
      where: { id: this.id },
      data: {
        options: this.options as object, createdCampaignIds: [this.steps.campaign!.id], appliedAt: new Date(), notOnAmazon: [],
        status: this.steps.campaign!.mode !== 'live' ? 'FAILED' : missing.length ? 'PARTIAL' : 'APPLIED', errors: missing.map((p) => `${p.part}: ${p.why ?? 'not done'}`.slice(0, 400)).slice(0, 60),
        progress: { done: 1, total: 1, campaign: null, at: new Date().toISOString() } as object,
      },
    })
  }
  /** Nobody knows whether it stands: the record stays, and says so at once. */
  async unsure(why: string): Promise<void> { this.steps.unsure = why; await this.keep() }
  /** eBay said no, so there is nothing to look back at. */
  async drop(): Promise<void> { await prisma.adBlueprintApplication.deleteMany({ where: { id: this.id, status: RUNNING } }) }
}

/** Only for a way back that eBay was asked for. */
const notBack = (m: Moved): string => `It could not go back into “${m.fromName}”: ${m.why ?? 'eBay did not take it'}`

/** What the record says about each part, in the words of the page. Pure. */
export function partsOf(s: EbaySteps): AdsStartPart[] {
  const made = (part: string): AdsStartPart => ({ part, state: 'made', why: null }), not = (part: string, why: string | null | undefined): AdsStartPart => ({ part: part.slice(0, 80), state: 'refused', why: (why ?? 'eBay did not take it').slice(0, 400) })
  const listings = Object.entries(s.listings), inside = listings.filter(([, l]) => l.ok).length, away = Object.entries(s.moved).filter(([x]) => !s.listings[x])
  return [
    ...(s.campaign ? [{ ...made('The campaign'), why: s.keeps ?? null }] : [{ part: 'The campaign', state: 'waiting' as const, why: s.unsure ?? null }]),
    ...(inside ? [made(`${inside} ${inside === 1 ? 'listing' : 'listings'}`)] : []),
    ...listings.filter(([, l]) => !l.ok).map(([id, l]) => { const m = s.moved[id]; return not(`Listing ${id}`, `${l.why ?? 'eBay did not take it'}${m?.state === 'back' ? `. It is back in “${m.fromName}”` : (m?.state === 'none' || m?.state === 'out') && !l.unknown ? '. It has no ad now' : ''}`) }),
    // Out of its old campaign, and with no word yet about the new one.
    ...away.filter(([, m]) => m.state === 'out' || (m.state === 'taking' && m.asked)).map(([id, m]): AdsStartPart => ({ part: `Listing ${id}`, state: 'waiting', why: m.state === 'out' ? `It left “${m.fromName}” and has no ad now. “Finish it” gives it one again` : `eBay was asked to take it out of “${m.fromName}”, and nobody knows yet if it did. “Finish it” looks at eBay first` })),
    ...away.filter(([, m]) => m.state === 'none').map(([id, m]) => not(`Listing ${id}`, `It has no ad now. ${notBack(m)}`)),
    ...(s.endDate?.error ? [not(`Last day ${s.body.endDate ?? ''}`.trim(), s.endDate.error)] : []),
    ...Object.entries(s.groups).filter(([, g]) => g.error).map(([name, g]) => not(`Ad group ${name}`, g.error)),
    ...s.keywords.filter((k) => !k.ok).map((k) => not(`Keyword ${k.key}`, k.blocked ?? k.error)),
  ].slice(0, 20)
}

interface Press { ctx: OpContext; key: string | null; maker: AdsMaker }
/**
 * The record of this start. One name at a time: a start of the same name that runs now is waited for; one that ran and never said
 * how it ended is taken up again, with what the person asks for now.
 */
async function begin(body: EbayLaunchBody, goal: EbayGoal, p: Press): Promise<{ start: Start; again: boolean }> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ebay-launch|${body.marketplace}|${nameKey(body.name)}`}, 7))`
    const open = (await tx.adBlueprintApplication.findMany({ where: { status: RUNNING, marketplace: body.marketplace, options: { path: ['channel'], equals: 'ebay' } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, productToken: true, options: true, progress: true, createdAt: true } }))
      .find((r) => nameKey(r.productToken) === nameKey(body.name) && stepsOf(r.options))
    if (open) {
      const steps = stepsOf(open.options)!
      if (!steps.unsure && Date.now() - heardAt(open.progress, open.createdAt) < EBAY_SILENT_MS) throw new EbayLaunchRefused(`“${body.name}” is being made right now, in another window. Look at “Started before” in a minute.`, 409, false)
      const next: EbaySteps = { ...steps, body: steps.campaign ? { ...body, name: steps.body.name } : body, goal, unsure: undefined }, options = { ...(open.options as object), key: p.key, ebay: next }
      await tx.adBlueprintApplication.update({ where: { id: open.id }, data: { options: options as object, progress: { done: 0, total: 1, campaign: body.name, at: new Date().toISOString() } as object } })
      return { start: new Start(open.id, next, options), again: true }
    }
    const steps: EbaySteps = { body, goal, moved: {}, listings: {}, groups: {}, keywords: [], packs: [] }
    const options = { source: MAKER_SOURCE, maker: p.maker, channel: 'ebay', key: p.key, startAt: 'full', ebay: steps }
    const row = await tx.adBlueprintApplication.create({
      data: {
        productToken: body.name.trim().slice(0, 200), marketplace: body.marketplace, asins: [], status: RUNNING, startedAt: new Date(), plan: {}, launchMode: 'live', actor: `user:${p.ctx.actorUserId ?? 'anonymous'}`,
        options: options as object, progress: { done: 0, total: 1, campaign: body.name, at: new Date().toISOString() } as object,
      },
      select: { id: true },
    })
    return { start: new Start(row.id, steps, options), again: false }
  })
}

// ── the steps ────────────────────────────────────────────────────────────────

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const wanted = (b: EbayLaunchBody) => b.items.filter((i) => i.resolution !== 'skip')

/** Is there a start with this name that "Finish it" can go on with? */
async function standsBefore(b: EbayLaunchBody): Promise<boolean> {
  const rows = await prisma.adBlueprintApplication.findMany({ where: { status: { in: [RUNNING, 'PARTIAL'] }, marketplace: b.marketplace, options: { path: ['channel'], equals: 'ebay' } }, orderBy: { createdAt: 'desc' }, take: 200, select: { productToken: true, options: true } })
  const ids = rows.flatMap((r) => { const c = stepsOf(r.options)?.campaign; return c && nameKey(r.productToken) === nameKey(b.name) ? [c.id] : [] })
  return ids.length > 0 && (await prisma.ebayCampaign.count({ where: { id: { in: ids }, status: { not: 'ENDED' } } })) > 0
}

/** Which listings may go in, and where each one stands now. Nothing is written to eBay. */
async function judge(s: EbaySteps): Promise<void> {
  const b = s.body, items = wanted(b), ids = items.map((i) => i.listingId), moves = new Set(items.filter((i) => i.resolution === 'move').map((i) => i.listingId))
  if (s.goal.strategy !== 'CPS' || !items.length) return
  const dynamic = b.adRateStrategy === 'DYNAMIC', [eco, stand] = await Promise.all([
    writes.loadBreakEvens(EBAY_MARKETPLACE_SHORT[b.marketplace] ?? 'IT', ids),
    prisma.ebayAd.findMany({
      where: { listingId: { in: ids }, status: { notIn: ['STALE'] }, campaign: { marketplace: b.marketplace, fundingModel: 'COST_PER_SALE', status: { in: [...EBAY_MANAGED_STATUSES] } }, ...(s.campaign ? { campaignId: { not: s.campaign.id } } : {}) },
      select: { listingId: true, bidPercentage: true, campaign: { select: { id: true, name: true, isRulesBased: true, adRateStrategy: true, bidPercentage: true } } },
    }),
  ])
  const at = new Map(stand.map((a) => [a.listingId!, a]))
  for (const i of items) {
    if (s.listings[i.listingId]?.ok || s.moved[i.listingId]?.state === 'out') continue
    const j = writes.judgeListing(i, { dynamic, dynamicCapPct: dynamic ? b.dynamicCapPct ?? 10 : null, defaultRatePct: b.ratePct ?? s.goal.fallbackRatePct, eco: eco.get(i.listingId), override: b.override }), old = at.get(i.listingId)
    delete s.listings[i.listingId]
    if (j.error || j.blocked) { s.listings[i.listingId] = { ok: false, why: j.error ?? j.blocked, ...(j.blocked ? { blocked: true as const } : {}) }; continue }
    if (!old || !moves.has(i.listingId)) continue
    if (old.campaign.isRulesBased) { s.listings[i.listingId] = { ok: false, why: `“${old.campaign.name}” picks its listings by itself, so it cannot be taken out of it` }; continue }
    const rate = old.campaign.adRateStrategy === 'DYNAMIC' ? null : old.bidPercentage ?? old.campaign.bidPercentage
    s.moved[i.listingId] = { from: old.campaign.id, fromName: old.campaign.name, ratePct: rate == null ? null : Number(rate.toString()), state: 'taking' }
  }
}

/** A campaign that a person ended at eBay takes nothing any more, and never starts again. What came out for it goes back; the record says who ended it. */
async function stopIfEnded(start: Start, ctx: OpContext, stands: EbayCampaignDTO | null): Promise<void> {
  const s = start.steps
  if (stands?.campaignStatus !== 'ENDED') return
  for (const i of wanted(s.body)) if (!s.listings[i.listingId]?.ok) s.listings[i.listingId] = { ok: false, why: 'You ended the campaign at eBay' }
  try { await putBack(start, ctx, true) } catch (e) { logger.error('[ebay-launch] the way back of a listing', { start: start.id, error: words(e) }) }
  await start.end()
  const gone = Object.entries(s.moved).filter(([, m]) => m.state === 'none' || m.state === 'out').map(([x]) => x)
  throw new EbayLaunchRefused(`You ended “${s.body.name}” at eBay. An ended campaign never starts again: take another name for a new one.${gone.length ? ` ${gone.length === 1 ? `Listing ${gone[0]} has` : `${gone.length} listings have`} no ad now: ${notBack(s.moved[gone[0]!]!)}.` : ''}`, 409, true, start.id)
}

/** "It keeps its €50 a day": the campaign that stands there has another daily budget than asked for. Pure. */
export function keepsOf(stands: EbayCampaignDTO, askedCents: number | null): string | undefined {
  const m = stands.budget?.daily?.amount, cents = m?.value ? Math.round(Number(m.value) * 100) : NaN
  if (askedCents === null || !Number.isFinite(cents) || cents === askedCents) return undefined
  const say = (c: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: m?.currency ?? 'EUR', minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100)
  return `It keeps its ${say(cents)} a day at eBay, not the ${say(askedCents)} you typed`
}

/** The campaign itself. It looks before it asks, and looks again when the answer is not clear. */
async function makeCampaign(start: Start, ctx: OpContext, again: boolean): Promise<void> {
  const s = start.steps, b = s.body, cps = s.goal.strategy === 'CPS'
  if (s.campaign) return
  const input: writes.CreateCampaignInput = {
    name: b.name, marketplace: b.marketplace, fundingModel: cps ? 'COST_PER_SALE' : 'COST_PER_CLICK', ...(b.startDate ? { startDate: b.startDate } : {}),
    ...(cps
      ? (b.adRateStrategy === 'DYNAMIC' ? { adRateStrategy: 'DYNAMIC' as const, dynamicCapPct: b.dynamicCapPct ?? 10, ratePct: b.ratePct ?? s.goal.fallbackRatePct } : { adRateStrategy: 'FIXED' as const, ratePct: b.ratePct ?? s.goal.fallbackRatePct })
      : { targetingType: b.targetingType ?? 'MANUAL', dailyBudgetCents: b.dailyBudgetCents ?? 500, ...(b.targetingType === 'SMART' ? { maxCpcCents: b.maxCpcCents ?? 40 } : {}) }),
    ...(b.criterion?.selectionRules?.length ? { selectionRules: b.criterion.selectionRules, autoSelectFutureInventory: b.criterion.autoSelectFutureInventory ?? false } : {}),
  }
  const isFree = async (externalId: string) => !(await prisma.ebayCampaign.findFirst({ where: { externalCampaignId: externalId, nexusManaged: true }, select: { id: true } }))
  const take = async (stands: EbayCampaignDTO) => { const c = await writes.createCampaign(ctx, input, stands); s.campaign = { id: c.campaignId, externalId: c.externalCampaignId, mode: c.mode }; s.keeps = keepsOf(stands, cps ? null : b.dailyBudgetCents ?? null); await start.keep(); await stopIfEnded(start, ctx, stands) }
  /** Of this market and this kind? A name alone is not enough: a person may have made another one by hand. */
  const ours = (c: EbayCampaignDTO) => (!c.marketplaceId || c.marketplaceId === b.marketplace) && (!c.fundingStrategy?.fundingModel || c.fundingStrategy.fundingModel === input.fundingModel) && (cps || !c.campaignTargetingType || c.campaignTargetingType === (b.targetingType ?? 'MANUAL'))
  const look = async () => {
    try { return await writes.campaignNamed(b.name, b.marketplace) } catch (e) {
      if (s.asked) { await start.unsure(`Nexus could not look at eBay: ${words(e)}`); throw new EbayLaunchRefused(`eBay did not answer, so nobody knows yet whether “${b.name}” was made. Press “Finish it” in “Started before”: Nexus looks at eBay first, and makes no second one.`, 502, false, start.id) }
      await start.drop(); throw new EbayLaunchRefused(`Nexus could not look at eBay first, so nothing was sent. ${words(e)}`, 502, true)
    }
  }
  const there = await look()
  if (there) {
    if (s.asked && ours(there) && (await isFree(there.campaignId))) return take(there)
    if (!again) await start.drop(); else await start.unsure(`Another campaign has the name “${b.name}”`)
    throw new EbayLaunchRefused(`eBay has a campaign with the name “${b.name}” already. Take another name${!again && (await standsBefore(b)) ? ', or finish the one that is there under “Started before”' : ''}. Nothing was made.`, 409, !again, again ? start.id : null)
  }
  s.asked = true; await start.keep()
  try {
    const c = await writes.createCampaign(ctx, input)
    s.campaign = { id: c.campaignId, externalId: c.externalCampaignId, mode: c.mode }; await start.keep()
  } catch (e) {
    // It was not there a moment ago, so a campaign of this name is this press's, also when eBay says "the name is taken" to a second try of the same call.
    const now = await look()
    if (now && ours(now) && (await isFree(now.campaignId))) return take(now)
    if (e instanceof writes.EbayNoAnswerError) { await start.unsure('eBay gave no answer, and it does not show the campaign yet'); throw new EbayLaunchRefused(`eBay gave no answer. Nexus looked, and “${b.name}” is not there yet. It may still come: press “Finish it” in “Started before” in some minutes. Nexus looks first, and makes no second one.`, 502, false, start.id) }
    await start.drop(); throw e
  }
}

/** Out of the old campaigns, into the new one; what the new one does not take goes back. */
async function listingsIn(start: Start, ctx: OpContext, again: boolean): Promise<void> {
  const s = start.steps, b = s.body, id = s.campaign!.id, cps = s.goal.strategy === 'CPS', waiting = () => wanted(b).filter((i) => !s.listings[i.listingId])
  if (!waiting().length) return
  // A start that broke off here may have put some in already, or taken some out.
  const inside = again ? await writes.adsThere(id, waiting().map((i) => i.listingId)) : null
  for (const i of waiting()) if (inside?.has(i.listingId)) { s.listings[i.listingId] = { ok: true, why: null }; if (s.moved[i.listingId]) s.moved[i.listingId]!.state = 'in' }

  const byOld = new Map<string, string[]>()
  for (const i of waiting()) { const m = s.moved[i.listingId]; if (m?.state === 'taking') byOld.set(m.from, [...(byOld.get(m.from) ?? []), i.listingId]) }
  for (const [from, ids] of byOld) {
    const still = again ? await writes.adsThere(from, ids) : null, out = still ? ids.filter((x) => !still.has(x)) : []
    for (const x of out) s.moved[x]!.state = 'out'
    const ask = ids.filter((x) => !out.includes(x))
    if (!ask.length) continue
    for (const x of ask) s.moved[x]!.asked = true
    await start.keep()
    try {
      const r = await writes.removeAds(ctx, from, ask)
      // Refused, and it may be out already since the start that broke off: eBay says where it is.
      const no = r.results.filter((x) => !x.ok).map((x) => x.key), left = again && no.length ? await writes.adsThere(from, no) : new Set(no)
      for (const x of r.results) {
        if (x.ok || (left && !left.has(x.key))) s.moved[x.key]!.state = 'out'
        else if (left) { s.listings[x.key] = { ok: false, why: x.error ?? 'it could not leave its old campaign' }; delete s.moved[x.key] }
        else s.listings[x.key] = { ok: false, unknown: true, why: `eBay could not be read, so nobody knows yet if it left “${s.moved[x.key]!.fromName}”. ${x.error ?? ''}`.trim() }
      }
    } catch (e) {
      const left = await writes.adsThere(from, ask)
      for (const x of ask) {
        if (left && !left.has(x)) s.moved[x]!.state = 'out'
        else if (left) { s.listings[x] = { ok: false, why: `it could not leave its old campaign: ${words(e)}` }; delete s.moved[x] }
        else s.listings[x] = { ok: false, unknown: true, why: `eBay gave no answer when it was to leave “${s.moved[x]!.fromName}”, so nobody knows where it is now. ${words(e)}` }
      }
    }
    await start.keep()
  }

  const items = waiting(); if (!items.length) return
  try {
    const group = cps ? undefined : groupFor(s)
    const r = await writes.promoteListings(ctx, {
      campaignId: id, items: items.map((i) => ({ listingId: i.listingId, ...(cps ? { ratePct: i.ratePct } : {}) })),
      ...(cps ? { defaultRatePct: b.ratePct ?? s.goal.fallbackRatePct, override: b.override } : b.targetingType === 'SMART' ? {} : { adGroupId: group }),
    })
    for (const x of r.results) s.listings[x.key] = { ok: x.ok, why: x.ok ? null : x.blocked ?? x.error ?? null, ...(x.blocked ? { blocked: true as const } : {}), warning: x.warning ?? null, id: x.id ?? null }
  } catch (e) {
    const took = await writes.adsThere(id, items.map((i) => i.listingId))
    for (const i of items) s.listings[i.listingId] = took?.has(i.listingId) ? { ok: true, why: null } : took ? { ok: false, why: words(e) } : { ok: false, unknown: true, why: `eBay gave no answer, so nobody knows yet whether it is in. ${words(e)}` }
  }
  for (const i of items) if (s.moved[i.listingId] && s.listings[i.listingId]!.ok) s.moved[i.listingId]!.state = 'in'
  await start.keep()
}

/**
 * A listing that left its campaign and found no new one goes back where it was, at the rate it had: one that the new campaign did not
 * take, and one that a start that broke off took out and that nobody asks for any more. Where such a one is now, eBay says first.
 */
async function putBack(start: Start, ctx: OpContext, again: boolean): Promise<void> {
  const s = start.steps, byOld = new Map<string, string[]>(), asks = new Set(wanted(s.body).map((i) => i.listingId))
  if (again) {
    // Never asked to leave: it stands where it stood.
    for (const [x, m] of Object.entries(s.moved)) if (m.state === 'taking' && !m.asked && !asks.has(x)) delete s.moved[x]
    const left = Object.keys(s.moved).filter((x) => { const m = s.moved[x]!, l = s.listings[x]; return !l?.ok && !l?.unknown && (m.state === 'out' || m.state === 'none' || (m.state === 'taking' && !!m.asked)) }), inside = left.length ? await writes.adsThere(s.campaign!.id, left) : null
    for (const x of left) if (inside?.has(x)) { s.moved[x]!.state = 'in'; s.listings[x] = { ok: true, why: null } }
    for (const from of new Set(left.map((x) => s.moved[x]!.from))) {
      const mine = left.filter((x) => s.moved[x]!.from === from && s.moved[x]!.state !== 'in'), still = mine.length ? await writes.adsThere(from, mine) : null
      for (const x of mine) if (still?.has(x)) { if (s.moved[x]!.state === 'taking') delete s.moved[x]; else s.moved[x]!.state = 'back' } else if (still) s.moved[x]!.state = 'out'
    }
    if (left.length) await start.keep()
  }
  for (const [x, m] of Object.entries(s.moved)) if ((m.state === 'out' || m.state === 'none') && (s.listings[x] ? !s.listings[x]!.ok && !s.listings[x]!.unknown : !asks.has(x))) byOld.set(m.from, [...(byOld.get(m.from) ?? []), x])
  for (const [from, ids] of byOld) {
    const set = (x: string, ok: boolean, why?: string | null) => { s.moved[x]!.state = ok ? 'back' : 'none'; if (!ok) s.moved[x]!.why = why ?? 'eBay did not take it back' }
    try {
      const r = await writes.promoteListings(ctx, { campaignId: from, items: ids.map((x) => ({ listingId: x, ...(s.moved[x]!.ratePct != null ? { ratePct: s.moved[x]!.ratePct! } : {}) })), override: { reason: `Back at its old rate: “${s.body.name}” did not take it` } })
      for (const x of r.results) set(x.key, x.ok, x.blocked ?? x.error)
    } catch (e) {
      const there = await writes.adsThere(from, ids)
      for (const x of ids) set(x, !!there?.has(x), words(e))
    }
    await start.keep()
  }
}

const groupFor = (s: EbaySteps): string | undefined => (s.body.attachAdGroupName ? s.groups[s.body.attachAdGroupName]?.id : undefined) ?? Object.values(s.groups).find((g) => g.id)?.id

/** The ad groups of a Priority campaign, with their keywords and blocked words. */
async function groupsIn(start: Start, ctx: OpContext): Promise<void> {
  const s = start.steps, b = s.body, id = s.campaign!.id
  if (s.goal.strategy !== 'CPC') return
  const groups = b.adGroups?.length ? b.adGroups : b.keywords?.length ? [{ name: 'Default', keywords: b.keywords }] : []
  for (const g of groups as NonNullable<EbayLaunchBody['adGroups']>) {
    const done = (s.groups[g.name] ??= {})
    delete done.error
    try {
      if (!done.id) { done.id = (await prisma.ebayAdGroup.findFirst({ where: { campaignId: id, name: g.name }, select: { id: true } }))?.id ?? (await writes.createAdGroup(ctx, id, g.name, g.defaultBidCents)).adGroupId; await start.keep() }
      if (g.keywords.length && done.keywords == null) { const r = await writes.addKeywords(ctx, id, done.id, g.keywords); done.keywords = r.results.filter((x) => x.ok).length; s.keywords.push(...r.results); await start.keep() }
      if (g.negatives?.length && done.negatives == null) { done.negatives = (await writes.addNegatives(ctx, id, done.id, g.negatives)).results.filter((x) => x.ok).length; await start.keep() }
    } catch (e) { done.error = words(e); await start.keep() }
  }
}

/** Its last day, the ladder of rates, the packs of rules: each once. */
async function extras(start: Start): Promise<void> {
  const s = start.steps, b = s.body, id = s.campaign!.id
  if (b.rateDiscovery && s.goal.strategy === 'CPS' && !s.discovery) {
    const d = b.rateDiscovery
    if (!(await prisma.ebayRateDiscoveryPlan.findFirst({ where: { campaignId: id }, select: { id: true } }))) {
      await prisma.ebayRateDiscoveryPlan.create({ data: { campaignId: id, floorPct: d.floorPct.toFixed(1), capPct: d.capPct.toFixed(1), stepPct: d.stepPct.toFixed(1), dwellDays: Math.round(d.dwellDays) } })
    }
    s.discovery = true
  }
  const { STARTER_RULES } = await import('./ebay-ads-automation.service.js')
  for (const pack of b.rulePacks ?? []) {
    const rule = STARTER_RULES.find((r) => r.name === pack), name = `${pack} — ${b.name}`
    if (!rule || s.packs.includes(pack)) continue
    if (!(await prisma.ebayAdsRule.findFirst({ where: { name, scope: { path: ['campaignIds'], array_contains: [id] } }, select: { id: true } }))) {
      await prisma.ebayAdsRule.create({ data: { name, enabled: true, mode: 'PROPOSE', marketplace: b.marketplace, scope: { campaignIds: [id] } as object, trigger: rule.trigger as object, action: rule.action as object, guardrails: rule.guardrails as object, cooldownHours: rule.cooldownHours } })
    }
    s.packs.push(pack)
  }
  await start.keep()
}

/** Everything after the campaign stands. A step that breaks is said, and the next one is tried: a campaign without its last day runs (and costs) on, so that comes first. */
async function goOn(start: Start, ctx: OpContext, again: boolean): Promise<EbayLaunchAnswer> {
  const s = start.steps, b = s.body
  if (b.endDate && (!s.endDate || s.endDate.error)) {
    s.endDate = { error: await writes.updateCampaignIdentification(ctx, s.campaign!.id, { endDate: b.endDate }).then(() => null, (e: unknown) => words(e) || 'eBay did not take it') }
    await start.keep()
  }
  const step = async (what: string, work: () => Promise<void>) => { try { await work() } catch (e) { logger.error(`[ebay-launch] ${what}`, { start: start.id, error: words(e) }); return words(e) } return null }
  await step('the ad groups', () => groupsIn(start, ctx))
  const broke = await step('the listings', () => listingsIn(start, ctx, again))
  if (broke) for (const i of wanted(b)) s.listings[i.listingId] ??= { ok: false, why: broke }
  await step('the way back of a listing', () => putBack(start, ctx, again))
  await step('the rules and the ladder', () => extras(start))
  await step('the end of the record', () => start.end())
  return answerOf(start)
}

export function answerOf(start: { id: string; steps: EbaySteps }): EbayLaunchAnswer {
  const s = start.steps, c = s.campaign!
  return {
    ok: true, mode: c.mode, campaignId: c.id, externalCampaignId: c.externalId, startId: start.id, endDateError: s.endDate?.error ?? null, keeps: s.keeps ?? null,
    moveResults: Object.entries(s.moved).map(([listingId, m]) => (m.state === 'in' ? { listingId, ok: true } : s.listings[listingId]?.unknown ? { listingId, ok: false, error: s.listings[listingId]!.why } : { listingId, ok: false, now: m.state === 'back' ? 'old' as const : 'none' as const, error: m.state === 'back' ? `It is back in “${m.fromName}”${m.ratePct != null ? ` at ${m.ratePct}%` : ''}` : m.state === 'none' ? `It has no ad now. ${notBack(m)}` : m.state === 'out' ? `It left “${m.fromName}” and has no ad now. Nexus did not ask eBay yet to put it back` : `Nobody knows yet if it left “${m.fromName}”` })),
    promoteResults: Object.entries(s.listings).map(([key, l]) => ({ key, ok: l.ok, mode: c.mode, id: l.id ?? null, error: l.ok || l.blocked ? null : l.why, blocked: l.blocked ? l.why : null, warning: l.warning ?? null })),
    keywordResults: s.keywords, groupResults: Object.entries(s.groups).map(([name, g]) => ({ name, ...(g.id ? { adGroupId: g.id } : {}), keywords: g.keywords ?? 0, negatives: g.negatives ?? 0, ...(g.error ? { error: g.error } : {}) })),
    rateDiscoveryArmed: !!s.discovery, rulePacksBound: s.packs,
  }
}

async function run(start: Start, again: boolean, ctx: OpContext): Promise<EbayLaunchAnswer> {
  const s = start.steps, items = wanted(s.body)
  if (!s.campaign) {
    try { await judge(s) } catch (e) { if (!again) await start.drop(); throw e }
    // Nothing that was picked may go in, and no rule brings others: an empty campaign helps nobody.
    if (s.goal.strategy === 'CPS' && items.length && !s.body.criterion?.selectionRules?.length && items.every((i) => s.listings[i.listingId]) && !s.asked) {
      const [first] = items; await start.drop()
      throw new EbayLaunchRefused(`None of the ${items.length === 1 ? 'listings' : `${items.length} listings`} may go in, so nothing was made. ${first!.listingId}: ${s.listings[first!.listingId]!.why}.`, 409, true)
    }
    await start.keep()
    await makeCampaign(start, ctx, again)
  } else if (again) {
    // What a person did at eBay since then comes first. When eBay cannot be read the steps go on: each of them asks eBay itself.
    const stands = await writes.campaignNamed(s.body.name, s.body.marketplace, s.campaign.externalId).catch(() => null)
    if (stands) await writes.keepStanding(s.campaign.id, stands)
    for (const [x, l] of Object.entries(s.listings)) if (!l.ok) delete s.listings[x]
    await stopIfEnded(start, ctx, stands)
    await judge(s); await start.keep()
  }
  return goOn(start, ctx, again)
}

/** A new campaign. Throws only while nothing stands at eBay, or while nobody knows (`EbayLaunchRefused.sure`). */
export async function launchEbay(body: EbayLaunchBody, goal: EbayGoal, p: Press): Promise<EbayLaunchAnswer> {
  if (!body.name?.trim()) throw new EbayLaunchRefused('It needs a name.', 400, true)
  // A person types what a click campaign may cost. An empty amount never becomes a number of Nexus.
  if (goal.strategy === 'CPC' && !(Number(body.dailyBudgetCents) > 0)) throw new EbayLaunchRefused('Type what the campaign may spend a day. Nothing was built.', 400, true)
  if (goal.strategy === 'CPC' && body.targetingType === 'SMART' && !(Number(body.maxCpcCents) > 0)) throw new EbayLaunchRefused('Type the highest price of a click. Nothing was built.', 400, true)
  const { start, again } = await begin(body, goal, p)
  return run(start, again, p.ctx)
}

/** "Finish it": a start that broke off, or that lacks something, goes on where it stopped. */
export async function finishEbay(startId: string, ctx: OpContext): Promise<EbayLaunchAnswer> {
  const start = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ebay-finish|${startId}`}, 7))`
    const row = await tx.adBlueprintApplication.findUnique({ where: { id: startId }, select: { id: true, status: true, options: true, progress: true, createdAt: true } }), steps = stepsOf(row?.options)
    if (!row || !steps || !isEbayMaker((row.options as { maker?: AdsMaker }).maker as AdsMaker)) throw new EbayLaunchRefused('This start is not there.', 404, true)
    if (row.status === 'APPLIED' || row.status === 'ROLLED_BACK') throw new EbayLaunchRefused('Nothing is missing here.', 409, true)
    if (row.status === RUNNING && !steps.unsure && Date.now() - heardAt(row.progress, row.createdAt) < EBAY_SILENT_MS) throw new EbayLaunchRefused('It is being made right now. Look again in a minute.', 409, false)
    const next = { ...steps, unsure: undefined }, options = { ...(row.options as object), ebay: next }
    await tx.adBlueprintApplication.update({ where: { id: row.id }, data: { status: RUNNING, options: options as object, progress: { done: 0, total: 1, campaign: steps.body.name, at: new Date().toISOString() } as object } })
    return new Start(row.id, next, options)
  })
  return run(start, true, ctx)
}

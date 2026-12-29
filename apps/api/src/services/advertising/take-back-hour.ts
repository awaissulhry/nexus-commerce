/**
 * "Take back" of a bid that was set in an hour with bids of its own (+20 %, a fixed bid, a classic multiplier), or that such an hour or a stop holds now.
 *
 * Such a change moves two bids: the one in force (42 → 45) and the normal one, which comes back after the hour (35 → 45). The line of the change keeps
 * both (`normalBidCents`, ads-mutation.service.ts). Put back was only the first, so after the hour the bid that was taken back became the bid for good.
 *
 * The change stands as long as the normal bid is still the one it set, whatever the bid in force is by now: the hour, the next one and a stop make
 * theirs from it. So the normal bid goes back, and the bid in force only where it is this change's too. The rest is done by whoever holds it:
 * the plan at its next look, the stop when it ends. But only if there is such a one (`Holders`): the hour's bid of a plan that was deleted a minute ago, or
 * that nobody runs any more, would stand for good. Then the old normal bid itself is sent, as the plan would have given it back.
 *
 * A bid that was set outside such an hour is the normal bid itself. While nothing holds it, it goes back as every other change does, not from here.
 */
import prisma from '../../db.js'
import { bidFieldOf, lowBidWriteOf, type BidEntity } from './low-bid-memory.js'
import { isHeldLow, isStopped, normalBidCents } from './normal-bid.js'

/** The bid in force before and after, and the normal bid before and after. `hour`: such an hour was on; else both are the same bid. `stuck`: the bid stood at a stop's 2 cents. `from` null: the bids of one press stood in different hours, so the bid in force before the first is no bid of this hour. */
export interface HourChange { from: number | null; to: number; was: number; set: number; hour: boolean; stuck: boolean }
/** The bid now, what a stop remembers of it, and the baseline of an hour. */
export interface BidNow { bid: number; low: number | null; base: number | null }
export type WayBack =
  | { do: 'moved' }
  /**
   * To Amazon. `base`: the normal bid behind it; null: no hour is on. `over`: the hour is over, and this gives its baseline back. `low`: what is still
   * remembered of a stop that is over; null: it says nothing any more.
   */
  | { do: 'send'; bid: number; base: number | null; low: number | null; over: boolean }
  /** Only what Nexus remembers. */
  | { do: 'remember'; low: number | null; base: number | null }

/** The normal bid of now, by the same rule as everywhere (normal-bid.ts). */
export const normalNow = (now: BidNow): number => normalBidCents({ bidCents: now.bid, suppressedFromBidCents: now.low, baseBidFromCents: now.base })

/** Who still does something with this bid by himself: a stop in force gives it back when it ends, a plan sets the bid of its hour at the next look. */
export interface Holders { stop: boolean; /** Whose hour it is: a plan's, looked at each quarter of an hour, or a classic schedule's, until its window ends. */ hour: Job | null; /** The plan sets the same bid in this hour whatever the normal one is. */ fixed?: boolean; /** The Brain runs the bids under that stop: it gives them back from its own log, and does not read what Nexus remembers. */ brain?: boolean }

/** No hour with bids of its own is on, and no stop holds the bid: the bid in force is the normal one. */
export const nothingHolds = (now: BidNow): boolean => now.base == null && !isHeldLow({ bidCents: now.bid, suppressedFromBidCents: now.low, baseBidFromCents: null })

/** The most that a way back can send: the old normal bid, or the bid of its hour. */
export const higherBack = (c: HourChange): number => Math.max(c.was, c.hour ? c.from ?? 0 : 0)
/** Pure. */
export function wayBackInHour(c: HourChange, now: BidNow, who: Holders): WayBack {
  if (normalNow(now) !== c.set) return { do: 'moved' }
  const low = isHeldLow({ bidCents: now.bid, suppressedFromBidCents: now.low, baseBidFromCents: now.base }), hour = now.base != null && who.hour != null
  // What the stop gives back: this change's bid becomes the hour's from before it. Another hour's was made from the new normal bid: not above the old one.
  // The same when this change had set a bid as low as the stop's: the stop left it as it was, but the higher old one waits like every bid of a person.
  if ((low || higherBack(c) > now.bid) && who.stop) return hour ? { do: 'remember', base: c.was, low: (now.low ?? now.bid) === c.to && c.from != null ? c.from : Math.min(now.low ?? c.was, c.was) } : { do: 'remember', base: null, low: c.was }
  // Low without a stop: its way back was refused. The bid that is asked for from now on is the old normal one; a plan starts from it at its next look.
  const rest = low ? c.was : null
  if (now.base == null) return { do: 'send', bid: c.was, base: null, low: rest, over: false }
  if (!hour) return { do: 'send', bid: c.was, base: c.was, low: rest, over: !who.stop }
  if (low) return { do: 'send', bid: c.was, base: c.was, low: rest, over: false }
  return c.hour && c.from != null && c.from !== now.bid && now.bid === c.to ? { do: 'send', bid: c.from, base: c.was, low: null, over: false } : { do: 'remember', low: now.low, base: c.was }
}

const HOUR_MS = 3_600_000
/** Does a plan or a schedule run the hours of this campaign's bids right now? */
export type RunsHours = (entity: BidEntity, campaignId: string) => Promise<Job | null>
/**
 * One that is on for this campaign, whose job is allowed to change bids, does not leave the campaign alone and has looked in the last hour. What cannot be
 * read is no: the bid is sent then. What is the same for the whole business is asked once for one press, the rest once for each campaign.
 */
export function runsHours(): RunsHours {
  const once = new Map<string, Promise<unknown>>()
  const ask = <T>(key: string, read: () => Promise<T>): Promise<T> => { const known = (once.get(key) as Promise<T> | undefined) ?? read(); once.set(key, known); return known }
  return (entity, campaignId) => ask(`${entity}:${campaignId}`, () => looks(entity, campaignId, ask).catch(() => null))
}
export type Job = 'rank-defend' | 'dayparting'
async function looks(entity: BidEntity, campaignId: string, once: <T>(key: string, read: () => Promise<T>) => Promise<T>): Promise<Job | null> {
  const { rankHeldNow, releaseWaitWhy } = await import('./rank-release.service.js'), { readEnginePosture } = await import('./ads-engine-guard.js'), { RANK_BRAIN_LEVERS, isGoalMode, isServingStatus } = await import('../../jobs/ad-rank-defend.job.js')
  if ((await once('posture', readEnginePosture)).posture !== 'auto') return null
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { status: true } })
  if (!isServingStatus(campaign?.status)) return null // the jobs decide nothing for one that does not serve
  const schedules = await prisma.adSchedule.findMany({ where: { campaignId, enabled: true }, select: { windows: true, defaultTargetKey: true } }), classic = schedules.filter((s) => !isGoalMode(s.windows, s.defaultTargetKey)).length
  const jobs: Job[] = []
  if (schedules.length > classic || (!schedules.length && (await once('plans', rankHeldNow)).held.has(campaignId))) jobs.push('rank-defend')
  if (classic && entity === 'AD_TARGET') jobs.push('dayparting') // it gives back the bids of keywords only
  if (!jobs.length) return null
  // One owner for each lever: where the Brain holds the bids, both jobs leave the campaign alone.
  const { readLeverHolds } = await import('./brain/engine-skips.js')
  if (await brainRuns('AD_TARGET', campaignId)) return null
  for (const job of jobs) {
    const holds = await readLeverHolds([campaignId], { actor: `automation:${job}` }, job)
    if ((job === 'rank-defend' ? RANK_BRAIN_LEVERS : (['adGroupBids'] as const)).some((lever) => holds.peek(campaignId, lever))) continue
    if (await once(`wait:${job}`, () => releaseWaitWhy(job))) continue
    if (await once(`looked:${job}`, () => prisma.cronRun.findFirst({ where: { jobName: `ad-${job}`, status: 'SUCCESS', startedAt: { gte: new Date(Date.now() - HOUR_MS) } }, select: { id: true } }))) return job
  }
  return null
}
/** Does the Brain set these bids (bid-brain/live.ts; a default bid: also the brain of a product)? */
async function brainRuns(entity: BidEntity, campaignId: string): Promise<boolean> {
  const { brainOwnedCampaignIds } = await import('./bid-brain/live.js'), { readLeverHolds } = await import('./brain/engine-skips.js')
  if ((await brainOwnedCampaignIds([campaignId])).has(campaignId)) return true
  return entity === 'AD_GROUP' && (await readLeverHolds([campaignId], { actor: 'automation:rank-defend' }, 'take-back')).peek(campaignId, 'adGroupBids') != null
}
/** What the newest write of this bid says of itself; `by`: the newest of that engine. */
async function lastWrite(entity: BidEntity, id: string, by?: string): Promise<unknown> {
  const last = await prisma.adMutation.findFirst({ where: { entityType: entity, entityId: id, field: bidFieldOf(entity), state: { not: 'SUPERSEDED' }, ...(by ? { actor: { startsWith: by } } : {}) }, orderBy: { createdAt: 'desc' }, select: { outboundQueueId: true } })
  return last?.outboundQueueId ? (await prisma.outboundSyncQueue.findUnique({ where: { id: last.outboundQueueId }, select: { payload: true } }))?.payload : null
}
/** It gives the hour's baseline back: the hour is over, also when that write has not arrived. */
const givesHourBack = async (entity: BidEntity, id: string): Promise<boolean> => lowBidWriteOf(await lastWrite(entity, id)) === 'base-back'
/** The plan's own write of this hour is a fixed bid (ad-rank-defend.job.ts, an ad group only; the plan of a product signs with a name of its own): its next look sets the same one again. */
const isFixed = async (entity: BidEntity, id: string): Promise<boolean> => entity === 'AD_GROUP' && String((await lastWrite(entity, id, 'automation:rank-') as { reason?: unknown } | null)?.reason).startsWith('rank base-bid (absolute)')
export async function holdersOf(entity: BidEntity, id: string, now: BidNow, runs: RunsHours): Promise<Holders> {
  const stops = { id: true, bidsSuppressedAt: true } as const
  const group = entity === 'AD_GROUP' ? await prisma.adGroup.findUnique({ where: { id }, select: { ...stops, campaign: { select: stops } } }) : (await prisma.adTarget.findUnique({ where: { id }, select: { adGroup: { select: { ...stops, campaign: { select: stops } } } } }))?.adGroup
  const stop = !!group && (isStopped(group) || (!!group.campaign && isStopped(group.campaign)))
  const hour = now.base != null && group?.campaign && !(await givesHourBack(entity, id)) ? await runs(entity, group.campaign.id) : null
  return { stop, ...(stop && !!group?.campaign && (await brainRuns(entity, group.campaign.id)) ? { brain: true } : {}), hour, ...(hour === 'rank-defend' && (await isFixed(entity, id)) ? { fixed: true } : {}) }
}

interface Line { entityType: string; entityId: string; payloadBefore: unknown; payloadAfter: unknown; outboundQueueId?: string | null; userId?: string | null; /** Of several lines that go back as one step: known already (`changeOfAll`); null: they end where they began. */ change?: HourChange | null }
export const isBidEntity = (entityType: string): entityType is BidEntity => entityType === 'AD_TARGET' || entityType === 'AD_GROUP'
const columnOf = (entityType: string): 'bidCents' | 'defaultBidCents' | null => (entityType === 'AD_TARGET' ? 'bidCents' : entityType === 'AD_GROUP' ? 'defaultBidCents' : null)
const num = (p: unknown, key: string): number | null => { const v = (p as Record<string, unknown> | null)?.[key]; return typeof v === 'number' ? v : null }
const noted = (p: unknown): boolean => 'normalBidCents' in ((p ?? {}) as object)

/** What a line says itself of the normal bid. `kept`: a bid that waits for the end of a stop. Null: it has no such note. */
export function notedChange(line: Line, kept: boolean): HourChange | null {
  const was = (key: string) => num(line.payloadBefore, key), set = (key: string) => num(line.payloadAfter, key), column = columnOf(line.entityType)
  if (kept) {
    const from = was('suppressedFromBidCents'), to = set('suppressedFromBidCents'), base = was('baseBidFromCents')
    return from == null || to == null ? null : { from, to, was: base ?? from, set: set('baseBidFromCents') ?? to, hour: base != null, stuck: false }
  }
  const at = column && was(column), to = column && set(column)
  if (at == null || to == null || !noted(line.payloadBefore)) return null
  // The bid stood low when it was set: a stop was over, and Amazon had refused what it gave back. Its 2 cents were nobody's bid, so what the stop remembered counts.
  const stuck = was('lowNowCents') != null, from = stuck ? was('suppressedFromBidCents') ?? to : at, normal = was('normalBidCents')
  return { from, to, was: normal ?? from, set: set('normalBidCents') ?? to, hour: normal != null, stuck }
}
/** Several lines of one bid as one change, the oldest first. Null: one of them has no note, or the normal bid ends where it began. */
export function changeOfAll(lines: ReadonlyArray<HourChange | null>): HourChange | null {
  const all = lines.flatMap((c) => c ?? []), first = all[0], last = all.at(-1)
  if (!first || !last || all.length < lines.length || first.was === last.set) return null
  // The next one began at another bid than this one had set: an hour began or ended in between.
  const sameHour = all.every((c, i) => !i || c.from === all[i - 1]!.to)
  return { from: sameHour ? first.from : null, to: last.to, was: first.was, set: last.set, hour: all.some((c) => c.hour), stuck: first.stuck }
}

/**
 * What a line changed of the normal bid. Null: nothing (an engine's bid, a stop's), or it is no bid. 'unknown': a line of a person from before the note of the normal bid,
 * and its queue row does not say it either.
 */
export async function hourChangeOf(line: Line): Promise<HourChange | 'unknown' | null> {
  if (line.change !== undefined) return line.change
  const column = columnOf(line.entityType), from = column && num(line.payloadBefore, column), to = column && num(line.payloadAfter, column)
  if (from == null || to == null) return null
  if (noted(line.payloadBefore)) { const c = notedChange(line, false)!; return from === to && c.was === c.set ? null : c }
  if (from === to) return null
  if (!line.userId?.startsWith('user:')) return null
  const row = line.outboundQueueId ? await prisma.outboundSyncQueue.findUnique({ where: { id: line.outboundQueueId }, select: { payload: true } }) : null
  const said = row?.payload as { force?: boolean; remembered?: { baseBidFromCents?: { was: number | null; set: number } } } | null, moved = said?.remembered?.baseBidFromCents
  if (said?.force === true || lowBidWriteOf(said) != null) return null // a person's stop, and what gives its bids back
  if (!moved) return 'unknown'
  const low = num(line.payloadBefore, 'suppressedFromBidCents'), stuck = low != null && low > from, start = stuck ? low : from
  return { from: start, to, was: moved.was ?? start, set: moved.set, hour: moved.was != null, stuck }
}
/** A person set the number that an hour had in force already: only the normal bid changed, and nothing was sent (ads-mutation.service.ts saveNormal). */
export function isNormalEdit(line: Line & { amazonResponseStatus?: string | null }): boolean {
  const c = line.amazonResponseStatus == null && !line.outboundQueueId ? notedChange(line, false) : null, column = columnOf(line.entityType)
  return !!c && c.was !== c.set && num(line.payloadBefore, column!) === num(line.payloadAfter, column!)
}
/** A person set the bid of a row that a stop holds low: it is kept for the end of the stop, and nothing was sent (ads-mutation.service.ts keepForAfterStop). `now`: it is the stop's own number, so nothing waits. */
export function keptEditOf(line: Line & { amazonResponseStatus?: string | null }): 'waits' | 'now' | null {
  const c = line.amazonResponseStatus === 'SKIPPED' && !line.outboundQueueId ? notedChange(line, true) : null
  const column = columnOf(line.entityType)
  return c && column ? (c.set === num(line.payloadAfter, column) ? 'now' : 'waits') : null
}
/** The normal bid that a line left; null: it set none. Also a bid that was kept for the end of a stop. */
export async function normalSetBy(line: Line & { amazonResponseStatus?: string | null }): Promise<number | null> {
  if (line.amazonResponseStatus === 'SKIPPED') return num(line.payloadAfter, 'baseBidFromCents') ?? num(line.payloadAfter, 'suppressedFromBidCents')
  const c = await hourChangeOf(line)
  return c && c !== 'unknown' ? c.set : null
}

export async function bidNow(entityType: string, id: string): Promise<BidNow | null> {
  const memory = { suppressedFromBidCents: true, baseBidFromCents: true } as const
  if (entityType === 'AD_TARGET') { const t = await prisma.adTarget.findUnique({ where: { id }, select: { bidCents: true, ...memory } }); return t && { bid: t.bidCents, low: t.suppressedFromBidCents, base: t.baseBidFromCents } }
  const g = await prisma.adGroup.findUnique({ where: { id }, select: { defaultBidCents: true, ...memory } })
  return g && { bid: g.defaultBidCents, low: g.suppressedFromBidCents, base: g.baseBidFromCents }
}
/** A person's bid that never went out by itself: something else was sent in its place. An hour's or a stop's bid is made from it, so it can be the normal bid all the same. */
export async function stillNormal(line: Line): Promise<boolean> {
  const c = (line.change || line.userId?.startsWith('user:')) && isBidEntity(line.entityType) ? await hourChangeOf(line) : null, now = c && c !== 'unknown' ? await bidNow(line.entityType, line.entityId) : null
  return now != null && normalNow(now) === (c as HourChange).set
}
/** Only what Nexus remembers of this bid, while it still is as it was read. */
export async function rememberBack(entityType: string, id: string, now: BidNow, to: { low: number | null; base: number | null }): Promise<boolean> {
  const memory = { suppressedFromBidCents: now.low, baseBidFromCents: now.base }, data = { suppressedFromBidCents: to.low, baseBidFromCents: to.base }
  return (entityType === 'AD_TARGET' ? await prisma.adTarget.updateMany({ where: { id, bidCents: now.bid, ...memory }, data }) : await prisma.adGroup.updateMany({ where: { id, defaultBidCents: now.bid, ...memory }, data })).count > 0
}

/** Of a press: where only the normal bid went back, how many bids still wait for a plan, a schedule or a stop; the normal bid when it is about one. */
export interface NormalBack { plan: number; /** Of a plan too, but its hour has a fixed bid: that one stays until the hour ends. */ fixed?: number; schedule: number; stop: number; normalBidCents: number | null; currency: string | null }
/** Why nothing goes back while the Brain holds a bid low under a stop. */
export const BRAIN_HOLDS = 'Not put back: a stop is on, and the Brain runs the bids of this campaign. It gives them back from its own log. Set the bid you want: the Brain keeps that one.'
/** Why a line that nobody knows more of does not go back: only the bid of the hour would, and the new one stayed the normal bid. */
export const NOT_KNOWN = (cents: string): string => `Not put back: this change is older than Nexus' note of the normal bid from before it, and it stands in an hour with bids of its own. Only the bid of this hour would go back; the normal bid would stay ${cents}. Set the bid you want, then both change.`

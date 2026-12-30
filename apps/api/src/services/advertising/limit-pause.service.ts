/**
 * The pause at the month limit, and its way back (what is paused, and why nothing else is: limit-pause.ts).
 *
 *   pauseAtLimit         one campaign goes off. Asked by the budget guard only, on a live look, for a campaign that is on, that Nexus may write to, and that
 *                        very low bids cannot stop.
 *   lookAtLimitPauses    every open note, on every look of the guard and of the low-bid watch, also while the guard is off: did the pause arrive, is the reason
 *                        over, is it back. What did not arrive is asked again until it does.
 *   what nobody knows    Amazon gave no answer, and the campaign reads "off": it may be the pause of Nexus, or a person's. It stays off, and a person is asked at
 *                        once: switch it on, or leave it off. An ad that waits for a press is better than an ad that runs against a person's word.
 *   bringBack, keepOff   a person's press: on again now, for the rest of the month; or off for good, and Nexus lets go of it.
 *
 * Whose pause it is stands in the note (AdsLimitPause), and never in the state of the campaign: it is the pause of Nexus only when Amazon said yes to it. A
 * campaign that a person or Amazon paused or archived, before or in between, is never switched on. Whoever switches a paused one on wins: the note ends, and it stays on for the rest of that month.
 *
 * The reason is over when a new month begins, when the limit is higher or gone, when "Stop at the limit" or this switch is off, or when the guard does not
 * work any more. Money that Amazon takes back from a day of the same month is no reason: the limit was reached, and an ad that goes on and off learns nothing.
 *
 * A month begins with its first budget day (@nexus/shared/ads-budget-day), as everywhere.
 */
import { SPONSORED_BRANDS, SPONSORED_DISPLAY, adProductOf } from '@nexus/shared/ads-ad-product'
import { adsMarketName } from '@nexus/shared/ads-places'
import { adsMonthOf, adsMonthPlus } from '@nexus/shared/ads-month'
import type { AdsLimitPause } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { adsMode, listSbCampaigns, listSdCampaigns, type AdsRegion } from './ads-api-client.js'
import { restoreCampaignBids, openStopHolds } from './ads-bid-suppression.service.js'
import { budgetEnforceGate, computeBudgetEnforcement, type EnforcementResult } from './ads-budget-enforce.service.js'
import { readEnginePosture } from './ads-engine-guard.js'
import { adsMarketCode } from './ads-markets.service.js'
import { readEngineSwitch } from '../automation/engine-switch.service.js'
import { updateCampaignWithSync, type AdsActor } from './ads-mutation.service.js'
import { adsProfileFor } from './ads-profile-resolver.js'
import { LIMIT_PAUSE_ACTOR, LIMIT_SELECT, NOT_SURE, limitPauseSwitch, limitStopOf, surelyNotTaken } from './limit-pause.js'

const MINUTE = 60_000, BUDGET_ACTOR_PREFIX = 'automation:budget-', GUARD_ACTOR: AdsActor = 'automation:budget-manager-cron'
export type BackWhy = 'month_over' | 'limit_raised' | 'no_limit' | 'guard_off' | 'switched_off' | 'person'
export type EndWhy = 'back' | 'somebody_on' | 'stays_paused' | 'archived' | 'gone' | 'never_paused'
/** A way back that is still not there after this is an alert. */
export const LATE_MS = 24 * 60 * MINUTE

// ── words ──────────────────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "1 January": the first day of the month after. */
export const backOnWords = (month: string): string => `1 ${MONTHS[Number(adsMonthPlus(month, 1).slice(5)) - 1]}`
const kindWords = (c: Parameters<typeof limitStopOf>[0]) => (adProductOf(c) === SPONSORED_BRANDS ? 'Sponsored Brands' : 'Display that pays for views')
/** It stands in the changes of the campaign, also for a version of Nexus that does not know this pause: so it says what to do by hand too. */
const pauseWords = (c: Parameters<typeof limitStopOf>[0], market: string, month: string) => `${adsMarketName(market)} is at its month limit, and very low bids do not stop ${kindWords(c)}: paused by Nexus. Nexus switches it on again on ${backOnWords(month)}, or when the limit goes up. Is it still off after that, switch it on by hand`
const BACK_WORDS: Readonly<Record<BackWhy, string>> = {
  month_over: 'a new month has begun', limit_raised: 'the month limit is higher now', no_limit: 'there is no month limit any more', guard_off: 'the budget guard does not work any more',
  switched_off: '"Pause Brands at the limit" is off', person: 'you brought it back',
}
const backWords = (n: Pick<AdsLimitPause, 'marketplace' | 'backWhy'>) => `on again: ${BACK_WORDS[(n.backWhy ?? 'month_over') as BackWhy]}. Nexus had paused it at the month limit of ${adsMarketName(adsMarketCode(n.marketplace) || n.marketplace)}`

// ── one campaign: what became of what was asked ─────────────────────────────────────────────────

const CAMPAIGN = { ...LIMIT_SELECT, name: true, status: true } as const
type Camp = { id: string; name: string; status: string; marketplace: string | null; externalCampaignId: string | null; liveBidWritesEnabled: boolean; endDate: Date | null; type: string | null; adProduct: string | null; costType: string | null }
type State = 'ENABLED' | 'PAUSED'
/**
 * A write of the state of a campaign. `waits`: still on its way. `arrived`: Amazon said yes. `no`: surely not there, because it never left, or Amazon said no.
 * `unknown`: it was sent, and no answer came.
 */
interface Write { to: string; by: string | null; fate: 'waits' | 'arrived' | 'no' | 'unknown'; /** The queue has taken it out at least once: Amazon may have it. */ left: boolean; at: Date; settledAt: Date | null }
/** A write that is still "on its way" after this never says any more what became of it. */
const LOST_MS = 2 * 60 * MINUTE
async function stateWrites(campaignId: string, since: Date, now: Date): Promise<Write[]> {
  const rows = await prisma.adMutation.findMany({ where: { entityType: 'CAMPAIGN', entityId: campaignId, field: 'status', createdAt: { gte: new Date(since.getTime() - MINUTE) } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 40, select: { intendedValue: true, actor: true, state: true, attempts: true, lastError: true, createdAt: true, settledAt: true } })
  return rows.map((r) => {
    const open = r.state === 'PENDING' || r.state === 'IN_FLIGHT'
    // Each write is sent once (oneTry). A second try is one that a process which ended had begun: nobody knows about the first.
    const no = r.attempts === 0 || (r.attempts === 1 && (r.state === 'CANCELLED' || r.state === 'SUPERSEDED' || (r.state === 'FAILED' && surelyNotTaken(r.lastError))))
    return { to: r.intendedValue ?? '', by: r.actor, fate: r.state === 'APPLIED' ? 'arrived' : open && now.getTime() - r.createdAt.getTime() < LOST_MS ? 'waits' : no ? 'no' : 'unknown', left: r.attempts > 0, at: r.createdAt, settledAt: r.settledAt }
  })
}

/** What Amazon itself has now, by campaign; one that is not in it could not be read. In test mode Nexus is all there is. */
async function statesAtAmazon(list: readonly Camp[]): Promise<Map<string, string>> {
  if (adsMode() === 'sandbox') return new Map(list.map((c) => [c.id, c.status]))
  const out = new Map<string, string>(), groups = new Map<string, Camp[]>()
  for (const c of list) if (c.externalCampaignId) { const key = `${c.marketplace}|${adProductOf(c) === SPONSORED_DISPLAY}`; groups.set(key, [...(groups.get(key) ?? []), c]) }
  for (const some of groups.values()) try {
    const profile = await adsProfileFor(some[0]!.marketplace); if (!profile) continue
    const ctx = { profileId: profile.profileId, region: profile.region as AdsRegion }, read = adProductOf(some[0]) === SPONSORED_DISPLAY ? listSdCampaigns : listSbCampaigns
    for (let i = 0; i < some.length; i += 100) for (const x of await read(ctx, { externalCampaignIds: some.slice(i, i + 100).map((c) => c.externalCampaignId!), allStates: true })) { const c = some.find((s) => s.externalCampaignId === x.campaignId); if (c && x.state) out.set(c.id, x.state.toUpperCase()) }
  } catch (error) {
    logger.warn('[limit-pause] Amazon did not say whether the campaigns are on — the next look asks again', { campaignIds: some.map((c) => c.id), error: error instanceof Error ? error.message : String(error) })
  }
  return out
}
const atAmazon = async (c: Camp): Promise<string | null> => (await statesAtAmazon([c])).get(c.id) ?? null
/** Amazon may still tell the state from before a pause that it has just taken: for ten minutes after its yes an "on" is not believed. */
const FRESH_MS = 10 * MINUTE
const freshPause = (yes: Pick<Write, 'at' | 'settledAt'> | undefined, now: Date): boolean => yes != null && now.getTime() - (yes.settledAt ?? yes.at).getTime() < FRESH_MS

/** Between two asks of one campaign: at once, then every look, and after some hours once an hour. */
const waitMs = (tries: number) => (tries < 2 ? 0 : tries < 12 ? 9 * MINUTE : 55 * MINUTE)
const due = (n: AdsLimitPause, now: Date) => n.askedAt == null || now.getTime() - n.askedAt.getTime() >= waitMs(n.tries)

const HELD = 'Nexus had paused it at the month limit'
/** What the changes of the campaign say when somebody else decided. Nothing is sent. */
const endNote = (why: EndWhy, by: string | null): string | null => why === 'somebody_on' ? `Somebody switched it on again. ${HELD}; now it stays on until the month is over`
  : why !== 'stays_paused' ? null : by && by !== 'amazon' ? `It stays off. ${HELD}, and does not switch it on again` : 'Somebody else switched it off, so Nexus does not switch it on again when the month limit is over'
/**
 * The month for which it counts that somebody switched it on: the one in which they did. This month, when Amazon said "off" to an earlier look of this month
 * (`arrivedAt`); before that nobody knows if it was before midnight, so it is the month of the pause.
 */
const monthOfWord = (n: Pick<AdsLimitPause, 'month' | 'arrivedAt'>, now: Date): string => (n.arrivedAt && adsMonthOf(n.arrivedAt) === adsMonthOf(now) ? adsMonthOf(now) : n.month)
/** The note is over. True for the one look that ended it. */
async function end(n: AdsLimitPause, why: EndWhy, now: Date, by: string | null = null, month: string = n.month): Promise<boolean> {
  if (!(await prisma.adsLimitPause.updateMany({ where: { id: n.id, endedAt: null }, data: { endedAt: now, endedWhy: why, endedBy: by, month } })).count) return false
  const note = endNote(why, by)
  if (note) await prisma.advertisingActionLog.create({ data: { actionType: 'custom_event', entityType: 'CAMPAIGN', entityId: n.campaignId, userId: by && by !== 'amazon' ? by : LIMIT_PAUSE_ACTOR, amazonResponseStatus: 'SUCCESS', payloadBefore: { pausedBy: n.by, month: n.month }, payloadAfter: { note: `${note}. Nothing was sent to Amazon` } } })
  return true
}

const ANOTHER_LOOK = 'another look is at it'
/** One write. The note is taken first (compare-and-set on its count), so two looks at the same moment ask once. */
async function ask(n: AdsLimitPause, c: Camp, to: State, now: Date, person?: AdsActor): Promise<{ asked: boolean; error: string | null }> {
  const mine = await prisma.adsLimitPause.updateMany({ where: { id: n.id, endedAt: null, tries: n.tries }, data: { tries: { increment: 1 }, askedAt: now } })
  if (!mine.count) return { asked: false, error: ANOTHER_LOOK }
  const out = await updateCampaignWithSync({
    campaignId: c.id, patch: { status: to }, actor: person ?? LIMIT_PAUSE_ACTOR, reason: to === 'PAUSED' ? pauseWords(c, adsMarketCode(c.marketplace) || c.marketplace || '', n.month) : backWords(n),
    // On what this look has read: somebody who changes it at this very moment keeps the say.
    expected: { status: c.status }, applyImmediately: true, askGate: true, allowSbSd: true, oneTry: true, ...(to === 'PAUSED' ? { letsGo: true } : {}), ...(person ? { manual: true } : {}),
  })
  const asked = out.ok && out.outboundQueueId != null
  await prisma.adsLimitPause.updateMany({ where: { id: n.id }, data: { lastError: asked ? null : (out.error ?? 'nothing was sent').slice(0, 500) } })
  if (!asked) logger.info('[limit-pause] not sent — asked again at a later look', { campaignId: c.id, to, error: out.error })
  return { asked, error: asked ? null : out.error }
}
const arrived = async (n: AdsLimitPause, at: Date): Promise<AdsLimitPause> => { await prisma.adsLimitPause.updateMany({ where: { id: n.id }, data: { arrivedAt: at } }); return { ...n, arrivedAt: at } }
/** Nexus said it before Amazon had it, and Amazon never took it: it says again what Amazon has, and is asked again. */
const sayAgain = async (c: Camp, was: string): Promise<Camp> => { await prisma.campaign.updateMany({ where: { id: c.id, status: c.status as never }, data: { status: was as never } }); return { ...c, status: was } }

// ── the looks ──────────────────────────────────────────────────────────────────

/** `elsewhere`: this process may only watch, and the guard works in another one: nothing was changed here. */
export interface LimitPauseLook { elsewhere?: true; open: number; asked: number; back: number; waiting: number; /** They wait for a person: how many, and the names of the new ones. */ unsure: number; toTell: string[]; ended: Partial<Record<EndWhy, number>>; displayBack: number; failed: number }
/** `limits` null: nobody could read them now, so nothing is decided on them. `real`: what Amazon has, read at the beginning of the look; not in it: it did not say. */
interface Rule { real: ReadonlyMap<string, string>; acts: boolean; stopped: boolean; on: (market: string | null) => boolean; month: string; limits: EnforcementResult | null }

/** Why this one may go on again; null: the limit holds it. */
export function overWhy(n: Pick<AdsLimitPause, 'month' | 'capCents'>, r: { acts: boolean; on: boolean; month: string; capCents: number | null; spentCents: number }): BackWhy | null {
  if (!r.acts) return 'guard_off'
  if (!r.on) return 'switched_off'
  const over = r.capCents == null || r.spentCents < r.capCents
  if (n.month !== r.month) return over ? 'month_over' : null
  return r.capCents == null ? 'no_limit' : over && r.capCents > n.capCents ? 'limit_raised' : null
}

/** Nobody has decided it yet, or nobody has asked for the way back yet. What waits for a person is not decided here. */
const undecided = (n: AdsLimitPause) => n.backWhy !== NOT_SURE && (!n.backAt || (n.tries === 0 && n.backWhy !== 'person'))

async function lookAt(note: AdsLimitPause, c: Camp | null, r: Rule, now: Date, out: LimitPauseLook): Promise<void> {
  const ends = async (why: EndWhy, by: string | null = null, month = n.month) => { if (await end(n, why, now, by, month)) out.ended[why] = (out.ended[why] ?? 0) + 1 }
  let n = note
  if (!c) return ends('gone')
  if (c.status === 'ARCHIVED') return ends('archived')
  if (undecided(n)) {
    const plan = r.limits?.plans.find((p) => p.marketplace === c!.marketplace), capCents = plan?.stopCapCents ?? null, unread = r.acts && r.on(c.marketplace) && !r.limits
    if (unread && !n.backAt) { out.waiting++; return }
    const why = unread ? n.backWhy : overWhy(n, { acts: r.acts, on: r.on(c.marketplace), month: r.month, capCents, spentCents: plan?.mtdSpendCents ?? 0 })
    if (why && n.backAt) { /* its way back has begun, and the reason still stands */ }
    else if (n.backAt) {
      // It was to come back, "Stop all" held it, and before anybody asked for it the limit holds it again: it stays off.
      const data = { backAt: null, backWhy: null, backBy: null, ...(n.month !== r.month ? { month: r.month, capCents: capCents! } : {}) }
      if (!(await prisma.adsLimitPause.updateMany({ where: { id: n.id, endedAt: null, tries: 0, backAt: n.backAt }, data })).count) return
      n = { ...n, ...data }
    } else if (why) {
      const data = { backAt: now, backWhy: why, backBy: LIMIT_PAUSE_ACTOR, tries: 0, askedAt: null, lastError: null }
      if (!(await prisma.adsLimitPause.updateMany({ where: { id: n.id, endedAt: null, backAt: null }, data })).count) return
      n = { ...n, ...data }
    } else if (n.month !== r.month && capCents != null) {
      // The server slept over the 1st, and the new month is at its limit too: it stays off, for that one.
      await prisma.adsLimitPause.updateMany({ where: { id: n.id, endedAt: null, backAt: null }, data: { month: r.month, capCents } })
      n = { ...n, month: r.month, capCents }
    }
  }
  const writes = await stateWrites(c.id, n.pausedAt, now), mine = (w: Write) => w.by === LIMIT_PAUSE_ACTOR || (n.backWhy === 'person' && w.by === n.backBy && w.to === 'ENABLED')
  const ours = writes.find(mine), real = r.real.get(c.id) ?? null
  // One of theirs without an answer counts when they wanted it off: it stays off.
  const theirs = writes.find((w) => !mine(w) && (w.fate === 'waits' || w.fate === 'arrived' || (w.fate === 'unknown' && w.to === 'PAUSED' && real !== 'ENABLED')))
  // It is the pause of Nexus only when Amazon said yes to one. Every pause counts, not the last write alone.
  const pauses = writes.filter((w) => w.by === LIMIT_PAUSE_ACTOR && w.to === 'PAUSED'), yes = pauses.find((w) => w.fate === 'arrived')
  if (!n.arrivedAt && yes) n = await arrived(n, yes.settledAt ?? now)
  // The first look of a new month that hears "off" writes it down: who switches it on after that does it in this month.
  if (n.arrivedAt && real === 'PAUSED' && adsMonthOf(n.arrivedAt) !== r.month) n = await arrived(n, now)
  // Somebody else has written its state after Nexus did: theirs is the last word.
  if (theirs && (!ours || theirs.at > ours.at)) {
    if (theirs.fate === 'waits') { out.waiting++; return }
    return ends(theirs.to === 'ENABLED' ? 'somebody_on' : theirs.to === 'ARCHIVED' ? 'archived' : 'stays_paused', theirs.by, adsMonthOf(theirs.at))
  }
  if (real === 'ARCHIVED') return ends('archived')
  // Nobody knows who switched it off: it waits for a person. When it is on, somebody did that, and it stays on.
  if (n.backWhy === NOT_SURE) {
    if (real === 'ENABLED') { if (c.status !== real) await sayAgain(c, real); return ends('somebody_on', 'amazon') }
    if (real === 'PAUSED' && c.status !== real) await sayAgain(c, real)
    // It waits over the end of a month: whoever chooses then, chooses for the new one.
    if (real === 'PAUSED' && n.month !== r.month) await prisma.adsLimitPause.updateMany({ where: { id: n.id, endedAt: null, backWhy: NOT_SURE }, data: { month: r.month } })
    out.unsure++; return
  }
  if (ours?.fate === 'waits') {
    // What Nexus asks for is there already, before its write has left the queue: somebody else did it. The note ends, and with it the write that waits
    // (the write gate reads the note as it leaves), so nobody who changes it again within these minutes is overruled.
    if (real === ours.to && real === 'ENABLED' && !freshPause(yes, now)) {
      if (c.status !== real) await sayAgain(c, real)
      return ours.left ? ends('back', n.backBy) : ends('somebody_on', 'amazon', monthOfWord(note, now))
    }
    if (real === ours.to && real === 'PAUSED' && !ours.left && !n.arrivedAt) {
      if (c.status !== real) await sayAgain(c, real)
      return pauses.some((w) => w.fate === 'unknown') ? notSure(n, c, now, out) : ends('stays_paused', 'amazon')
    }
    out.waiting++; return
  }
  if (ours?.fate === 'arrived' && ours.to === 'ENABLED') { out.back++; return ends('back', n.backBy) }
  const asks = ours != null && ours.to === (n.backAt ? 'ENABLED' : 'PAUSED')
  if (!n.arrivedAt) {
    // No pause has arrived. Before Nexus asks once more, or says "it was never off", it has to know what Amazon has.
    if (!real) { if (ours || c.status !== 'ENABLED') { out.waiting++; return } }
    else if (c.status !== real) c = await sayAgain(c, real)
    // Off, and Amazon said no to each pause of Nexus, or it never left: somebody else did it. One without an answer: nobody knows.
    if (c.status === 'PAUSED') return pauses.some((w) => w.fate === 'unknown') ? notSure(n, c, now, out) : ends('stays_paused', 'amazon')
    if (n.backAt) return ends('never_paused')
  } else if (real === 'ENABLED') {
    // Amazon had it off, and it is on: by the write of Nexus whose answer never came, or by somebody there.
    const byNexus = asks && n.backAt != null && ours!.fate === 'unknown'
    if (!byNexus && freshPause(yes, now)) { out.waiting++; return }
    if (c.status !== real) await sayAgain(c, real)
    if (byNexus) out.back++
    return byNexus ? ends('back', n.backBy) : ends('somebody_on', 'amazon', monthOfWord(note, now))
  } else if (asks && ours!.fate === 'unknown') {
    // Nexus switched it on, no answer came, and it is off: either that never arrived, or a person switched it off since.
    if (!real) { out.waiting++; return }
    return notSure(n, c, now, out)
  } else if (c.status === 'ENABLED') {
    // It reads "on" although Amazon had it off: an old list, or the copy of an "on" that Amazon did not take.
    if (!real && !n.backAt) { out.waiting++; return }
    c = await sayAgain(c, real ?? 'PAUSED')
  }
  if (!n.backAt && n.arrivedAt) return
  const to: State = n.backAt ? 'ENABLED' : 'PAUSED', person = n.backWhy === 'person' ? (n.backBy as AdsActor) : undefined
  // While all automation is stopped nothing goes on by itself; what a person pressed does. A pause never goes out without a look at Amazon just before: a person may
  // have paused it. A way back may, when every "on" before had an answer: it is the pause of Nexus, and nothing else is known.
  if ((!real && to === 'PAUSED') || (to === 'ENABLED' && r.stopped && !person) || !due(n, now)) { out.waiting++; return }
  if ((await ask(n, c, to, now, person)).asked) out.asked++; else out.waiting++
}

/** Off, and nobody knows who did it: it stays off, and waits for a press. The changes of the campaign say so; the look tells the people once for all of them. */
async function notSure(n: AdsLimitPause, c: Camp, now: Date, out: LimitPauseLook): Promise<void> {
  // A press of a person at this very moment stands.
  const { count } = await prisma.adsLimitPause.updateMany({ where: { id: n.id, endedAt: null, backWhy: n.backWhy, tries: n.tries }, data: { arrivedAt: n.arrivedAt ?? now, backAt: null, backWhy: NOT_SURE, backBy: null, askedAt: null, lastError: null } })
  if (!count) { out.waiting++; return }
  if (c.status !== 'PAUSED') await sayAgain(c, 'PAUSED')
  const note = `It is off, and Nexus does not know who did it: Amazon gave no answer when Nexus switched it ${n.backAt ? 'on' : 'off'}. It stays off until somebody says "Switch it on" or "Leave it off" in the Budget Manager. Nothing was sent to Amazon`
  await prisma.advertisingActionLog.create({ data: { actionType: 'custom_event', entityType: 'CAMPAIGN', entityId: c.id, userId: LIMIT_PAUSE_ACTOR, amazonResponseStatus: 'SUCCESS', payloadBefore: { pausedBy: n.by, month: n.month }, payloadAfter: { note } } })
  out.unsure++; out.toTell.push(c.name)
}

/**
 * Does the guard work? A person who switches it off in Nexus says so for every process. The setting of the server (NEXUS_BUDGET_ENFORCE_APPLY) speaks for the
 * process that runs the job, and "Run now" of a page runs in another one: where the setting is not on, the last run of the job by its own clock decides. Did
 * that one only watch, the guard is off. Did it act, then this process only watches, and changes nothing: it pauses nothing, and brings nothing back.
 */
async function guardNow(): Promise<'acts' | 'off' | 'elsewhere'> {
  const own = await readEngineSwitch('budget-enforce')
  if (own && own.mode !== 'AUTO') return 'off'
  if ((await budgetEnforceGate()).mode === 'AUTO') return 'acts'
  const last = await prisma.cronRun.findFirst({ where: { jobName: 'ad-budget-enforce', status: 'SUCCESS', triggeredBy: 'cron' }, orderBy: { startedAt: 'desc' }, select: { outputSummary: true } })
  return last?.outputSummary?.includes('(dry-run)') ? 'off' : 'elsewhere'
}

/**
 * One look at everything that Nexus holds off. The guard looks on each of its runs, also when it is switched off or only watches, and the low-bid watch in
 * between, so a way back never waits for the guard. One campaign that fails stops no other.
 */
export async function lookAtLimitPauses(now: Date = new Date(), known?: EnforcementResult): Promise<LimitPauseLook> {
  const out: LimitPauseLook = { open: 0, asked: 0, back: 0, waiting: 0, unsure: 0, toTell: [], ended: {}, displayBack: 0, failed: 0 }
  const notes = await prisma.adsLimitPause.findMany({ where: { endedAt: null }, orderBy: [{ pausedAt: 'asc' }, { id: 'asc' }] }), low = await displayLow()
  out.open = notes.length
  if (!notes.length && !low.length) return out
  const [guard, dial, on] = await Promise.all([guardNow(), readEnginePosture(), limitPauseSwitch()]), acts = guard === 'acts', month = adsMonthOf(now)
  if (guard === 'elsewhere') return { ...out, elsewhere: true }
  const limits = known?.month === month ? known : acts && notes.some(undecided)
    ? await computeBudgetEnforcement({ month }).catch((error: unknown) => { logger.warn('[limit-pause] the month limits could not be read — the next look reads them again', { error: error instanceof Error ? error.message : String(error) }); return null }) : null
  const camps = new Map((await prisma.campaign.findMany({ where: { id: { in: notes.map((n) => n.campaignId) } }, select: CAMPAIGN })).map((c) => [c.id, c as Camp]))
  // One read of all of them, on every look: whoever switches one on at Amazon is seen soon, also when they switch it off again later.
  const rule: Rule = { acts, stopped: dial.posture === 'stopped', on, month, limits, real: await statesAtAmazon([...camps.values()].filter((c) => c.status !== 'ARCHIVED')) }
  for (const n of notes) {
    try { await lookAt(n, camps.get(n.campaignId) ?? null, rule, now, out) }
    catch (error) { out.failed++; logger.warn('[limit-pause] one campaign could not be looked at — the next look goes on', { campaignId: n.campaignId, error: error instanceof Error ? error.message : String(error) }) }
  }
  await tellLate(notes.map((n) => n.id), camps, now)
  await tellNotSure(out.toTell)
  // Display that pays for clicks: its bids are at the stop's low bid, by the same guard. They come back the same way when nobody holds them any more.
  if (!rule.stopped) for (const c of low) {
    if (acts && on(c.marketplace)) continue
    try { out.displayBack += await restoreCampaignBids(c.id, { actor: GUARD_ACTOR, allowSbSd: true, reason: `stop over spend: ${acts ? BACK_WORDS.switched_off : BACK_WORDS.guard_off}` }) }
    catch (error) { out.failed++; logger.warn('[limit-pause] the bids of a Display campaign could not come back — the next look asks again', { campaignId: c.id, error: error instanceof Error ? error.message : String(error) }) }
  }
  return out
}
/** A way back that is not there after a day: everybody who works with the ads hears it once, until they have read it (the page "Today" shows it as long as it lasts). */
async function tellLate(ids: string[], camps: ReadonlyMap<string, Camp>, now: Date): Promise<void> {
  const late = ids.length ? await prisma.adsLimitPause.findMany({ where: { id: { in: ids }, endedAt: null, arrivedAt: { not: null }, backAt: { lt: new Date(now.getTime() - LATE_MS) } }, orderBy: { pausedAt: 'asc' } }) : []
  if (!late.length) return
  const names = late.map((n) => camps.get(n.campaignId)?.name ?? n.campaignId), { notifyAutomation } = await import('./ads-automation-notify.service.js')
  await notifyAutomation({ type: 'ads_still_paused', severity: 'warn', title: 'Still paused by Nexus: the month limit is over, and Amazon does not have them on again', body: `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}. Nexus asks on by itself. You can bring them back in the Budget Manager`, href: '/marketing/ads/budget-manager?win=paused' })
}
/** One notice for all campaigns of a look that wait for a person now, with their names. */
async function tellNotSure(names: readonly string[]): Promise<void> {
  if (!names.length) return
  const one = names.length === 1, { notifyAutomation } = await import('./ads-automation-notify.service.js')
  await notifyAutomation({ type: 'ads_pause_not_sure', severity: 'warn', title: one ? 'A campaign is off and waits for you: switch it on, or leave it off' : `${names.length} campaigns are off and wait for you: switch them on, or leave them off`, body: `${[...names].sort().join(', ')}. Amazon gave no answer when Nexus switched ${one ? 'it' : 'them'} at the month limit, so Nexus does not know if a person switched ${one ? 'it' : 'them'} off. ${one ? 'It stays' : 'They stay'} off until you choose`, href: '/marketing/ads/budget-manager?win=paused' })
}
/** The Display campaigns that the budget guard holds on very low bids. */
async function displayLow(): Promise<Array<{ id: string; marketplace: string | null }>> {
  const sd = { OR: [{ adProduct: SPONSORED_DISPLAY }, { adProduct: null, type: 'SD' as const }] }
  const [marked, all] = await Promise.all([
    prisma.campaign.findMany({ where: { ...sd, bidsSuppressedAt: { not: null }, bidsSuppressedBy: { startsWith: BUDGET_ACTOR_PREFIX } }, select: { id: true, marketplace: true } }),
    prisma.campaign.findMany({ where: { ...sd, bidsSuppressedAt: { not: null }, NOT: { bidsSuppressedBy: { startsWith: BUDGET_ACTOR_PREFIX } } }, select: { id: true, marketplace: true } }),
  ])
  const held = all.length ? await openStopHolds(all.map((c) => c.id)) : new Map<string, string[]>()
  return [...marked, ...all.filter((c) => (held.get(c.id) ?? []).some((by) => by.startsWith(BUDGET_ACTOR_PREFIX)))]
}
/** For the line of a job; '' when there was nothing. */
export function limitPauseLine(l: LimitPauseLook): string {
  if (l.elsewhere) return `limit pauses: open=${l.open}, nothing changed: the budget guard does not act in this process`
  const ended = Object.entries(l.ended).map(([why, n]) => `${why.replace('_', ' ')} ${n}`).join(', ')
  return l.open || l.displayBack || l.failed ? `limit pauses: open=${l.open} asked=${l.asked} waiting=${l.waiting}${ended ? ` ended=(${ended})` : ''}${l.unsure ? ` wait-for-a-person=${l.unsure}` : ''}${l.displayBack ? ` display-bids-back=${l.displayBack}` : ''}${l.failed ? ` failed=${l.failed}` : ''}` : ''
}

// ── off, and a person's press ─────────────────────────────────────────────────────────────

/**
 * Whether these campaigns are on at Amazon at this moment. The list that Nexus reads is up to some hours old: one that a person paused there since is theirs,
 * and would come back on the 1st if Nexus paused it "too". So it is asked before a pause, for all of them in one read.
 */
export async function onAtAmazon(campaignIds: readonly string[]): Promise<Map<string, string>> {
  return campaignIds.length ? statesAtAmazon((await prisma.campaign.findMany({ where: { id: { in: [...campaignIds] } }, select: CAMPAIGN })) as Camp[]) : new Map()
}
/** One campaign goes off, because its market is at the limit now. Nothing is kept of a pause that the write gate refused: the guard asks again on its next run. */
export async function pauseAtLimit(campaignId: string, at: { month: string; capCents: number; there: ReadonlyMap<string, string> }, now: Date = new Date()): Promise<{ asked: boolean; error: string | null }> {
  const c = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: CAMPAIGN })) as Camp | null
  if (!c || c.status !== 'ENABLED' || limitStopOf(c) !== 'pause') return { asked: false, error: null }
  const real = at.there.get(campaignId)
  if (!real) return { asked: false, error: 'Amazon did not say whether it is on' }
  if (real !== 'ENABLED') {
    // Paused or archived there, by somebody else: Nexus says it too, and leaves it.
    if (real === 'PAUSED' || real === 'ARCHIVED') await sayAgain(c, real)
    return { asked: false, error: null }
  }
  const market = adsMarketCode(c.marketplace) || c.marketplace || ''
  const note = await prisma.adsLimitPause.create({ data: { campaignId, marketplace: c.marketplace ?? market, month: at.month, capCents: at.capCents, by: LIMIT_PAUSE_ACTOR, reason: pauseWords(c, market, at.month), pausedAt: now } })
    .catch((error: { code?: string }) => { if (error?.code === 'P2002') return null; throw error })
  if (!note) return { asked: false, error: null } // another look has just paused it
  const did = await ask(note, c, 'PAUSED', now)
  if (!did.asked) await prisma.adsLimitPause.deleteMany({ where: { id: note.id, endedAt: null, arrivedAt: null, tries: 1 } })
  return did
}

export interface PressResult { campaignId: string; name: string; ok: boolean; why: string | null }
/**
 * On again now, by a person: these campaigns, or all of a market. They stay on for the rest of the month, whatever the limit says. A person passes "Stop all"
 * with it, as with any change of their own; what Amazon does not take at once is asked again by the looks.
 */
export async function bringBack(args: { campaignIds?: readonly string[]; market?: string; actor: AdsActor }, now: Date = new Date()): Promise<PressResult[]> {
  const out: PressResult[] = []
  for (const { n, c } of await openOf(args)) {
    if (!c) { await end(n, 'gone', now); continue }
    // For the month of the press: on the 2nd of April it is a wish for April, also for a pause of March.
    if (n.backWhy !== 'person' || n.month !== adsMonthOf(now)) await prisma.adsLimitPause.updateMany({ where: { id: n.id, endedAt: null }, data: { backAt: now, backWhy: 'person', backBy: args.actor, month: adsMonthOf(now), tries: 0, askedAt: null, lastError: null } })
    const fresh = await prisma.adsLimitPause.findFirst({ where: { id: n.id, endedAt: null } })
    if (!fresh) continue
    if (c.status === 'ENABLED' && !fresh.arrivedAt) { out.push({ campaignId: c.id, name: c.name, ok: true, why: null }); continue } // the pause is not there yet: the write gate stops it now
    const did = c.status === 'PAUSED' ? await ask(fresh, c, 'ENABLED', now, args.actor) : { asked: true, error: null }
    // The look that was faster has read the press, and asks in its name.
    out.push({ campaignId: c.id, name: c.name, ...(did.asked || did.error === ANOTHER_LOOK ? { ok: true, why: null } : { ok: false, why: did.error }) })
  }
  return out
}
/** It stays off, by a person: Nexus lets go of it, and does not switch it on again. */
export async function keepOff(args: { campaignIds: readonly string[]; actor: AdsActor }, now: Date = new Date()): Promise<PressResult[]> {
  const out: PressResult[] = []
  for (const { n, c } of await openOf(args)) {
    if (!c) { await end(n, 'gone', now); continue }
    // Without its note the write gate stops the pause itself: it would stay on.
    const no = async (why: string) => { out.push({ campaignId: c.id, name: c.name, ok: false, why }) }
    const writes = await stateWrites(c.id, n.pausedAt, now), [last] = writes, yes = writes.find((w) => w.by === LIMIT_PAUSE_ACTOR && w.to === 'PAUSED' && w.fate === 'arrived'), real = await atAmazon(c)
    if (n.backAt) {
      // On its way back, or back already and no look has seen it: only what is surely off now can stay off.
      if (last?.fate === 'waits' || (last?.fate === 'arrived' && last.to === 'ENABLED') || real !== 'PAUSED') { await no('It is on its way back already. When it is on, switch it off at Amazon'); continue }
    } else if (!n.arrivedAt && !yes && real !== 'PAUSED') { await no('Amazon has not switched it off yet: try again in a minute'); continue }
    // Switched on there since, and no look has seen it. When Amazon does not say it now, what Nexus knows counts: it is off.
    else if (real === 'ENABLED') {
      if (!freshPause(yes, now)) { await sayAgain(c, real); await end(n, 'somebody_on', now, 'amazon', monthOfWord(n, now)) }
      await no('Somebody switched it on at Amazon. To keep it off, switch it off there'); continue
    }
    if (c.status !== 'PAUSED') await sayAgain(c, 'PAUSED')
    await end(n, 'stays_paused', now, args.actor, adsMonthOf(now))
    out.push({ campaignId: c.id, name: c.name, ok: true, why: null })
  }
  return out
}
/** "Pause Brands at the limit" of one market. Off: they go on at the limit, and what is paused comes back at the next look. */
export async function setLimitPause(market: string, on: boolean, by: AdsActor): Promise<{ market: string; on: boolean; changed: boolean }> {
  const code = adsMarketCode(market), changed = await prisma.$transaction(async (tx) => {
    // The row may not be there yet. Its real key is read first: `singleton` is another key in each business (tax-switch.service.ts).
    await tx.adsAutomationState.createMany({ data: [{ id: 'singleton' }], skipDuplicates: true })
    const { id, goOnAtLimitMarkets: was } = await tx.adsAutomationState.findUniqueOrThrow({ where: { id: 'singleton' }, select: { id: true, goOnAtLimitMarkets: true } })
    if (on === !was.includes(code)) return false
    const goOnAtLimitMarkets = on ? was.filter((m) => m !== code) : [...was, code].sort()
    // Somebody else pressed at the same moment: theirs stands, and the page shows it.
    if (!(await tx.adsAutomationState.updateMany({ where: { id, goOnAtLimitMarkets: { equals: was } }, data: { goOnAtLimitMarkets } })).count) return false
    await tx.advertisingActionLog.create({ data: {
      userId: by, actionType: 'set_automation_level', entityType: 'LIMIT_PAUSE', entityId: code, payloadBefore: { level: on ? 'OFF' : 'AUTO' }, payloadAfter: { level: on ? 'AUTO' : 'OFF' }, amazonResponseStatus: 'SUCCESS',
      evidence: { metric: 'operator_autonomy', note: `Pause Brands at the limit, ${adsMarketName(code)} → ${on ? 'AUTO' : 'OFF'}` },
    } })
    return true
  })
  return { market: code, on: (await limitPauseSwitch())(code), changed }
}
async function openOf(args: { campaignIds?: readonly string[]; market?: string }): Promise<Array<{ n: AdsLimitPause; c: Camp | null }>> {
  const notes = await prisma.adsLimitPause.findMany({ where: { endedAt: null, ...(args.campaignIds ? { campaignId: { in: [...args.campaignIds] } } : {}) }, orderBy: [{ pausedAt: 'asc' }, { id: 'asc' }] })
  const camps = new Map((await prisma.campaign.findMany({ where: { id: { in: notes.map((n) => n.campaignId) } }, select: CAMPAIGN })).map((c) => [c.id, c as Camp]))
  return notes.map((n) => ({ n, c: camps.get(n.campaignId) ?? null })).filter(({ n }) => !args.market || adsMarketCode(n.marketplace) === adsMarketCode(args.market))
}

// ── what the pages read ───────────────────────────────────────────────────────────────

export interface LimitPauseNow { campaignId: string; name: string; market: string; since: Date; month: string; /** `2027-01-01`: the day it comes back by itself. */ backOn: string; /** Amazon has it off. */ arrived: boolean; /** On its way back since; `late`: longer than a day. */ backAt: Date | null; backWhy: string | null; late: boolean; /** Nobody knows who switched it off: it waits for a person, and does not come back by itself. */ asks: boolean; error: string | null }
/** What Nexus holds off now, the oldest first. */
export async function limitPausesNow(now: Date = new Date(), campaignIds?: readonly string[]): Promise<LimitPauseNow[]> {
  return (await openOf({ campaignIds })).filter(({ c }) => c && c.status !== 'ARCHIVED').map(({ n, c }) => ({
    campaignId: n.campaignId, name: c!.name, market: adsMarketCode(n.marketplace) || n.marketplace, since: n.pausedAt, month: n.month, arrived: n.arrivedAt != null, backAt: n.backAt, backWhy: n.backWhy,
    asks: n.backWhy === NOT_SURE, backOn: `${adsMonthPlus(n.month, 1)}-01`, late: n.arrivedAt != null && n.backAt != null && now.getTime() - n.backAt.getTime() > LATE_MS, error: n.lastError,
  }))
}

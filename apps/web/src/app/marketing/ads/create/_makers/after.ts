/**
 * What comes after a start, for all its campaigns together: raise the bids, start what is paused, or take it back. These are the
 * writes of the Ad Manager, one for each campaign, with their gates and their words (campaigns/_manager/send.ts); what makes
 * ads spend waits 20 seconds so it can be stopped, what makes them stop goes at once. Pure.
 *
 *   sleep     every bid down to the lowest one, the bids kept: the way for a stop that is not for ever
 *   pause     the campaigns stop; starting again can take an hour
 *   archive   for ever, with the name typed
 */
import { EBAY_TEST_ONLY, type AdsStart, type AdsStartCampaign, type AdsStartDetail } from '@nexus/shared/ads-makers'
import type { Step, StepLine } from '../../campaigns/_manager/changes'
import { AT_ONCE, HELD } from '../../_parts/stopTime'
import type { Made, MadeLine } from './launch'

const A = '/api/advertising', E = '/api/ebay-ads'
type Of = Pick<AdsStart, 'channel' | 'currency'>
const GONE = new Set(['ARCHIVED', 'ENDED', 'DELETED'])
export const isGone = (c: Pick<AdsStartCampaign, 'status'>): boolean => GONE.has(c.status)
export const isPaused = (c: Pick<AdsStartCampaign, 'status'>): boolean => c.status.endsWith('PAUSED')
const lineOf = (s: Of, c: AdsStartCampaign): StepLine => ({ key: `${s.channel}:${c.id}`, id: c.id, name: c.name, channel: s.channel.toUpperCase(), currency: s.currency })
const step = (s: Of, c: AdsStartCampaign, o: Pick<Step, 'now' | 'next' | 'req'> & Partial<Step>): Step => ({ id: `start:${c.id}`, kind: 'onoff', line: lineOf(s, c), to: 'shop', ...o })
const bids = (c: AdsStartCampaign, kind: 'suppress' | 'restore', wait: object): Step['req'] => ({ method: 'POST', path: `${A}/budget-manager/scenario/commit`, body: { changes: [{ entityType: 'campaign', entityId: c.id, kind }], ...wait } })
const status = (c: AdsStartCampaign, to: string, wait: object): Step['req'] => ({ method: 'PATCH', path: `${A}/campaigns/${encodeURIComponent(c.id)}`, body: { status: to, ...wait, reason: 'Started before' } })
const act = (c: AdsStartCampaign, action: string): Step['req'] => ({ method: 'POST', path: `${E}/campaigns/${encodeURIComponent(c.id)}/action`, body: { action } })

/** At the shop, and not away for ever: what a change can still reach. */
export const reachable = (list: readonly AdsStartCampaign[]): AdsStartCampaign[] => list.filter((c) => c.shopId && !isGone(c))

/** The planned bids come back, and what is paused runs again. */
export function goSteps(s: Of, list: readonly AdsStartCampaign[]): Step[] {
  return reachable(list).flatMap((c): Step[] => {
    if (s.channel === 'ebay') return isPaused(c) ? [step(s, c, { now: 'Paused', next: 'On', req: act(c, 'resume') })] : []
    if (isPaused(c)) return [step(s, c, { now: 'Paused', next: 'On', req: status(c, 'ENABLED', HELD) })]
    return c.low ? [step(s, c, { now: 'Bids very low', next: 'Your bids come back', req: bids(c, 'restore', HELD), many: 'restore' })] : []
  })
}
export type How = 'sleep' | 'pause' | 'archive'
export function backStepsOf(s: Of, list: readonly AdsStartCampaign[], how: How): Step[] {
  return reachable(list).flatMap((c): Step[] => {
    if (s.channel === 'ebay') return how === 'sleep' || (how === 'pause' && isPaused(c)) ? [] : [step(s, c, { now: isPaused(c) ? 'Paused' : 'On', next: how === 'pause' ? 'Paused' : 'Ended for ever', stops: true, req: act(c, how === 'pause' ? 'pause' : 'end') })]
    if (how === 'sleep') return c.low || isPaused(c) ? [] : [step(s, c, { now: 'On', next: 'Bids very low', stops: true, req: bids(c, 'suppress', AT_ONCE), many: 'suppress' })]
    if (how === 'pause') return isPaused(c) ? [] : [step(s, c, { now: c.low ? 'Bids very low' : 'On', next: 'Paused', stops: true, req: status(c, 'PAUSED', AT_ONCE) })]
    return [step(s, c, { now: isPaused(c) ? 'Paused' : c.low ? 'Bids very low' : 'On', next: 'Archived for ever', stops: true, req: status(c, 'ARCHIVED', AT_ONCE) })]
  })
}
/** Why a way back is not for this start; null when it is. It always says what is so. */
export function backWhy(s: Of, list: readonly AdsStartCampaign[], how: How): string | null {
  if (!reachable(list).length) return 'None of its campaigns runs any more'
  if (s.channel === 'ebay' && how === 'sleep') return 'eBay has no very low bids that come back'
  if (backStepsOf(s, list, how).length) return null
  return how === 'sleep' ? 'All its bids are very low already, or it is paused' : 'It is paused already'
}

/** A start of before in the shape of a fresh one, so both have the same window. */
export function madeFrom(d: AdsStartDetail): Made {
  const says = (c: AdsStartCampaign): string => d.problems.filter((p) => p.startsWith(`${c.name}: `)).map((p) => p.slice(c.name.length + 2)).join('; ')
  return {
    name: d.name, startId: d.id, startAt: d.startAt ?? 'full', dayCents: d.dailyBudgetCents ?? null, currency: d.currency, readBack: null, ids: reachable(d.campaigns).map((c) => c.id),
    lines: d.campaigns.map((c): MadeLine => ({ key: c.id, name: c.name, channel: d.channel, state: !c.shopId ? (c.why === EBAY_TEST_ONLY ? 'kept' : 'refused') : says(c) ? 'part' : 'arrived', says: !c.shopId ? c.why ?? (says(c) || `${d.channel === 'ebay' ? 'eBay' : 'Amazon'} did not take it`) : isGone(c) ? (d.channel === 'ebay' ? 'It has ended' : 'Archived since') : says(c) })),
  }
}
/** What went wrong that belongs to no single campaign. */
export const loose = (d: AdsStartDetail): string[] => d.problems.filter((p) => !d.campaigns.some((c) => p.startsWith(`${c.name}: `)))

/**
 * The settings of a campaign as a form: what stands in the fields now, what a person typed, and the changes that come out
 * of it. Each change is a step of the Ad Manager, so "Look and save" is the same window. Pure (`one.vitest.test.ts`).
 */
import type { AdsManagerGroupLine } from '@nexus/shared/ads-manager'
import type { AdsOneEbay } from '@nexus/shared/ads-one'
import { isEbay, planOf, type Asked, type BidGoal, type BiddingType, type Kind, type Lane, type Line, type Plan, type Step } from '../_manager/changes'
import { readNumber } from '../_manager/format'
import { underLowest, type At } from '../_manager/lowest'
import { bidPlan, namePlan } from '../_manager/small'
import { campaignNamePlan, lastDayPlan, rateWayPlan, type RateWay } from './plans'

export type Pair = [string | null, string | null]
/** Only what a person touched is in it. */
export interface Form { name?: string; portfolio?: { id: string; name: string } | null; ends?: string | null; budget?: string; limits?: Pair; bids?: Pair; acos?: string | null; algo?: BidGoal | null; type?: BiddingType; places?: Partial<Record<Lane, number>>; way?: { by: 'fixed' | 'shop'; pct: string }; start?: string }
export const euro = (cents: number | null | undefined): string | null => (cents == null ? null : (cents / 100).toFixed(2))
export const CODE: Record<string, BiddingType> = { down_only: 'LEGACY_FOR_SALES', up_and_down: 'AUTO_FOR_SALES', fixed: 'MANUAL' }

/** What is wrong in a field, by its name; empty = all can be saved. */
export function wrongIn(f: Form, at?: At): Partial<Record<keyof Form, string>> {
  const out: Partial<Record<keyof Form, string>> = {}, number = (s: string | null | undefined) => s == null || (readNumber(s) ?? -1) > 0
  if (f.name !== undefined && !f.name.trim()) out.name = 'Type a name'
  const low = (s: string | undefined, what: 'bid' | 'budget') => { const n = readNumber(s ?? ''); return at && n != null ? underLowest(at, what, Math.round(n * 100)) : null }
  if (f.budget !== undefined) { const why = number(f.budget) ? low(f.budget, 'budget') : 'Type a number over 0'; if (why) out.budget = why }
  if (f.start !== undefined) { const why = number(f.start) ? low(f.start, 'bid') : 'Type a number over 0'; if (why) out.start = why }
  if (f.acos !== undefined && !number(f.acos)) out.acos = 'Type a number over 0'
  if (f.ends === '') out.ends = 'Pick the last day'
  if (f.way) { const n = readNumber(f.way.pct); if (n == null || n < 2 || n > 100) out.way = 'A rate goes from 2% to 100%' }
  for (const k of ['limits', 'bids'] as const) {
    const p = f[k]
    if (!p) continue
    const [a, b] = p.map((x) => (x == null ? null : readNumber(x)))
    if ((p[0] != null && !((a ?? 0) > 0)) || (p[1] != null && !((b ?? 0) > 0))) out[k] = 'Type a number over 0'
    else if (a != null && b != null && a > b) out[k] = 'The lowest is over the highest'
  }
  return out
}
const pair = (p: Pair) => ({ min: p[0] == null ? null : readNumber(p[0]), max: p[1] == null ? null : readNumber(p[1]) })
export function wayNow(l: Line, e: AdsOneEbay | null): RateWay {
  return l.settings?.rateBy === 'shop' ? { by: 'shop', cap: e?.rateCapPct ?? l.settings.ratePct ?? 100 } : { by: 'fixed', pct: l.settings?.ratePct ?? e?.rates?.min ?? 2 }
}

export function stepsOf(l: Line, f: Form, e: AdsOneEbay | null, loses: number | null): Step[] {
  const bad = wrongIn(f, l), plans: Plan[] = [], ask = (k: Kind, asked: Asked) => plans.push(planOf(l, k, asked)), ok = (k: keyof Form) => f[k] !== undefined && !bad[k]
  if (ok('name')) plans.push(campaignNamePlan(l, f.name!))
  if (ok('portfolio')) ask('portfolio', { portfolio: f.portfolio })
  if (ok('ends')) plans.push(lastDayPlan(l, f.ends!))
  if (ok('budget')) ask('budget', { budget: { mode: 'set', value: readNumber(f.budget!)! } })
  if (ok('limits')) ask('limits', { limits: pair(f.limits!) })
  if (ok('bids')) ask('bids', { bids: pair(f.bids!) })
  if (ok('acos')) ask('acos', { acos: f.acos == null ? null : readNumber(f.acos)! })
  if (ok('algo')) ask('algo', { algo: f.algo })
  if (ok('type')) ask('type', { type: f.type })
  if (ok('places')) ask('places', { places: f.places })
  if (ok('way')) { const pct = readNumber(f.way!.pct)!; plans.push(rateWayPlan(l, wayNow(l, e), f.way!.by === 'shop' ? { by: 'shop', cap: pct } : { by: 'fixed', pct }, loses)) }
  return plans.flatMap((p) => (p.state === 'change' ? [p.step] : []))
}
export function groupSteps(g: AdsManagerGroupLine, f: Form): Step[] {
  const bad = wrongIn(f, g)
  return [f.name !== undefined && !bad.name && namePlan(g, f.name), f.start !== undefined && !bad.start && bidPlan(g, Math.round(readNumber(f.start)! * 100))].flatMap((p) => (p && p.state === 'change' ? [{ ...p.step, what: p.step.kind === 'bid' ? 'Start bid' : 'Name' }] : []))
}
/** Opens the page of the thing at its shop: where the change is made that Nexus cannot make. */
export function openShop(l: Pick<Line, 'channel' | 'market'>): void {
  const EBAY: Record<string, string> = { IT: 'it', DE: 'de', FR: 'fr', ES: 'es', UK: 'co.uk', GB: 'co.uk', US: 'com' }, AMZ: Record<string, string> = { IT: 'it', DE: 'de', FR: 'fr', ES: 'es', UK: 'co.uk', GB: 'co.uk', US: 'com', NL: 'nl', BE: 'com.be', SE: 'se', PL: 'pl', IE: 'ie' }
  if (isEbay(l)) window.open(`https://www.ebay.${EBAY[l.market ?? ''] ?? 'com'}/sh/mktg/campaigns`, '_blank', 'noopener')
  else window.open(`https://advertising.amazon.${AMZ[l.market ?? ''] ?? 'com'}/cm/campaigns`, '_blank', 'noopener')
}

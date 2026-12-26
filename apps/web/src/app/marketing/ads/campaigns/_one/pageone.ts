/** Page one and shared words of a portfolio: the reads, and what is worked out of them. Pure (`one.vitest.test.ts`). */
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import type { Add } from '../_manager/adds'
import { money, percent } from '../_manager/format'
import { plainWords } from '../../_shared/serverWords'

export interface WeekRow { term: string; marketImpressions: number; ourImpressions: number | null; share: number | null; ourAsins: number; targets: number }
export interface Contender { campaignId: string; campaignName: string; targets: number; impressions30d: number; clicks30d: number; spend30dCents?: number; sales30dCents?: number }
export interface Contest { term: string; matchType: string; contenders: Contender[]; championCampaignId: string; championReason: string }
export interface Cockpit {
  campaigns: Array<{ id: string; name: string }>
  products: Array<{ productId: string; sku: string | null; name: string | null; asin: string | null; ads: number }>
  coverage: { week: string | null; measured: boolean; rows: WeekRow[]; totals: { share: number | null; marketImpressions: number; ourImpressions: number | null } } | null
  contests: Contest[]
  proposals: { pending: number; priced: number; spendAtStakeCents?: number; recoverableCents?: number } | null
  automation: { notes: string[]; schedulesEnabled: number; schedulesTotal: number }
}
export interface Term { id: string; term: string; leadAsin: string | null; status: string; /** Not there: this person may not see money. */ maxCpcCents?: number | null; targetSharePct?: number | null; isControl: boolean; marketImpressions: number | null; ourImpressions: number | null; share: number | null; familyKeywords: number | null }
export interface CoverageSet { id: string; name: string; enabled: boolean; dailySpendCapCents?: number | null; acosCapPct?: number | null; terms: Term[] }
export interface Decision { term: string; campaignName: string; action: string; currentBidCents?: number; nextBidCents?: number; reason: string; share: number | null }
export interface Preview { mode: string; termsEvaluated: number; controlsSkipped: number; ups: number; downs: number; holds: number; decisions: Decision[] }
export interface LogRow { at: string; term: string | null; campaignName: string | null; action: 'up' | 'down'; fromCents?: number | null; toCents?: number | null; reason: string | null; kind: 'observed' | 'applied' }

/** From here Amazon's weekly report is worth a guard: the server makes the list from the same line. */
export const ENOUGH_VIEWS = 2000
/** A part of one, as a percent; null = nobody measured it. */
export const partOf = (share: number | null): number | null => (share == null ? null : Math.round(share * 1000) / 10)

/** What the guard would do with a search next, from its own row. */
export function nextStep(t: Term, on: boolean): { words: string; tone: 'info' | 'warning' | 'neutral' } {
  if (t.status !== 'ACTIVE') return { words: 'Off', tone: 'neutral' }
  if (t.isControl) return { words: 'Left alone', tone: 'neutral' }
  // Taken out, so nobody here can say what comes next.
  if (t.targetSharePct === undefined || t.maxCpcCents === undefined) return { words: '–', tone: 'neutral' }
  if (t.targetSharePct == null) return { words: 'Needs your wish', tone: 'warning' }
  if (t.maxCpcCents == null) return { words: 'Needs a highest bid', tone: 'warning' }
  if (!t.familyKeywords) return { words: 'No keyword of ours', tone: 'warning' }
  const now = partOf(t.share)
  if (now == null) return { words: 'Not measured', tone: 'neutral' }
  if (!on) return { words: 'Guard is off', tone: 'neutral' }
  return now < t.targetSharePct ? { words: 'Raise the bid', tone: 'info' } : { words: 'Hold', tone: 'neutral' }
}
/** Searches of the week that can be guarded and are not yet. */
export function canGuard(rows: readonly WeekRow[], set: CoverageSet | null): WeekRow[] {
  const has = new Set((set?.terms ?? []).filter((t) => t.status === 'ACTIVE').map((t) => t.term.toLowerCase()))
  return rows.filter((r) => r.marketImpressions >= ENOUGH_VIEWS && !has.has(r.term.toLowerCase()))
}

/** Why a place is the best one, in plain words; the server says it in its own (keyword-conflicts.service.ts). */
export function bestWords(reason: string): string {
  // Without the number for a person who may not see money.
  const acos = /best acos(?: (\d+%))?/i.exec(reason)
  if (acos) return `Sells for the least${acos[1] ? `, ACoS ${acos[1]}` : ''}${/thin/i.test(reason) ? ', but few clicks' : ''}`
  if (/most spend/i.test(reason)) return 'Spent most, no sale yet'
  if (/most traffic/i.test(reason)) return 'Seen most, no sale yet'
  return /highest bid/i.test(reason) ? 'Highest bid, nobody saw it yet' : plainWords(reason) || '–'
}

/** What the guard saw, in plain words; the server says it in its own (ads-coverage-engine.service.ts). */
export function guardWords(reason: string | null | undefined): string {
  const r = (reason ?? '').replace(/^Coverage engine: /, ''), at = (x: RegExp) => x.exec(r)
  const pct = (v: string) => (v.startsWith('<') ? v : `${Number(Number.parseFloat(v).toFixed(1))}%`)
  let m = at(/ACOS (\d+)% over the family cap ([\d.]+)%/)
  if (m) return `ACoS ${m[1]}%, over your ${m[2]}%`
  if (/^ACOS over the family cap/.test(r)) return 'ACoS is over your limit'
  if (/^ACOS over cap/.test(r)) return 'ACoS is over your limit, and the bid is the lowest already'
  if ((m = at(/^(\D?[\d.,]+) in 30d with no sales/))) return `${m[1]} in 30 days and no sale`
  if (/^wasteful but/.test(r)) return 'It only costs, and the bid is the lowest already'
  if (/^no target share/.test(r)) return 'You did not say how much you want'
  if (/^share unmeasured/.test(r)) return 'Amazon did not measure it this week'
  if ((m = at(/share ([<\d.]+%) vs target ([\d.]+)/))) return `Seen ${pct(m[1]!)}, you want ${m[2]}%`
  const seen = at(/impression share (\S+)/)
  if (!seen) return plainWords(r, { currency: 'EUR' }) || '–'
  const now = `Seen ${pct(seen[1]!)}`, want = at(/target ([\d.]+)%/)?.[1]
  if (/already stepped on this week/.test(r)) return `${now}. One step a week: it waits for the next report`
  if (/daily cap is spent/.test(r)) return `${now}, you want ${want}%, but the money of the day is used`
  if (/ceiling/.test(r)) return `${now}, and the highest bid is reached`
  if (/below target/.test(r)) return `${now}, you want ${want}%`
  if (/decaying/.test(r)) return `${now}: enough. It tries a lower bid`
  return /holding target/.test(r) ? `${now}: enough, at the lowest bid` : now
}

/** "Lumenor | SP | Exact | IT" → "Exact | IT": inside one portfolio the first words are the same. */
export const shortName = (name: string): string => name.split(' | ').slice(2).join(' | ') || name

export interface Block extends Add { contest: Contest; campaign: Contender }
/** The word stays in the best place and is blocked, exact, in all others. Amazon needs each campaign's own number. */
export function blocksOf(contests: readonly Contest[], campaigns: ReadonlyMap<string, Pick<AdsManagerCampaignLine, 'shopId' | 'market'>>): { blocks: Block[]; out: Array<{ name: string; why: string }> } {
  const blocks: Block[] = [], out: Array<{ name: string; why: string }> = [], seen = new Set<string>()
  for (const contest of contests) for (const c of contest.contenders) {
    if (c.campaignId === contest.championCampaignId) continue
    const key = `${c.campaignId}|${contest.term.toLowerCase()}`, at = campaigns.get(c.campaignId)
    // The same word can be shared as exact and as phrase: one block does both.
    if (seen.has(key)) continue
    seen.add(key)
    if (!at?.shopId || !at.market) { out.push({ name: `${contest.term}, ${c.campaignName}`, why: 'its campaign is not known at Amazon, or is over' }); continue }
    blocks.push({ contest, campaign: c, add: 'blockWord', body: { externalCampaignId: at.shopId, keywordText: contest.term, matchType: 'NEGATIVE_EXACT', scope: 'CAMPAIGN', marketplace: at.market } })
  }
  // The champion of one match must not be blocked by another match of the same word.
  const keeps = new Set(contests.map((c) => `${c.championCampaignId}|${c.term.toLowerCase()}`))
  return { blocks: blocks.filter((b) => { const clash = keeps.has(`${b.campaign.campaignId}|${b.contest.term.toLowerCase()}`); if (clash) out.push({ name: `${b.contest.term}, ${b.campaign.campaignName}`, why: 'it is the best place of the same word with another match' }); return !clash }), out }
}
export const bidWords = (d: Pick<Decision, 'action' | 'currentBidCents' | 'nextBidCents'>, cur: string | null) => (d.action === 'hold' || d.nextBidCents === undefined ? money(d.currentBidCents, cur) : `${money(d.currentBidCents, cur)} → ${money(d.nextBidCents, cur)}`)
export const seenWords = (share: number | null): string => (partOf(share) == null ? 'Not measured' : percent(partOf(share), 0))

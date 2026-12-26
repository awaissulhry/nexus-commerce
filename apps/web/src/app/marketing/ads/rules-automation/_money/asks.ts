/**
 * The questions the budget and placement rules left for a person, as lines of one table. Pure.
 *
 * Read: GET /advertising/suggestions?status=pending (no filter by rule: the lines of these rules are cut here). Decided: POST
 * /advertising/suggestions/bulk, a yes with a number of the person's own carries it. A number of your own is a yes with a
 * correction: the server does not count it on the way to Auto.
 */
import { budgetFault, centsOf, euro, euro0 } from '../../_parts/money/format'
import { relativeWords } from '../dayparting/_model/clock'
import type { MoneyKind, RuleLine } from './rules'
import { NEEDS_MONEY, askHidden } from '../../_shared/whole'
import type { Changed } from '../../_shared/shown'

export interface Suggestion {
  id: string; ruleId: string; entityType: string; entityId: string; entityName: string | null; marketplace: string | null; createdAt: string
  proposedAction: { type?: string; placement?: string; wouldChange?: string } | null
  source?: { campaignId?: string; campaignName?: string } | null
  metrics?: { windowDays: number; clicks: number; orders: number; spendCents?: number; salesCents?: number; acos?: number | null } | null
  current?: { dailyBudgetEur?: number | null; placementPct?: number | null } | null
  suggested?: { budgetEur?: number | null; placementPct?: number | null } | null
  /** The content of the card in one word: it goes back with a yes. */
  stamp?: string | null
}
/** What the page knows about a campaign, for the words of a line. */
export interface AskCampaign { name: string; market: string | null; currency: string | null; startCents?: number | null; /** Nexus may not write there. */ noWrite: { why: string } | null; locked: string | null; /** The Brain sets its places. */ brain?: boolean; /** The places an hourly plan sets: the server passes a yes over there. */ planned?: readonly string[] }
export interface AskLine {
  /** The object of the server's answer that it is from (_shared/waitingList.ts). */
  read?: object;
  id: string; rule: string; campaign: string; name: string; sub: string; why: string; age: string
  unit: '€' | '%'; currency: string | null
  /** Cents, or the %. null: hidden, or not known. */
  now: number | null; next: number | null; stamp?: string | null
  /** Why no yes is possible; a no always is. */
  held: string | null; brain: boolean; start: boolean
  /** The rule's own lowest and highest, in the unit of the line: the server holds a yes inside them. */
  low: number | null; high: number | null
}

const PLACE_WORD: Record<string, string> = { PLACEMENT_TOP: 'Top of search', PLACEMENT_REST_OF_SEARCH: 'Rest of search', PLACEMENT_PRODUCT_PAGE: 'Product pages', tos: 'Top of search', ros: 'Rest of search', pdp: 'Product pages' }
/** "€4.20 → €5.00" and "30% → 21%", as the server wrote them down when it asked. */
export function fromTo(text: string | undefined): [number, number] | null { const m = /(-?\d+(?:\.\d+)?)\s*%?\s*→\s*€?(-?\d+(?:\.\d+)?)/.exec((text ?? '').replace(/^€/, '')); return m ? [Number(m[1]), Number(m[2])] : null }

const limit = (t: string, money: boolean): number | null => { const v = Number(t.replace(',', '.')); return t.trim() === '' || !Number.isFinite(v) ? null : money ? Math.round(v * 100) : v }

export function askLines(kind: MoneyKind, items: readonly Suggestion[], rules: readonly RuleLine[], campaigns: ReadonlyMap<string, AskCampaign>, now = Date.now()): AskLine[] {
  const known = new Map(rules.map((r) => [r.id, r])), budget = kind === 'budget'
  return items.flatMap((s): AskLine[] => {
    const line = known.get(s.ruleId), rule = line?.rule
    if (!line || !rule || rule.archived) return []
    const id = s.source?.campaignId ?? s.entityId, c = campaigns.get(id), m = s.metrics, said = fromTo(s.proposedAction?.wouldChange), cents = (v: number | null | undefined) => (v == null ? null : Math.round(v * 100))
    const place = PLACE_WORD[s.proposedAction?.placement ?? ''], spend = m?.spendCents, acos = m?.acos == null ? null : m.acos <= 5 ? m.acos * 100 : m.acos
    const facts = m ? [m.orders ? `${m.orders} ${m.orders === 1 ? 'order' : 'orders'}` : 'no sale', acos != null && m.orders ? `ACoS ${Math.round(acos)}%` : `${m.clicks.toLocaleString('en-GB')} ${m.clicks === 1 ? 'click' : 'clicks'}`] : ['No numbers']
    // A yes to a number nobody can see is no yes.
    const next = budget ? cents(s.suggested?.budgetEur ?? said?.[1]) : s.suggested?.placementPct ?? said?.[1] ?? null, blind = next == null && budget && askHidden(s) ? NEEDS_MONEY : next == null ? `New ${budget ? 'budget' : '%'} not known. The next check of the rule asks again` : null
    return [{
      read: s, id: s.id, rule: s.ruleId, campaign: id, name: c?.name ?? s.source?.campaignName ?? s.entityName ?? 'A campaign', sub: place ?? (spend != null ? `${euro0(spend, c?.currency ?? 'EUR')} spent in ${m!.windowDays} days` : c?.market ?? s.marketplace ?? ''),
      why: `${facts.join(', ')}${m ? ` in ${m.windowDays} days` : ''}`, age: `Asked ${relativeWords(s.createdAt, now)}`, unit: budget ? '€' : '%', currency: c?.currency ?? 'EUR', stamp: s.stamp ?? null,
      now: budget ? cents(s.current?.dailyBudgetEur ?? said?.[0]) : s.current?.placementPct ?? said?.[0] ?? null, next,
      held: rule.mode.set === 'OFF' ? 'Its rule is off' : c?.noWrite?.why ?? c?.locked ?? (place && c?.planned?.includes(place) ? 'An hourly plan sets this place, every 15 minutes' : null) ?? blind, brain: !!c?.brain && !budget, start: !budget || c?.startCents != null, low: line.draft.closed ? null : limit(line.draft.numbers.low, budget), high: line.draft.closed ? null : limit(line.draft.numbers.high, budget),
    }]
  })
}

export type Typed = Readonly<Record<string, string>>
const typedOf = (l: AskLine, t: string): number | null => (l.unit === '€' ? centsOf(t) : /^\d+$/.test(t.trim()) ? Number(t) : t.trim() === '' ? null : NaN)
export const valueText = (l: AskLine, typed: Typed): string => typed[l.id] ?? (l.next == null ? '' : l.unit === '%' ? String(l.next) : l.next % 100 === 0 ? String(l.next / 100) : (l.next / 100).toFixed(2))
/** What the yes sends; null while the typed text is no number. */
export function valueOf(l: AskLine, typed: Typed): number | null { if (typed[l.id] == null) return l.next; const v = typedOf(l, typed[l.id]!); return v == null || Number.isNaN(v) ? null : v }
export function faultOf(l: AskLine, typed: Typed): string | null {
  if (typed[l.id] == null || l.held) return null
  const v = typedOf(l, typed[l.id]!)
  const wrong = l.unit === '€' ? budgetFault(v, 'Type a budget') : v == null || Number.isNaN(v) ? 'Type a whole number' : v > 900 ? 'Amazon takes 900% at most' : null
  return wrong ?? (l.low != null && v! < l.low ? `The lowest of this rule is ${shownValue(l, l.low)}` : l.high != null && v! > l.high ? `The highest of this rule is ${shownValue(l, l.high)}` : null)
}
export const isOwn = (l: AskLine, typed: Typed) => l.next != null && !faultOf(l, typed) && valueOf(l, typed) !== l.next
export const shownValue = (l: AskLine, v: number | null): string => (v == null ? '–' : l.unit === '€' ? euro(v, l.currency) : `${v}%`)

/** "At most €1.80 more a day", "A click there costs about 6% less". */
export function meansOf(l: AskLine, typed: Typed): string {
  if (l.held) return 'Nothing happens'
  const v = valueOf(l, typed)
  if (l.brain) return 'An idea for the Brain'
  if (l.now == null || v == null) return '–'
  if (v === l.now) return 'No change'
  if (l.unit === '€') return `At most ${euro(Math.abs(v - l.now), l.currency)} ${v > l.now ? 'more' : 'less'} a day${l.start ? '' : '. No start value: it counts from now'}`
  return v > l.now ? `A click there may cost ${Math.round(((v - l.now) / (100 + l.now)) * 100)}% more` : `A click there costs about ${Math.round(((l.now - v) / (100 + l.now)) * 100)}% less`
}
export interface AskCount { picked: AskLine[]; can: AskLine[]; shut: number; own: number; bad: number }
export function countAsks(shown: readonly AskLine[], no: ReadonlySet<string>, typed: Typed): AskCount {
  const picked = shown.filter((l) => !no.has(l.id)), can = picked.filter((l) => !l.held)
  return { picked, can, shut: shown.filter((l) => l.held).length, own: can.filter((l) => isOwn(l, typed)).length, bad: can.filter((l) => faultOf(l, typed)).length }
}
/** The lines of the request; a number of the person's own goes as the RESULT it asks for, never as a new percent. */
export const opsOf = (lines: readonly AskLine[], yes: boolean, typed: Typed) => lines.map((l) => ({ id: l.id, kind: yes ? 'apply' as const : 'dismiss' as const, ...(yes ? { shown: { now: l.now, next: l.next, stamp: l.stamp ?? null } } : {}), ...(yes && isOwn(l, typed) ? (l.unit === '€' ? { resultBudgetEur: valueOf(l, typed)! / 100 } : { resultPlacementPct: valueOf(l, typed)! }) : {}) }))
/** The line with the numbers of the answer; null: another card, it has to be read again. */
export const lineWith = (l: AskLine, c: Changed | undefined): AskLine | null => (!c?.unit || c.now == null || c.next == null ? null : { ...l, now: c.now, next: c.next, stamp: c.stamp })

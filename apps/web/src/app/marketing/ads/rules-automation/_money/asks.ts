/**
 * The questions the budget and placement rules left for a person, as lines of the shared table (`_rules/asks.ts`), and how a
 * yes, a no and the way back are sent. A number of the person's own goes as the RESULT it asks for, never as a new percent,
 * and the server does not count that yes on the way to Auto. Pure but for the calls.
 *
 * Read: GET /advertising/suggestions?status=pending (no filter by rule: the lines of these rules are cut here).
 */
import { MOST_LETTERS } from '../../_parts/money/parts'
import { budgetFault, centsOf, euro, euro0, signOf } from '../../_parts/money/format'
import { relativeWords } from '../dayparting/_model/clock'
import type { AskCalls, Answered } from '../_rules/AskTable'
import type { AskBox, AskLine } from '../_rules/asks'
import { decideAsks, type AskOp } from '../_rules/ruleApi'
import { queueOfYes } from '../_rules/waitingModel'
import type { MoneyKind, MoneyRow } from './rules'
import { NEEDS_MONEY, askHidden } from '../../_shared/whole'
import { CHANGED } from '../../_shared/shown'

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

const PLACE_WORD: Record<string, string> = { PLACEMENT_TOP: 'Top of search', PLACEMENT_REST_OF_SEARCH: 'Rest of search', PLACEMENT_PRODUCT_PAGE: 'Product pages', tos: 'Top of search', ros: 'Rest of search', pdp: 'Product pages' }
/** "€4.20 → €5.00" and "30% → 21%", as the server wrote them down when it asked. */
export function fromTo(text: string | undefined): [number, number] | null { const m = /(-?\d+(?:\.\d+)?)\s*%?\s*→\s*€?(-?\d+(?:\.\d+)?)/.exec((text ?? '').replace(/^€/, '')); return m ? [Number(m[1]), Number(m[2])] : null }

const limit = (t: string, money: boolean): number | null => { const v = Number(t.replace(',', '.')); return t.trim() === '' || !Number.isFinite(v) ? null : money ? Math.round(v * 100) : v }

/** The rule's own lowest and highest hold a number of the person's own too: the server keeps a yes inside them. */
interface Ends { low: number | null; high: number | null }
const inside = (v: number, { low, high }: Ends, say: (v: number) => string): string | null => (low != null && v < low ? `The lowest of this rule is ${say(low)}` : high != null && v > high ? `The highest of this rule is ${say(high)}` : null)
/** `start`: the campaign has a start value; without one the rule counts from the budget of now. */
export function budgetBox(currency: string, ends: Ends, start: boolean): AskBox {
  const say = (v: number) => euro(v, currency)
  return {
    what: 'New budget', before: signOf(currency), most: MOST_LETTERS, say, read: centsOf, text: (v) => (v % 100 === 0 ? String(v / 100) : (v / 100).toFixed(2)),
    wrong: (v) => budgetFault(v, 'Type a budget') ?? inside(v!, ends, say),
    // "At most €1.80 more a day"
    means: (from, to) => (from == null || to == null ? '–' : to === from ? 'No change' : `At most ${say(Math.abs(to - from))} ${to > from ? 'more' : 'less'} a day${start ? '' : '. No start value: it counts from now'}`),
  }
}
export function placeBox(ends: Ends): AskBox {
  const say = (v: number) => `${v}%`
  return {
    what: 'New %', after: '%', most: 4, say, text: String, read: (t) => (/^\d+$/.test(t.trim()) ? Number(t) : t.trim() === '' ? null : NaN),
    wrong: (v) => (v == null || Number.isNaN(v) ? 'Type a whole number' : v > 900 ? 'Amazon takes 900% at most' : inside(v, ends, say)),
    // "A click there costs about 6% less"
    means: (from, to) => (from == null || to == null ? '–' : to === from ? 'No change' : to > from ? `A click there may cost ${Math.round(((to - from) / (100 + from)) * 100)}% more` : `A click there costs about ${Math.round(((from - to) / (100 + from)) * 100)}% less`),
  }
}

/** `target` of a line is its campaign. */
export function askLines(kind: MoneyKind, items: readonly Suggestion[], rows: readonly MoneyRow[], campaigns: ReadonlyMap<string, AskCampaign>, now = Date.now()): AskLine[] {
  const known = new Map(rows.map((r) => [r.id, r])), budget = kind === 'budget'
  return items.flatMap((s): AskLine[] => {
    const rule = known.get(s.ruleId)
    if (!rule || rule.archived) return []
    const id = s.source?.campaignId ?? s.entityId, c = campaigns.get(id), m = s.metrics, said = fromTo(s.proposedAction?.wouldChange), cents = (v: number | null | undefined) => (v == null ? null : Math.round(v * 100)), currency = c?.currency ?? 'EUR'
    const place = PLACE_WORD[s.proposedAction?.placement ?? ''], spend = m?.spendCents, acos = m?.acos == null ? null : m.acos <= 5 ? m.acos * 100 : m.acos
    const facts = m ? [m.orders ? `${m.orders} ${m.orders === 1 ? 'order' : 'orders'}` : 'no sale', acos != null && m.orders ? `ACoS ${Math.round(acos)}%` : `${m.clicks.toLocaleString('en-GB')} ${m.clicks === 1 ? 'click' : 'clicks'}`] : ['No numbers']
    // A yes to a number nobody can see is no yes.
    const next = budget ? cents(s.suggested?.budgetEur ?? said?.[1]) : s.suggested?.placementPct ?? said?.[1] ?? null, blind = next == null && budget && askHidden(s) ? NEEDS_MONEY : next == null ? `New ${budget ? 'budget' : '%'} not known. The next check of the rule asks again` : null
    const from = budget ? cents(s.current?.dailyBudgetEur ?? said?.[0]) : s.current?.placementPct ?? said?.[0] ?? null, ends: Ends = rule.draft.closed ? { low: null, high: null } : { low: limit(rule.draft.numbers.low, budget), high: limit(rule.draft.numbers.high, budget) }
    const held = rule.mode.set === 'OFF' ? 'Its rule is off' : c?.noWrite?.why ?? c?.locked ?? (place && c?.planned?.includes(place) ? 'An hourly plan sets this place, every 15 minutes' : null) ?? blind, box = budget ? budgetBox(currency, ends, c?.startCents != null) : placeBox(ends), say = (v: number | null) => (v == null ? '–' : box.say(v))
    return [{
      read: s, id: s.id, target: id, group: s.ruleId, ebay: false, name: c?.name ?? s.source?.campaignName ?? s.entityName ?? 'A campaign', href: `/marketing/ads/campaigns/${id}`, sub: place ?? (spend != null ? `${euro0(spend, currency)} spent in ${m!.windowDays} days` : c?.market ?? s.marketplace ?? ''), match: null, campaign: null, adGroup: null, box,
      why: `${facts.join(', ')}${m ? ` in ${m.windowDays} days` : ''}`, age: `Asked ${relativeWords(s.createdAt, now)}`, now: say(from), next: say(next), nowCents: from, nextCents: next, currency, own: next != null && !held, brain: !!c?.brain && !budget, held, shown: { now: from, next, stamp: s.stamp ?? null },
    }]
  })
}

const plain = (e: string | undefined) => (!e ? 'no reason was given' : /automation_halted/.test(e) ? 'everything is stopped now' : /\s/.test(e) ? e : e.replace(/_/g, ' '))
/** A yes on `lines`; `own` in the unit of the page. Pure. */
export const opsOf = (kind: MoneyKind, lines: readonly AskLine[], yes: boolean, own: (l: AskLine) => number | null): AskOp[] =>
  lines.map((l) => { const mine = yes ? own(l) : null; return { id: l.id, kind: yes ? 'apply' as const : 'dismiss' as const, ...(yes && l.shown ? { shown: l.shown } : {}), ...(mine == null ? {} : kind === 'budget' ? { resultBudgetEur: mine / 100 } : { resultPlacementPct: mine }) } })

const asksOf = (kind: MoneyKind): AskCalls => ({
  noun: 'Campaign', no: kind === 'budget' ? 'A no keeps the budget.' : 'A no keeps the %.', later: 'To take one back, open the History of its rule.',
  // More than the person's own limits: `decideAsks` asks once more before it is sent.
  decide: async (lines, yes, own) => {
    const sent = await decideAsks(opsOf(kind, lines, yes, own)), out: Record<string, Answered> = {}
    for (const l of lines) {
      const r = sent.ok ? sent.results.find((x) => x.id === l.id) : null, queue = r && yes ? queueOfYes(r) : []
      out[l.id] = !sent.ok ? { ok: false, words: `Refused: ${sent.words}` } : !r ? { ok: false, words: 'No answer for this one' }
        : r.ok ? { ok: true, words: !yes ? 'No, saved' : r.known ?? (r.same ? 'It has this already' : l.brain ? 'Given to the Brain' : 'On its way'), ...(r.known ? { known: true as const } : {}), ...(queue.length ? { queue } : {}) }
          : r.changed ? { ok: false, words: CHANGED, changed: r.changed } : { ok: false, words: /^(Not sent|Stopped|Nexus stopped)/.test(r.error ?? '') ? r.error! : `Refused: ${plain(r.error)}` }
    }
    return out
  },
  // A yes is a change at the shop: it goes back from the History of its rule. A no waits again.
  canGoBack: async (_lines, yes) => !yes,
  back: async (lines) => {
    const sent = await decideAsks(lines.map((l) => ({ id: l.id, kind: 'restore' as const })))
    return Object.fromEntries(lines.map((l) => { const r = sent.ok ? sent.results.find((x) => x.id === l.id) : null; return [l.id, r?.ok ? { ok: true, words: 'It waits again' } : { ok: false, words: plain(sent.ok ? r?.error : sent.words) }] }))
  },
})
export const moneyAsks: Readonly<Record<MoneyKind, AskCalls>> = { budget: asksOf('budget'), placement: asksOf('placement') }

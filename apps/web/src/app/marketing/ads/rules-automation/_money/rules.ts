/**
 * The rules that move a budget or the % of a place, as the pages Budgets and Placements list them: `GET
 * /advertising/money-pages/rules/:kind`, and what a line of the list says about a rule. Pure.
 *
 * What a rule checks and does is read by the rule maker (`_maker/draft.ts`), so the list, its window and the maker say the same.
 */
import { oneWord, type BidRuleMode, type BidRuleRow, type Effect } from '../bid/rules/bidRulesModel'
import { relativeWords, whenSaid } from '../dayparting/_model/clock'
import { draftOf, type Part, type RuleDraft, type StoredRule } from '../_maker/draft'
import { actOf, KINDS, metricOf, OPS, PLACES, signOf } from '../_maker/kinds'

export type MoneyKind = 'budget' | 'placement'
export interface MoneyRule {
  id: string; name: string; archived: boolean; mode: BidRuleMode; market: string | null
  /** No campaign was picked: it works on all of its market. */
  all: boolean
  rule: StoredRule; builderView: Parameters<typeof draftOf>[1]['builderView']
  campaignIds: string[]
  /** Campaigns where it can still change something; and those where an hourly plan sets the places. */
  open: number; planned: number
  last7d: { runs: number; none: number; asks: number; applied: number; changed: number; refused: number; capped: number }
  changedIds: string[]; lastChangeAt: string | null; waiting: number; lastRunAt: string | null; nextRunAt: string | null; schedule: string | null
  effect: Effect | null
  /** [what it has, what Auto asks for] */
  autoWay: { days: [number, number]; checks: [number, number]; finds: [number, number] }
}
export interface MoneyRulesAnswer { now: string; settledThrough: string; rules: MoneyRule[] }
export interface RuleDay { day: string; changes: number; orders: number; spendCents?: number; salesCents?: number }

/** A rule as the shared list and window of all pages know it (`_rules/`), with all that only a budget or a place has. */
export interface MoneyRow extends BidRuleRow { money: MoneyRule; draft: RuleDraft; sign: string }
/** The rows of a money page are made here and nowhere else, so what the shared list hands back is one. */
export const moneyOf = (r: BidRuleRow): MoneyRow => r as MoneyRow

const shown = (v: string, unit: string, sign: string) => (unit === 'eur' ? `${sign}${v}` : unit === 'pct' ? `${v}%` : v)
const placeSay = (key?: string) => PLACES.find((p) => p.key === key)?.say ?? key ?? ''
/** One part of a rule in a few words: "ACoS at most 20%, orders at least 2: raise the budget by 20%". */
function partSays(kind: MoneyKind, p: Part, sign: string, closed: string[] | null): string {
  const k = KINDS[kind], checks = p.checks.map((c, i) => { const m = metricOf(k, c.metric), at = c.scope && c.scope !== 'campaign' && p.checks[i - 1]?.scope !== c.scope ? ` in ${placeSay(c.scope)}` : ''; return Number(c.value) === 0 && c.op === 'eq' ? `no ${(m.small ?? m.label).toLowerCase()}${at}` : `${m.label === 'ACoS' ? m.label : (m.small ?? m.label.toLowerCase())} ${OPS.find((o) => o.op === c.op)?.say ?? c.op} ${shown(c.value.trim() || '…', m.unit, sign)}${at}` }).join(', ')
  const a = actOf(k, p.op), v = `${a.unit === 'eur' ? sign : ''}${p.value.trim() || '…'}`, does = closed ? closed.join(' and ') : kind === 'placement' ? a.words(v).replace(' it', ` ${placeSay(p.place)}`) : a.words(v)
  return `${checks}: ${does.charAt(0).toLowerCase()}${does.slice(1)}`
}
export const ruleSays = (d: RuleDraft, sign: string): string => { const s = d.parts.map((p) => partSays(d.kind as MoneyKind, p, sign, d.closed ? d.closed.does : null)).join('. Else, '); return s.charAt(0).toUpperCase() + s.slice(1) }

const REFS = 100
/** `names`: the campaigns this page has read; one that is not there is counted, not named. */
export function rowsOf(kind: MoneyKind, rules: readonly MoneyRule[], names: ReadonlyMap<string, { name: string }>): MoneyRow[] {
  return rules.map(oneWord).map((r) => {
    const draft = draftOf(kind, { rule: r.rule, builderView: r.builderView }), sign = signOf(r.market), says = ruleSays(draft, sign), refs = (ids: readonly string[]) => ids.flatMap((id) => { const c = names.get(id); return c ? [{ id, name: c.name, href: `/marketing/ads/campaigns/${id}` }] : [] }).sort((a, b) => a.name.localeCompare(b.name)).slice(0, REFS)
    return {
      id: r.id, kind: 'rule', name: r.name, sentence: says, words: { line: says, days: null, blocks: [] }, madeAt: r.rule.createdAt ?? null, market: r.market, mode: r.mode,
      autoWay: r.archived || r.mode.set === 'AUTO' || r.mode.set === 'OFF' ? null : r.autoWay,
      scope: { portfolios: [], campaigns: refs(r.campaignIds), adGroups: [], all: r.all, product: null, counts: { portfolios: 0, campaigns: r.campaignIds.length } },
      changed7d: { portfolios: [], campaigns: refs(r.changedIds), adGroups: [], bids: r.last7d.changed, keywords: 0, counts: { portfolios: 0, campaigns: r.changedIds.length } },
      last7d: { runs: r.last7d.runs, asks: r.last7d.asks, applied: r.last7d.applied, written: r.last7d.changed, brainInputs: 0, refused: r.last7d.refused },
      waiting: r.waiting, lastRunAt: r.lastRunAt, nextRunAt: r.nextRunAt, schedule: r.schedule, effect: r.effect, archived: r.archived, money: r, draft, sign,
    }
  })
}

// ── the facts of a rule ──────────────────────────────────────────────────────────────────────────────

const endsOf = (l: MoneyRow) => (l.draft.closed ? { low: '', high: '' } : l.draft.numbers)
const checkOf = (d: RuleDraft, metric: string) => d.parts.flatMap((p) => p.checks).find((c) => c.metric === metric)
/** The hidden columns: what a rule asks for and its limits, in words. */
export const lineFacts = {
  // A rule Nexus made keeps its days and its ends in words of its own: the maker has no field for them.
  looks: (l: MoneyRow) => (l.draft.days && !l.draft.closed ? `${l.draft.days} days, newest left out` : '–'),
  checks: (l: MoneyRow) => l.schedule ?? 'Every 15 minutes',
  used: (l: MoneyRow) => { const c = checkOf(l.draft, 'Budget Utilization'); return c ? `${OPS.find((o) => o.op === c.op)?.say ?? ''} ${c.value}%` : 'Not asked' },
  acos: (l: MoneyRow) => { const c = checkOf(l.draft, 'ACOS'); return c ? `${OPS.find((o) => o.op === c.op)?.say ?? ''} ${c.value}%` : 'Not asked' },
  cap: (l: MoneyRow) => l.money.rule.maxExecutionsPerDay ?? 'No limit',
  limits: (l: MoneyRow) => { const { low, high } = endsOf(l), f = (v: string) => (l.draft.kind === 'placement' ? `${v}%` : `${l.sign}${v}`); return low || high ? `${low ? f(low) : 'no lowest'} to ${high ? f(high) : 'no highest'}` : 'None' },
}
/** The sentence under "In plain words": the limits of the rule. */
export function limitsSay(l: MoneyRow): string {
  // The caps as they are stored: the draft of the maker offers a number where the rule has none.
  const { low, high } = endsOf(l), { maxExecutionsPerDay: things, maxWritesPerDay: writes, maxDailyAdSpendCentsEur: spend } = l.money.rule, budget = l.draft.kind === 'budget', f = (v: string) => (budget ? `${l.sign}${v}` : `${v}%`)
  const ends = low && high ? `Never under ${f(low)} and never over ${f(high)}${budget ? ' a day' : ''}.` : low ? `Never under ${f(low)}${budget ? ' a day' : ''}.` : high ? `Never over ${f(high)}${budget ? ' a day' : ''}.` : ''
  const caps = [things && `${things} campaigns`, writes && `${writes} changes`].filter(Boolean).join(' and ')
  return [ends, l.schedule ? `Checks ${l.schedule.charAt(0).toLowerCase()}${l.schedule.slice(1)}.` : 'Checks every 15 minutes.', caps && `At most ${caps} a day.`, spend && `Stops for the day when the ads cost €${spend / 100}.`].filter(Boolean).join(' ')
}
export function changesCell(r: MoneyRule, now = Date.now()): { n: number; under: string } {
  return { n: r.last7d.changed, under: r.last7d.refused ? `${r.last7d.refused} refused` : r.mode.set === 'OFF' && !r.lastChangeAt ? 'off' : r.lastChangeAt ? `last ${relativeWords(r.lastChangeAt, now)}` : 'never yet' }
}
export const notHelpedYet = (r: MoneyRule): string => (r.effect?.tooEarly ? 'Too early. It needs 3 full days after a change.' : r.lastChangeAt ? 'Its campaigns had no sale to compare.' : 'It has changed nothing yet, so there is nothing to compare.')
export const nextCheck = (r: MoneyRule): string => (r.archived ? 'Never: it is archived' : r.mode.set === 'OFF' ? 'Never: it is off' : r.nextRunAt ? whenSaid(r.nextRunAt) : 'Within 15 minutes')

/** A rule in the chosen markets; one without a market works in all. null: every market. */
export const ruleInMarkets = (r: Pick<MoneyRule, 'market'>, markets: readonly string[] | null) => !markets || !r.market || markets.includes(r.market) || (r.market === 'UK' && markets.includes('GB')) || (r.market === 'GB' && markets.includes('UK'))

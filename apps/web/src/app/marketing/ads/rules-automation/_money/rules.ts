/**
 * The rules that move a budget or the % of a place, as the pages Budgets and Placements list them: `GET
 * /advertising/money-pages/rules/:kind`, and what a line of the list says about a rule. Pure.
 *
 * What a rule checks and does is read by the rule maker (`_maker/draft.ts`), so the list, its window and the maker say the same.
 */
import { holdReason, holdsOf, holdWord, MODE_WORD, type BidMode, type BidRuleMode, type Effect } from '../bid/rules/bidRulesModel'
import { relativeWords, whenSaid } from '../dayparting/_model/clock'
import { draftOf, type Part, type RuleDraft, type StoredRule } from '../_maker/draft'
import { actOf, KINDS, metricOf, OPS, PLACES, signOf } from '../_maker/kinds'
import type { AutoState } from '../_maker/mode'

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

export interface RuleLine { id: string; name: string; says: string; rule: MoneyRule; mode: BidRuleMode; pending: boolean; draft: RuleDraft; sign: string }
export type ModeDraft = Readonly<Record<string, BidMode>>

const shown = (v: string, unit: string, sign: string) => (unit === 'eur' ? `${sign}${v}` : unit === 'pct' ? `${v}%` : v)
const placeSay = (key?: string) => PLACES.find((p) => p.key === key)?.say ?? key ?? ''
/** One part of a rule in a few words: "ACoS at most 20%, orders at least 2: raise the budget by 20%". */
function partSays(kind: MoneyKind, p: Part, sign: string, closed: string[] | null): string {
  const k = KINDS[kind], checks = p.checks.map((c, i) => { const m = metricOf(k, c.metric), at = c.scope && c.scope !== 'campaign' && p.checks[i - 1]?.scope !== c.scope ? ` in ${placeSay(c.scope)}` : ''; return Number(c.value) === 0 && c.op === 'eq' ? `no ${(m.small ?? m.label).toLowerCase()}${at}` : `${m.label === 'ACoS' ? m.label : (m.small ?? m.label.toLowerCase())} ${OPS.find((o) => o.op === c.op)?.say ?? c.op} ${shown(c.value.trim() || '…', m.unit, sign)}${at}` }).join(', ')
  const a = actOf(k, p.op), v = `${a.unit === 'eur' ? sign : ''}${p.value.trim() || '…'}`, does = closed ? closed.join(' and ') : kind === 'placement' ? a.words(v).replace(' it', ` ${placeSay(p.place)}`) : a.words(v)
  return `${checks}: ${does.charAt(0).toLowerCase()}${does.slice(1)}`
}
export const ruleSays = (d: RuleDraft, sign: string): string => { const s = d.parts.map((p) => partSays(d.kind as MoneyKind, p, sign, d.closed ? d.closed.does : null)).join('. Else, '); return s.charAt(0).toUpperCase() + s.slice(1) }

export function linesOf(kind: MoneyKind, rules: readonly MoneyRule[], modes: ModeDraft): RuleLine[] {
  return rules.map((r) => {
    const draft = draftOf(kind, { rule: r.rule, builderView: r.builderView }), sign = signOf(r.market), pick = modes[r.id]
    return { id: r.id, name: r.name, says: ruleSays(draft, sign), rule: r, mode: pick ? { ...r.mode, set: pick, acts: pick, heldBy: null } : r.mode, pending: !!pick, draft, sign }
  })
}

// ── the modes ────────────────────────────────────────────────────────────────────────────────────────

/** Why a rule cannot have this mode now; null = it can. */
export function heldMode(r: Pick<MoneyRule, 'archived' | 'mode'>, step: string): string | null {
  if (r.archived) return 'Archived: bring it back first'
  if (step !== 'AUTO' || r.mode.set === 'AUTO') return null
  if (r.mode.set === 'OFF') return 'Pick Watch or Ask me first'
  return r.mode.autoLocked ? holdReason(r.mode.autoLocked) : null
}
export const pickMode = (d: ModeDraft, r: MoneyRule, next: BidMode): ModeDraft => {
  if (heldMode(r, next)) return d
  const { [r.id]: _was, ...rest } = d
  return next === r.mode.set ? rest : { ...rest, [r.id]: next }
}
/** A mode for many rules at once: a step only some of them may take says how many keep their own. */
export function modesForMany(rs: readonly MoneyRule[]): Array<{ value: BidMode; label: string; held: string | null; note: string | null }> {
  return (['OFF', 'WATCH', 'ASK', 'AUTO'] as const).map((m) => {
    const held = rs.flatMap((r) => { const h = heldMode(r, m); return h ? [{ name: r.name, h }] : [] })
    return { value: m, label: MODE_WORD[m], held: held.length && held.length === rs.length ? held[0]!.h : null, note: held.length && held.length < rs.length ? held.map((x) => `“${x.name}” keeps its mode: ${x.h.charAt(0).toLowerCase()}${x.h.slice(1)}`).join('. ') : null }
  })
}
export const RANK: readonly BidMode[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
/** It may do more than before: then a person says "I understand" once. */
export const raises = (from: BidMode, to: BidMode) => RANK.indexOf(to) > RANK.indexOf(from) && (to === 'ASK' || to === 'AUTO')
/** The card "Auto" of the window: open, or closed with the reason and how far the rule is. */
export function autoOf(r: MoneyRule): AutoState {
  if (r.mode.set === 'AUTO') return { open: true, says: r.mode.acts === 'AUTO' ? 'Does it by itself, inside your limits. You see each change in History.' : `You picked Auto, but now it only ${r.mode.acts === 'ASK' ? 'asks you' : r.mode.acts === 'WATCH' ? 'watches' : 'waits'}. The reason is above.`, progress: 100, ready: true }
  const why = heldMode(r, 'AUTO'), w = r.autoWay, part = ([have, need]: [number, number]) => Math.min(1, have / Math.max(1, need))
  if (!why) return { open: true, says: 'Does it by itself, inside its limits. This rule passed the test.', progress: 100, ready: true }
  return { open: false, says: `Closed. ${why}${/[.!]$/.test(why) ? '' : '.'}`, progress: r.mode.set === 'OFF' ? null : Math.round(((part(w.days) + part(w.checks) + part(w.finds)) / 3) * 100), ready: false }
}
export interface Hold { title: string; why: string; less: boolean }
/** What holds a rule lower than its mode, or in a part of its campaigns. */
export function holdOf(r: MoneyRule): Hold | null {
  if (r.archived) return null
  const all = holdsOf(r.mode), why = [...new Set(all.map((h) => holdReason(h)))].join(' ')
  if (r.mode.acts !== r.mode.set) return { title: r.mode.set === 'WATCH' && r.mode.acts === 'ASK' ? 'Set to Watch, and it asks you too' : `Set to ${MODE_WORD[r.mode.set]}, now ${r.mode.acts === 'OFF' ? 'it does nothing' : `only ${MODE_WORD[r.mode.acts]}`}`, why: why || 'Another limit holds it.', less: true }
  return all[0] ? { title: holdWord(all[0].label), why, less: false } : null
}

// ── the facts of a rule ──────────────────────────────────────────────────────────────────────────────

const endsOf = (l: RuleLine) => (l.draft.closed ? { low: '', high: '' } : l.draft.numbers)
const checkOf = (d: RuleDraft, metric: string) => d.parts.flatMap((p) => p.checks).find((c) => c.metric === metric)
/** The hidden columns: what a rule asks for and its limits, in words. */
export const lineFacts = {
  // A rule Nexus made keeps its days and its ends in words of its own: the maker has no field for them.
  looks: (l: RuleLine) => (l.draft.days && !l.draft.closed ? `${l.draft.days} days, newest left out` : '–'),
  checks: (l: RuleLine) => l.rule.schedule ?? 'Every 15 minutes',
  used: (l: RuleLine) => { const c = checkOf(l.draft, 'Budget Utilization'); return c ? `${OPS.find((o) => o.op === c.op)?.say ?? ''} ${c.value}%` : 'Not asked' },
  acos: (l: RuleLine) => { const c = checkOf(l.draft, 'ACOS'); return c ? `${OPS.find((o) => o.op === c.op)?.say ?? ''} ${c.value}%` : 'Not asked' },
  cap: (l: RuleLine) => l.rule.rule.maxExecutionsPerDay ?? 'No limit',
  limits: (l: RuleLine) => { const { low, high } = endsOf(l), f = (v: string) => (l.draft.kind === 'placement' ? `${v}%` : `${l.sign}${v}`); return low || high ? `${low ? f(low) : 'no lowest'} to ${high ? f(high) : 'no highest'}` : 'None' },
}
/** The sentence under "In plain words": the limits of the rule. */
export function limitsSay(l: RuleLine): string {
  // The caps as they are stored: the draft of the maker offers a number where the rule has none.
  const { low, high } = endsOf(l), { maxExecutionsPerDay: things, maxWritesPerDay: writes, maxDailyAdSpendCentsEur: spend } = l.rule.rule, budget = l.draft.kind === 'budget', f = (v: string) => (budget ? `${l.sign}${v}` : `${v}%`)
  const ends = low && high ? `Never under ${f(low)} and never over ${f(high)}${budget ? ' a day' : ''}.` : low ? `Never under ${f(low)}${budget ? ' a day' : ''}.` : high ? `Never over ${f(high)}${budget ? ' a day' : ''}.` : ''
  const caps = [things && `${things} campaigns`, writes && `${writes} changes`].filter(Boolean).join(' and ')
  return [ends, l.rule.schedule ? `Checks ${l.rule.schedule.charAt(0).toLowerCase()}${l.rule.schedule.slice(1)}.` : 'Checks every 15 minutes.', caps && `At most ${caps} a day.`, spend && `Stops for the day when the ads cost €${spend / 100}.`].filter(Boolean).join(' ')
}
export function changesCell(r: MoneyRule, now = Date.now()): { n: number; under: string } {
  return { n: r.last7d.changed, under: r.last7d.refused ? `${r.last7d.refused} refused` : r.mode.set === 'OFF' && !r.lastChangeAt ? 'off' : r.lastChangeAt ? `last ${relativeWords(r.lastChangeAt, now)}` : 'never yet' }
}
const whole = (v: number) => Math.round(v)
/** ACoS of the campaigns it changed, before and now; without a sale on one side their orders; null: nobody knows yet. */
export function helped(e: Effect | null): { what: 'acos' | 'orders'; from: number; to: number; good: boolean | null } | null {
  if (!e || !e.keywords) return null
  const a = e.before.acosPct, b = e.after.acosPct
  if (typeof a === 'number' && typeof b === 'number') return { what: 'acos', from: whole(a), to: whole(b), good: whole(a) === whole(b) ? null : b < a }
  return e.before.orders === e.after.orders ? null : { what: 'orders', from: e.before.orders, to: e.after.orders, good: e.after.orders > e.before.orders }
}
export const notHelpedYet = (r: MoneyRule): string => (r.effect?.tooEarly ? 'Too early. It needs 3 full days after a change.' : r.lastChangeAt ? 'Its campaigns had no sale to compare.' : 'It has changed nothing yet, so there is nothing to compare.')
export const nextCheck = (r: MoneyRule): string => (r.archived ? 'Never: it is archived' : r.mode.set === 'OFF' ? 'Never: it is off' : r.nextRunAt ? whenSaid(r.nextRunAt) : 'Within 15 minutes')

/** A rule in the chosen markets; one without a market works in all. null: every market. */
export const ruleInMarkets = (r: Pick<MoneyRule, 'market'>, markets: readonly string[] | null) => !markets || !r.market || markets.includes(r.market) || (r.market === 'UK' && markets.includes('GB')) || (r.market === 'GB' && markets.includes('UK'))

/** After an archive: what else ended with it. */
export function archivedSay(a: { expiredAsks: number; cancelledWrites: number }): string {
  const n = (v: number, one: string) => `${v} ${v === 1 ? one : `${one}s`}`
  return [a.expiredAsks ? `${n(a.expiredAsks, 'question')} that waited ${a.expiredAsks === 1 ? 'is' : 'are'} closed.` : '', a.cancelledWrites ? `${n(a.cancelledWrites, 'change')} on the way ${a.cancelledWrites === 1 ? 'was' : 'were'} stopped.` : '', 'What it changed stays as it is.'].filter(Boolean).join(' ')
}

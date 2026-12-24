/**
 * What a level of a budget schedule does with a campaign's daily budget, in the hours painted with it. Pure.
 *
 * Amounts are cents. The arithmetic is the executor's (apps/api ad-budget-schedule.job.ts `computeBudget`): from the
 * campaign's own budget, to the cent, never under €1. A schedule stores hours with a number and nothing more; the name and
 * the colour of a level stand beside it in the schedule's page settings (`chartPrefs.levels`, ./schedule.ts).
 */
import { parseDecimalInput } from '@nexus/shared/ads-number'

export type Act = 'incPct' | 'decPct' | 'set' | 'mult'
export interface MoneyLevel {
  key: string; name: string; color: string
  act: Act; val: number
  /** One click paints the whole day. */
  whole: boolean
  /** A stored window nobody can read: these hours change nothing. */
  dead?: true
}
export const LOWEST = 100
export const OWN: MoneyLevel = { key: '', name: 'Own budget', color: 'var(--nds-viz-neutral)', act: 'incPct', val: 0, whole: false }

const num = (v: number) => String(Math.round(v * 100) / 100)
export const shortName = (l: Pick<MoneyLevel, 'act' | 'val'>, sign = '€'): string => (l.act === 'incPct' ? `+${num(l.val)}%` : l.act === 'decPct' ? `−${num(l.val)}%` : l.act === 'set' ? `${sign}${l.val % 1 ? l.val.toFixed(2) : l.val}` : `× ${num(l.val)}`)
/** The name a level has until a person gives it another one. */
export const autoName = (l: Pick<MoneyLevel, 'act' | 'val' | 'whole'>, sign = '€'): string => `${l.act === 'set' ? 'Set to ' : ''}${shortName(l, sign)}${l.whole ? ', whole day' : ''}`
export const levelKey = (l: Pick<MoneyLevel, 'act' | 'val' | 'whole'>): string => `${l.act}:${num(l.val)}${l.whole ? ':day' : ''}`
const make = (act: Act, val: number, color: string, whole = false): MoneyLevel => ({ key: levelKey({ act, val, whole }), name: autoName({ act, val, whole }), color, act, val, whole })
export const COLOURS = ['var(--nds-viz-cat-3)', 'var(--nds-viz-cat-1)', 'var(--nds-viz-cat-6)', 'var(--nds-viz-cat-4)', 'var(--nds-viz-cat-2)', 'var(--nds-viz-cat-5)', 'var(--nds-viz-cat-7)', 'var(--nds-viz-cat-8)'] as const
export const READY: readonly MoneyLevel[] = [make('incPct', 50, COLOURS[0]), make('incPct', 30, COLOURS[1]), make('mult', 1.5, COLOURS[2], true), make('set', 10, COLOURS[3]), make('decPct', 30, COLOURS[4])]

/** The budget of a campaign in the hours of this level. */
export function budgetAt(l: MoneyLevel | null | undefined, own: number): number {
  if (!l || !l.key || l.dead) return own
  const next = l.act === 'set' ? l.val * 100 : l.act === 'mult' ? own * (l.val || 1) : l.act === 'incPct' ? own * (1 + l.val / 100) : own * (1 - l.val / 100)
  return Math.max(LOWEST, Math.round(next))
}
export const sumAt = (l: MoneyLevel | null | undefined, owns: readonly number[]): number => owns.reduce((a, o) => a + budgetAt(l, o), 0)
export const raises = (l: MoneyLevel, owns: readonly number[]): boolean => sumAt(l, owns) > owns.reduce((a, o) => a + o, 0)

export const ACTS: ReadonlyArray<{ act: Act; label: string; says: string; unit: '%' | '€' | '×' }> = [
  { act: 'incPct', label: 'Raise by %', says: 'Each campaign gets a part more.', unit: '%' }, { act: 'decPct', label: 'Lower by %', says: 'Each campaign gets a part less.', unit: '%' },
  { act: 'set', label: 'Set to €', says: 'The same budget for each campaign.', unit: '€' }, { act: 'mult', label: 'Times ×', says: '1.5 is half more, 0.5 is half.', unit: '×' },
]
/** Drawn, and not possible yet: the server knows no amount on top. */
export const PLANNED_ACTS = [{ label: 'Raise by € (planned)', says: 'The same euros on top of each.' }, { label: 'Lower by € (planned)', says: 'The same euros less for each.' }] as const
export const unitOf = (act: Act) => ACTS.find((a) => a.act === act)!.unit
const SAYS: Record<string, string> = { 'incPct:50': 'Half more, in good hours', 'incPct:30': 'A little more', 'mult:1.5:day': 'One click paints the day', 'set:10': 'The same for each campaign', 'decPct:30': 'Less, in quiet hours' }
export function levelSays(l: MoneyLevel): string {
  if (!l.key) return 'What each campaign has now'
  if (l.dead) return 'Nexus cannot read these hours, so they change nothing'
  if (SAYS[levelKey(l)]) return SAYS[levelKey(l)]!
  return l.whole ? 'One click paints the day' : l.act === 'set' ? 'The same for each campaign' : l.act === 'decPct' || (l.act === 'mult' && l.val < 1) ? 'Less in these hours' : 'More in these hours'
}

/** "12,5" and "12.5" are a number; what is wrong with a typed one, in one sentence. */
export function numberOf(text: string): number | null { const r = parseDecimalInput(text); return r.ok && r.value != null && r.value >= 0 ? r.value : null }
export function numberFault(act: Act, text: string): string | null {
  const v = numberOf(text)
  return v == null ? 'Type a number, for example 12,5' : act === 'set' && v < 1 ? 'At least €1: Amazon takes no lower budget' : act === 'decPct' && v > 100 ? 'At most 100%' : act === 'mult' && v <= 0 ? 'More than 0' : null
}

/** In one day a budget may move by so much, everything together. A bigger change is refused whole, never cut to fit. */
export interface DayLimit { dropPct: number; risePct: number; riseAbsCents: number }
export const overDay = (l: MoneyLevel, own: number, d: DayLimit): boolean => { const v = budgetAt(l, own); return v > Math.max(Math.round(own * (1 + d.risePct / 100)), own + d.riseAbsCents) || v < Math.round(own * (1 - d.dropPct / 100)) }
export const dayLimitWords = (d: DayLimit, sign = '€'): string => `−${d.dropPct}%, +${d.risePct}% or ${sign}${d.riseAbsCents / 100}`

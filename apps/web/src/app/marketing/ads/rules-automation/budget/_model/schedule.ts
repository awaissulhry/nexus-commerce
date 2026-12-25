/**
 * One budget schedule between what is stored and what a person works on: a week of 7 × 24 hours painted with levels. Pure.
 *
 *   stored    `windows: [{ day (0 = Sunday), start, end, adj, value }]`, one row for each day; the FIRST row that covers an
 *             hour holds it, and an end at or before its start goes over midnight, as the executor reads them
 *             (apps/api ad-budget-schedule.job.ts `activeWindow`). `type: budget-multiplier` = rows without hours, one
 *             budget day of Amazon each (00:00 to 24:00 UTC), whose value is a factor.
 *   writing   what nobody changed goes back exactly as it is stored. A changed week is written new: one row for each run of
 *             equal hours of a day; a run until midnight ends at 23:59, which every reader takes for the end of that day.
 *             A schedule that is only factors for whole days stays one; else × 1.5 is saved as +50% from 00:00.
 *
 * The names and colours of the levels and the names of the dates left out are page settings (`chartPrefs`): the schedule works
 * without them, and one that never had them is saved without them.
 */
import { parseDecimalInput } from '@nexus/shared/ads-number'
import { DAYS, dayOf, dowOf, emptyWeek, HOURS, isPainted, type Week } from '../../dayparting/_model/week'
import { autoName, COLOURS, levelKey, READY, type Act, type MoneyLevel } from './levels'

export interface StoredWindow { day?: number | string; start?: string; end?: string; adj?: string; value?: number | string }
export interface StoredCampaign { id: string; name?: string; marketplace?: string | null; adProduct?: string; dailyBudget?: number | string | null; [more: string]: unknown }
export interface StoredSchedule {
  id: string; name: string; type: string; enabled: boolean; timezone: string; windows: unknown; campaigns: unknown; chartPrefs: unknown; excludeDates: unknown
  startDate: string | null; endDate: string | null; neverExpire: boolean
}
export interface LeftOut { name: string; from: string; to: string }
export interface Draft {
  name: string; campaigns: StoredCampaign[]; week: Week; levels: MoneyLevel[]
  /** 'YYYY-MM-DD', '' = not given. */
  start: string; end: string; never: boolean; out: LeftOut[]
  auto: boolean; timezone: string; prefs: Record<string, unknown>
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const windowsIn = (v: unknown): StoredWindow[] => (Array.isArray(v) ? v.filter((w): w is StoredWindow => !!w && typeof w === 'object') : [])
const minutes = (t: string) => { const [h, m] = t.split(':').map(Number); return (h || 0) * 60 + (m || 0) }
const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '')
const isFactor = (type: string) => type === 'budget-multiplier'
/** A row without hours is one whole budget day. */
const noHours = (w: StoredWindow) => !w.start || !w.end

function covers(w: StoredWindow, dow: number, minute: number): boolean {
  const on = Number(w.day)
  if (noHours(w)) return on === dow
  const a = minutes(w.start!), b = minutes(w.end!)
  if (a === b) return false
  return a < b ? on === dow && minute >= a && minute < b : (on === dow && minute >= a) || ((on + 1) % 7 === dow && minute < b)
}
const READS: ReadonlySet<string> = new Set(['set', 'incPct', 'decPct'])
/** What a row does. A number nobody can read, or an unknown word, changes nothing (the executor leaves the budget). */
function levelOfRow(w: StoredWindow, type: string): Pick<MoneyLevel, 'act' | 'val' | 'whole' | 'dead'> {
  const read = parseDecimalInput(w.value), val = read.ok && read.value != null ? read.value : NaN, act = isFactor(type) ? 'mult' : String(w.adj ?? '')
  return !Number.isFinite(val) || (act !== 'mult' && !READS.has(act)) || (act === 'mult' && !isFactor(type)) ? { act: 'incPct', val: 0, whole: noHours(w), dead: true } : { act: act as Act, val: act === 'mult' && !val ? 1 : val, whole: noHours(w) }
}

/** The levels a person sees: the ready ones, and every other one the schedule uses; with the names and colours it was given. */
function levelsOf(rows: ReadonlyArray<Pick<MoneyLevel, 'act' | 'val' | 'whole' | 'dead'>>, prefs: Record<string, unknown>): { levels: MoneyLevel[]; keyOf: (l: Pick<MoneyLevel, 'act' | 'val' | 'whole' | 'dead'>) => string } {
  const kept = (Array.isArray(prefs.levels) ? prefs.levels : []).map(obj).flatMap((l): MoneyLevel[] => (typeof l.name === 'string' && typeof l.val === 'number' && ['set', 'incPct', 'decPct', 'mult'].includes(String(l.act)) ? [{ key: levelKey({ act: l.act as Act, val: l.val, whole: l.whole === true }), name: l.name, color: String(l.color ?? COLOURS[1]), act: l.act as Act, val: l.val, whole: l.whole === true }] : []))
  const levels: MoneyLevel[] = kept.length ? [...kept] : [...READY]
  const keyOf = (l: Pick<MoneyLevel, 'act' | 'val' | 'whole' | 'dead'>): string => {
    if (l.dead) { if (!levels.some((x) => x.dead)) levels.push({ key: 'dead', name: 'Changes nothing', color: 'var(--nds-text-3)', act: 'incPct', val: 0, whole: false, dead: true }); return 'dead' }
    // The same money under another name: × 1.5 for a whole day is saved as +50% from 00:00 to 24:00.
    const same = levels.find((x) => !x.dead && sameMoney(x, l) && x.whole === l.whole) ?? levels.find((x) => !x.dead && sameMoney(x, l))
    if (same) return same.key
    const made: MoneyLevel = { key: levelKey(l), name: autoName(l), color: COLOURS[levels.length % COLOURS.length]!, act: l.act, val: l.val, whole: l.whole }
    levels.push(made)
    return made.key
  }
  rows.forEach(keyOf)
  return { levels, keyOf }
}
const asPct = (l: Pick<MoneyLevel, 'act' | 'val'>): number | null => (l.act === 'incPct' ? l.val : l.act === 'decPct' ? -l.val : l.act === 'mult' ? Math.round((l.val - 1) * 10_000) / 100 : null)
const sameMoney = (a: Pick<MoneyLevel, 'act' | 'val'>, b: Pick<MoneyLevel, 'act' | 'val'>) => (a.act === 'set' || b.act === 'set' ? a.act === b.act && a.val === b.val : asPct(a) === asPct(b))

/** A run over a whole day in clock hours is the same picture as a whole day. */
const full = (w: StoredWindow) => !noHours(w) && minutes(w.start!) === 0 && minutes(w.end!) >= 23 * 60 + 59

export interface Opened { draft: Draft; /** Times that are no full hours ("18:30"): the week shows them as whole hours. */ odd: string[] }
export function draftOf(s: StoredSchedule): Opened {
  const rows = windowsIn(s.windows), prefs = obj(s.chartPrefs), means = rows.map((w) => levelOfRow(w, s.type))
  const { levels, keyOf } = levelsOf(means.map((m, i) => (full(rows[i]!) ? { ...m, whole: true } : m)), prefs)
  const keys = means.map((m, i) => keyOf(full(rows[i]!) ? { ...m, whole: true } : m))
  // The middle of each hour is asked, so "18:30" begins with the hour 18 and "21:30" ends with it.
  const week: Week = DAYS.map((_, d) => HOURS.map((h) => { const at = rows.findIndex((w) => covers(w, dowOf(d), h * 60 + 30)); return at < 0 ? '' : keys[at]! }))
  const names = obj(prefs.dates)
  return {
    draft: {
      name: s.name ?? '', campaigns: (Array.isArray(s.campaigns) ? s.campaigns as StoredCampaign[] : []).map((c) => ({ id: String(c.id), name: String(c.name ?? c.id), marketplace: (c.marketplace as string) ?? null, adProduct: String(c.adProduct ?? 'SP'), dailyBudget: c.dailyBudget != null ? Number(c.dailyBudget) : null })),
      week, levels, start: day(s.startDate), end: day(s.endDate), never: s.neverExpire !== false,
      out: (Array.isArray(s.excludeDates) ? s.excludeDates as Array<{ start?: string; end?: string }> : []).filter((r) => r?.start && r?.end).map((r) => ({ from: day(r.start), to: day(r.end), name: String(names[`${day(r.start)}|${day(r.end)}`] ?? '') })),
      auto: s.enabled, timezone: s.timezone || 'Europe/Rome', prefs,
    },
    odd: [...new Set(rows.flatMap((w) => (noHours(w) ? [] : [w.start!, w.end!])).filter((t) => minutes(t) % 60 !== 0 && t !== '23:59'))],
  }
}
/** The settings of the chart every schedule has carried from its first page on. */
export const PREFS = { metric1: 'Spend', metric2: 'ACoS', groupBy: 'hour', daysFilter: 'all' }
export const newDraft = (today: string): Draft => ({ name: '', campaigns: [], week: emptyWeek(), levels: [...READY], start: today, end: '', never: true, out: [], auto: true, timezone: 'Europe/Rome', prefs: { ...PREFS } })

/** The week as money: two weeks with the same signature set the same budgets in every hour. */
const signature = (d: Pick<Draft, 'week' | 'levels'>): string => { const of = new Map(d.levels.map((l) => [l.key, l.dead ? 'dead' : l.act === 'set' ? `set${l.val}` : `pct${asPct(l)}`])); return d.week.map((r) => r.map((k) => (k ? of.get(k) ?? 'gone' : '')).join(',')).join(';') }
export const sameMoneyWeek = (a: Pick<Draft, 'week' | 'levels'>, b: Pick<Draft, 'week' | 'levels'>) => signature(a) === signature(b)

const two = (h: number) => String(h).padStart(2, '0')
export interface SavedWeek { type: string; windows: unknown }
/** The rows of a week a person painted. */
export function windowsFrom(d: Pick<Draft, 'week' | 'levels'>, was?: Pick<StoredSchedule, 'type'> | null): SavedWeek {
  const of = new Map(d.levels.map((l) => [l.key, l]))
  // Still only factors for whole days: it stays that kind of schedule, on the budget day of Amazon.
  const factors = !!was && isFactor(was.type) && d.week.every((r) => r.every((k) => k === r[0])) && d.week.every((r) => !r[0] || of.get(r[0])?.act === 'mult')
  const windows: StoredWindow[] = []
  for (const dow of [1, 2, 3, 4, 5, 6, 0]) {
    const row = d.week[dayOf(dow)]!
    if (factors) { if (row[0]) windows.push({ day: dow, start: '', end: '', adj: 'mult', value: of.get(row[0])!.val }); continue }
    for (let h = 0; h < 24;) {
      const key = row[h]!, l = of.get(key)
      let to = h
      while (to < 24 && row[to] === key) to++
      if (l && !l.dead) {
        const pct = asPct(l)
        windows.push({ day: dow, start: `${two(h)}:00`, end: to === 24 ? '23:59' : `${two(to)}:00`, ...(pct == null ? { adj: 'set', value: l.val } : pct < 0 ? { adj: 'decPct', value: -pct } : { adj: 'incPct', value: pct }) })
      }
      h = to
    }
  }
  return { type: factors ? was!.type : 'campaign-budget', windows }
}

/** The page settings: the levels only when the schedule would not show the same ones without them, the names of the dates left out. */
function prefsOf(d: Draft, saved: SavedWeek): Record<string, unknown> {
  const { levels: _levels, dates: _dates, ...rest } = d.prefs, row = (l: MoneyLevel) => ({ name: l.name, color: l.color, act: l.act, val: l.val, whole: l.whole })
  const own = d.levels.filter((l) => !l.dead).map(row), text = (ls: object[]) => ls.map((l) => JSON.stringify(l)).sort().join()
  const plain = levelsOf(windowsIn(saved.windows).map((w) => ({ ...levelOfRow(w, saved.type), ...(full(w) ? { whole: true } : {}) })), {}).levels.filter((l) => !l.dead).map(row)
  const dates = Object.fromEntries(d.out.filter((o) => o.name.trim() && o.from && o.to).map((o) => [`${o.from}|${o.to}`, o.name.trim()]))
  return { ...rest, ...(text(plain) === text(own) ? {} : { levels: own }), ...(Object.keys(dates).length ? { dates } : {}) }
}

/** What Save sends: the body the page before this one sent, field by field; the switch and the clock only when they changed. */
export function bodyOf(d: Draft, was: StoredSchedule | null): Record<string, unknown> {
  const opened = was ? draftOf(was).draft : null, kept = !!was && !!opened && sameMoneyWeek(opened, d)
  const saved: SavedWeek = kept ? { type: was!.type, windows: was!.windows } : windowsFrom(d, was)
  return {
    name: d.name.trim(), type: saved.type, campaigns: d.campaigns, windows: saved.windows, chartPrefs: prefsOf(d, saved),
    startDate: d.start || null, endDate: d.never ? null : d.end || null, neverExpire: d.never, excludeDates: d.out.filter((o) => o.from && o.to).map((o) => ({ start: o.from, end: o.to })),
    ...(was ? (d.auto !== was.enabled ? { enabled: d.auto } : {}) : d.auto ? {} : { enabled: false }), ...((was?.timezone ?? 'Europe/Rome') !== d.timezone ? { timezone: d.timezone } : {}),
  }
}
export const isDirty = (d: Draft, was: Draft): boolean => {
  const of = (x: Draft) => JSON.stringify([x.name.trim(), x.campaigns.map((c) => c.id).sort(), x.start, x.never ? '' : x.end, x.never, x.out, x.auto, x.timezone, x.levels.filter((l) => !l.dead).map((l) => [l.name, l.color, l.act, l.val, l.whole])])
  return of(d) !== of(was) || !sameMoneyWeek(d, was)
}
/** Why it cannot be saved yet, what is missing first. */
export function missing(d: Draft): string[] {
  return [!d.name.trim() && 'a name', !d.campaigns.length && 'a campaign', !isPainted(d.week) && 'one painted hour'].filter((x): x is string => !!x)
}
export function datesFault(d: Draft): string | null {
  if (!d.never && !d.end) return 'Pick the last day, or choose “Never ends”'
  if (!d.never && d.start && d.end < d.start) return 'The last day is before the first day'
  const bad = d.out.find((o) => !o.from || !o.to || o.to < o.from)
  return bad ? `${bad.name.trim() ? `“${bad.name.trim()}”` : 'A line of the dates left out'} needs a first and a last day` : null
}

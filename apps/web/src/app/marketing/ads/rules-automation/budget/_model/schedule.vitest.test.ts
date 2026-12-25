/**
 * A stored schedule of each kind opened and saved without a change sends the body the page before sent, byte for byte
 * (`__fixtures__/schedules.json`: stored rows with made-up names, and the body of the old page for each); and a changed week
 * means in the engine what the page shows (the engine's own reading of the rows, repeated here).
 */
import { describe, expect, it } from 'vitest'
import cases from '../__fixtures__/schedules.json'
import { emptyWeek, paint, type Week } from '../../dayparting/_model/week'
import { budgetAt, levelKey, READY, type MoneyLevel } from './levels'
import { bodyOf, datesFault, draftOf, isDirty, missing, newDraft, windowsFrom, type Draft, type StoredSchedule, type StoredWindow } from './schedule'

const CASES = cases as unknown as Array<{ was: StoredSchedule & { windows: StoredWindow[] }; old: Record<string, unknown> }>
const of = (name: string) => CASES.find((c) => c.was.name === name)!.was
const level = (d: Draft, day: number, hour: number): MoneyLevel | undefined => d.levels.find((l) => l.key === d.week[day]![hour])
const [UP50, UP30, X15, SET10, DOWN30] = READY as readonly [MoneyLevel, MoneyLevel, MoneyLevel, MoneyLevel, MoneyLevel]

/** What the engine does with a budget of `own` cents at a moment: the first row that covers it, a row without hours the whole day. */
function engine(s: { type: string; windows: unknown }, dow: number, minute: number, own: number): number {
  const at = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  const w = (s.windows as StoredWindow[]).find((x) => {
    if (!x.start || !x.end) return Number(x.day) === dow
    const a = at(x.start), b = at(x.end)
    return a === b ? false : a < b ? Number(x.day) === dow && minute >= a && minute < b : (Number(x.day) === dow && minute >= a) || ((Number(x.day) + 1) % 7 === dow && minute < b)
  })
  if (!w) return own
  const v = Number(w.value)
  return Math.max(100, Math.round(s.type === 'budget-multiplier' ? own * v : w.adj === 'set' ? v * 100 : w.adj === 'incPct' ? own * (1 + v / 100) : own * (1 - v / 100)))
}
const agrees = (d: Draft, saved: { type: string; windows: unknown }) => {
  for (let day = 0; day < 7; day++) for (let h = 0; h < 24; h++) for (const m of [0, 15, 45]) expect(engine(saved, (day + 1) % 7, h * 60 + m, 800), `day ${day} ${h}:${m}`).toBe(budgetAt(level(d, day, h), 800))
}

describe('a stored schedule, opened and saved without a change', () => {
  it.each(CASES.map((c) => [c.was.name, c] as const))('%s: the same bytes as before', (_name, { was, old }) => {
    const { draft, odd } = draftOf(was)
    expect(JSON.stringify(bodyOf(draft, was))).toBe(JSON.stringify(old))
    expect([isDirty(draft, draftOf(was).draft), odd]).toEqual([false, []])
  })
  it.each(CASES.map((c) => [c.was.name, c] as const))('%s: the week shows what the engine does', (_name, { was }) => agrees(draftOf(was).draft, was))

  it('a row without hours in a schedule of hours, a clock and a type of another writer: kept as they are (the page before lost the row)', () => {
    const was: StoredSchedule = { ...of('Lunch and evening'), type: 'CAMPAIGN_BUDGET', timezone: 'Europe/London', chartPrefs: {}, windows: [{ day: 6, adj: 'incPct', value: 20 }, { day: 1, start: '18:30', end: '21:30', adj: 'set', value: '12,5' }], startDate: null }
    const { draft, odd } = draftOf(was), body = bodyOf(draft, was)
    expect([body.type, body.windows, body.startDate, 'timezone' in body, body.chartPrefs]).toEqual(['CAMPAIGN_BUDGET', was.windows, null, false, {}])
    expect(odd).toEqual(['18:30', '21:30'])
    expect([level(draft, 5, 3)?.name, level(draft, 0, 18)?.name, level(draft, 0, 21)]).toEqual(['+20%, whole day', 'Set to €12.50', undefined])
  })
  it('a number nobody can read changes nothing, and says so', () => {
    const { draft } = draftOf({ ...of('Lunch and evening'), windows: [{ day: 1, start: '08:00', end: '10:00', adj: 'set', value: 'ten' }] })
    expect([level(draft, 0, 8)?.name, budgetAt(level(draft, 0, 8), 800)]).toEqual(['Changes nothing', 800])
  })
})

describe('a changed schedule', () => {
  const edit = (was: StoredSchedule, f: (w: Week) => Week) => { const { draft } = draftOf(was); return { ...draft, week: f(draft.week) } }
  it.each(CASES.map((c) => [c.was.name, c] as const))('%s: one more hour, and the engine still does what the page shows', (_name, { was }) => {
    const d = edit(was, (w) => paint(w, SET10.key, (day, h) => day === 2 && h === 9))
    const full = { ...d, levels: d.levels.some((l) => l.key === SET10.key) ? d.levels : [...d.levels, SET10] }
    agrees(full, bodyOf(full, was) as never)
    expect(isDirty(full, draftOf(was).draft)).toBe(true)
  })
  it('only factors for whole days: it stays a schedule of factors, on Amazon’s own day', () => {
    const was = of('Weekend multiplier'), d = edit(was, (w) => paint(w, X15.key, (day) => day === 4))
    expect(bodyOf(d, was)).toMatchObject({ type: 'budget-multiplier', windows: [5, 6, 0].map((day) => ({ day, start: '', end: '', adj: 'mult', value: 1.5 })) })
  })
  it('a new one is saved in hours: a whole day from 00:00 to its last minute, a run until midnight the same', () => {
    const week = paint(paint(emptyWeek(), X15.key, (day) => day === 5), UP50.key, (day, h) => day === 0 && h >= 18)
    expect(windowsFrom({ week, levels: [...READY] })).toEqual({ type: 'campaign-budget', windows: [{ day: 1, start: '18:00', end: '23:59', adj: 'incPct', value: 50 }, { day: 6, start: '00:00', end: '23:59', adj: 'incPct', value: 50 }] })
  })
  it('and opens again with the same picture', () => {
    const d: Draft = { ...newDraft('2026-12-24'), name: 'New', campaigns: [{ id: 'c1' }], week: paint(paint(emptyWeek(), X15.key, (day) => day > 4), DOWN30.key, (day, h) => day < 5 && h > 0 && h < 6) }
    const body = bodyOf(d, null)
    expect([body.enabled, 'timezone' in body, body.chartPrefs]).toEqual([undefined, false, { metric1: 'Spend', metric2: 'ACoS', groupBy: 'hour', daysFilter: 'all' }])
    const again = draftOf({ ...(body as unknown as StoredSchedule), id: 'n', enabled: true, timezone: 'Europe/Rome' }).draft
    expect([again.week, again.levels]).toEqual([d.week, d.levels])
  })
  it('keeps the names and colours of the levels and the names of the dates in its page settings, not in what the engine reads', () => {
    const mine: MoneyLevel = { key: 'm', name: 'Happy hour', color: 'var(--nds-viz-cat-5)', act: 'incPct', val: 40, whole: false }
    const d: Draft = { ...newDraft('2026-12-24'), name: 'New', campaigns: [{ id: 'c1' }], levels: [...READY, mine], week: paint(emptyWeek(), 'm', (_day, h) => h === 18), out: [{ name: 'New Year', from: '2026-12-31', to: '2027-01-01' }], auto: false }
    const body = bodyOf(d, null) as unknown as StoredSchedule
    expect([body.enabled, body.excludeDates]).toEqual([false, [{ start: '2026-12-31', end: '2027-01-01' }]])
    const again = draftOf({ ...body, id: 'n', timezone: 'Europe/Rome' })
    expect([level(again.draft, 0, 18), again.draft.out[0]!.name]).toEqual([{ ...mine, key: levelKey(mine) }, 'New Year'])
    expect(JSON.stringify(bodyOf(again.draft, { ...body, id: 'n', timezone: 'Europe/Rome' }).chartPrefs)).toBe(JSON.stringify(body.chartPrefs))
  })
  it('says what is missing and what is wrong with the dates', () => {
    const d = newDraft('2026-12-24')
    expect(missing(d)).toEqual(['a name', 'a campaign', 'one painted hour'])
    expect(datesFault({ ...d, never: false })).toBe('Pick the last day, or choose “Never ends”')
    expect(datesFault({ ...d, never: false, end: '2026-12-01' })).toBe('The last day is before the first day')
    expect(datesFault({ ...d, out: [{ name: 'Easter', from: '2027-03-29', to: '2027-03-26' }] })).toBe('“Easter” needs a first and a last day')
    expect(datesFault(d)).toBeNull()
  })
  it('the levels: the number a person types, the day limit, never under €1', () => {
    expect([budgetAt(UP30, 850), budgetAt(DOWN30, 120), budgetAt({ ...SET10, val: 12.5 }, 850), budgetAt(null, 850)]).toEqual([1105, 100, 1250, 850])
  })
})

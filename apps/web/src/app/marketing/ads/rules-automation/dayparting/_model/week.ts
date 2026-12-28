/**
 * The week of an hourly plan: 7 days × 24 hours, each hour a level's key or '' ("all other hours"). Pure.
 *
 *   stored    `windows: [{ days, startHour, endHour, targetKey }]`, days as the server counts them (0 = Sunday), the end
 *             hour not included.
 *   reading   as the engine reads it (apps/api rank-controller.ts `resolveActiveWindow`): the FIRST row that covers an
 *             hour and names a level holds it, and a row without days means every day. The page that stood here before let the last row win,
 *             so a plan with two rows on one hour showed another level than the one that ran.
 *   writing   one row for each run of equal hours, days with the same day together, never two rows on one hour. A week
 *             nobody changed is written back as it is stored, byte for byte (`windowsToSave`).
 *
 * On the page a week begins on Monday: index 0 = Monday … 6 = Sunday.
 */
export type Week = string[][]
export interface PlanWindow { days?: number[]; startHour?: number; endHour?: number; targetKey?: string; [more: string]: unknown }

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const DAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
export const HOURS = Array.from({ length: 24 }, (_, h) => h)
/** Page day → the server's day (0 = Sunday), and back. */
export const dowOf = (day: number) => (day + 1) % 7
export const dayOf = (dow: number) => (dow + 6) % 7
export const hh = (h: number) => `${String(h).padStart(2, '0')}:00`
const two = (h: number) => String(h).padStart(2, '0')

export const emptyWeek = (key = ''): Week => DAYS.map(() => HOURS.map(() => key))
export const sameWeek = (a: Week, b: Week) => a.every((r, d) => r.every((k, h) => k === b[d]![h]))
const rowsOf = (windows: unknown): PlanWindow[] => (Array.isArray(windows) ? windows.filter((w): w is PlanWindow => w != null && typeof w === 'object') : [])
/** A window that names a level: the only kind the plan engine reads. */
const names = (w: PlanWindow) => typeof w.targetKey === 'string' && w.targetKey !== ''
const covers = (w: PlanWindow, dow: number, h: number) => (!w.days?.length || w.days.includes(dow)) && h >= (w.startHour ?? 0) && h < (w.endHour ?? 24)

export function weekOf(windows: unknown): Week {
  const rows = rowsOf(windows).filter(names)
  return DAYS.map((_, d) => HOURS.map((h) => rows.find((w) => covers(w, dowOf(d), h))?.targetKey ?? ''))
}

/** Hours that two rows want differently: the upper one holds them, the lower one is never used. */
export function hiddenHours(windows: unknown): number {
  const rows = rowsOf(windows).filter(names)
  let n = 0
  for (let d = 0; d < 7; d++) for (const h of HOURS) {
    const on = rows.filter((w) => covers(w, dowOf(d), h))
    if (on.some((w) => w.targetKey !== on[0]!.targetKey)) n++
  }
  return n
}

export function windowsOf(week: Week): PlanWindow[] {
  const groups = new Map<string, number[]>()
  for (let dow = 0; dow < 7; dow++) {
    const row = week[dayOf(dow)]!.join('\u0000')
    groups.set(row, [...(groups.get(row) ?? []), dow])
  }
  const out: PlanWindow[] = []
  for (const days of groups.values()) {
    for (const r of runsOf(week[dayOf(days[0]!)]!)) if (r.key) out.push({ days: [...days], startHour: r.from, endHour: r.to, targetKey: r.key })
  }
  return out.sort((a, b) => a.days![0]! - b.days![0]! || a.startHour! - b.startHour!)
}

/** What a save sends: the stored rows themselves while the week is the same, else the week's rows (and rows that name no level, untouched). */
export function windowsToSave(stored: unknown, week: Week): unknown[] {
  const kept = Array.isArray(stored) ? stored : []
  if (sameWeek(weekOf(kept), week)) return kept
  return [...windowsOf(week), ...kept.filter((w) => w == null || typeof w !== 'object' || !names(w as PlanWindow))]
}

export const at = (week: Week, rest: string, day: number, hour: number) => week[(day + 7) % 7]![hour] || rest
export const hoursOf = (week: Week, key: string) => week.reduce((n, r) => n + r.filter((k) => k === key).length, 0)
export const isPainted = (week: Week) => week.some((r) => r.some(Boolean))
export const paint = (week: Week, key: string, on: (d: number, h: number) => boolean): Week => week.map((r, d) => r.map((k, h) => (on(d, h) ? key : k)))
export const copyDay = (week: Week, from: number, to: readonly number[]): Week => week.map((r, d) => (to.includes(d) ? [...week[from]!] : r))

// ── the week as a list ──────────────────────────────────────────────────────────────────────────────────────────────

/** One row of the list: page days, from, to (not included, 24 = midnight), level. */
export interface ListRow { days: number[]; from: number; to: number; key: string }

export function rowsOfWeek(week: Week): ListRow[] {
  return windowsOf(week).map((w) => ({ days: w.days!.map(dayOf).sort((a, b) => a - b), from: w.startHour!, to: w.endHour!, key: w.targetKey! }))
    .sort((a, b) => a.days[0]! - b.days[0]! || a.from - b.from)
}
/** The rows as a week: of two rows on one hour the lower one wins, so the save has only one answer for each hour. */
export function weekOfRows(rows: readonly ListRow[]): Week {
  let week = emptyWeek()
  for (const r of rows) if (r.key && r.to > r.from) week = paint(week, r.key, (d, h) => r.days.includes(d) && h >= r.from && h < r.to)
  return week
}

// ── hours that travel in an address ("Sat and Sun 15 to 18 as this level" from the map to a new plan) ───────────────

/** "6.10-14_6.18-22": page day (1 = Monday), from, to. */
export const spotsToText = (spots: ReadonlySet<string>) => {
  const week = paint(emptyWeek(), 'x', (d, h) => spots.has(`${d}-${h}`))
  return week.flatMap((r, d) => runsOf(r).filter((x) => x.key).map((x) => `${d + 1}.${x.from}-${x.to}`)).join('_')
}
export function spotsFromText(text: string | null): Set<string> {
  const out = new Set<string>()
  for (const m of (text ?? '').matchAll(/([1-7])\.(\d{1,2})-(\d{1,2})/g)) for (let h = Number(m[2]); h < Math.min(24, Number(m[3])); h++) out.add(`${Number(m[1]) - 1}-${h}`)
  return out
}
export const paintSpots = (week: Week, spots: ReadonlySet<string>, key: string) => paint(week, key, (d, h) => spots.has(`${d}-${h}`))
/** Which windows a set of hours is, for one level. */
export const spotWindows = (spots: ReadonlySet<string>, key: string) => windowsOf(paintSpots(emptyWeek(), spots, key))
/** "Sat–Sun 15:00–18:00, Mon 9:00–10:00". */
export function spotWords(spots: ReadonlySet<string>): string {
  return weekWords(paintSpots(emptyWeek(), spots, 'x')).filter((g) => g.parts.length).map((g) => `${g.days} ${g.parts.map((p) => `${hh(p.from)}–${hh(p.to)}`).join(' and ')}`).join(', ')
}
/** Hours that hold another level in two weeks. */
export const changedHours = (a: Week, b: Week) => a.reduce((n, r, d) => n + r.filter((k, h) => k !== b[d]![h]).length, 0)

// ── in words ────────────────────────────────────────────────────────────────────────────────────────────────────────

export function dayWords(days: readonly number[]): string {
  if (days.length === 7) return 'Every day'
  const inARow = days.length > 1 && days[days.length - 1]! - days[0]! === days.length - 1
  return inARow ? `${DAYS[days[0]!]}–${DAYS[days[days.length - 1]!]}` : days.map((d) => DAYS[d]).join(', ')
}
function runsOf(row: readonly string[]): Array<{ from: number; to: number; key: string }> {
  const out: Array<{ from: number; to: number; key: string }> = []
  for (let h = 0; h < 24;) {
    let to = h
    while (to < 24 && row[to] === row[h]) to++
    out.push({ from: h, to, key: row[h]! })
    h = to
  }
  return out
}
export interface DayGroup { days: string; at: number[]; parts: Array<{ from: number; to: number; words: string; key: string }> }
/** One line for each group of equal days: "Mon–Thu: min bid 01–06, defend top 12–15". */
export function weekWords(week: Week): DayGroup[] {
  const groups = new Map<string, number[]>()
  week.forEach((r, d) => { const k = r.join('\u0000'); groups.set(k, [...(groups.get(k) ?? []), d]) })
  return [...groups.values()].map((ds) => {
    return { days: dayWords(ds), at: ds, parts: runsOf(week[ds[0]!]!).filter((r) => r.key).map((r) => ({ ...r, words: `${two(r.from)}–${two(r.to)}` })) }
  })
}

/**
 * Low hours that do not work, as `day-hour`. A campaign goes down at most twice a day, and the engine's day begins at midnight
 * UTC, not at midnight of the plan (apps/api ad-rank-defend.job.ts `minBidEntriesToday`): from the third start on the bids
 * stay as they are, until a new day begins inside the same low hours. `begins`: that hour on the plan's clock (`engineDayBegins`).
 */
export function lostLowHours(week: Week, rest: string, isLow: (key: string) => boolean, begins: number): Set<string> {
  const lost = new Set<string>()
  let down = false, starts = 0
  // Twice around: the week goes on where it ended.
  for (let i = 0; i < 2 * 7 * 24; i++) {
    const d = Math.floor(i / 24) % 7, h = i % 24, k = at(week, rest, d, h)
    if (h === begins) starts = 0
    if (!k || !isLow(k)) { down = false; continue }
    if (down) continue
    if (starts < 2) { down = true; starts++ } else if (i >= 7 * 24) lost.add(`${d}-${h}`)
  }
  return lost
}

/** The level whose bids run in this hour: in a low hour that does not work, still the one of the hour before. */
export function levelThatRuns(week: Week, rest: string, lost: ReadonlySet<string>, day: number, hour: number): string {
  let i = day * 24 + hour
  for (let n = 0; n < 7 * 24 && lost.has(`${Math.floor(i / 24)}-${i % 24}`); n++) i = (i + 7 * 24 - 1) % (7 * 24)
  return at(week, rest, Math.floor(i / 24), i % 24)
}

export interface Moment { day: number; hour: number }
/** Day and hour of the plan's own clock. */
export function momentIn(timezone: string, now: Date = new Date()): Moment {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone || 'Europe/Rome', weekday: 'short', hour: '2-digit', hour12: false }).formatToParts(now)
  const day = DAYS.indexOf((parts.find((p) => p.type === 'weekday')?.value ?? 'Mon') as (typeof DAYS)[number])
  return { day: day < 0 ? 0 : day, hour: Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24 }
}
/** The hour of the plan's clock at which the engine's day begins: 01:00 in Rome in winter, 02:00 in summer. */
export const engineDayBegins = (timezone: string, now: Date = new Date()): number => momentIn(timezone, new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`)).hour
/** The next 24 hours, beginning with the hour of now. */
export const next24 = (week: Week, rest: string, now: Moment) => HOURS.map((i) => {
  const h = now.hour + i, day = (now.day + Math.floor(h / 24)) % 7
  return { day, hour: h % 24, key: at(week, rest, day, h % 24) }
})
/** When does the level change next, within a week; null when it never does. */
export function nextChange(week: Week, rest: string, now: Moment): { key: string; day: number; hour: number; inHours: number } | null {
  const key = at(week, rest, now.day, now.hour)
  for (let i = 1; i < 168; i++) {
    const h = now.hour + i, day = (now.day + Math.floor(h / 24)) % 7, k = at(week, rest, day, h % 24)
    if (k !== key) return { key: k, day, hour: h % 24, inHours: i }
  }
  return null
}
export function whenWords(now: Moment, to: { day: number; hour: number; inHours: number }): string {
  const later = now.hour + to.inHours
  return later < 24 ? hh(to.hour) : later < 48 ? `tomorrow ${hh(to.hour)}` : `${DAYS[to.day]} ${hh(to.hour)}`
}

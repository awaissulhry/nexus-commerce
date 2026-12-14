/**
 * Outbound v2 — THE date and time words of every Outbound page and the order popup / order detail (lead ruling R5,
 * 2026-12-11; boards O07, O23, O24b, O25, O27, O30, O33, O35). Pure: Node tests import it.
 *
 *   whenWords(at, opts)   "Today 09:20" · "Yesterday 09:20" · "Thu 10 Dec 15:18" · "Thu 10 Dec 2025 15:18" (another
 *                         year) — weekday, no comma, never a bare "06:13"; no time or an unreadable one → "—" (KIT §D)
 *   dayWords(at, opts)    a day with no time: "Thu 10 Dec" (+ the year when it is not this year); none → "—"
 *   clockWords(at, opts)  the time alone, "18:00" — ONLY after words that already name the day ("Due today 18:00")
 *
 * The clock is the operator's own zone, as the app has always shown it (the browser's); `timeZone` and `now` are for
 * tests and for a page that reads its clock from the server.
 */

export interface WhenOptions {
  /** The clock "Today" is measured from (ms or a Date); absent = now. */
  now?: number | Date
  /** An IANA zone; absent = the browser's own. */
  timeZone?: string
}

export const NO_TIME = '—'

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

interface Parts { y: number; m: number; d: number; hh: string; mm: string; wd: number }

const formats = new Map<string, Intl.DateTimeFormat>()
function format(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? ''
  let f = formats.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
    })
    formats.set(key, f)
  }
  return f
}

/** The wall-clock parts of an instant in a zone. */
function partsOf(ms: number, timeZone: string | undefined): Parts {
  const p = format(timeZone).formatToParts(ms)
  const get = (type: string) => p.find((x) => x.type === type)?.value ?? '0'
  const y = Number(get('year'))
  const m = Number(get('month'))
  const d = Number(get('day'))
  const hh = get('hour').padStart(2, '0').replace(/^24$/, '00')
  return { y, m, d, hh, mm: get('minute').padStart(2, '0'), wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
}

function msOf(at: string | number | Date | null | undefined): number | null {
  if (at == null || at === '') return null
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(at)
  return Number.isFinite(ms) ? ms : null
}

const nowMs = (now: WhenOptions['now']) => (now == null ? Date.now() : now instanceof Date ? now.getTime() : now)

/** Whole calendar days from `a` to `b` (a later day → positive). */
const dayGap = (a: Parts, b: Parts) => Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000)

function dayText(p: Parts, nowYear: number): string {
  return `${WEEKDAY[p.wd]} ${p.d} ${MONTH[p.m - 1]}${p.y === nowYear ? '' : ` ${p.y}`}`
}

/** "Today 09:20" · "Yesterday 09:20" · "Thu 10 Dec 15:18" (+ the year when not this year); none → "—". */
export function whenWords(at: string | number | Date | null | undefined, opts: WhenOptions = {}): string {
  const ms = msOf(at)
  if (ms == null) return NO_TIME
  const p = partsOf(ms, opts.timeZone)
  const today = partsOf(nowMs(opts.now), opts.timeZone)
  const time = `${p.hh}:${p.mm}`
  const gap = dayGap(p, today)
  if (gap === 0) return `Today ${time}`
  if (gap === 1) return `Yesterday ${time}`
  return `${dayText(p, today.y)} ${time}`
}

/** "Thu 10 Dec" (+ the year when not this year); none → "—". */
export function dayWords(at: string | number | Date | null | undefined, opts: WhenOptions = {}): string {
  const ms = msOf(at)
  if (ms == null) return NO_TIME
  return dayText(partsOf(ms, opts.timeZone), partsOf(nowMs(opts.now), opts.timeZone).y)
}

/** The time alone, "18:00", in the same zone; only after words that already name the day ("Due today 18:00"). */
export function clockWords(at: string | number | Date | null | undefined, opts: WhenOptions = {}): string {
  const ms = msOf(at)
  if (ms == null) return NO_TIME
  const p = partsOf(ms, opts.timeZone)
  return `${p.hh}:${p.mm}`
}

/** The same inside a sentence: "snoozed until today 18:00", "Picked yesterday 09:12", "Picked Tue 8 Dec 16:10". */
export function whenInSentence(at: string | number | Date | null | undefined, opts: WhenOptions = {}): string {
  return whenWords(at, opts).replace(/^(Today|Yesterday) /, (m) => m.toLowerCase())
}

/** A Timeline step with no time yet, as the boards write it ("Not yet", R5 capital like "Today"): the DS Timeline's `labels`. */
export const TIMELINE_NOT_YET = { notYet: 'Not yet' } as const

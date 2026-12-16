/**
 * The rules of `RunwayChart` (Outbound visual pass D5) — pure, tested in Node. Days of FBA stock from today:
 * x = days from today (0 … horizon), y = units.
 *
 * - **Now**: `onHand` drawn down by `speed` per day, stepping up on each `inbound` day; never below 0 (the stretch at 0
 *   is "out of stock").
 * - **After send**: the same, plus the send on `send.arriveDay` (only what the `cap` lets go; the rest is "capped").
 * - **Cover day**: the first day a line is at 0 (after send: from the day the send lands). null = not within the horizon.
 * - **Need** = ⌈speed × targetDays⌉ − on hand − inbound (the FBA send-quantity rule, `@nexus/shared` `fbaNeed`, with
 *   nothing in plans or drafts).
 * - **Horizon** (default) = max(target + 14, cover + 7) days, at most 365.
 * - **Bands** are the host's (vertical zones by days of cover); nothing is assumed when there are none.
 */

export type RunwayTone = 'bad' | 'warn' | 'neutral' | 'good'

export interface RunwayBand {
  /** The zone ends at this many days (the last band may run past the horizon). */
  until: number
  tone: RunwayTone
  /** The zone's words ("Restock alert"); empty = no words (a quiet zone). */
  label: string
}

export interface RunwayInput {
  /** Units sold per day. 0 = no sales: nothing is drawn. */
  speed: number
  onHand: number
  /** Units already on the way, by the day they land. */
  inbound?: readonly { day: number; units: number }[]
  /** The proposed send and the day it lands. */
  send?: { units: number; arriveDay: number } | null
  targetDays: number
  /** What may leave the warehouse; a send above it is capped. */
  cap?: { units: number; reason: string } | null
  bands?: readonly RunwayBand[]
  horizon?: number
}

export interface RunwayView {
  /** No sales: no line, the reason only. */
  empty: boolean
  horizon: number
  /** The plot's top, units (15 % over the highest point). */
  yMax: number
  /** Units per day, day 0 … horizon (exact, ≥ 0). */
  now: number[]
  after: number[] | null
  coverNow: number | null
  coverAfter: number | null
  /** Units FBA needs to reach the target cover. */
  need: number
  /** The send that goes (min(send, cap)) and what the cap keeps back. */
  sent: number
  capped: number
  /** Days out of stock before the send lands. */
  gapDays: number
  /** Out of stock on the now line: from its first zero day to its last (exclusive end), else null. */
  oos: { from: number; to: number } | null
  /** The zone each line lands in (at its cover day, else at the horizon). */
  zoneNow: RunwayBand | null
  zoneAfter: RunwayBand | null
  bands: { from: number; to: number; band: RunwayBand }[]
  /** `crowded`: the target tick sits within 30 % of the axis of the start or the end; a phone leaves it out (its
   *  words would run into "Day 65" — the target line still draws and says its day). */
  ticks: { day: number; kind: 'start' | 'end' | 'target' | 'minor'; crowded?: boolean }[]
}

const pos = (n: number | null | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0)
const day = (n: number): number => Math.max(0, Math.round(pos(n)))
const r2 = (n: number): number => Math.round(n * 100) / 100

/** ⌈speed × days⌉, the product rounded first so 5.4 × 51 is 275.4 (the `fbaNeed` rule). */
export function unitsFor(speed: number, days: number): number {
  return Math.ceil(Math.round(pos(speed) * pos(days) * 1e6) / 1e6)
}

/** Units per day from day 0 to `horizon`: the value on a day is after that day's arrivals, before its sales. */
export function drawdown(onHand: number, speed: number, arrivals: readonly { day: number; units: number }[], horizon: number): number[] {
  const out: number[] = []
  let s = pos(onHand)
  for (let d = 0; d <= horizon; d++) {
    for (const a of arrivals) if (day(a.day) === d) s += pos(a.units)
    out.push(r2(Math.max(0, s)))
    s = Math.max(0, s - pos(speed))
  }
  return out
}

/** The first day at 0, from day `from`; null when the line stays above 0. */
export function coverDay(line: readonly number[], from = 0): number | null {
  for (let d = Math.max(0, from); d < line.length; d++) if (line[d] <= 0) return d
  return null
}

/** The band a day falls in (the first whose `until` is past it). */
export function bandAt(bands: readonly RunwayBand[], d: number): RunwayBand | null {
  return bands.find((b) => d < b.until) ?? bands[bands.length - 1] ?? null
}

export function runwayView(input: RunwayInput): RunwayView {
  const speed = pos(input.speed)
  const target = day(input.targetDays)
  const inbound = (input.inbound ?? []).map((a) => ({ day: day(a.day), units: pos(a.units) }))
  const want = input.send ? Math.round(pos(input.send.units)) : 0
  const sent = input.cap ? Math.min(want, Math.round(pos(input.cap.units))) : want
  const arrive = input.send ? day(input.send.arriveDay) : 0
  const arrivalsAfter = input.send ? [...inbound, { day: arrive, units: sent }] : inbound
  const bands = [...(input.bands ?? [])].sort((a, b) => a.until - b.until)
  const need = Math.max(0, unitsFor(speed, target) - Math.floor(pos(input.onHand)) - inbound.reduce((a, b) => a + Math.floor(b.units), 0))

  let horizon = day(input.horizon ?? 0)
  if (!horizon) {
    const far = 365
    const probe = drawdown(input.onHand, speed, arrivalsAfter, far)
    const cover = coverDay(probe, input.send ? arrive : 0)
    horizon = Math.min(far, Math.max(target + 14, (cover ?? 0) + 7))
  }
  horizon = Math.max(1, horizon)

  const now = drawdown(input.onHand, speed, inbound, horizon)
  const after = input.send ? drawdown(input.onHand, speed, arrivalsAfter, horizon) : null
  const coverNow = speed > 0 ? coverDay(now) : null
  const coverAfter = after && speed > 0 ? coverDay(after, arrive) : null
  const capped = want - sent
  const top = Math.max(1, ...now, ...(after ?? []), after ? after[Math.min(arrive, horizon)] + capped : 0)
  let oos: RunwayView['oos'] = null
  for (let d = 0; d <= horizon; d++) {
    if (now[d] > 0) continue
    oos = oos ? { from: oos.from, to: Math.min(d + 1, horizon) } : { from: d, to: Math.min(d + 1, horizon) }
  }
  const gapDays = input.send ? (after ?? now).filter((u, d) => d < arrive && u <= 0).length : 0
  const tickDays = [0, Math.round(horizon / 4), target, horizon].filter((v, i, all) => v <= horizon && all.indexOf(v) === i).sort((a, b) => a - b)

  return {
    empty: speed === 0,
    horizon,
    yMax: r2(top * 1.15),
    now,
    after,
    coverNow,
    coverAfter,
    need,
    sent,
    capped,
    gapDays,
    oos: speed > 0 ? oos : null,
    zoneNow: bandAt(bands, coverNow ?? horizon),
    zoneAfter: after ? bandAt(bands, coverAfter ?? horizon) : null,
    bands: bands.map((band, i) => ({ from: i === 0 ? 0 : Math.min(bands[i - 1].until, horizon), to: Math.min(band.until, horizon), band })).filter((b) => b.to > b.from),
    ticks: tickDays.map((d) => {
      const kind = d === 0 ? 'start' : d === horizon ? 'end' : d === target ? 'target' : 'minor'
      return kind === 'target' && horizon > 0 && (d / horizon < 0.3 || (horizon - d) / horizon < 0.3) ? { day: d, kind, crowded: true } : { day: d, kind }
    }),
  }
}

/** The cursor's day after a key: ← → one day, Shift + ← → seven, Home / End the ends; null when the key is not ours. */
export function moveCursor(current: number | null, key: string, shift: boolean, horizon: number): number | null {
  const at = current ?? 0
  const step = shift ? 7 : 1
  switch (key) {
    case 'ArrowLeft': return Math.max(0, at - step)
    case 'ArrowRight': return Math.min(horizon, at + step)
    case 'Home': return 0
    case 'End': return horizon
    default: return null
  }
}

/** A day as a share of the plot's width, % (two decimals). */
export function xPct(d: number, horizon: number): number {
  return horizon > 0 ? r2((d / horizon) * 100) : 0
}

/** Units as a share of the plot's height from the top, % (two decimals). */
export function yPct(units: number, yMax: number): number {
  return yMax > 0 ? r2(((yMax - units) / yMax) * 100) : 100
}

/**
 * 2026-12-14 (ISR v2, boards R04 / R16WindowPhone; lane R look note "phone runway labels sit close together at 390"):
 * the words on the plot at a phone width. At 1440 the tags keep their places; at 390 (a plot of about 340 × 140 px) the
 * oos words sat 2 px over "Now", "After" 4 px over the oos words and the send number on top of "After". At or under this
 * width the chart measures its plot and moves a tag that would touch another by whole lines (`runwayTagLayout`).
 */
export const RUNWAY_PHONE_MAX = 480

/** A tag's box in px (the plot measured): the line height, the least gap between two tags, a character's width. */
export const RUNWAY_TAG_METRICS = { line: 15, gap: 6, char: 6.4, pad: 10 } as const
/** How many lines up or down a tag may move: the 140 px of a phone plot. */
const RUNWAY_TAG_LINES = 6
/** Wider than a phone (2026-12-15): tags may sit close, as drawn at 1440, but never on each other. */
export const RUNWAY_WIDE_METRICS = { ...RUNWAY_TAG_METRICS, gap: 1 } as const

export interface RunwayTagBox {
  key: string
  /** The anchor, px from the plot's left (the tag's `--x`). */
  x: number
  /** The tag's middle, px from the plot's top (its `--y`). */
  y: number
  /** The words to the anchor's right (after `dx`), to its left (`--tx: -100%`), or centred on it. */
  align: 'start' | 'end' | 'center'
  dx?: number
  /** The words' length in characters (width ≈ chars × `char` + `pad`). */
  chars: number
  /** The most width the words get before they wrap (`--room`), px. */
  room?: number
  /** Never moved (the target words at the top): only kept clear of. */
  fixed?: boolean
}

/**
 * A tag's width, and how far it moves sideways to stay inside the plot (2026-12-15): words that would run off the left or
 * the right edge move in by just that much.
 */
export function runwayTagInside(tag: RunwayTagBox, plotWidth: number, metrics: { char: number; pad: number } = RUNWAY_TAG_METRICS): { left: number; width: number; shift: number } {
  const full = tag.chars * metrics.char + metrics.pad
  const width = Math.min(full, tag.room && tag.room > 0 ? tag.room : full, plotWidth)
  const dx = tag.dx ?? 0
  const drawn = tag.align === 'start' ? tag.x + dx : tag.align === 'end' ? tag.x - width + dx : tag.x - width / 2 + dx
  const left = Math.max(0, Math.min(drawn, plotWidth - width))
  return { left, width, shift: left - drawn }
}

/**
 * The tags' places: each tag in the given order (the first wins its place) keeps its own `y` when it
 * keeps `gap` px over and under (1 px beside) every tag already placed, else moves by whole lines (line + gap) — up first, then down — inside the
 * plot; every tag is first moved inside the plot's edges; a tag with no free place within six lines (a phone plot's height) is dropped (null: drawn for a screen reader only). A `fixed` tag
 * keeps its `y`. Returns the new middle `y` per key (sideways: `runwayTagInside`).
 */
export function runwayTagLayout(tags: readonly RunwayTagBox[], plot: { width: number; height: number }, metrics: { line: number; gap: number; char: number; pad: number } = RUNWAY_TAG_METRICS): Map<string, number | null> {
  const out = new Map<string, number | null>()
  const placed: { left: number; right: number; top: number; bottom: number }[] = []
  const linesOf = (tag: RunwayTagBox) => Math.max(1, Math.ceil((tag.chars * metrics.char + metrics.pad) / Math.max(1, runwayTagInside(tag, plot.width, metrics).width) - 1e-9))
  const boxOf = (tag: RunwayTagBox, y: number) => {
    const { left, width } = runwayTagInside(tag, plot.width, metrics)
    const h = linesOf(tag) * metrics.line
    return { left, right: left + width, top: y - h / 2, bottom: y + h / 2 }
  }
  // A hundredth of a pixel of rounding is not a touch: two tags exactly one step apart are clear.
  const past = (from: number, to: number, gap: number = metrics.gap) => from + gap <= to + 0.01
  // Side by side two tags may stand closer than over each other.
  const beside = Math.min(metrics.gap, 1)
  const clear = (b: ReturnType<typeof boxOf>) =>
    placed.every((p) => past(b.right, p.left, beside) || past(p.right, b.left, beside) || past(b.bottom, p.top) || past(p.bottom, b.top))
  const order = [...tags.filter((tag) => tag.fixed), ...tags.filter((tag) => !tag.fixed)]
  for (const tag of order) {
    if (tag.fixed) {
      placed.push(boxOf(tag, tag.y))
      out.set(tag.key, tag.y)
      continue
    }
    const step = metrics.line + metrics.gap
    const half = (linesOf(tag) * metrics.line) / 2
    const own = Math.max(half, Math.min(tag.y, plot.height - half))
    let at: number | null = null
    for (let k = 0; k <= RUNWAY_TAG_LINES && at == null; k++) {
      for (const y of k === 0 ? [own] : [own - k * step, own + k * step]) {
        const b = boxOf(tag, y)
        const inside = k === 0 || (b.top >= 0 && b.bottom <= plot.height)
        if (inside && clear(b)) {
          at = y
          break
        }
      }
    }
    if (at != null) placed.push(boxOf(tag, at))
    out.set(tag.key, at)
  }
  return out
}

/**
 * The axis days whose words would touch another's at this width (2026-12-15): today and the horizon always stay, then the
 * target, then the quarter day.
 */
export function runwayTicksOut(ticks: readonly { day: number; kind: 'start' | 'end' | 'target' | 'minor'; chars: number }[], horizon: number, width: number): Set<number> {
  const out = new Set<number>()
  const kept: { left: number; right: number }[] = []
  for (const kind of ['start', 'end', 'target', 'minor'] as const) {
    for (const tick of ticks.filter((k) => k.kind === kind)) {
      const w = tick.chars * RUNWAY_TAG_METRICS.char
      const x = (xPct(tick.day, horizon) / 100) * width
      const left = kind === 'start' ? x : kind === 'end' ? x - w : x - w / 2
      const free = kept.every((k) => left + w + RUNWAY_TAG_METRICS.gap <= k.left || k.right + RUNWAY_TAG_METRICS.gap <= left)
      if (free || kind === 'start' || kind === 'end') kept.push({ left, right: left + w })
      else out.add(tick.day)
    }
  }
  return out
}

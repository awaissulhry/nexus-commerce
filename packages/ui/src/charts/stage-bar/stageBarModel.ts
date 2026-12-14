/**
 * The rules of `StageBar` (Outbound visual pass D2) — pure, tested in Node. One part, three looks:
 * - `share`: one bar cut into proportional parts, a chip per part under it (the chips are the controls);
 * - `meter`: the same parts against a `max` (the rest is track), with goal / cut-off markers;
 * - `flow`: equal nodes joined by chevrons (the pipeline strip), branch nodes after a divider.
 *
 * Shares are whole percents that add up to 100 (largest remainder, the earlier part first on a tie — the RatingBars
 * rounding). A part with nothing is HELD: no width in the bar, its chip stays and says why. A count below 0 or not
 * finite counts as 0. The keyboard moves one chip / node (← →) or to the ends (Home / End); the row is one Tab stop.
 */

export type StageTone =
  | 'cat-1' | 'cat-2' | 'cat-3' | 'cat-4' | 'cat-5' | 'cat-6'
  | 'seq-1' | 'seq-2' | 'seq-3' | 'seq-4' | 'seq-5'
  | 'good' | 'warn' | 'bad' | 'neutral'

export interface StageInput {
  id: string
  /** null = not read (a flow node shows "—"). */
  value: number | null | undefined
  tone?: StageTone
  heldReason?: string
  /** Flow: the node sits after the divider (Exceptions, On hold, Tracking). */
  branch?: boolean
  /** Meter: track before the next part (a pickup window's place in the day); not a part, not in the words. */
  gap?: boolean
}

const count = (n: number | null | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0)

/** The default tone of the part at `index` when the host names none: the categorical slots in order. */
export function defaultTone(index: number): StageTone {
  return `cat-${(index % 6) + 1}` as StageTone
}

/** Whole percents that add up to 100 (largest remainder; the earlier part first on a tie); all 0 when the sum is 0. */
export function sharePercents(values: readonly number[]): number[] {
  const clean = values.map(count)
  const total = clean.reduce((a, b) => a + b, 0)
  if (total === 0) return clean.map(() => 0)
  const exact = clean.map((n) => (n / total) * 100)
  const pct = exact.map(Math.floor)
  let left = 100 - pct.reduce((a, b) => a + b, 0)
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i)
  for (const { i } of order) {
    if (left <= 0) break
    pct[i] += 1
    left -= 1
  }
  return pct
}

export interface SharePartView {
  id: string
  value: number
  pct: number
  tone: StageTone
  /** Nothing in this part: no width in the bar; the chip stays, `aria-disabled`, and says why. */
  held: boolean
}

export interface ShareView {
  parts: SharePartView[]
  total: number
  /** Every part is 0: one empty line, never a row of zeros. */
  empty: boolean
}

export function shareView(segments: readonly StageInput[]): ShareView {
  const values = segments.map((s) => count(s.value))
  const pct = sharePercents(values)
  const total = values.reduce((a, b) => a + b, 0)
  return {
    parts: segments.map((s, i) => ({ id: s.id, value: values[i], pct: pct[i], tone: s.tone ?? defaultTone(i), held: values[i] === 0 })),
    total,
    empty: total === 0,
  }
}

/** The pick after a chip is pressed: its id, or null when it was the pressed one. A held chip changes nothing. */
export function nextStage(current: string | null | undefined, pressed: string, held = false): string | null {
  if (held) return current ?? null
  return current === pressed ? null : pressed
}

/** The chip / node the keyboard moves to from `index` (← → one, Home / End the ends); null when the key is not ours. */
export function moveStage(index: number, key: string, length: number): number | null {
  if (length === 0) return null
  const last = length - 1
  switch (key) {
    case 'ArrowLeft': return Math.max(0, index - 1)
    case 'ArrowRight': return Math.min(last, index + 1)
    case 'Home': return 0
    case 'End': return last
    default: return null
  }
}

/** The share row's Tab stop: the pressed chip, else the first part that is not held, else the first chip. -1 = none. */
export function shareTabStop(parts: readonly { id: string; held: boolean }[], selected: string | null | undefined): number {
  if (parts.length === 0) return -1
  const pressed = selected == null ? -1 : parts.findIndex((p) => p.id === selected)
  if (pressed >= 0) return pressed
  const first = parts.findIndex((p) => !p.held)
  return first >= 0 ? first : 0
}

// ── meter ──

export interface MeterMarkerInput {
  at: number
  label: string
  tone?: StageTone
}

export interface MeterMarkerView {
  /** Where the tick sits, % of the bar (clamped to 0..100). */
  at: number
  label: string
  tone?: StageTone
  /** Near an end the words keep inside the bar. */
  edge: 'start' | 'end' | null
}

export interface MeterView {
  /** In order; a `gap` part is drawn as track and left out of the words. */
  parts: { id: string; value: number; tone: StageTone; gap: boolean }[]
  /** The sum of the parts. */
  sum: number
  /** max − sum (0 when over). */
  rest: number
  /** The bar's end: max, or the sum when it is over. */
  scale: number
  /** The sum is past max. */
  over: boolean
  /** sum − max when over, else 0. */
  overBy: number
  markers: MeterMarkerView[]
}

export function meterView(segments: readonly StageInput[], max: number | null | undefined, markers: readonly MeterMarkerInput[] = []): MeterView {
  const parts = segments.map((s, i) => ({ id: s.id, value: count(s.value), tone: s.tone ?? defaultTone(i), gap: !!s.gap })).filter((p) => p.value > 0)
  const sum = parts.reduce((a, p) => a + p.value, 0)
  const end = count(max) || sum
  const scale = Math.max(end, sum)
  const over = end > 0 && sum > end
  return {
    parts,
    sum,
    rest: Math.max(0, end - sum),
    scale,
    over,
    overBy: over ? sum - end : 0,
    markers: markers.map((m) => {
      const clamped = Math.min(Math.max(Number.isFinite(m.at) ? m.at : 0, 0), scale)
      const at = scale > 0 ? Math.round((clamped / scale) * 10000) / 100 : 0
      return { at, label: m.label, tone: m.tone, edge: at > 85 ? 'end' : at < 10 ? 'start' : null }
    }),
  }
}

// ── flow ──

export type FlowNodeState = 'ready' | 'zero' | 'loading' | 'unknown'

export interface FlowNodeView {
  id: string
  /** Index in the host's `segments`. */
  source: number
  value: number
  state: FlowNodeState
  branch: boolean
  /** A chevron to the next main node. */
  next: boolean
  /** The first branch node: the divider before it. */
  branchStart: boolean
}

/**
 * The nodes in drawing order: main nodes first (the host's order), then branch nodes. `status` = the whole read
 * ('loading' → every node "…", 'failed' → every node "—"); a node whose own value is null is "—" alone.
 */
export function flowView(segments: readonly StageInput[], status: 'ready' | 'loading' | 'failed' = 'ready'): FlowNodeView[] {
  const indexed = segments.map((s, i) => ({ s, i }))
  const mains = indexed.filter((x) => !x.s.branch)
  const branches = indexed.filter((x) => x.s.branch)
  return [...mains, ...branches].map(({ s, i }, at) => {
    const known = typeof s.value === 'number' && Number.isFinite(s.value)
    const state: FlowNodeState = status === 'loading' ? 'loading' : status === 'failed' || !known ? 'unknown' : count(s.value) === 0 ? 'zero' : 'ready'
    return {
      id: s.id,
      source: i,
      value: count(s.value),
      state,
      branch: !!s.branch,
      next: !s.branch && at < mains.length - 1,
      branchStart: !!s.branch && at === mains.length,
    }
  })
}

/** The flow's Tab stop: the current node, else the first. -1 when there are none. */
export function flowTabStop(nodes: readonly { id: string }[], current: string | null | undefined): number {
  if (nodes.length === 0) return -1
  const at = current == null ? -1 : nodes.findIndex((n) => n.id === current)
  return at >= 0 ? at : 0
}

/** The bracket's grid lines under the nodes `from` … `to` (inclusive); null when either is not a main node. */
export function bracketLines(nodes: readonly { id: string; branch: boolean }[], from: string, to: string): { from: number; to: number } | null {
  const a = nodes.findIndex((n) => n.id === from && !n.branch)
  const b = nodes.findIndex((n) => n.id === to && !n.branch)
  if (a < 0 || b < 0) return null
  return { from: Math.min(a, b) + 1, to: Math.max(a, b) + 2 }
}

/**
 * ISR v2 IN-1 — the Inbound flow strip's model (boards I00, I00P), framework-free so the tests read it in Node.
 *
 * One read, GET /api/fulfillment/inbound/kpis → `strip` (apps/api services/supply/inbound-strip.ts), feeds the strip AND
 * the menu badges, so the two never disagree. Nodes: Expected → In transit → Receiving → Quality check → Done · 30 d;
 * after the divider Late and Problems (tone bad when above 0).
 *
 *   status   loading → every count "…" · failed (no reading yet) → "—" + "Counts not read · Retry" (shared strip)
 *   stale    the last good reading is older than 2 min → "as of 14:52"
 *   clear    none: Inbound has no earned all-clear on the boards
 *
 * Every href is workspace-free; the shell's Link adds the business. A node links only to a page that exists: Quality
 * check goes to `/qc` (IN-11), Problems has no link until `/problems` is live (honest UI).
 */
import type { StageSegment } from '@/design-system/charts/stage-bar'
import { areaStripEnd, isWhole as whole, splitAddress as split } from '../../_area/strip/stripModel'
import { centsWords } from '../../_lib/money'
import { DEFAULT_ARRIVALS_PARAMS, parseArrivalsParams, serializeArrivalsParams, type ArrivalsStage } from '../_lib/inboundParams'
import { INBOUND_ROOT, inboundRoute, type InboundCounts } from '../_lib/inboundRoutes'
import { lateSubWords } from '../_lib/urgentModel'

/** The `strip` block of GET /fulfillment/inbound/kpis. */
export interface InboundStripBody {
  expected: { count: number; dueToday: number }
  inTransit: { count: number; late: number; units: number }
  receiving: { count: number; notStarted: number }
  qc: { units: number; over7d: number }
  done: { count: number; closedShort: number; days: number }
  late: { count: number; oldestDays: number | null }
  /** `atStake` is not there for a person who may not see money: the counts stand all the same. */
  problems: { open: number; atStake?: Array<{ currencyCode: string; cents: number }>; unpriced: number }
  /**
   * X07 — late shipments that carry an Out / Critical SKU (kpis `lateUrgent`, beside `strip`); null = the supply status is
   * off or failed, or not sent: the Late tile then says nothing about it (never a made-up 0).
   */
  lateUrgent?: number | null
}

export type InboundNodeId = 'expected' | 'inTransit' | 'receiving' | 'qc' | 'done' | 'late' | 'problems'

const ok = (o: unknown, keys: string[]) =>
  !!o && typeof o === 'object' && keys.every(k => whole((o as Record<string, unknown>)[k]))

/** The strip block when it has every field the strip draws; else null (a broken answer is a failed read, never zeros). */
export function inboundStripFrom(body: unknown): InboundStripBody | null {
  const s = (body as { strip?: InboundStripBody } | null)?.strip
  if (!s) return null
  if (!ok(s.expected, ['count', 'dueToday']) || !ok(s.inTransit, ['count', 'late', 'units']) || !ok(s.receiving, ['count', 'notStarted'])) return null
  if (!ok(s.qc, ['units', 'over7d']) || !ok(s.done, ['count', 'closedShort', 'days']) || !ok(s.late, ['count'])) return null
  if (!(s.late.oldestDays === null || whole(s.late.oldestDays))) return null
  if (!ok(s.problems, ['open', 'unpriced'])) return null
  const { atStake } = s.problems
  if (atStake !== undefined && !(Array.isArray(atStake) && atStake.every(m => typeof m?.currencyCode === 'string' && whole(m.cents)))) return null
  const lateUrgent = (body as { lateUrgent?: unknown }).lateUrgent
  return { ...s, lateUrgent: whole(lateUrgent) ? lateUrgent : null }
}

/** The menu badges from the same reading: Arrivals = not received yet (Expected + In transit + Receiving). */
export function countsFromStrip(s: InboundStripBody | null): InboundCounts {
  if (!s) return {}
  return { arrivals: s.expected.count + s.inTransit.count + s.receiving.count, qc: s.qc.units, problems: s.problems.open }
}

/** Arrivals at a stage (or the Late filter), workspace-free; the default stage stays a plain `/fulfillment/inbound`. */
export function arrivalsHref(stage: ArrivalsStage, late = false): string {
  const qs = serializeArrivalsParams({ ...DEFAULT_ARRIVALS_PARAMS, stage, late })
  return qs ? `${INBOUND_ROOT}?${qs}` : INBOUND_ROOT
}

/** Is the strip drawn on this (workspace-free) address? Every Inbound page but Receive (a focus screen, I20). */
export function showsInboundStrip(address: string): boolean {
  const { path } = split(address)
  if (path !== INBOUND_ROOT && !path.startsWith(`${INBOUND_ROOT}/`)) return false
  return path !== `${INBOUND_ROOT}/receive` && !path.startsWith(`${INBOUND_ROOT}/receive/`)
}

/** The node of the page on screen (outlined, aria-current), or null. Late wins over the stage (I07). */
export function currentInboundNode(address: string): InboundNodeId | null {
  const { path, q } = split(address)
  if (path === `${INBOUND_ROOT}/qc`) return 'qc'
  if (path === `${INBOUND_ROOT}/problems`) return 'problems'
  if (path !== INBOUND_ROOT) return null
  const state = parseArrivalsParams(q)
  if (state.trash) return null
  if (state.late) return 'late'
  switch (state.stage) {
    case 'expected': return 'expected'
    case 'in-transit': return 'inTransit'
    case 'receiving': return 'receiving'
    case 'done': return 'done'
    default: return null
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "€1,231 at stake" (biggest currency first, € whole); "+ 2 not priced" when some problems have no amount. */
export function atStakeWords(p: InboundStripBody['problems']): string | undefined {
  if (p.open === 0) return undefined
  if (!p.atStake) return 'value hidden'
  const money = p.atStake.filter(m => m.cents > 0).map(m => centsWords(m.cents, m.currencyCode, { decimals: 'whole' }))
  if (money.length === 0) return p.unpriced ? `${p.unpriced} not priced` : undefined
  return `${money.join(' + ')} at stake`
}

/**
 * The strip's nodes. With no reading every count is null ("…" or "—" by the strip's status). `current` = the node of the
 * page on screen: pressing it again shows All stages (I05) — for Late, clears the Late filter (I07).
 */
export function inboundStripSegments(s: InboundStripBody | null, current: InboundNodeId | null = null): StageSegment[] {
  const problemsLive = inboundRoute('problems').live
  const again = (id: InboundNodeId, href: string) => (id === current ? arrivalsHref('all') : href)
  return [
    {
      id: 'expected', label: 'Expected', value: s ? s.expected.count : null, href: again('expected', arrivalsHref('expected')),
      sub: s && s.expected.dueToday ? `${s.expected.dueToday} due today` : undefined,
    },
    {
      id: 'inTransit', label: 'In transit', value: s ? s.inTransit.count : null, href: again('inTransit', arrivalsHref('in-transit')),
      late: s && s.inTransit.late ? s.inTransit.late : undefined,
      sub: s && s.inTransit.count ? plural(s.inTransit.units, 'unit', 'units') : undefined,
    },
    {
      id: 'receiving', label: 'Receiving', value: s ? s.receiving.count : null, href: again('receiving', arrivalsHref('receiving')),
      sub: s && s.receiving.notStarted ? `${s.receiving.notStarted} not started` : undefined,
    },
    {
      id: 'qc', label: 'Quality check', value: s ? s.qc.units : null, href: `${INBOUND_ROOT}/qc`,
      sub: s ? (s.qc.over7d ? `units · ${s.qc.over7d} held > 7 d` : 'units') : undefined,
    },
    {
      id: 'done', label: `Done · ${s?.done.days ?? 30} d`, value: s ? s.done.count : null, href: again('done', arrivalsHref('done')),
      sub: s && s.done.closedShort ? `${s.done.closedShort} closed short` : undefined,
    },
    {
      id: 'late', label: 'Late', value: s ? s.late.count : null, branch: true, href: again('late', arrivalsHref('all', true)),
      tone: s && s.late.count > 0 ? 'bad' : undefined,
      // X07: "oldest 5 d · 1 urgent" when late shipments carry an Out / Critical SKU.
      sub: s ? lateSubWords(s.late, s.lateUrgent) : undefined,
    },
    {
      id: 'problems', label: 'Problems', value: s ? s.problems.open : null, branch: true,
      href: problemsLive ? `${INBOUND_ROOT}/problems` : undefined,
      tone: s && s.problems.open > 0 ? 'bad' : undefined,
      sub: s ? atStakeWords(s.problems) : undefined,
    },
  ]
}

/** What the end of the strip says (the shared `areaStripEnd`): failed with no reading, stale past 2 min; no all-clear. */
export function inboundStripEnd(s: InboundStripBody | null, opts: { failed: boolean; readAt: number | null; now: number }) {
  return areaStripEnd(!!s, opts, () => null)
}

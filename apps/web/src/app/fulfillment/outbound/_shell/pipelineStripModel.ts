/**
 * Outbound visual pass (P1 §1, boards V01PipelineStrip + V01PipelineStripPhone) — the pipeline strip's model, framework-free
 * so the tests read it in Node.
 *
 * One read, GET /api/fulfillment/outbound/pipeline (counts only), feeds the strip AND the menu badges, so the two never
 * disagree. Each status sits in exactly one main node; Exceptions, On hold and Tracking are branches after the divider.
 *
 *   status   loading → every count "…" · failed (no reading yet) → every count "—" + "Counts not read · Retry"
 *   stale    the last good reading is older than 2 min (a later read failed) → "as of 14:52" at the end
 *   clear    Queue → Label printed all 0, Exceptions 0 AND /today shipped > 0 → "All out today · 23 parcels shipped" (earned; parcels, as the
 *            queue's Today bar counts due orders);
 *            zeros with nothing shipped today show plain zeros, no praise.
 *
 * Every href here is workspace-free; the shell's Link adds the business.
 */
import type { StageSegment } from '@/design-system/charts/stage-bar'
import { OUTBOUND_ROOT } from './outbound-nav'
import type { OutboundCounts } from './outboundCounts'

export interface PipelineNodeCount { count: number; late: number | null }

/** The fields of GET /fulfillment/outbound/pipeline the web reads. */
export interface OutboundPipelineBody {
  generatedAt: string
  nodes: {
    queue: PipelineNodeCount
    toPick: PipelineNodeCount
    toPack: PipelineNodeCount
    packedNoLabel: PipelineNodeCount
    labelPrinted: PipelineNodeCount
    onTheWay: PipelineNodeCount
    delivered: PipelineNodeCount & { since: string; days: number }
    exceptions: PipelineNodeCount
    /** orders = the Ship queue's On hold tab (= Pack's Problem shelf); parcels = held parcels with no held order (R-V7). */
    onHold: { orders: number; parcels: number }
    tracking: { failed: number; waiting: number }
  }
  tabs: { labelToBuy: number; labelPrinted: number; inTransit: number; delivered: number; exceptions: number }
  /** Why each exception is one (Σ = the Exceptions tab); `byReason` null past the read's row cap. Older API: absent. */
  exceptions?: { total: number; byReason: Partial<Record<string, number>> | null }
}

export type StripNodeId =
  | 'queue' | 'toPick' | 'toPack' | 'packed' | 'labelPrinted' | 'onTheWay' | 'delivered'
  | 'exceptions' | 'onHold' | 'tracking'

/** Older than this, the strip says "as of hh:mm". */
export const STALE_AFTER_MS = 2 * 60_000

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const node = (v: unknown): v is PipelineNodeCount => {
  const n = v as PipelineNodeCount | null
  return !!n && whole(n.count) && (n.late === null || whole(n.late))
}

/** The body when it has every field the strip draws; else null (a broken answer is a failed read, never zeros). */
export function pipelineFrom(body: unknown): OutboundPipelineBody | null {
  const b = body as OutboundPipelineBody | null
  const n = b?.nodes
  if (!b || typeof b.generatedAt !== 'string' || !n) return null
  const mains = [n.queue, n.toPick, n.toPack, n.packedNoLabel, n.labelPrinted, n.onTheWay, n.delivered, n.exceptions]
  if (!mains.every(node)) return null
  if (!whole(n.onHold?.orders) || !whole(n.onHold?.parcels) || !whole(n.tracking?.failed) || !whole(n.tracking?.waiting)) return null
  if (!b.tabs || !whole(b.tabs.labelToBuy)) return null
  return b
}

/** The shipped-today count from GET /fulfillment/outbound/today (`done.shipped`), or undefined. */
export function shippedTodayFrom(body: unknown): number | undefined {
  const v = (body as { done?: { shipped?: unknown } } | null)?.done?.shipped
  return whole(v) ? v : undefined
}

/** The menu badges from the same reading: Ship queue = the Queue node, Shipments = Label to buy, Tracking = failed. */
export function countsFromPipeline(p: OutboundPipelineBody | null): OutboundCounts {
  if (!p) return {}
  return { shipQueue: p.nodes.queue.count, labelToBuy: p.tabs.labelToBuy, trackingFailed: p.nodes.tracking.failed }
}

const SHIPMENTS = `${OUTBOUND_ROOT}/shipments`

/** Split a workspace-free address into its path (no trailing slash) and its query. */
function split(address: string): { path: string; q: URLSearchParams } {
  const [path, query = ''] = address.split('#')[0].split('?')
  return { path: path.replace(/\/+$/, '') || '/', q: new URLSearchParams(query) }
}

/**
 * Is the strip drawn on this (workspace-free) address? Every Outbound page but FBA (its own flow) and the pack station
 * (a focus screen, P1 §3.4).
 */
export function showsStrip(address: string): boolean {
  const { path } = split(address)
  if (path !== OUTBOUND_ROOT && !path.startsWith(`${OUTBOUND_ROOT}/`)) return false
  if (path === `${OUTBOUND_ROOT}/fba` || path.startsWith(`${OUTBOUND_ROOT}/fba/`)) return false
  if (path.startsWith(`${OUTBOUND_ROOT}/pack/`)) return false
  return true
}

/** The node of the page on screen (outlined, aria-current), or null. */
export function currentNode(address: string): StripNodeId | null {
  const { path, q } = split(address)
  const tab = q.get('tab')
  if (path === OUTBOUND_ROOT) return tab === 'held' ? 'onHold' : tab === 'snoozed' ? null : 'queue'
  if (path === `${OUTBOUND_ROOT}/pick-list`) return 'toPick'
  if (path === `${OUTBOUND_ROOT}/pack`) return 'toPack'
  if (path === `${OUTBOUND_ROOT}/tracking`) return 'tracking'
  if (path === SHIPMENTS) {
    switch (tab ?? 'label_to_buy') {
      case 'label_to_buy': return 'packed'
      case 'label_printed': return 'labelPrinted'
      case 'in_transit': return 'onTheWay'
      case 'delivered': return 'delivered'
      case 'exceptions': return 'exceptions'
      default: return null
    }
  }
  return null
}

/** Shipments › Label to buy lumps To pick + To pack + Packed: the bracket under those nodes says so. */
export function bracketFor(address: string, p: OutboundPipelineBody | null): { from: string; to: string; count: number | null } | null {
  const { path, q } = split(address)
  if (path !== SHIPMENTS || (q.get('tab') ?? 'label_to_buy') !== 'label_to_buy') return null
  return { from: 'toPick', to: 'packed', count: p ? p.tabs.labelToBuy : null }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The strip's nodes. With no reading every count is null ("…" or "—" by the strip's status). */
export function stripSegments(p: OutboundPipelineBody | null): StageSegment[] {
  const n = p?.nodes
  const count = (x: PipelineNodeCount | undefined) => (x ? x.count : null)
  const late = (x: PipelineNodeCount | undefined) => (x && x.late ? x.late : undefined)
  // R-V7: every hold once — a held order's own held parcel is not in `parcels` (the API counts it on the order).
  const held = n ? n.onHold.orders + n.onHold.parcels : null
  const tracking = n ? n.tracking.failed + n.tracking.waiting : null
  return [
    { id: 'queue', label: 'Queue', value: count(n?.queue), late: late(n?.queue), href: OUTBOUND_ROOT },
    { id: 'toPick', label: 'To pick', value: count(n?.toPick), late: late(n?.toPick), href: `${OUTBOUND_ROOT}/pick-list` },
    { id: 'toPack', label: 'To pack', value: count(n?.toPack), late: late(n?.toPack), href: `${OUTBOUND_ROOT}/pack` },
    { id: 'packed', label: 'Packed, no label', value: count(n?.packedNoLabel), late: late(n?.packedNoLabel), href: `${SHIPMENTS}?stage=packed` },
    { id: 'labelPrinted', label: 'Label printed', value: count(n?.labelPrinted), late: late(n?.labelPrinted), href: `${SHIPMENTS}?tab=label_printed` },
    { id: 'onTheWay', label: 'On the way', value: count(n?.onTheWay), href: `${SHIPMENTS}?tab=in_transit` },
    { id: 'delivered', label: `Delivered · ${n?.delivered.days ?? 7} d`, value: count(n?.delivered), href: `${SHIPMENTS}?tab=delivered` },
    {
      id: 'exceptions', label: 'Exceptions', value: count(n?.exceptions), branch: true, href: `${SHIPMENTS}?tab=exceptions`,
      tone: n && n.exceptions.count > 0 ? 'bad' : undefined,
    },
    {
      id: 'onHold', label: 'On hold', value: held, branch: true, href: `${OUTBOUND_ROOT}?tab=held`,
      sub: n && held
        ? [plural(n.onHold.orders, 'order', 'orders'), n.onHold.parcels ? plural(n.onHold.parcels, 'more parcel', 'more parcels') : ''].filter(Boolean).join(' · ')
        : undefined,
    },
    {
      id: 'tracking', label: 'Tracking', value: tracking, branch: true, href: `${OUTBOUND_ROOT}/tracking`,
      tone: n && n.tracking.failed > 0 ? 'bad' : undefined,
      sub: n && tracking ? `${n.tracking.failed} failed · ${n.tracking.waiting} waiting` : undefined,
    },
  ]
}

/** All clear is a candidate (then /today is read): Queue → Label printed and Exceptions are all 0. */
export function allClearCandidate(p: OutboundPipelineBody | null): boolean {
  if (!p) return false
  const n = p.nodes
  return [n.queue, n.toPick, n.toPack, n.packedNoLabel, n.labelPrinted, n.exceptions].every((x) => x.count === 0)
}

export type StripEnd =
  | { kind: 'failed' }
  | { kind: 'stale'; at: string }
  | { kind: 'clear'; shipped: number }
  | null

/** "14:52" in Rome time (the business's day). */
export function romeClock(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

/**
 * What the end of the strip says. `readAt` = when the shown reading arrived (ms); `failed` = the last read failed.
 * Failed with no reading → failed; a reading older than 2 min → stale (the honest age wins over praise); then the earned
 * all-clear; else nothing.
 */
export function stripEnd(p: OutboundPipelineBody | null, opts: { failed: boolean; readAt: number | null; now: number; shippedToday?: number }): StripEnd {
  if (!p) return opts.failed ? { kind: 'failed' } : null
  if (opts.readAt !== null && opts.now - opts.readAt > STALE_AFTER_MS) return { kind: 'stale', at: romeClock(new Date(opts.readAt).toISOString()) }
  if (allClearCandidate(p) && opts.shippedToday !== undefined && opts.shippedToday > 0) return { kind: 'clear', shipped: opts.shippedToday }
  return null
}

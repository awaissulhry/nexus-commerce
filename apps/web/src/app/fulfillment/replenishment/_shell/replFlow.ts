/**
 * ISR v2 RE-1 — the Replenishment buying-flow strip's model (board R00), framework-free so the tests read it in Node.
 *
 * One read, GET /api/fulfillment/replenishment/flow, feeds the strip AND the menu badges, so the two never disagree.
 *
 *   To decide → Draft POs → Sent → On the way → Received · 7 d   |   Work orders · Dismissed · 14 d (apart, after the divider)
 *
 * Each node opens the page that lists it (workspace-free hrefs; the shell's Link adds the business). A node with no page
 * yet is not a link (honest UI). Money: € first, full euros ("€18,240"); a foreign-currency PO
 * is never summed into it ("+1 in another currency").
 */
import type { StageSegment } from '@/design-system/charts/stage-bar'
import { areaStripEnd, isWhole as whole, splitAddress, type StripEndOf } from '../../_area/strip/stripModel'
import { REPL_ROOT, type ReplCounts } from '../_lib/replRoutes'

export const REPL_FLOW_PATH = '/api/fulfillment/replenishment/flow'

interface Money { count: number; eurCents: number; foreignCount: number }

/** The fields of GET /fulfillment/replenishment/flow the web reads. */
export interface ReplFlowBody {
  /** `critical` counts Out + Critical in the supply status. */
  toDecide: { count: number; critical: number; suppliers: number }
  drafts: Money
  sent: Money & { late: number }
  onTheWay: { count: number; nextExpectedAt: string | null }
  received7d: { count: number }
  workOrders: { count: number }
  dismissed14d: { count: number }
  readAt: string
}

export type ReplNodeId = 'toDecide' | 'drafts' | 'sent' | 'onTheWay' | 'received' | 'workOrders' | 'dismissed'

const money = (m: unknown): m is Money => {
  const x = m as Money | null
  return !!x && whole(x.count) && Number.isInteger(x.eurCents) && whole(x.foreignCount)
}

/** The body when it has every field the strip draws; else null (a broken answer is a failed read, never zeros). */
export function replFlowFrom(body: unknown): ReplFlowBody | null {
  const b = body as ReplFlowBody | null
  if (!b || typeof b.readAt !== 'string') return null
  if (!b.toDecide || !whole(b.toDecide.count) || !whole(b.toDecide.critical) || !whole(b.toDecide.suppliers)) return null
  if (!money(b.drafts) || !money(b.sent) || !whole(b.sent.late)) return null
  if (!b.onTheWay || !whole(b.onTheWay.count) || !(b.onTheWay.nextExpectedAt === null || typeof b.onTheWay.nextExpectedAt === 'string')) return null
  if (![b.received7d, b.workOrders, b.dismissed14d].every(n => !!n && whole(n.count))) return null
  return b
}

/** The menu badges from the same reading: Suggestions = To decide, By supplier = suppliers with something to order. */
export function countsFromFlow(f: ReplFlowBody | null): ReplCounts {
  if (!f) return {}
  return { toDecide: f.toDecide.count, suppliers: f.toDecide.suppliers }
}

/** "€18,240" — full euros, never "€18.2k" (R01: the live format showed €100k–€999k 10× too big). */
export function euros(cents: number): string {
  return `€${Math.round(cents / 100).toLocaleString('en-GB')}`
}

/** A node's money line: "€18,240", "€18,240 + 1 in USD/…", or only the foreign count. */
export function moneyLine(m: Money): string | undefined {
  if (!m.count) return undefined
  const other = m.foreignCount ? `${m.foreignCount} in another currency` : ''
  if (m.foreignCount === m.count) return other
  return other ? `${euros(m.eurCents)} + ${other}` : euros(m.eurCents)
}

/** "18 Dec" in Rome time. */
export function shortDay(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short' }).format(new Date(iso))
}

const PO = '/fulfillment/purchase-orders'
const INBOUND = '/fulfillment/inbound'

/** The node of the page on screen (outlined, aria-current), or null. */
/** By supplier › Made in house: the work orders (RE-4, board R09). */
const WORK_ORDERS_PATH = `${REPL_ROOT}/by-supplier`

export function currentNode(address: string): ReplNodeId | null {
  const { path, q } = splitAddress(address)
  if (path === REPL_ROOT) return (q.get('filter') ?? '').toUpperCase() === 'DISMISSED' ? 'dismissed' : 'toDecide'
  if (path === WORK_ORDERS_PATH && q.get('view') === 'in-house') return 'workOrders'
  return null
}

/** The strip's nodes. With no reading every count is null ("…" or "—" by the strip's status). */
export function flowSegments(f: ReplFlowBody | null): StageSegment[] {
  return [
    {
      id: 'toDecide', label: 'To decide', value: f ? f.toDecide.count : null, href: `${REPL_ROOT}?filter=NEEDS_REORDER`,
      sub: f && f.toDecide.critical ? `${f.toDecide.critical} out or critical` : undefined,
      tone: f && f.toDecide.critical ? 'bad' : undefined,
    },
    { id: 'drafts', label: 'Draft POs', value: f ? f.drafts.count : null, href: `${PO}?status=DRAFT`, sub: f ? moneyLine(f.drafts) : undefined },
    {
      id: 'sent', label: 'Sent', value: f ? f.sent.count : null, href: `${PO}?status=SUBMITTED`,
      late: f && f.sent.late ? f.sent.late : undefined, sub: f ? moneyLine(f.sent) : undefined,
    },
    {
      id: 'onTheWay', label: 'On the way', value: f ? f.onTheWay.count : null, href: `${INBOUND}?status=IN_TRANSIT`,
      sub: f?.onTheWay.nextExpectedAt ? `next ${shortDay(f.onTheWay.nextExpectedAt)}` : undefined,
    },
    { id: 'received', label: 'Received · 7 d', value: f ? f.received7d.count : null, href: `${INBOUND}?status=RECEIVED` },
    { id: 'workOrders', label: 'Work orders', value: f ? f.workOrders.count : null, branch: true, href: `${WORK_ORDERS_PATH}?view=in-house` },
    { id: 'dismissed', label: 'Dismissed', value: f ? f.dismissed14d.count : null, branch: true, href: `${REPL_ROOT}?filter=DISMISSED`, sub: f ? '14 d' : undefined },
  ]
}

/** The strip's end: failed, stale "as of", else nothing (Replenishment earns no all-clear words on R00). */
export function flowEnd(f: ReplFlowBody | null, opts: { failed: boolean; readAt: number | null; now: number }): StripEndOf<never> {
  return areaStripEnd(!!f, opts, () => null)
}

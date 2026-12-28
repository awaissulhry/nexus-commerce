/**
 * ISR v2 RE-1 — the Replenishment buying-flow strip's model (board R00), framework-free so the tests read it in Node.
 *
 * One read, GET /api/fulfillment/replenishment/flow, feeds the strip AND the menu badges, so the two never disagree.
 *
 *   To decide → Draft POs → Sent → On the way → Received · 7 d   |   Work orders · Dismissed · 14 d (apart, after the divider)
 *
 * Each node opens the page that lists it (workspace-free hrefs; the shell's Link adds the business). A node with no page
 * yet is not a link (honest UI). Draft POs, Sent, On the way and Received count what Purchase orders shows in the same view:
 * one read of the states (M9: the strip and the list said different numbers).
 */
import type { StageSegment } from '@/design-system/charts/stage-bar'
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { areaStripEnd, isWhole as whole, splitAddress, type StripEndOf } from '../../_area/strip/stripModel'
import { REPL_ROOT, type ReplCounts } from '../_lib/replRoutes'

export const REPL_FLOW_PATH = '/api/fulfillment/replenishment/flow'

/** `eurCents` is not there for a person who may not see what we pay. */
interface Money { count: number; eurCents?: number; foreignCount: number; notSent?: number; notOpened?: number }

/** The fields of GET /fulfillment/replenishment/flow the web reads. */
export interface ReplFlowBody {
  /** `critical` counts Out + Critical in the supply status. */
  toDecide: { count: number; critical: number; suppliers: number }
  drafts: Money
  sent: Money & { late: number }
  onTheWay: { count: number; nextExpectedAt: string | null; late?: number }
  received7d: { count: number; pieces?: number }
  workOrders: { count: number }
  dismissed14d: { count: number }
  readAt: string
}

export type ReplNodeId = 'toDecide' | 'drafts' | 'sent' | 'onTheWay' | 'received' | 'workOrders' | 'dismissed'

const money = (m: unknown): m is Money => {
  const x = m as Money | null
  return !!x && whole(x.count) && (isHidden(x.eurCents) || Number.isInteger(x.eurCents)) && whole(x.foreignCount)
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

/** The menu badges from the same reading: Suggestions = To decide, Purchase orders = to send, Suppliers = with something to order. */
export function countsFromFlow(f: ReplFlowBody | null): ReplCounts {
  if (!f) return {}
  return { toDecide: f.toDecide.count, toSend: f.drafts.count, suppliers: f.toDecide.suppliers }
}

/** "€18,240" — full euros, never "€18.2k" (R01: the live format showed €100k–€999k 10× too big). */
export function euros(cents: number | undefined): string {
  // Kept back by the server, or a sum of something that was: "Hidden", never €NaN.
  if (cents === undefined || Number.isNaN(cents)) return HIDDEN_WORD
  return `€${Math.round(cents / 100).toLocaleString('en-GB')}`
}

/** "Mon 11 Jan" in Rome time. */
export function nextDay(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso)).replace(',', '')
}

const PO = `${REPL_ROOT}/purchase-orders`
const SUPPLIERS = `${REPL_ROOT}/suppliers`

/** The node of the page on screen (outlined, aria-current), or null. Purchase orders: the view that holds the node's orders. */
const PO_NODES: Record<string, ReplNodeId> = { 'to-send': 'drafts', 'with-supplier': 'sent', 'on-the-way': 'onTheWay', received: 'received' }

export function currentNode(address: string): ReplNodeId | null {
  const { path, q } = splitAddress(address)
  if (path === REPL_ROOT) return (q.get('filter') ?? '').toUpperCase() === 'DISMISSED' ? 'dismissed' : 'toDecide'
  if (path === PO) return PO_NODES[q.get('view') ?? 'to-send'] ?? null
  if (path === SUPPLIERS && q.get('view') === 'made') return 'workOrders'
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
    {
      id: 'drafts', label: 'Draft POs', value: f ? f.drafts.count : null, href: `${PO}?view=to-send`,
      sub: f?.drafts.notSent ? `${f.drafts.notSent} could not be sent` : undefined, tone: f?.drafts.notSent ? 'bad' : undefined,
    },
    { id: 'sent', label: 'Sent', value: f ? f.sent.count : null, href: `${PO}?view=with-supplier`, sub: f?.sent.notOpened ? `${f.sent.notOpened} not opened` : undefined },
    {
      id: 'onTheWay', label: 'On the way', value: f ? f.onTheWay.count : null, href: `${PO}?view=on-the-way`, late: f?.onTheWay.late || undefined,
      sub: f?.onTheWay.nextExpectedAt ? `next ${nextDay(f.onTheWay.nextExpectedAt)}` : undefined,
    },
    { id: 'received', label: 'Received · 7 d', value: f ? f.received7d.count : null, href: `${PO}?view=received`, sub: f?.received7d.pieces ? `${f.received7d.pieces.toLocaleString('en-GB')} ${f.received7d.pieces === 1 ? 'piece' : 'pieces'}` : undefined },
    { id: 'workOrders', label: 'Work orders', value: f ? f.workOrders.count : null, branch: true, href: `${SUPPLIERS}?view=made` },
    { id: 'dismissed', label: 'Dismissed', value: f ? f.dismissed14d.count : null, branch: true, href: `${REPL_ROOT}?filter=DISMISSED`, sub: f ? '14 d' : undefined },
  ]
}

/** The strip's end: failed, stale "as of", else nothing (Replenishment earns no all-clear words on R00). */
export function flowEnd(f: ReplFlowBody | null, opts: { failed: boolean; readAt: number | null; now: number }): StripEndOf<never> {
  return areaStripEnd(!!f, opts, () => null)
}

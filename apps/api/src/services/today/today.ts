/**
 * Today's list: every kind of work that waits, most urgent first. It counts NOTHING itself: each line asks the read of its own
 * area, the one that feeds the menu and that area's page, so the numbers cannot disagree.
 *
 * Each line stands alone. One that breaks, or takes longer than LINE_MS, says "Not read" with no number, and the others are
 * there. A line with nothing to do leaves the list and stands in "All good". A person without the right for an area sees the
 * line without its number. READ ONLY.
 */
import type { OrderRow } from '@nexus/shared/orders'
import type { TodayExample, TodayLayout, TodayLine, TodayLineId, TodayPart, TodayView } from '@nexus/shared/today'
import { TODAY_LINES, TODAY_PARTS } from '@nexus/shared/today'
import type { Tone } from '@nexus/shared/messages'
import prisma from '../../db.js'
import type { Viewer } from '../../lib/auth/viewer.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { workspaceKey } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { allOrders as purchaseOrders } from '../buying/order-list.js'
import { trackingUploadCounts } from '../fulfillment/tracking-upload-read.service.js'
import { SIGN_IN_ENDED } from '../messages/source-health.js'
import { listThreads } from '../messages/thread-read.js'
import { addDays, businessPlace, dayOf } from '../numbers/period.js'
import { needsYou } from '../orders/needs-you.js'
import { channelLabel } from '../pim/matrix-cells.js'
import { readReplenishmentFlow } from '../replenishment/flow-counts.service.js'
import { returnsCommandCenter } from '../returns/return-read.service.js'
import { reviewsNeedReplyCount } from '../reviews/review-counts.service.js'

const LINE_MS = 6_000
const WAITING_SHOWN = 5
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

type Found = Pick<TodayLine, 'count' | 'tone' | 'words'> & { examples?: TodayExample[]; button?: TodayLine['button'] }

const NAMES: Record<TodayLineId, { label: string; good: string; right: string }> = {
  ship: { label: 'Orders to ship today', good: 'orders to ship', right: 'outbound.view' }, waits: { label: 'Orders that wait for you', good: 'waiting orders', right: 'orders.view' }, messages: { label: 'Messages to answer', good: 'messages', right: 'messages.view' },
  signins: { label: 'Sign-ins that ended', good: 'sign-ins', right: 'pages.settings.integrations' }, channels: { label: 'Channel problems', good: 'channels', right: 'listings.view' }, returns: { label: 'Returns and refunds', good: 'returns and refunds', right: 'returns.view' },
  prices: { label: 'Prices below the floor', good: 'prices', right: 'pricing.view' }, buy: { label: 'Buy now', good: 'stock to buy', right: 'replenishment.view' }, suppliers: { label: 'Orders to suppliers', good: 'orders to suppliers', right: 'po.view' }, approvals: { label: 'Approvals', good: 'approvals', right: 'pages.dashboard' },
  reviews: { label: 'Reviews to answer', good: 'reviews', right: 'reviews.view' }, tracking: { label: 'Tracking numbers that were not sent', good: 'tracking numbers', right: 'outbound.view' },
}
const RANK: Record<Tone, number> = { danger: 0, warning: 1, info: 2, neutral: 3, success: 4 }

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try { return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${LINE_MS / 1000} seconds`)), LINE_MS) })]) } finally { clearTimeout(timer) }
}

/**
 * What to buy needs the stock of every product judged: most of a second, and it changes with the stock, not with a click. So the
 * last answer (at most 10 minutes old) is shown at once, and one older than a minute is read again behind it.
 */
type Flow = Awaited<ReturnType<typeof readReplenishmentFlow>>
const flows = new WorkspaceCache<'flow', { at: number; read: Promise<Flow> }>(1)
function buyingFlow(now: Date): Promise<Flow> {
  const held = flows.get('flow')
  const age = held ? now.getTime() - held.at : Infinity
  if (held && age < 60_000) return held.read
  const read = readReplenishmentFlow(now)
  const next = { at: now.getTime(), read }
  read.then(() => flows.set('flow', next), () => undefined)
  if (held && age < 600_000) return held.read
  flows.set('flow', next)
  read.catch(() => { if (flows.get('flow') === next) flows.delete('flow') })
  return read
}

/** GET /api/today */
export async function today(viewer: Viewer, now = new Date()): Promise<TodayView> {
  const { timeZone } = await businessPlace()
  const may = (id: TodayLineId) => viewer.can(NAMES[id].right)
  // Two lines and the rows come from one read each: orders (ship, waits) and buying (suppliers, the next 7 days).
  const orders = may('waits') || may('ship') ? inTime(needsYou(viewer, {}, now)) : null
  const buying = may('suppliers') ? inTime(purchaseOrders(now)) : null
  const back = may('returns') ? inTime(returnsCommandCenter()) : null
  const flow = may('buy') ? inTime(buyingFlow(now)) : null
  for (const shared of [orders, buying, back, flow]) shared?.catch(() => undefined) // each line reports it for itself

  const reads: Record<TodayLineId, () => Promise<Found>> = {
    async ship() {
      const { top } = (await orders)!
      return {
        count: top.today, tone: top.late ? 'danger' : 'warning', words: [top.late ? `${top.late} ${top.late === 1 ? 'is' : 'are'} late` : null, top.canGo === null ? 'The stock could not be read' : `${top.canGo.count} can get ${top.canGo.count === 1 ? 'its' : 'their'} label now`].filter(Boolean).join('. '),
        button: { label: top.canGo?.count ? `Print ${many(top.canGo.count, 'label')}` : 'Open the ship queue', href: '/fulfillment/outbound' },
      }
    },
    async waits() {
      const view = (await orders)!
      const mine = view.rows.filter((r) => r.need?.turn === 'YOU')
      return { count: view.count, tone: mine[0]?.need?.tone ?? 'neutral', words: view.chips.slice(0, 3).map((c) => `${c.label} ${c.count}`).join(' · '), examples: mine.slice(0, 2).map((r) => ({ words: r.need!.title, detail: `${r.channelName} ${r.number}`, tone: r.need!.tone, href: `/orders?show=order&id=${r.id}`, at: r.need!.by })), button: { label: `Open the ${many(view.count, 'order')}`, href: '/orders' } }
    },
    async messages() {
      const { counts, rows } = await listThreads({ view: 'answer', sort: 'urgent' }, now)
      return {
        count: counts.answer, tone: counts.red ? 'danger' : 'warning', words: counts.red ? `${counts.red} ${counts.red === 1 ? 'is' : 'are'} late or did not go out` : 'Nobody waits too long yet',
        examples: rows.slice(0, 2).map((r) => ({ words: `${r.buyer} · ${channelLabel(r.channel)}`, detail: r.clock?.words ?? null, tone: r.hasFailed ? 'danger' : r.clock?.tone ?? 'neutral', href: `/messages?chat=${r.id}`, at: r.clock?.answerBy ?? null })), button: { label: 'Open messages', href: '/messages' },
      }
    },
    async signins() {
      const rows = await prisma.channelConnection.findMany({ where: { isActive: true, authStatus: { in: SIGN_IN_ENDED } }, orderBy: { channelType: 'asc' }, select: { id: true, channelType: true, displayName: true } })
      return { count: rows.length, tone: 'danger', words: 'Nothing comes in or goes out there until somebody signs in again', examples: rows.slice(0, 2).map((r) => ({ words: channelLabel(r.channelType), detail: r.displayName, tone: 'danger', href: '/settings/channels', at: null })), button: { label: 'Sign in again', href: '/settings/channels' } }
    },
    async channels() {
      const groups = (await (await import('../channel-desk/faults.js')).readFaults({ now })).filter((g) => g.state === 'open')
      return { count: groups.length, tone: 'warning', words: `${many(groups.reduce((n, g) => n + g.members.length, 0), 'change')} did not arrive at a channel`, examples: groups.slice(0, 2).map((g) => ({ words: channelLabel(g.channel), detail: g.words?.text.slice(0, 140) ?? null, tone: 'warning', href: '/channels', at: null })), button: { label: 'Fix', href: '/channels' } }
    },
    async returns() {
      // One line for goods and money: a refund can be late by law while its goods still wait for a look. The number is the one
      // of the Returns page, each return counted once.
      const { queues: q } = (await back)!
      const [unsure, pay, look] = [q.refundUnknown + q.refundFailed, q.toRefund + q.payOnChannel, q.awaitingInspection + q.inspecting]
      return {
        count: q.needAction, tone: q.refundOverdue || unsure ? 'danger' : 'warning', button: q.refundOverdue ? { label: 'Pay back', href: '/fulfillment/returns?queue=refund-late' } : { label: 'Check', href: '/fulfillment/returns' },
        words: [q.refundOverdue ? `${q.refundOverdue} ${q.refundOverdue === 1 ? 'buyer waits' : 'buyers wait'} too long for the money` : null, unsure ? `${unsure} ${unsure === 1 ? 'refund' : 'refunds'} did not go out, or nobody knows` : null, pay ? `${pay} to pay back` : null, look ? `${look} here to look at` : null, q.awaitingApproval ? `${q.awaitingApproval} to agree to` : null].filter(Boolean).slice(0, 3).join('. '),
      }
    },
    async prices() {
      const { counts } = await (await import('../pricing/prices/prices-read.js')).priceTable({ now })
      return { count: counts.needs.UNDER, tone: 'danger', words: 'Each sale there brings less than you decided', button: { label: `Fix ${many(counts.needs.UNDER, 'price')}`, href: '/pricing?need=UNDER' } }
    },
    async buy() {
      const { toDecide } = (await flow)!
      return { count: toDecide.count, tone: toDecide.critical ? 'danger' : 'neutral', words: toDecide.critical ? `${toDecide.critical} ${toDecide.critical === 1 ? 'is' : 'are'} out or almost out` : 'Nothing is out yet', button: { label: 'Open the buy list', href: '/fulfillment/replenishment' } }
    },
    async suppliers() {
      const live = (await buying)!.filter((e) => !e.po.deletedAt)
      const late = live.filter((e) => e.facts.due.lateDays > 0).sort((a, b) => b.facts.due.lateDays - a.facts.due.lateDays)
      const unsent = live.filter((e) => e.facts.group === 'to-send')
      return {
        count: late.length + unsent.length, tone: late.length ? 'warning' : 'neutral', words: [late.length ? `${late.length} late` : null, unsent.length ? `${unsent.length} not sent yet` : null].filter(Boolean).join('. '),
        examples: late.slice(0, 2).map((e) => ({ words: `${e.po.poNumber} is ${many(e.facts.due.lateDays, 'day')} late`, detail: null, tone: 'warning', href: `/fulfillment/replenishment/purchase-orders?order=${e.po.id}`, at: null })), button: { label: 'Open the orders', href: '/fulfillment/replenishment/purchase-orders' },
      }
    },
    async approvals() {
      const count = await (await import('../agent-fleet/approval-queue.service.js')).approvalsNeedYouCount()
      return { count, tone: 'warning', words: 'They wait for your yes or no', button: { label: 'Decide', href: '/approvals' } }
    },
    async reviews() { return { count: await reviewsNeedReplyCount(), tone: 'neutral', words: 'Buyers read your answer', button: { label: 'Answer', href: '/marketing/reviews/inbox' } } },
    async tracking() {
      const counts = await trackingUploadCounts({}, now)
      return { count: counts.failed + counts.dead + counts.missing, tone: 'danger', words: 'The channel does not know that the parcel left', button: { label: 'Send again', href: '/fulfillment/outbound/tracking' } }
    },
  }

  const read = await Promise.all(TODAY_LINES.map(async (id): Promise<TodayLine> => {
    const { label } = NAMES[id]
    if (!may(id)) return { id, label, state: 'NO_RIGHT', count: null, tone: 'neutral', words: `You need the right to see this: ${NAMES[id].right}`, examples: [], button: null }
    try {
      const found = await inTime(reads[id]())
      return { id, label, state: 'OPEN', examples: [], button: null, ...found }
    } catch (error) {
      logger.error(`today: ${id} could not be read`, { error: error instanceof Error ? error.message : String(error) })
      return { id, label, state: 'NOT_READ', count: null, tone: 'neutral', words: 'Not read now. Try again in a moment', examples: [], button: null }
    }
  }))
  const open = read.filter((l) => l.state === 'OPEN' && l.count! > 0)
  // The order of the list within one colour is the order of TODAY_LINES: parcels first, then people, then goods.
  const lines = [...open.sort((a, b) => RANK[a.tone] - RANK[b.tone] || TODAY_LINES.indexOf(a.id) - TODAY_LINES.indexOf(b.id)), ...read.filter((l) => l.state === 'NOT_READ'), ...read.filter((l) => l.state === 'NO_RIGHT')]
  const waiting = orders && may('waits') ? await orders.then((view): OrderRow[] => view.rows.filter((r) => r.need?.turn === 'YOU').slice(0, WAITING_SHOWN), () => null) : null
  return { readAt: now.toISOString(), lines, allGood: read.filter((l) => l.state === 'OPEN' && l.count === 0).map((l) => NAMES[l.id].good), waiting, week: await weekOf(buying, now, timeZone) }
}

/** Goods that should arrive in the next 7 days, today with them. */
async function weekOf(buying: Promise<Awaited<ReturnType<typeof purchaseOrders>>> | null, now: Date, timeZone: string): Promise<TodayView['week']> {
  const entries = await buying?.catch(() => null)
  if (!entries) return []
  const [first, last] = [dayOf(now, timeZone), addDays(dayOf(now, timeZone), 6)]
  return entries.flatMap((e) => {
    const at = e.arrives ?? e.facts.due.date
    if (e.po.deletedAt || !at || !['with-supplier', 'on-the-way'].includes(e.facts.group)) return []
    const day = dayOf(new Date(at), timeZone)
    const left = Math.max(0, e.pieces.pieces - e.pieces.received - e.pieces.closedShort)
    return day >= first && day <= last && left ? [{ day, words: `${many(left, 'piece')} of ${e.po.poNumber} arrive`, href: `/fulfillment/replenishment/purchase-orders?order=${e.po.id}` }] : []
  }).sort((a, b) => a.day.localeCompare(b.day))
}

const partsOf = (value: unknown): TodayPart[] => (Array.isArray(value) ? [...new Set(value.filter((x): x is TodayPart => (TODAY_PARTS as readonly unknown[]).includes(x)))] : [])
/** What this person sees and in which order; every part exactly once in `order`. */
export async function readLayout(userId: string): Promise<TodayLayout> {
  const row = await prisma.dashboardLayout.findUnique({ where: { workspace_userId: workspaceKey({ userId }) }, select: { widgetOrder: true, hiddenWidgets: true } })
  const order = partsOf(row?.widgetOrder)
  return { order: [...order, ...TODAY_PARTS.filter((p) => !order.includes(p))], hidden: partsOf(row?.hiddenWidgets) }
}
export async function saveLayout(userId: string, body: { order?: unknown; hidden?: unknown }): Promise<TodayLayout> {
  const data = { widgetOrder: partsOf(body.order), hiddenWidgets: partsOf(body.hidden) }
  await prisma.dashboardLayout.upsert({ where: { workspace_userId: workspaceKey({ userId }) }, create: { userId, ...data }, update: data })
  return readLayout(userId)
}

/**
 * Today's list: every kind of work that waits, most urgent first. It counts NOTHING itself: each line asks the read of its own
 * area, the one that feeds the menu and that area's page, so the numbers cannot disagree.
 *
 * Each line stands alone. One that breaks, or takes longer than LINE_MS, says "Not read" with no number, and the others are
 * there. A line with nothing to do leaves the list and stands in "All good". A person without the right for an area sees the
 * line without its number. READ ONLY.
 */
import { WENT_CHIP } from '@nexus/shared/order-needs'
import type { OrderRow } from '@nexus/shared/orders'
import type { TodayExample, TodayLayout, TodayLine, TodayLineId, TodayPart, TodayView } from '@nexus/shared/today'
import { TODAY_LINES, TODAY_PARTS } from '@nexus/shared/today'
import { FEATURES, PAGES } from '@nexus/shared/permissions'
import type { Tone } from '@nexus/shared/messages'
import prisma from '../../db.js'
import type { Viewer } from '../../lib/auth/viewer.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { workspaceIdForQuery, workspaceKey } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { allOrders as purchaseOrders } from '../buying/order-list.js'
import { urgencyWindows } from '../fulfillment/ship-by-urgency.js'
import { parcelsStillHere } from '../fulfillment/shipment-read.service.js'
import { trackingUploadCounts } from '../fulfillment/tracking-upload-read.service.js'
import { SIGN_IN_ENDED } from '../messages/source-health.js'
import { listThreads } from '../messages/thread-read.js'
import { needsYou } from '../orders/needs-you.js'
import { channelLabel } from '../pim/matrix-cells.js'
import { readReplenishmentFlow } from '../replenishment/flow-counts.service.js'
import { returnsNumber } from '../returns/desk/read.js'
import { reviewsNeedReplyCount } from '../reviews/review-counts.service.js'

const LINE_MS = 6_000
const WAITING_SHOWN = 5
/** An order for a person, one by one. The old ones that shipped after a cancel here are one thing to do: counted once, shown in Orders. */
const forToday = (row: OrderRow): boolean => row.need?.turn === 'YOU' && row.need.chip !== WENT_CHIP
const FIRST_LABELS = 2
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

type Found = Pick<TodayLine, 'count' | 'tone' | 'words'> & { tag?: string | null; examples?: TodayExample[]; button?: TodayLine['button'] }

/**
 * `right`: what the read of that area asks. `page`: the page its button opens (web: lib/auth/nav-permissions.ts); work that a person
 * cannot reach is no work for them. Names from the registry only: a right that does not exist closed two lines for everybody but
 * the owner (25 December 2026).
 */
const NAMES: Record<TodayLineId, { label: string; good: string; right: string; page: string | null }> = {
  ship: { label: 'Orders to ship today', good: 'orders to ship', right: FEATURES.outboundManage, page: PAGES.fulfillment }, courier: { label: 'Parcels that wait for the courier', good: 'parcels for the courier', right: FEATURES.outboundManage, page: PAGES.fulfillment }, waits: { label: 'Orders that wait for you', good: 'waiting orders', right: FEATURES.ordersView, page: PAGES.orders }, messages: { label: 'Messages to answer', good: 'messages', right: FEATURES.messagesView, page: PAGES.messages },
  signins: { label: 'Sign-ins that ended', good: 'sign-ins', right: PAGES.settingsIntegrations, page: null }, channels: { label: 'Channel problems', good: 'channels', right: FEATURES.listingsView, page: null }, returns: { label: 'Returns and refunds', good: 'returns and refunds', right: FEATURES.returnsView, page: PAGES.fulfillment },
  prices: { label: 'Prices below the floor', good: 'prices', right: FEATURES.pricingView, page: PAGES.pricing }, buy: { label: 'Buy now', good: 'stock to buy', right: FEATURES.replenishmentView, page: PAGES.fulfillment }, suppliers: { label: 'Orders to suppliers', good: 'orders to suppliers', right: FEATURES.poView, page: PAGES.fulfillment }, approvals: { label: 'Approvals', good: 'approvals', right: PAGES.dashboard, page: PAGES.advertising },
  reviews: { label: 'Reviews to answer', good: 'reviews', right: FEATURES.reviewsView, page: PAGES.reviews }, tracking: { label: 'Tracking numbers that were not sent', good: 'tracking numbers', right: FEATURES.outboundManage, page: PAGES.fulfillment },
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
  const lacks = (id: TodayLineId) => [NAMES[id].right, NAMES[id].page].find((right) => right !== null && !viewer.can(right))
  const may = (id: TodayLineId) => !lacks(id)
  // Two lines and the rows come from one read of the orders (ship, waits).
  const orders = may('waits') || may('ship') ? inTime(needsYou(viewer, { first: FIRST_LABELS }, now)) : null
  const buying = may('suppliers') ? inTime(purchaseOrders(now)) : null
  const back = may('returns') ? inTime(returnsNumber(now)) : null
  const flow = may('buy') ? inTime(buyingFlow(now)) : null
  for (const shared of [orders, buying, back, flow]) shared?.catch(() => undefined) // each line reports it for itself

  const reads: Record<TodayLineId, () => Promise<Found>> = {
    async ship() {
      const { top } = (await orders)!
      // One rule for the sentence and the button: every open order that can go now, those that are due later too.
      const go = top.canGo?.count ?? 0
      const later = go ? await prisma.order.count({ where: { id: { in: top.canGo!.orderIds }, OR: [{ shipByDate: null }, { shipByDate: { gte: urgencyWindows(now).tomorrowStart } }] } }) : 0
      return {
        count: top.today, tone: top.late || top.canGo?.count ? 'danger' : 'warning', tag: top.late ? `${top.late} late` : null, words: top.canGo === null ? 'The stock could not be read' : `${go ? `${many(go, 'open order')} can get ${go === 1 ? 'its' : 'their'} label now${later ? `, ${later === go ? 'due later' : `${later} of them due later`}` : ''}` : 'None can get a label now'}${top.canGo.ask ? `. ${many(top.canGo.ask, 'order')} ${top.canGo.ask === 1 ? 'waits' : 'wait'} for you first` : ''}`,
        button: { label: top.canGo?.count ? `Print ${many(top.canGo.count, 'label')}` : 'Open the ship queue', href: '/fulfillment/outbound' },
      }
    },
    async courier() {
      // The parcels of End of day: a label, or the own courier's typed number, and nobody pressed "Mark shipped".
      const { count, old, own } = await parcelsStillHere(now)
      return {
        count, tone: old ? 'warning' : 'neutral', tag: old ? `${old} over 2 days` : null, words: ['Ready, not marked shipped yet', own ? `${own} with your own courier` : null].filter(Boolean).join(' · '),
        button: { label: 'Open End of day', href: '/fulfillment/outbound/end-of-day' },
      }
    },
    async waits() {
      const view = (await orders)!
      const mine = view.rows.filter(forToday)
      const euros = mine.every((r) => r.total.currency === 'EUR') ? mine.reduce((sum, r) => sum + r.total.amount, 0) : 0
      // Orders that a channel sent and Nexus could not take in: they stand first, red (orders/not-taken/).
      const away = view.notTaken
      return { count: view.count, tag: euros ? `€${euros.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} waits` : null, tone: away.length ? 'danger' : mine.map((r) => r.need!.tone).sort((a, b) => RANK[a] - RANK[b])[0] ?? (view.went ? 'warning' : 'neutral'), words: [away.length ? `Not read by Nexus ${away.length}` : null, ...view.chips.slice(0, 3).map((c) => `${c.label} ${c.count}`)].filter(Boolean).join(' · '), examples: [...away.map((r): TodayExample => ({ words: r.title, detail: r.why, tone: 'danger', href: '/orders', at: null })), ...mine.map((r): TodayExample => ({ words: r.need!.title, detail: `${r.channelName} ${r.number}`, tone: r.need!.tone, href: `/orders?order=${r.id}`, at: r.need!.by }))].slice(0, 2), button: { label: `Open the ${many(view.count, 'order')}`, href: '/orders' } }
    },
    async messages() {
      const { counts, rows } = await listThreads({ view: 'answer', sort: 'urgent' }, now)
      return {
        count: counts.answer, tone: counts.red ? 'danger' : 'warning', tag: rows[0]?.hasFailed ? 'Not sent' : rows[0]?.clock?.words ?? null, words: counts.red ? `${counts.red} ${counts.red === 1 ? 'is' : 'are'} late or did not go out` : 'Nobody waits too long yet',
        examples: rows.slice(0, 2).map((r) => ({ words: `${r.buyer} · ${channelLabel(r.channel)}`, detail: r.clock?.words ?? null, tone: r.hasFailed ? 'danger' : r.clock?.tone ?? 'neutral', href: `/messages?chat=${r.id}`, at: r.clock?.answerBy ?? null })), button: { label: 'Open messages', href: '/messages' },
      }
    },
    async signins() {
      // Its own accounts: only the owner of a lent account can sign it in again.
      const rows = await prisma.channelConnection.findMany({ where: { workspaceId: workspaceIdForQuery(), isActive: true, authStatus: { in: SIGN_IN_ENDED } }, orderBy: { channelType: 'asc' }, select: { id: true, channelType: true, displayName: true } })
      return { count: rows.length, tone: 'danger', words: 'Nothing comes in or goes out there until somebody signs in again', examples: rows.slice(0, 2).map((r) => ({ words: channelLabel(r.channelType), detail: r.displayName, tone: 'danger', href: `/channels?account=${r.id}&part=connection`, at: null })), button: { label: 'Sign in again', href: rows[0] ? `/channels?account=${rows[0].id}&part=connection` : '/channels' } }
    },
    async channels() {
      const groups = (await (await import('../channel-desk/faults.js')).readFaults({ now })).filter((g) => g.state === 'open')
      return { count: groups.length, tone: 'warning', words: `${many(groups.reduce((n, g) => n + g.members.length, 0), 'change')} did not arrive at a channel`, examples: groups.slice(0, 2).map((g) => ({ words: channelLabel(g.channel), detail: g.words?.text.slice(0, 140) ?? null, tone: 'warning', href: '/channels', at: null })), button: { label: viewer.can(FEATURES.listingsEdit) ? 'Fix' : 'Open Channels', href: '/channels' } }
    },
    async returns() {
      // One line for goods and money: a refund can be late by law while its goods still wait for a look. The number is the one
      // of the Returns page, each return counted once.
      const q = (await back)!
      const { answer, check, pay } = q.steps
      return {
        count: q.todo, tag: q.late ? `${q.late} late` : q.today ? `${q.today} end today` : null, tone: q.late || q.today || q.unsure ? 'danger' : 'warning', button: { label: `Open the ${many(q.todo, 'return')}`, href: '/fulfillment/returns' },
        words: [q.unsure ? `${q.unsure} ${q.unsure === 1 ? 'refund' : 'refunds'} did not go out, or nobody knows` : null, answer ? `${answer} to answer` : null, check ? `${check} here to check` : null, pay ? `${pay} to pay back` : null].filter(Boolean).slice(0, 3).join('. ') || 'Something was lost, or nobody is sure',
        examples: q.first.slice(0, 2).map((r) => ({ words: `${r.buyer ?? r.number} · ${r.channelName}`, detail: r.clock ? `${r.clock.words}, ${r.clock.left}` : r.goods.words, tone: r.clock?.tone ?? 'neutral', href: `/fulfillment/returns?return=${r.id}`, at: r.clock?.at ?? null })),
      }
    },
    async prices() {
      const { counts } = await (await import('../pricing/prices/prices-read.js')).priceTable({ now })
      return { count: counts.needs.UNDER, tag: 'Loses money', tone: 'danger', words: 'Each sale there brings less than you decided', button: { label: `Fix ${many(counts.needs.UNDER, 'price')}`, href: '/pricing?need=UNDER' } }
    },
    async buy() {
      const { toDecide } = (await flow)!
      return { count: toDecide.count, tag: toDecide.critical ? `${toDecide.critical} almost out` : null, tone: toDecide.critical ? 'danger' : 'neutral', words: toDecide.critical ? 'What sells most stands first' : 'Nothing is out yet', button: { label: 'Open the buy list', href: '/fulfillment/replenishment' } }
    },
    async suppliers() {
      const live = (await buying)!.filter((e) => !e.po.deletedAt)
      const late = live.filter((e) => e.facts.due.lateDays > 0).sort((a, b) => b.facts.due.lateDays - a.facts.due.lateDays)
      const unsent = live.filter((e) => e.facts.group === 'to-send')
      return {
        count: late.length + unsent.length, tag: late.length ? `${late.length} late` : null, tone: late.length ? 'warning' : 'neutral', words: unsent.length ? `${many(unsent.length, 'order')} not sent yet` : 'All are sent',
        examples: late.slice(0, 2).map((e) => ({ words: `${e.po.poNumber} is ${many(e.facts.due.lateDays, 'day')} late`, detail: null, tone: 'warning', href: `/fulfillment/replenishment/purchase-orders?view=all&po=${e.po.id}`, at: null })), button: { label: 'Open the orders', href: '/fulfillment/replenishment/purchase-orders' },
      }
    },
    async approvals() {
      const count = await (await import('../agent-fleet/approval-queue.service.js')).approvalsNeedYouCount()
      return { count, tone: 'warning', words: 'They wait for your yes or no', button: { label: 'Decide', href: '/fleet/approvals' } }
    },
    async reviews() { return { count: await reviewsNeedReplyCount(), tone: 'neutral', words: 'Buyers read your answer', button: { label: viewer.can(FEATURES.reviewsManage) ? 'Answer' : 'Open the reviews', href: '/marketing/reviews/inbox' } } },
    async tracking() {
      const counts = await trackingUploadCounts({}, now)
      // The page opens on what failed. When nothing failed, that list is empty and said that all is well: then the parcels nobody sent come first.
      const failed = counts.failed + counts.dead
      return { count: failed + counts.missing, tone: 'danger', words: 'The channel does not know that the parcel left', button: { label: failed ? 'Send again' : 'Send them', href: `/fulfillment/outbound/tracking${failed ? '' : '?tab=missing'}` } }
    },
  }

  const read = await Promise.all(TODAY_LINES.map(async (id): Promise<TodayLine> => {
    const { label } = NAMES[id]
    if (!may(id)) return { id, label, state: 'NO_RIGHT', count: null, tag: null, tone: 'neutral', words: `You need the right to see this: ${lacks(id)}`, examples: [], button: null }
    try {
      const found = await inTime(reads[id]())
      return { id, label, state: 'OPEN', examples: [], button: null, tag: null, ...found }
    } catch (error) {
      logger.error(`today: ${id} could not be read`, { error: error instanceof Error ? error.message : String(error) })
      return { id, label, state: 'NOT_READ', count: null, tag: null, tone: 'neutral', words: 'Not read now. Try again in a moment', examples: [], button: null }
    }
  }))
  const open = read.filter((l) => l.state === 'OPEN' && l.count! > 0)
  // The order of the list within one colour is the order of TODAY_LINES: parcels first, then people, then goods.
  const lines = [...open.sort((a, b) => RANK[a.tone] - RANK[b.tone] || TODAY_LINES.indexOf(a.id) - TODAY_LINES.indexOf(b.id)), ...read.filter((l) => l.state === 'NOT_READ'), ...read.filter((l) => l.state === 'NO_RIGHT')]
  const waiting = orders && may('waits') ? await orders.then((view): OrderRow[] => view.rows.filter(forToday).slice(0, WAITING_SHOWN), () => null) : null
  const print = orders && may('ship') && may('waits') ? await orders.then((view) => view.top.canGo && { orders: view.top.canGo.orders, first: view.first ?? [] }, () => null) : null
  return { readAt: now.toISOString(), lines, allGood: read.filter((l) => l.state === 'OPEN' && l.count === 0).map((l) => NAMES[l.id].good), waiting, print }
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

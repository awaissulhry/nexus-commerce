/**
 * Returns — the lists. "To do" reads every return that is not finished once; its number, its strip, its chips and its rows are counted
 * from the same rows, so a number can never open another list. The tab, the menu (`sidebar/counts`) and Today use `returnTabs()`.
 * "All returns" shows 90 days until a person wants all, and a search looks at every day; what a filter leaves is counted under the
 * same filter. READ ONLY.
 */
import type { Prisma } from '@prisma/client'
import { REASON_IDS, REASONS, RETURN_LIST_DAYS, RETURN_LIST_MAX, RETURN_SORTS, RETURN_VIEWS, STEPS, TODO_STEPS, type AllReturns, type ReturnRow, type ReturnSort, type ReturnsToDo, type ReturnTabs, type ReturnView, type StepId } from '@nexus/shared/returns'
import prisma from '../../../db.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { csvDocument, leftOut, textCell } from '../../../lib/csv.js'
import { likeEscaped } from '../../../lib/like-pattern.js'
import { logger } from '../../../utils/logger.js'
import { addDays, businessPlace, dayOf, startOf } from '../../numbers/period.js'
import { countryName } from '../../numbers/vat.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import { REAL_RETURN } from '../rest-of-refund.js'
import { goodsWhere, MONEY_JOB, moneyWhere } from '../return-facts.js'
import { claimCounts } from './claims-count.js'
import { returnCosts } from './costs.js'
import { englishSoon } from './english.js'
import { deskContext, readDesk, type Desk, type DeskContext } from './facts.js'
import { endsToday, nextMonday, NEVER_CAME_DAYS } from './steps.js'

const DAY = 86_400_000
/** So many open returns are read at once. A shop with more has another problem first; the answer says so. */
const OPEN_MAX = 2_000

/** Every return that can still wait for somebody; steps.ts then says for whom. Amazon's own are never in it. */
export function openWhere(now: Date): Prisma.ReturnWhereInput {
  const recent = new Date(now.getTime() - NEVER_CAME_DAYS * DAY)
  return {
    isFbaReturn: false, closedAt: null,
    OR: [
      moneyWhere(...MONEY_JOB), { AND: [goodsWhere('requested', 'arrived'), { status: { not: 'REJECTED' } }] },
      // Paid already, and the goods still come: for some weeks.
      { AND: [goodsWhere('approved', 'on_the_way'), { OR: [{ updatedAt: { gte: recent } }, { swaps: { some: { state: { in: ['KEPT', 'SENT'] } } } }] }] },
      // Checked, and the new size waits for the word of a person (swap-money.ts).
      { swaps: { some: { state: 'KEPT' } } },
      { AND: [{ channel: 'AMAZON' }, { refunds: { some: { channelStatus: 'POSTED', confirmedHow: 'PERSON', confirmedAt: { gte: recent } } } }] },
    ],
  }
}

async function openDesks(now: Date): Promise<{ desks: Desk[]; context: DeskContext; cut: boolean }> {
  const { desks, context } = await readDesk(openWhere(now), { context: await deskContext(now), take: OPEN_MAX + 1 })
  return { desks: desks.slice(0, OPEN_MAX), context, cut: desks.length > OPEN_MAX }
}
export const isToDo = (step: StepId): boolean => TODO_STEPS.includes(step)

/** What ends today first, then what ends before Monday, then the rest; in the first two the most money on top. */
export function todoOrder(timeZone: string, now: Date) {
  const monday = nextMonday(now, timeZone)
  const group = (r: ReturnRow) => (!r.clock ? 3 : endsToday(new Date(r.clock.at), now, timeZone) ? 0 : new Date(r.clock.at) < monday ? 1 : 2)
  return (a: ReturnRow, b: ReturnRow) => {
    const [x, y] = [group(a), group(b)]
    if (x !== y) return x - y
    const byMoney = x < 2 ? (b.loseEur ?? 0) - (a.loseEur ?? 0) : 0
    return byMoney || (a.clock?.at ?? '9').localeCompare(b.clock?.at ?? '9') || a.askedAt.localeCompare(b.askedAt) || a.id.localeCompare(b.id)
  }
}

const quietly = <T>(what: string, work: Promise<T>): Promise<T | null> => work.catch((error: unknown) => { logger.error(`returns: ${what} could not be read`, { error: error instanceof Error ? error.message : String(error) }); return null })

/** The numbers of the tabs. `todo` is THE number of Returns: the menu and Today show the same. */
export async function returnTabs(now = new Date(), read?: readonly Desk[]): Promise<ReturnTabs> {
  const [desks, claims] = await Promise.all([read ?? quietly('the open returns', openDesks(now).then((r) => r.desks)), quietly('the claims', claimCounts(now))])
  return { todo: desks && desks.filter((d) => isToDo(d.step)).length, check: desks && desks.filter((d) => d.step === 'check').length, claims: claims && claims.send }
}
/** For Today: how many wait, at which step, how many of them are late, how many are not sure. `todo` is the number of the tab. */
export async function returnsNumber(now = new Date()): Promise<{ todo: number; late: number; today: number; unsure: number; steps: Record<'answer' | 'check' | 'pay' | 'look', number>; first: ReturnRow[] }> {
  const { desks, context } = await openDesks(now)
  const { timeZone } = context.ctx.place
  const rows = desks.filter((d) => isToDo(d.step)).map((d) => d.row).sort(todoOrder(timeZone, now))
  const at = (step: StepId) => rows.filter((r) => r.step === step).length
  return { todo: rows.length, late: rows.filter((r) => r.clock && new Date(r.clock.at) < now).length, today: rows.filter((r) => r.clock && endsToday(new Date(r.clock.at), now, timeZone)).length, unsure: rows.filter((r) => ['unknown', 'failed', 'not_proven'].includes(r.money.code)).length, steps: { answer: at('answer'), check: at('check'), pay: at('pay'), look: at('look') }, first: rows.slice(0, 3) }
}

const matches = (r: ReturnRow, tracking: string | null, search: string) => {
  const has = (value: string | null | undefined) => !!value && value.toLowerCase().includes(search)
  return has(r.number) || has(r.order?.number) || has(r.buyer) || has(tracking) || has(r.says?.own) || r.pieces.some((p) => has(p.name) || has(p.sku) || has(p.ean) || has(`${p.name} ${p.colour ?? ''} ${p.size ?? ''}`))
}

/** GET /api/returns/desk/to-do */
export async function returnsToDo(viewer: Viewer, q: { step?: string; chip?: string; q?: string }, now = new Date()): Promise<ReturnsToDo> {
  const { desks, context, cut } = await openDesks(now)
  const { timeZone } = context.ctx.place
  const monday = nextMonday(now, timeZone)
  const search = q.q?.trim().toLowerCase().replace(/^#/, '') ?? ''
  const open = desks.filter((d) => isToDo(d.step))
  englishSoon(open)
  const rows = open.map((d) => d.row)
  const ends = (r: ReturnRow) => (r.clock ? new Date(r.clock.at) : null)
  const today = (r: ReturnRow) => { const at = ends(r); return !!at && endsToday(at, now, timeZone) }
  const late = (r: ReturnRow) => { const at = ends(r); return !!at && at < now }
  const beforeMonday = (r: ReturnRow) => { const at = ends(r); return !!at && at < monday }
  const channels = [...new Set(rows.map((r) => r.channel))].sort((a, b) => ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'].indexOf(a) - ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'].indexOf(b))
  const way = desks.filter((d) => d.step === 'way')

  const step = q.step && q.step in STEPS ? q.step as StepId : null
  const tracking = new Map(desks.map((d) => [d.row.id, d.ret.returnTrackingNumber]))
  const shown = (step === 'way' ? way.map((d) => d.row) : rows.filter((r) => !step || r.step === step))
    .filter((r) => (q.chip === 'today' ? today(r) : q.chip === 'monday' ? beforeMonday(r) : !q.chip || q.chip === 'all' || r.channel === q.chip.toUpperCase()))
    .filter((r) => !search || matches(r, tracking.get(r.id) ?? null, search))
  // The chips count what the step leaves, so a chip opens as many rows as it says.
  const base = step === 'way' ? way.map((d) => d.row) : rows.filter((r) => !step || r.step === step)
  const count = (id: StepId) => rows.filter((r) => r.step === id).length
  const lost = rows.filter(beforeMonday)
  return {
    readAt: now.toISOString(), count: rows.length, today: rows.filter(today).length, monday: { count: lost.length, loseEur: lost.reduce((n, r) => n + (r.loseEur ?? 0), 0) },
    steps: [{ id: 'all', name: 'Needs you', says: rows.some(late) ? `${rows.filter(late).length} late` : `${rows.filter(today).length} end today`, count: rows.length }, ...(['answer', 'way', 'check', 'pay', 'look'] as const).map((id) => ({ id, name: STEPS[id].name, says: STEPS[id].says, count: id === 'way' ? way.length : count(id) }))],
    chips: [{ id: 'all', label: 'All', count: base.length, kind: 'time' }, { id: 'today', label: base.some(late) ? 'Late or ends today' : 'Ends today', count: base.filter(today).length, kind: 'time' }, { id: 'monday', label: 'Before Monday', count: base.filter(beforeMonday).length, kind: 'time' }, ...channels.map((id) => ({ id, label: id === 'UNKNOWN' ? 'Not known' : channelLabel(id), count: base.filter((r) => r.channel === id).length, kind: 'channel' as const }))],
    rows: shown.sort(todoOrder(timeZone, now)).map((r) => forViewer(r, viewer)), way: { count: way.length, nextAt: null }, tabs: await returnTabs(now, desks), notRead: cut ? [`more than ${OPEN_MAX} open returns`] : [],
  }
}

/** A button this person may not press comes grey, with the reason. */
export function forViewer(row: ReturnRow, viewer: Viewer): ReturnRow {
  if (!row.verb) return row
  const right = ['pay', 'pay_there', 'pay_other', 'compare'].includes(row.verb.id) ? 'orders.refund' : 'returns.process'
  return viewer.can(right) ? row : { ...row, verb: { ...row.verb, held: right === 'orders.refund' ? 'You need the right: refunds.' : 'You need the right: work on returns.' } }
}

// ── All returns ─────────────────────────────────────────────────────

const PAGE = 50
const PAGE_MAX = 200
const HIGH_CENTS = 15_000
type Query = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const list = (v: unknown) => text(v).split(',').map((s) => s.trim()).filter(Boolean)
const like = (value: string) => ({ contains: likeEscaped(value), mode: 'insensitive' as const })

/** What a person can type to find a return: our number, the order, the buyer, the product, SKU, EAN, tracking, the buyer's words. */
export function searchReturns(value: string): Prisma.ReturnWhereInput {
  const search = value.replace(/^#/, '').slice(0, 100)
  // "storm touring m": every word must stand somewhere.
  const words = search.split(/\s+/).filter(Boolean).slice(0, 6)
  return {
    OR: [
      { rmaNumber: like(search) }, { channelReturnId: like(search) }, { returnTrackingNumber: like(search) }, { buyerComment: like(search) },
      { order: { OR: [{ channelOrderId: like(search) }, { customerName: like(search) }] } },
      { items: { some: { sku: like(search) } } }, ...(words.length ? [{ AND: words.map((w): Prisma.ReturnWhereInput => ({ items: { some: { OR: [{ sku: like(w) }] } } })) }] : []),
    ],
  }
}
/** ReturnItem has no relation to its product: the products a word names are read first. */
async function productSearch(value: string): Promise<Prisma.ReturnWhereInput | null> {
  const words = value.split(/\s+/).filter((w) => w.length > 1).slice(0, 6)
  if (!words.length) return null
  const code = value.replace(/\s/g, '')
  const products = await prisma.product.findMany({
    where: { deletedAt: null, OR: [{ AND: words.map((w) => ({ OR: [{ name: like(w) }, { sku: like(w) }, { parent: { name: like(w) } }] })) }, ...(/^\d{8,14}$/.test(code) ? [{ ean: code }, { gtin: code }, { upc: code }] : [])] },
    select: { id: true }, take: 2_000,
  })
  return products.length ? { items: { some: { productId: { in: products.map((p) => p.id) } } } } : null
}

const SORTS: Record<ReturnSort, Prisma.ReturnOrderByWithRelationInput[]> = { newest: [{ createdAt: 'desc' }], oldest: [{ createdAt: 'asc' }], clock: [], cost: [], paid: [] }
const DAY_WORD = /^\d{4}-\d{2}-\d{2}$/
/** Asked on these days: the day the buyer asked, else the day Nexus heard of it. */
const askedOn = (at: Prisma.DateTimeFilter): Prisma.ReturnWhereInput => ({ OR: [{ requestedAt: at }, { requestedAt: null, createdAt: at }] })
/**
 * The filters in words of the database; what only steps.ts can say (open, high, reason) is filtered on the rows. `days` = the
 * condition of the usual 90 days; null when the person looks at all time, at days of their own, or for something: a search that
 * leaves out the older ones says "No return has it" about a return that is there.
 */
async function wideWhere(q: Query, now: Date): Promise<{ where: Prisma.ReturnWhereInput; days: Prisma.ReturnWhereInput | null }> {
  // The rest of a refund that was paid later is kept as a row of its own, but it is no return.
  const all: Prisma.ReturnWhereInput[] = [REAL_RETURN]
  const search = text(q.search)
  if (search) { const byProduct = await productSearch(search); all.push({ OR: [searchReturns(search), ...(byProduct ? [byProduct] : [])] }) }
  const channels = list(q.channel).map((c) => c.toUpperCase())
  if (channels.length) all.push({ channel: { in: channels } })
  if (q.ships === 'US' || q.ships === 'AMAZON') all.push({ isFbaReturn: q.ships === 'AMAZON' })
  const products = list(q.product)
  if (products.length) all.push({ items: { some: { productId: { in: products } } } })
  const grades = list(q.grade)
  if (grades.length) all.push({ items: { some: { conditionGrade: { in: grades as never } } } })
  const ids = list(q.ids)
  if (ids.length) all.push({ id: { in: ids } })
  const [from, to] = [text(q.dateFrom), text(q.dateTo)].map((day) => (DAY_WORD.test(day) ? day : null))
  if (from || to) {
    const { timeZone } = await businessPlace()
    all.push(askedOn({ ...(from ? { gte: startOf(from, timeZone) } : {}), ...(to ? { lt: startOf(addDays(to, 1), timeZone) } : {}) }))
  }
  const everywhere = !!search || !!products.length || !!ids.length || !!from || !!to || q.days === 'all'
  return { where: { AND: all }, days: everywhere ? null : { OR: [askedOn({ gte: new Date(now.getTime() - RETURN_LIST_DAYS * DAY) }), openWhere(now)] } }
}
const VIEW: Record<ReturnView, (d: Desk) => boolean> = {
  all: () => true, open: (d) => isToDo(d.step) || d.step === 'way', paid: (d) => d.facts.money === 'paid', swapped: (d) => d.facts.money === 'swapped' || d.ret.refunds.some((r) => r.kind === 'EXCHANGE' && r.channelStatus === 'POSTED'), amazon: (d) => d.row.ships === 'AMAZON',
  damaged: (d) => d.row.pieces.some((p) => p.grade === 'DAMAGED' || p.grade === 'UNUSABLE') || d.row.goods.code === 'at_amazon_bad', size: (d) => ['small', 'large', 'fit'].includes(d.reason), high: (d) => (d.row.paid?.cents ?? 0) >= HIGH_CENTS,
}
const pick = <T extends string>(all: Record<T, unknown>, value: unknown, other: NoInfer<T>): T => (typeof value === 'string' && value in all ? value as T : other)

interface Found { desks: Desk[]; view: ReturnView; views: AllReturns['views']; everything: Desk[]; context: DeskContext; costs: Map<string, { total: number | null }> | null; days: number | null; older: number; cut: boolean }
/** The returns under one question. Read whole: a shop has some thousands, and its counts then always fit its rows. */
async function find(viewer: Viewer, q: Query, now: Date): Promise<Found> {
  const context = await deskContext(now)
  const { where, days } = await wideWhere(q, now)
  const [{ desks: found }, inAll] = await Promise.all([readDesk(days ? { AND: [where, days] } : where, { context, take: RETURN_LIST_MAX + 1 }), days ? prisma.return.count({ where }) : null])
  const [read, cut] = [found.slice(0, RETURN_LIST_MAX), found.length > RETURN_LIST_MAX]
  const [countries, reasons] = [list(q.country).map((c) => (c.toUpperCase() === 'GB' ? 'UK' : c.toUpperCase())), list(q.reason)]
  const everything = read.filter((d) => (!countries.length || countries.includes(d.row.country ?? '')) && (!reasons.length || reasons.includes(d.reason)))
  const view = pick<ReturnView>(RETURN_VIEWS, q.view, 'all')
  const desks = everything.filter(VIEW[view])
  const sort: ReturnSort = pick<ReturnSort>(RETURN_SORTS, q.sort, 'newest')
  const costs = viewer.seesMoney && sort === 'cost' ? await returnCosts(desks, context) : null
  const by = (a: Desk, b: Desk): number => {
    switch (sort) {
      case 'oldest': return a.row.askedAt.localeCompare(b.row.askedAt)
      case 'clock': return (a.row.clock?.at ?? '9').localeCompare(b.row.clock?.at ?? '9')
      case 'paid': return (b.row.paid?.cents ?? -1) - (a.row.paid?.cents ?? -1)
      case 'cost': return (costs?.get(b.row.id)?.total ?? -1) - (costs?.get(a.row.id)?.total ?? -1)
      default: return b.row.askedAt.localeCompare(a.row.askedAt)
    }
  }
  desks.sort((a, b) => by(a, b) || b.row.id.localeCompare(a.row.id))
  return { desks, view, everything, context, costs, days: days ? RETURN_LIST_DAYS : null, older: inAll === null || cut ? 0 : Math.max(0, inAll - read.length), cut, views: (Object.keys(RETURN_VIEWS) as ReturnView[]).map((id) => ({ id, label: RETURN_VIEWS[id], count: everything.filter(VIEW[id]).length })) }
}

/** GET /api/returns/desk/all */
export async function allReturns(viewer: Viewer, q: Query, now = new Date()): Promise<AllReturns> {
  const found = await find(viewer, q, now)
  const pageSize = Math.min(PAGE_MAX, Math.max(1, Math.floor(Number(q.pageSize) || PAGE)))
  const page = Math.max(1, Math.floor(Number(q.page) || 1))
  const shown = found.desks.slice((page - 1) * pageSize, page * pageSize)
  const [costs, tabs] = await Promise.all([viewer.seesMoney ? found.costs ?? returnCosts(shown, found.context) : null, returnTabs(now)])
  const [channels, countries] = [new Set(found.everything.map((d) => d.row.channel)), new Set(found.everything.flatMap((d) => d.row.country ?? []))]
  return {
    readAt: now.toISOString(), rows: shown.map((d) => ({ ...forViewer(d.row, viewer), ...(costs ? { costEur: costs.get(d.row.id)?.total ?? null } : {}) })), total: found.desks.length, page, pageSize, views: found.views, days: found.days, older: found.older, cut: found.cut, pieces: found.everything.reduce((n, d) => n + d.row.count, 0),
    choices: { channels: [...channels].sort().map((id) => ({ id, name: channelLabel(id) })), countries: [...countries].sort().map((id) => ({ id, name: countryName(id) })), reasons: REASON_IDS.map((id) => ({ id, name: REASONS[id] })) }, seesMoney: viewer.seesMoney, tabs,
  }
}

const amount = (m: { cents: number } | null) => (m ? (m.cents / 100).toFixed(2) : '')
/** What only the file needs, behind the columns of the page: how to reach the buyer, the carrier, our notes and the days. */
async function fileFacts(ids: readonly string[]) {
  const [rows, notes] = await Promise.all([
    prisma.return.findMany({ where: { id: { in: [...ids] } }, select: { id: true, notes: true, order: { select: { customerEmail: true } } } }),
    prisma.returnNote.findMany({ where: { returnId: { in: [...ids] }, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { returnId: true, body: true } }),
  ])
  const own = new Map<string, string[]>()
  for (const n of notes) own.set(n.returnId, [...(own.get(n.returnId) ?? []), n.body])
  return new Map(rows.map((r) => [r.id, { email: r.order?.customerEmail ?? '', notes: [r.notes, ...(own.get(r.id) ?? [])].filter(Boolean).join(' | ') }]))
}
/** The rows of the screen as a file: the same question, all pages, the same order. New columns go to the end: a kept table finds the old ones where they were. */
export async function exportReturns(viewer: Viewer, q: Query, now = new Date()): Promise<{ body: string; rows: number; cut: boolean; filename: string }> {
  const { desks, context, costs: read, cut } = await find(viewer, q, now)
  const [costs, more, { timeZone }] = await Promise.all([viewer.seesMoney ? read ?? returnCosts(desks, context) : null, fileFacts(desks.map((d) => d.row.id)), businessPlace()])
  const people = viewer.can('customers.export')
  const day = (at: Date | null) => (at ? dayOf(at, timeZone) : '')
  const head = ['Return', 'Asked', 'Channel', 'Market', 'Order', people ? 'Buyer' : leftOut('Buyer'), 'Country', 'Ships', 'Product', 'Size', 'Colour', 'SKU', 'Pieces', 'Why', 'Buyer says', 'Step', 'Goods', 'Grade', 'Place', 'Money', 'Currency', 'Paid', 'Paid back', 'To pay', 'Clock ends', 'Tracking', 'Closed because', ...(costs ? ['Costs us (EUR)'] : []),
    people ? 'E-mail' : leftOut('E-mail'), 'Carrier', 'Notes', 'Refund status', 'Received', 'Checked', 'Paid back on', 'In stock on']
  const rows = desks.flatMap((d) => d.row.pieces.map((p, i) => {
    const [r, { ret }, own] = [d.row, d, more.get(d.row.id)]
    // The money of a return stands once, on its first line: a sum over the column is right.
    const once = <T,>(v: T) => (i === 0 ? v : '')
    return [r.number, r.askedAt.slice(0, 10), r.channelName, r.market ?? '', r.order?.number ?? '', people ? textCell(r.buyer) : '', r.country ?? '', r.ships === 'AMAZON' ? 'Amazon' : 'We', textCell(p.name), textCell(p.size), textCell(p.colour), textCell(p.sku), p.quantity, r.reason.words, textCell(r.says?.own), STEPS[r.step].name, r.goods.words, p.grade ?? '', p.place ?? '', r.money.words, r.paid?.currency ?? r.back?.currency ?? '', once(amount(r.paid)), once(amount(r.back)), once(amount(r.toPay)), once(r.clock?.at ?? ''), textCell(ret.returnTrackingNumber), textCell(ret.closedWhy), ...(costs ? [once(costs.get(r.id)?.total != null ? (costs.get(r.id)!.total! / 100).toFixed(2) : '')] : []),
      people ? textCell(own?.email) : '', textCell(ret.returnLabelCarrier), textCell(own?.notes), ret.refundStatus, day(ret.receivedAt), day(ret.inspectedAt), day(ret.refundedAt), day(ret.restockedAt)]
  }))
  return { body: csvDocument(head, rows), rows: desks.length, cut, filename: `returns-${now.toISOString().slice(0, 10)}.csv` }
}

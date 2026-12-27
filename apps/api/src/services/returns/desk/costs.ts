/**
 * Returns — what one return costs us, in euro cents without VAT. No second definition of money: sales, fees, labels, product cost and
 * refunds are read by services/numbers (the numbers of Insights); this file only says which part of them a return loses.
 *
 *   way there   the shipping of the order, for the pieces that came back. We sent them for nothing.
 *   way back    our label: its real price, else what a label to that country usually costs. 0 when the buyer or Amazon pays.
 *   fees        what the channel kept: the fees of these pieces less what it gave back with the refund. Known only when the channel's
 *               record says it; else "not known", left out of the sum, and `sure` is false.
 *   lost value  thrown away = the whole product cost. Second quality, repair, set aside = the percent of its grade (Rules › Grades):
 *               we take as much off its worth as off the price. Less what we kept of the buyer's money. Back in stock = nothing.
 *
 * null = not known yet: not checked, or the product has no cost. Never 0. A return that is closed without goods costs its shipping.
 */
import type { ReturnCost } from '@nexus/shared/returns'
import { orderCosts, readCostBook, type LineCosts } from '../../numbers/costs.js'
import type { SaleLine } from '../../numbers/definition.js'
import { dayOf } from '../../numbers/period.js'
import { readProducts } from '../../numbers/products.js'
import { readRefunds } from '../../numbers/refunds.js'
import { readOrders } from '../../numbers/sales.js'
import type { Desk, DeskContext } from './facts.js'
import { cash } from './steps.js'

const DAY = 86_400_000
const euro = (cents: number) => cash({ cents, currency: 'EUR' })

/** The parts in words: "way there €5.90 · the buyer paid the way back · fee €0.40". */
export function costWords(c: Omit<ReturnCost, 'words'>, wayBack: 'US' | 'BUYER' | 'AMAZON'): string {
  const part = (name: string, cents: number | null) => (cents === null ? `${name} not known` : `${name} ${euro(cents)}`)
  return [part('way there', c.there), wayBack === 'BUYER' ? 'the buyer paid the way back' : wayBack === 'AMAZON' ? 'Amazon paid the way back' : part('way back', c.back), part('fees that stay', c.fees), c.lost ? part('lost value', c.lost) : c.lost === null ? 'lost value not known' : null].filter(Boolean).join(' · ')
}

/** `grade`: what it would cost with this grade and place (the station asks before "Done"). */
export async function returnCosts(desks: readonly Desk[], context: DeskContext, what?: { grades: ReadonlyArray<{ place: string; offPercent: number }> }): Promise<Map<string, ReturnCost & { byGrade?: ReturnCost[] }>> {
  const out = new Map<string, ReturnCost & { byGrade?: ReturnCost[] }>()
  const { ctx, now, book } = context
  const withOrder = desks.filter((d) => d.row.order)
  const orderIds = [...new Set(withOrder.map((d) => d.row.order!.id))]
  if (!orderIds.length) return new Map(desks.map((d) => [d.row.id, { there: null, back: null, fees: null, lost: null, total: null, sure: false, words: 'Not known: there is no order.' }]))
  const span = { from: new Date(now.getTime() - 400 * DAY), to: now }
  const [lines, costBook, refunds] = await Promise.all([readOrders(orderIds, ctx), readCostBook(span, ctx, orderIds), readRefunds({ from: new Date(0), to: new Date(now.getTime() + DAY) }, ctx, [], orderIds)])
  const products = await readProducts([...lines.flatMap((l) => l.productId ?? []), ...desks.flatMap((d) => d.row.pieces.flatMap((p) => p.productId ?? []))])
  const byOrder = new Map<string, SaleLine[]>()
  for (const line of lines) byOrder.set(line.orderId, [...(byOrder.get(line.orderId) ?? []), line])
  const costsOf = new Map<string, LineCosts[]>([...byOrder].map(([id, own]) => [id, orderCosts(own, own[0].market, costBook, products, ctx.perEuro)]))

  for (const desk of desks) {
    const { row, ret, facts } = desk
    const own = row.order ? byOrder.get(row.order.id) : undefined
    if (!own) { out.set(row.id, { there: null, back: null, fees: null, lost: null, total: null, sure: false, words: 'Not known: there is no order.' }); continue }
    const lineCosts = costsOf.get(row.order!.id)!
    // Its pieces on the lines of the order.
    const parts = ret.items.map((item) => {
      const i = own.findIndex((l) => l.lineId === item.orderItemId) >= 0 ? own.findIndex((l) => l.lineId === item.orderItemId) : own.findIndex((l) => l.productId !== null && l.productId === item.productId)
      return i < 0 ? null : { item, line: own[i], cost: lineCosts[i], share: own[i].pieces > 0 ? Math.min(1, item.quantity / own[i].pieces) : 0 }
    })
    const sum = (of: (p: NonNullable<(typeof parts)[number]>) => number | null): number | null => parts.reduce<number | null>((n, p) => { const v = p && of(p); return n === null || v === null ? null : n + v }, 0)
    const amazon = row.ships === 'AMAZON'
    const there = amazon ? 0 : sum((p) => (p.cost.shippingHow === 'NOT_KNOWN' ? null : Math.round(p.cost.shippingEur * p.share)))
    const payer = amazon ? 'AMAZON' as const : desk.start.wayBack
    const back = payer !== 'US' ? 0 : ret.buyerKeeps ? 0 : ret.labelCostCents ?? costBook.usualLabel(row.country)
    const feeBack = refunds.lines.filter((r) => r.orderId === row.order!.id && (r.returnId === row.id || r.returnId === null)).reduce((n, r) => n + r.feeBackEur, 0)
    const fees = feeBack > 0 ? Math.max(0, (sum((p) => Math.round(p.cost.feesEur * p.share)) ?? 0) - feeBack) : null

    /** What we kept of the price, without VAT, in euro. */
    const vat = parts.find(Boolean)?.line.vatShare ?? 0
    const perEuro = row.paid ? ctx.perEuro(row.paid.currency, dayOf(now, ctx.place.timeZone)) : null
    const kept = (off: number | null) => {
      // null = two grades: what is taken off each piece together (amount.ts).
      const cents = facts.money === 'paid' && row.back && row.paid ? row.paid.cents - row.back.cents : off === null ? desk.amount.offCents : row.paid ? Math.round((row.paid.cents * off) / 100) : 0
      return perEuro ? Math.max(0, Math.round((cents * (1 - vat)) / perEuro)) : 0
    }
    const goods = (p: NonNullable<(typeof parts)[number]>) => (p.cost.goodsEur === null ? null : Math.round(p.cost.goodsEur * p.share))
    const lostOf = (share: (item: (typeof ret.items)[number]) => number, offPercent: number | null): number | null => { const worth = sum((p) => { const s = share(p.item); return s === 0 ? 0 : goods(p) === null ? null : Math.round(goods(p)! * s) }); return worth === null ? null : Math.max(0, worth - kept(offPercent)) }
    const shareOf = (place: string | null, grade: string | null) => (place === 'SCRAP' ? 1 : !place || place === 'SELLABLE' ? 0 : (grade ? book.grade(grade as never).offPercent : 50) / 100)
    const judged = ['graded', 'in_stock', 'written_off'].includes(facts.goods)
    const lost = amazon ? (ret.channelDisposition === null ? null : ret.channelDisposition === 'SELLABLE' ? 0 : lostOf(() => 1, 0))
      : ret.buyerKeeps ? lostOf(() => 1, 0) : judged ? lostOf((item) => (item.oddKind ? 1 : shareOf(item.disposition, item.conditionGrade)), desk.start.offPercent) : null
    const make = (value: number | null): ReturnCost => {
      const known = there !== null && back !== null && value !== null
      const cost = { there, back, fees, lost: value, total: known ? there! + back! + (fees ?? 0) + value! : null, sure: known && fees !== null && (payer !== 'US' || ret.labelCostCents !== null) }
      return { ...cost, words: costWords(cost, payer) }
    }
    out.set(row.id, { ...make(lost), ...(what ? { byGrade: what.grades.map((g) => make(lostOf(() => (g.place === 'SCRAP' ? 1 : g.place === 'SELLABLE' ? 0 : g.offPercent / 100), g.offPercent))) } : {}) })
  }
  return out
}

/**
 * Buying — repeat orders: a saved list becomes a DRAFT order, by one press or by its clock.
 *
 * The clock runs only when the server is told to (NEXUS_ENABLE_SCHEDULED_PO=1). One turn of the clock makes one order: the
 * list's next date moves on in the same transaction that makes the order, and the order carries the turn in its key. (Until
 * 2026-12-24 the order was made first and the date moved after it: a crash or a second server between the two ordered twice.)
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { BuyingError } from './buying-error.js'
import { announceOrder, makeOrder, type MakeOrderInput } from './make-order.js'
import { shownTotal } from './line-price.js'
import { familyRows } from './order-lines.js'

const TEMPLATE = { items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] } } satisfies Prisma.PoTemplateInclude
type Template = Prisma.PoTemplateGetPayload<{ include: typeof TEMPLATE }>

/** The price of the list counts only while the supplier has none of their own: a price list read since then wins. */
async function linesOf(db: Prisma.TransactionClient | typeof prisma, template: Template) {
  const ids = template.items.flatMap((i) => (i.productId ? [i.productId] : []))
  const priced = new Set(template.supplierId && ids.length
    ? (await db.supplierProduct.findMany({ where: { supplierId: template.supplierId, productId: { in: ids }, costCents: { not: null }, currencyCode: template.currencyCode }, select: { productId: true } })).map((r) => r.productId) : [])
  return template.items.map((i) => ({
    productId: i.productId, sku: i.sku, supplierSku: i.supplierSku, quantity: i.quantityOrdered, note: i.note, freeOfCharge: i.freeOfCharge,
    unitCostCents: i.productId && priced.has(i.productId) ? null : i.unitCostCents,
  }))
}
const orderOf = async (db: Prisma.TransactionClient | typeof prisma, template: Template) => ({
  supplierId: template.supplierId, warehouseId: template.warehouseId, currencyCode: template.currencyCode, lines: await linesOf(db, template),
}) satisfies Partial<MakeOrderInput>

export async function orderFromList(templateId: string, options: { actor: string | null; expectedDeliveryDate?: Date | null; createKey?: string | null }) {
  const template = await prisma.poTemplate.findUnique({ where: { id: templateId }, include: TEMPLATE })
  if (!template || template.deletedAt) throw new BuyingError('LIST_NOT_FOUND', 'Template not found', 404)
  if (!template.items.length) throw new BuyingError('NO_LINES', 'Template has no items', 400)
  return makeOrder({
    source: 'REPEAT', ...(await orderOf(prisma, template)), notes: template.notes, createdBy: options.actor,
    expectedDeliveryDate: options.expectedDeliveryDate ?? undefined, createKey: options.createKey,
  })
}

/**
 * The next day of a clock. By month it keeps the day of the month (`dayOfMonth`, the day the clock began on): the 31st is the last
 * day of a shorter month and the 31st again after it. (31 January + 1 month was 3 March, and stayed the 3rd: February had no order.)
 */
export function nextTurn(from: Date, cadence: string, interval: number, dayOfMonth = from.getDate()): Date {
  const next = new Date(from)
  const n = Math.max(1, interval)
  if (cadence === 'DAILY') next.setDate(next.getDate() + n)
  else if (cadence === 'MONTHLY' || cadence === 'QUARTERLY') {
    next.setDate(1)
    next.setMonth(next.getMonth() + n * (cadence === 'QUARTERLY' ? 3 : 1))
    next.setDate(Math.min(dayOfMonth, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()))
  } else next.setDate(next.getDate() + 7 * (cadence === 'WEEKLY' ? n : 1))
  return next
}
/** The turn after this one, always after now: a clock that was off for months makes one order, not one for each month. */
function turnAfter(turn: { cadence: string; cadenceInterval: number; startsAt: Date; nextRunAt: Date }, now: Date): Date {
  if (turn.cadence !== 'MONTHLY' && turn.cadence !== 'QUARTERLY') return nextTurn(now, turn.cadence, turn.cadenceInterval)
  // Its day is cut only when it stands on the last day of a month that has no such day; a day that a person picked since counts as it is.
  const cut = nextTurn(turn.nextRunAt, 'DAILY', 1).getDate() === 1 && turn.startsAt.getDate() > turn.nextRunAt.getDate()
  const dayOfMonth = (cut ? turn.startsAt : turn.nextRunAt).getDate()
  let next = turn.nextRunAt
  do next = nextTurn(next, turn.cadence, turn.cadenceInterval, dayOfMonth); while (next <= now)
  return next
}

export const clockIsOn = () => process.env.NEXUS_ENABLE_SCHEDULED_PO === '1'
const CADENCES = new Set(['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY'])

/** The view "Repeat orders": each saved list with its photos, its clock and the last order it made. `deleted`: the lists in the trash. */
export async function listRepeats(deleted = false) {
  const lists = await prisma.poTemplate.findMany({
    where: { deletedAt: deleted ? { not: null } : null }, orderBy: { createdAt: 'desc' }, take: 500,
    include: { ...TEMPLATE, supplier: { select: { id: true, name: true } }, schedules: { orderBy: { nextRunAt: 'asc' } } },
  })
  const lastIds = lists.flatMap((l) => l.schedules.flatMap((s) => (s.lastGeneratedPoId ? [s.lastGeneratedPoId] : [])))
  const [families, orders] = await Promise.all([
    familyRows(lists.flatMap((l) => l.items.flatMap((i) => (i.productId ? [i.productId] : [])))),
    lastIds.length ? prisma.purchaseOrder.findMany({ where: { id: { in: lastIds } }, select: { id: true, poNumber: true, createdAt: true } }) : [],
  ])
  const familyOf = new Map(families.flatMap((f) => f.sizes.map((s) => [s.productId, f] as const)))
  return {
    clock: clockIsOn(),
    rows: lists.map((l) => {
      const products = [...new Set(l.items.flatMap((i) => { const f = i.productId ? familyOf.get(i.productId) : undefined; return f ? [f] : [] }))]
      const s = l.schedules.find((x) => x.isActive) ?? l.schedules[0]
      const last = orders.find((o) => l.schedules.some((x) => x.lastGeneratedPoId === o.id))
      return {
        id: l.id, name: l.name, supplier: l.supplier, currency: l.currencyCode, pieces: l.items.reduce((n, i) => n + i.quantityOrdered, 0), totalCents: shownTotal(l.items.reduce((n, i) => n + i.quantityOrdered * i.unitCostCents, 0), l.items),
        products: products.slice(0, 3).map((f) => ({ name: f.name, colour: f.colour, photoUrl: f.photoUrl })), productCount: products.length,
        schedule: s ? { id: s.id, cadence: s.cadence, interval: s.cadenceInterval, nextRunAt: s.nextRunAt, isActive: s.isActive, expectedLeadDays: s.expectedLeadDays } : null,
        last: last ? { id: last.id, number: last.poNumber, at: last.createdAt } : null,
      }
    }),
  }
}

export interface RepeatEvery { cadence: string; interval: number; nextRunAt?: string | null }
const everyIn = (every: RepeatEvery | null | undefined) => {
  if (!every) return null
  if (!CADENCES.has(every.cadence)) throw new BuyingError('BAD_INPUT', 'Pick how often: every week, month or quarter.', 400)
  const interval = Math.min(52, Math.max(1, Math.floor(Number(every.interval)) || 1))
  const typed = every.nextRunAt ? new Date(every.nextRunAt) : null
  const first = typed && !Number.isNaN(typed.getTime()) ? typed : null
  const startsAt = first ?? new Date()
  return { cadence: every.cadence, cadenceInterval: interval, startsAt, nextRunAt: first ?? nextTurn(startsAt, every.cadence, interval) }
}

/** "Repeat this order": the lines of an order become a list, with a clock when they said how often. One press. */
export async function repeatOrder(orderId: string, input: { name?: string; every?: RepeatEvery | null }, actor: string | null) {
  const every = everyIn(input.every)
  const po = await prisma.purchaseOrder.findUnique({ where: { id: orderId }, include: { items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] }, supplier: { select: { name: true } } } })
  if (!po) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  if (!po.items.length) throw new BuyingError('NO_LINES', 'This order has no lines yet.')
  const list = await prisma.poTemplate.create({
    data: {
      name: input.name?.trim().slice(0, 200) || `${po.supplier?.name ?? 'Order'}, as ${po.poNumber}`, supplierId: po.supplierId, warehouseId: po.warehouseId, currencyCode: po.currencyCode, notes: po.notes, createdBy: actor,
      items: { create: po.items.map((i, lineOrder) => ({ productId: i.productId, sku: i.sku, supplierSku: i.supplierSku, quantityOrdered: i.quantityOrdered, unitCostCents: i.unitCostCents, freeOfCharge: i.freeOfCharge, note: i.note, lineOrder })) },
      ...(every ? { schedules: { create: { ...every, createdBy: actor } } } : {}),
    },
  })
  return { id: list.id, name: list.name, clock: clockIsOn() }
}
/** How often a list repeats; null: never by itself. */
export async function setRepeatEvery(listId: string, input: RepeatEvery | null, actor: string | null): Promise<{ ok: true }> {
  const every = everyIn(input)
  const list = await prisma.poTemplate.findUnique({ where: { id: listId }, include: { schedules: { orderBy: { nextRunAt: 'asc' }, select: { id: true } } } })
  if (!list || list.deletedAt) throw new BuyingError('LIST_NOT_FOUND', 'This list is not there any more.', 404)
  await prisma.$transaction(async (tx) => {
    // One clock for each list: a second one would order twice.
    await tx.poSchedule.updateMany({ where: { templateId: listId }, data: { isActive: false } })
    if (!every) return
    if (list.schedules[0]) await tx.poSchedule.update({ where: { id: list.schedules[0].id }, data: { ...every, isActive: true } })
    else await tx.poSchedule.create({ data: { templateId: listId, ...every, createdBy: actor } })
  })
  return { ok: true }
}
/** Undo of "Delete this list". */
export async function restoreRepeat(listId: string): Promise<{ ok: true }> {
  const done = await prisma.poTemplate.updateMany({ where: { id: listId, deletedAt: { not: null } }, data: { deletedAt: null } })
  if (!done.count) throw new BuyingError('LIST_NOT_FOUND', 'This list is not in the trash.', 404)
  return { ok: true }
}

/** One tick: every list whose day has come makes one DRAFT. Nothing is approved or sent. */
export async function runRepeatClock(now = new Date()): Promise<string> {
  const due = await prisma.poSchedule.findMany({ where: { isActive: true, nextRunAt: { lte: now } }, include: { template: { include: TEMPLATE } }, take: 25 })
  if (!due.length) return 'no schedules due'
  let fired = 0; let failed = 0
  for (const turn of due) {
    // A second server, or the same tick again, finds the turn gone and makes nothing.
    const mine = { id: turn.id, isActive: true, nextRunAt: turn.nextRunAt }
    try {
      const { template } = turn
      if (!template || template.deletedAt) {
        await prisma.poSchedule.updateMany({ where: mine, data: { isActive: false, lastRunAt: now } }); failed++; continue
      }
      const nextRunAt = turnAfter(turn, now)
      if (!template.items.length) {
        await prisma.poSchedule.updateMany({ where: mine, data: { lastRunAt: now, nextRunAt } }); failed++; continue
      }
      const made = await prisma.$transaction(async (tx) => {
        const claimed = await tx.poSchedule.updateMany({ where: mine, data: { lastRunAt: now, nextRunAt } })
        if (claimed.count === 0) return null
        const done = await makeOrder({
          source: 'SCHEDULE', ...(await orderOf(tx, template)), createKey: `schedule:${turn.id}:${turn.nextRunAt.toISOString()}`,
          expectedDeliveryDate: turn.expectedLeadDays ? new Date(now.getTime() + turn.expectedLeadDays * 86_400_000) : undefined,
          notes: template.notes, remark: `Made by the clock of the list "${template.name}"`,
        }, tx)
        await tx.poSchedule.update({ where: { id: turn.id }, data: { lastGeneratedPoId: done.order.id } })
        return done
      }, { maxWait: 10_000, timeout: 30_000 })
      if (!made) continue
      if (made.made) announceOrder(made.order)
      fired++
    } catch (error) {
      logger.warn(`scheduled-po: failed to fire schedule ${turn.id}`, { err: error instanceof Error ? error.message : String(error) })
      failed++
    }
  }
  return `due=${due.length} fired=${fired} failed=${failed}`
}

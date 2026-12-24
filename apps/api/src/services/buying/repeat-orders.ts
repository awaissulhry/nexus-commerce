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

const TEMPLATE = { items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] } } satisfies Prisma.PoTemplateInclude
type Template = Prisma.PoTemplateGetPayload<{ include: typeof TEMPLATE }>

/** The price of the list counts only while the supplier has none of their own: a price list read since then wins. */
async function linesOf(db: Prisma.TransactionClient | typeof prisma, template: Template) {
  const ids = template.items.flatMap((i) => (i.productId ? [i.productId] : []))
  const priced = new Set(template.supplierId && ids.length
    ? (await db.supplierProduct.findMany({ where: { supplierId: template.supplierId, productId: { in: ids }, costCents: { not: null }, currencyCode: template.currencyCode }, select: { productId: true } })).map((r) => r.productId) : [])
  return template.items.map((i) => ({
    productId: i.productId, sku: i.sku, supplierSku: i.supplierSku, quantity: i.quantityOrdered, note: i.note,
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

export function nextTurn(from: Date, cadence: string, interval: number): Date {
  const next = new Date(from)
  const n = Math.max(1, interval)
  if (cadence === 'DAILY') next.setDate(next.getDate() + n)
  else if (cadence === 'MONTHLY') next.setMonth(next.getMonth() + n)
  else if (cadence === 'QUARTERLY') next.setMonth(next.getMonth() + n * 3)
  else next.setDate(next.getDate() + 7 * (cadence === 'WEEKLY' ? n : 1))
  return next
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
      const nextRunAt = nextTurn(now, turn.cadence, turn.cadenceInterval)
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

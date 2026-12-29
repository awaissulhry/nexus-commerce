/**
 * A new master price for a later day, for many sizes in one step ("Price change" of the Calendar, "On a date" of Prices). Each size
 * is one `ScheduledProductChange`, as before: the job that carries them out (`jobs/scheduled-changes.job.ts`) is the only one that
 * writes the price. The day begins at midnight of the business.
 */
import prisma from '../../../db.js'
import { addDays, businessPlace, dayOf, isDay, startOf } from '../../numbers/period.js'
import { masterPriceBoundsReason, priceBoundsOf } from '../../price-bounds.service.js'
import { SaleAskError } from './sale-plan.js'

export interface PlannedLine { productId: string; priceCents: number }
export interface PlannedAnswer { ids: string[]; count: number; day: string; /** Where it was before, for Undo. */ fromDay?: string }

async function momentOf(day: string, now: Date): Promise<Date> {
  if (!isDay(day)) throw new SaleAskError('Choose the day.')
  const { timeZone } = await businessPlace()
  const today = dayOf(now, timeZone)
  if (day <= today) throw new SaleAskError('Choose a day after today. For today change the price in Prices.')
  if (day > addDays(today, 366)) throw new SaleAskError('At most one year ahead.')
  return startOf(day, timeZone)
}

/** The floor and the ceiling that a person typed: on its day the price would be refused, and nobody would be there to read it. */
async function insideLimits(lines: readonly PlannedLine[]): Promise<void> {
  const products = new Map((await prisma.product.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, sku: true, minPrice: true, maxPrice: true } })).map((p) => [p.id, p]))
  const wrong = lines.flatMap((l) => { const p = products.get(l.productId); const reason = p && masterPriceBoundsReason(l.priceCents / 100, priceBoundsOf(p)); return reason ? [`${p.sku}: ${reason}`] : [] })
  if (wrong.length) throw new SaleAskError(`Nothing is planned. ${wrong[0]}.${wrong.length > 1 ? ` And ${wrong.length - 1} more.` : ''}`)
}

export async function planPrices(ask: { day: string; lines: readonly PlannedLine[] }, by: string | null, now = new Date()): Promise<PlannedAnswer> {
  const at = await momentOf(ask.day, now)
  const lines = [...new Map(ask.lines.map((l) => [l.productId, l])).values()]
  if (!lines.length) throw new SaleAskError('Choose the products.')
  if (lines.length > 2000) throw new SaleAskError('At most 2000 sizes at once.')
  if (lines.some((l) => !Number.isInteger(l.priceCents) || l.priceCents <= 0)) throw new SaleAskError('A price is above 0.')
  const known = new Set((await prisma.product.findMany({ where: { id: { in: lines.map((l) => l.productId) }, deletedAt: null }, select: { id: true } })).map((p) => p.id))
  const go = lines.filter((l) => known.has(l.productId))
  if (!go.length) throw new SaleAskError('These products are not there any more.')
  await insideLimits(go)
  const made = await prisma.scheduledProductChange.createManyAndReturn({ data: go.map((l) => ({ productId: l.productId, kind: 'PRICE', payload: { basePrice: l.priceCents / 100 }, scheduledFor: at, createdBy: by })), select: { id: true } })
  return { ids: made.map((m) => m.id), count: made.length, day: ask.day }
}

/** Another day, or another price. Only what still waits can change. */
export async function changePlanned(ids: readonly string[], change: { day?: string; priceCents?: number }, now = new Date()): Promise<PlannedAnswer> {
  if (change.priceCents !== undefined && (!Number.isInteger(change.priceCents) || change.priceCents <= 0)) throw new SaleAskError('A price is above 0.')
  const at = change.day === undefined ? undefined : await momentOf(change.day, now)
  const { timeZone } = await businessPlace()
  const waiting = await prisma.scheduledProductChange.findMany({ where: { id: { in: [...ids] }, kind: 'PRICE', status: 'PENDING' }, orderBy: { scheduledFor: 'asc' }, select: { id: true, productId: true, scheduledFor: true } })
  if (!waiting.length) throw new SaleAskError('This price change does not wait any more. Read the page again.')
  if (change.priceCents !== undefined) await insideLimits(waiting.map((w) => ({ productId: w.productId, priceCents: change.priceCents! })))
  const { count } = await prisma.scheduledProductChange.updateMany({ where: { id: { in: waiting.map((w) => w.id) }, status: 'PENDING' }, data: { ...(at ? { scheduledFor: at } : {}), ...(change.priceCents === undefined ? {} : { payload: { basePrice: change.priceCents / 100 } }) } })
  const fromDay = dayOf(waiting[0].scheduledFor, timeZone)
  return { ids: waiting.map((w) => w.id), count, day: change.day ?? fromDay, fromDay }
}

/** Taken back before its day; `putBackPlanned` is its Undo. A change that is being carried out right now is not stopped. */
export async function dropPlanned(ids: readonly string[]): Promise<{ count: number; ids: string[] }> {
  const waiting = await prisma.scheduledProductChange.findMany({ where: { id: { in: [...ids] }, kind: 'PRICE', status: 'PENDING' }, select: { id: true } })
  const { count } = await prisma.scheduledProductChange.updateMany({ where: { id: { in: waiting.map((w) => w.id) }, status: 'PENDING' }, data: { status: 'CANCELLED' } })
  if (!count) throw new SaleAskError('This price change does not wait any more. Read the page again.')
  return { count, ids: waiting.map((w) => w.id) }
}
export async function putBackPlanned(ids: readonly string[], now = new Date()): Promise<{ count: number }> {
  const { count } = await prisma.scheduledProductChange.updateMany({ where: { id: { in: [...ids] }, kind: 'PRICE', status: 'CANCELLED', scheduledFor: { gt: now } }, data: { status: 'PENDING' } })
  if (!count) throw new SaleAskError('Its day is over. Plan it again.')
  return { count }
}

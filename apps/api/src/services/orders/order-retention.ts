/**
 * How long an order must stay in Nexus. The minimum is the one of Settings › Data and privacy (7 years); a business may
 * keep its orders longer, never shorter. No path that deletes an order for good may take one before that day.
 */
import prisma from '../../db.js'

export const ORDER_KEEP_MIN_DAYS = 2555
const DAY_MS = 24 * 3600_000

/** The days this business keeps an order: its own setting, never under the minimum. */
export async function orderKeepDays(db: Pick<typeof prisma, 'dataRetentionPolicy'> = prisma): Promise<number> {
  const row = await db.dataRetentionPolicy.findFirst({ select: { policies: true } })
  const own = Number((row?.policies as Record<string, unknown> | null)?.orders)
  return Number.isFinite(own) && own > ORDER_KEEP_MIN_DAYS ? own : ORDER_KEEP_MIN_DAYS
}

/** The day an order may go: counted from the sale, or from the day Nexus took it when the sale has no date. */
export function orderKeepUntil(order: { purchaseDate?: Date | null; createdAt: Date }, keepDays: number): Date {
  return new Date((order.purchaseDate ?? order.createdAt).getTime() + keepDays * DAY_MS)
}

/** Orders split into those that may go for good now and those that must stay, with their day. */
export function splitByKeep<T extends { purchaseDate?: Date | null; createdAt: Date }>(orders: readonly T[], keepDays: number, now = Date.now()): { goes: T[]; stays: Array<{ order: T; until: Date }> } {
  const goes: T[] = []
  const stays: Array<{ order: T; until: Date }> = []
  for (const order of orders) {
    const until = orderKeepUntil(order, keepDays)
    if (until.getTime() <= now) goes.push(order)
    else stays.push({ order, until })
  }
  return { goes, stays }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const day = (date: Date): string => `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
export const mustStaySentence = (until: Date): string => `Orders must stay at least 7 years. This one stays until ${day(until)}.`

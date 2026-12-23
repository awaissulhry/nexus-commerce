import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

/**
 * What is new to a colleague who began yesterday. Without a read mark on a conversation everything in it would be "new": hundreds of messages of a time they
 * were not here. So for the office, new begins with the person's first day (their invitation accepted; made without one: that moment). What was written before
 * is there to read, and what waits for an answer waits on Today as for everybody. A customer's person has no such day: what we wrote to them before their
 * first visit IS new to them.
 */

/** The mark of a conversation of which the person said "unread" from its very first message on: nothing of it is read, also what is older than their first day. */
export const NOTHING_READ = new Date(0)
export const readsNothing = (mark: { readonly readAt: Date }): boolean => mark.readAt.getTime() === NOTHING_READ.getTime()

/** The first day of an office person; a session that names nobody of the tenant has none (then everything is new, as ever). */
export async function firstDayOf(client: FactoryClient | CommandTx, userId: string): Promise<Date> {
  const [row] = await (client as CommandTx).$queryRaw<{ since: Date | null }[]>`
    SELECT COALESCE((SELECT min(i."acceptedAt") FROM "Invitation" i WHERE i."userId" = ${userId}::uuid), (SELECT u."createdAt" FROM "User" u WHERE u."id" = ${userId}::uuid)) AS "since"`
  return row?.since ?? NOTHING_READ
}

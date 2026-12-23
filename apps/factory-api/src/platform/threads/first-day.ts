import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

/**
 * What is new to a colleague who began yesterday. Without a read mark on a conversation everything in it would be "new": hundreds of messages of a time they
 * were not here. So for the office, new begins with the person's first day (their invitation accepted; made without one: that moment). What was written before
 * is there to read. One thing of before stays new: what somebody outside wrote and nobody of us answered (answeredUpTo): a customer who waits never disappears,
 * also on the day when the whole office is new. A customer's person has no such day: what we wrote to them before their first visit IS new to them.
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

/** A place in a conversation, in its order. */
export interface Place {
  readonly at: Date
  readonly id: string
}
export const isAfter = (message: Place, place: Place): boolean => message.at > place.at || (message.at.getTime() === place.at.getTime() && message.id > place.id)

/**
 * Of these conversations the open ones, each with our last answer in it (null: we never answered): what somebody outside wrote after it waits for us, as
 * ./waiting-list.ts says it. One that is closed, or marked done, is not in the map: nobody waits there.
 */
export async function answeredUpTo(client: FactoryClient | CommandTx, threadIds: readonly string[]): Promise<Map<string, Place | null>> {
  if (threadIds.length === 0) return new Map()
  const rows = await (client as CommandTx).$queryRaw<{ threadId: string; id: string | null; at: Date | null }[]>`
    SELECT t."id"::text AS "threadId", ours."id"::text AS "id", ours."at"
      FROM "Thread" t
      LEFT JOIN LATERAL (
        SELECT m."id", m."at" FROM "Message" m
         WHERE m."tenantId" = t."tenantId" AND m."threadId" = t."id" AND m."direction" = 'OUTBOUND' AND m."eventKey" IS NULL
         ORDER BY m."at" DESC, m."id" DESC LIMIT 1
      ) ours ON TRUE
     WHERE t."id" = ANY(${[...threadIds]}::uuid[]) AND t."status" = 'OPEN' AND t."doneAt" IS NULL`
  return new Map(rows.map((row) => [row.threadId, row.id && row.at ? { id: row.id, at: row.at } : null]))
}

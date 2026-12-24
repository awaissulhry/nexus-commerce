import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { bareYesSql } from './bare-yes'

/**
 * What is new to a colleague who began yesterday. Without a read mark on a conversation everything in it would be "new": hundreds of messages of a time they
 * were not here. So for the office, new begins with the person's first day (their invitation accepted; made without one: that moment). What was written before
 * is there to read. One thing of before stays new: what somebody outside wrote in the last weeks and nobody of us answered (waitingFrom): a customer who waits
 * never disappears, also on the day when the whole office is new. A customer's person has no such day: what we wrote to them before their first visit IS new to them.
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

/** So many days before the first day an unanswered word still waits: a "thank you" of last year is a last word too, and nobody marks it done. */
export const WAITS_DAYS = 60

/**
 * Of these conversations the ones in which somebody outside may wait for us, for a person without a mark on them: what they wrote after this place is new,
 * also when it is older than the person's first day. As ./waiting-list.ts says who waits: after our last answer, in an open conversation nobody marked done;
 * the people of a group talk among themselves (but one with the floor in it).
 */
export async function waitingFrom(client: FactoryClient | CommandTx, userId: string, since: Date, threadIds: readonly string[]): Promise<Map<string, Place>> {
  if (threadIds.length === 0) return new Map()
  const rows = await (client as CommandTx).$queryRawUnsafe<{ threadId: string; id: string | null; at: Date | null }[]>(
    `SELECT t."id"::text AS "threadId", ours."id"::text AS "id", ours."at"
      FROM "Thread" t
      LEFT JOIN LATERAL (
        SELECT m."id", m."at" FROM "Message" m
         WHERE m."tenantId" = t."tenantId" AND m."threadId" = t."id" AND m."direction" = 'OUTBOUND' AND m."eventKey" IS NULL
         ORDER BY m."at" DESC, m."id" DESC LIMIT 1
      ) ours ON TRUE
     WHERE t."id" = ANY($1::uuid[]) AND t."status" = 'OPEN' AND t."doneAt" IS NULL
       AND (t."recordType" <> 'ChatGroup' OR EXISTS (SELECT 1 FROM "ChatFloorBridge" b WHERE b."tenantId" = t."tenantId" AND b."groupId" = t."recordId"))
       AND NOT EXISTS (SELECT 1 FROM "ThreadRead" r WHERE r."tenantId" = t."tenantId" AND r."threadId" = t."id" AND r."userId" = $2::uuid)
       -- A yes with nothing beside it waits for nobody (./bare-yes.ts): then there is nothing of before.
       AND EXISTS (SELECT 1 FROM "Message" w WHERE w."tenantId" = t."tenantId" AND w."threadId" = t."id" AND w."direction" = 'INBOUND' AND w."eventKey" IS NULL
                     AND (ours."id" IS NULL OR (w."at", w."id") > (ours."at", ours."id")) AND NOT ${bareYesSql('w', 't')})`,
    [...threadIds],
    userId,
  )
  const earliest: Place = { at: new Date(Math.max(0, since.getTime() - WAITS_DAYS * 86_400_000)), id: '00000000-0000-0000-0000-000000000000' }
  return new Map(rows.map((row) => [row.threadId, row.id && row.at && row.at > earliest.at ? { id: row.id, at: row.at } : earliest]))
}

/** The same places as the columns of a grouped count: `unnest(threads, ids, times)`. */
export const placesOf = (places: ReadonlyMap<string, Place>): { readonly threads: string[]; readonly ids: string[]; readonly times: Date[] } => ({ threads: [...places.keys()], ids: [...places.values()].map((place) => place.id), times: [...places.values()].map((place) => place.at) })

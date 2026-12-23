import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { NOTHING_READ } from '../first-day'

/**
 * Two ticks: the other side opened the chat after the message was in it. One yes or no for a whole COMPANY — never which person, never when,
 * and never anybody of the floor (no read mark of a worker exists at all). It comes from the read marks people have for themselves
 * (ThreadRead, ../reads.ts "New since your last visit"): the furthest message anybody of that side has read.
 *
 *   openedByCustomer   for the office: a message we sent, opened by somebody of the customer (their portal people's marks name the party)
 *   openedByFactory    for the customer: a message of theirs, opened by somebody of the office — read in the tenant's scope after the portal's
 *                      own read (the partner role reads no office mark), answered as a yes or no only
 */

type Reader = FactoryClient | CommandTx
type Place = { readonly at: Date; readonly id: string }

async function furthest(client: Reader, threadId: string, partyId: string | null): Promise<Place | null> {
  const marks = await client.threadRead.findMany({ where: { threadId, partyId, readAt: { gt: NOTHING_READ } /* "unread" from the first message on: nobody opened it by that mark */ }, select: { lastReadMessageId: true } })
  if (marks.length === 0) return null
  return client.message.findFirst({ where: { threadId, id: { in: marks.map((mark) => mark.lastReadMessageId) } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { id: true, at: true } })
}

const upTo = (last: Place | null) => (message: Place): boolean => last !== null && (message.at < last.at || (message.at.getTime() === last.at.getTime() && message.id <= last.id))

export const openedByCustomer = async (client: Reader, thread: { readonly id: string; readonly partyId: string }): Promise<(message: Place) => boolean> => upTo(await furthest(client, thread.id, thread.partyId))

export const openedByFactory = async (client: Reader, threadId: string): Promise<(message: Place) => boolean> => upTo(await furthest(client, threadId, null))

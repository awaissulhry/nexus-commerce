import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import type { CommandTx } from '../../core/command'
import { actorOf, type RequestContext } from '../../core/context'
import { orderWallHolds } from './order-wall'
import { mayOnThread } from './records'
import { officeRecord, type RecordRef } from './threads'

/**
 * A record's conversation opened by an office person, with every wall of its reads: threads.read over the record (mayOnThread) and, on an
 * order or a sent order, the order wall (./order-wall.ts). Out of reach = not found. Every route that writes about a conversation or tells
 * something of it — follow, who answers, done, a draft, the summary, the people a note may name — opens it here, so what a person cannot
 * read they cannot touch either. An id proves nothing: who holds one still has to reach its record.
 */
export async function openedRecord(client: FactoryClient | CommandTx, context: RequestContext, record: RecordRef): Promise<Awaited<ReturnType<typeof officeRecord>>> {
  const found = await officeRecord(client, record)
  if (!mayOnThread(actorOf(context), THREADS_READ, record.type, found.scope) || !(await orderWallHolds(client, context, record, found.scope))) throw new NotFoundError('Record not found.')
  return found
}

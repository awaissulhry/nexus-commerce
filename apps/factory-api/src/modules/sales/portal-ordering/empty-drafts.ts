import type { FactoryClient } from '@nexus/factory-db'
import { noTakenOutMail } from '../../../platform/threads/chat/deleted'
import { requestsWithValue } from './empty-rows'
import { officeStartedIds } from './requests'

/**
 * A draft that the FACTORY started and that holds nothing yet: "New order" on a customer's page in the office makes one at once. It is no
 * order of the customer's: not in their list or among their chats, not on their Home, in no count, and not in the number of drafts they may
 * keep. It is theirs to see as soon as it holds something they can read:
 *
 *   a line with a value (an empty row of the grid is none) · a subject, their PO, a note, a wanted day, a part named for later, a picture · a message they can read (a mail of theirs that we put in and took out again is none) · a file they can read ·
 *   something asked of them on it
 *
 * Never a draft one of their own people started or saved (an empty one of theirs stays as it is), never one we made from a request of theirs
 * (they asked for it, whatever stands in it now), and never one that was sent before.
 * Among `ids`, the customer's only. Read in the tenant's scope: the partner's own reads no office person and not what only we see on it.
 */
export async function ourEmptyDrafts(db: FactoryClient, partyId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const empty = await db.portalOrderRequest.findMany({
    where: {
      id: { in: [...ids] },
      partyId,
      status: 'DRAFT',
      customerSeq: null,
      inquiryId: null,
      subject: null,
      customerRef: null,
      note: null,
      requestedDate: null,
      pictureFileId: null,
      laterParts: { isEmpty: true },
      createdById: { not: null },
    },
    select: { id: true, createdById: true, lastEditedById: true },
  })
  if (empty.length === 0) return new Set()
  const office = await officeStartedIds(db, empty.flatMap((row) => [row.createdById, row.lastEditedById]))
  const ours = empty.filter((row) => office.has(row.createdById!) && (row.lastEditedById === null || office.has(row.lastEditedById))).map((row) => row.id)
  if (ours.length === 0) return new Set()
  const lined = await requestsWithValue(db, ours)
  const onIt = { recordType: 'PortalOrderRequest', recordId: { in: ours }, partyId }
  const held = [
    ...(await db.thread.findMany({ where: { ...onIt, messages: { some: { AND: [{ audience: 'PARTNER' }, noTakenOutMail] } } }, select: { recordId: true } })),
    ...(await db.storedFile.findMany({ where: { ...onIt, status: 'AVAILABLE', visibility: { has: 'PARTNER' } }, select: { recordId: true } })),
    ...(await db.customerFileAsk.findMany({ where: { ...onIt, withdrawnAt: null }, select: { recordId: true } })),
    ...(await db.partnerTask.findMany({ where: { ...onIt, status: 'OPEN' }, select: { recordId: true } })),
  ]
  const holds = new Set([...lined, ...held.map((row) => row.recordId)])
  return new Set(ours.filter((id) => !holds.has(id)))
}

/** The rows a customer is shown: without the factory's own empty drafts. */
export async function withoutOurEmpty<Row extends { readonly id: string }>(
  reader: { readonly inTenant: <T>(work: (client: FactoryClient) => Promise<T>) => Promise<T>; readonly partyId: string },
  rows: readonly Row[],
): Promise<Row[]> {
  if (rows.length === 0) return []
  const empty = await reader.inTenant((db) => ourEmptyDrafts(db, reader.partyId, rows.map((row) => row.id)))
  return rows.filter((row) => !empty.has(row.id))
}

/** How many drafts the customer keeps: what they may have at most (ORDERING_LIMITS.drafts) counts these. */
export async function draftsKept(writer: {
  readonly scoped: <T>(work: (client: FactoryClient) => Promise<T>) => Promise<T>
  readonly inTenant: <T>(work: (client: FactoryClient) => Promise<T>) => Promise<T>
  readonly companyId: string
  readonly partyId: string
}): Promise<number> {
  const drafts = await writer.scoped((client) => client.portalOrderRequest.findMany({ where: { companyId: writer.companyId, partyId: writer.partyId, status: 'DRAFT', discardAt: null }, select: { id: true } }))
  return (await withoutOurEmpty(writer, drafts)).length
}

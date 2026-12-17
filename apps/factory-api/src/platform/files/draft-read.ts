import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { PORTAL_ORDER_DRAFTS_EDIT } from '@nexus/factory-domain/sales/portal-ordering/permissions'
import type { CommandTx } from '../../core/command'

/**
 * s2-draft-files (owner round 2026-12-17, session 2 PR 4): a draft's files follow the draft's read right. A file of an order request (a
 * PortalOrderRequest) or of one of its lines is read outside the office as the request itself is:
 *
 *   DRAFT              only by whoever reads that draft — portal.orderDrafts.edit over its company and customer, the same right as GET
 *                      /portal/order-requests/:id, its page in the chat and the search (a floor or a link keeps no draft: none)
 *   Sent and after     as any file shared with the reader
 *   the request gone   (a discarded draft: its files are taken out with it) nobody outside the office
 *
 * Asked by every read outside the office that names or opens such a file: by its id (files.ts readVisible: the file, its download,
 * preview and versions), a record's list (files.ts listFiles), the customer's own acts on it (modules/sales/file-acts) and the Documents
 * page (modules/sales/portal-documents). Out of reach is "File not found." as a wrong id, or left out of the list, uncounted. The person
 * who uploads onto a draft keeps drafts, so its own file opens at once. The office reads a request's files by its record's own scope.
 */

type Reader = FactoryClient | CommandTx
type RecordRef = { readonly recordType: string; readonly recordId: string }

/** What the rule asks of the file's request. */
export interface RequestOfFile {
  readonly status: string
  readonly companyId: string
  readonly partyId: string
}

/** A record type whose files are an order request's: the request itself or a line of it. */
export const isRequestRecord = (recordType: string): boolean => recordType === 'PortalOrderRequest' || recordType === 'PortalOrderRequestLine'

/** May a reader outside the office read a file of this request? (null: the request is gone.) */
export const opensRequestFile = (actor: Actor, request: RequestOfFile | null): boolean =>
  request !== null && (request.status !== 'DRAFT' || can(actor, PORTAL_ORDER_DRAFTS_EDIT, { companyId: request.companyId, partyId: request.partyId }))

const keyOf = (record: RecordRef): string => `${record.recordType}:${record.recordId}`

/**
 * The records among `records` whose files the reader is not shown (`type:id` keys); a record of another type is never one. `client`: the
 * customer's own scope or the tenant's (the floor's reads no request). Nothing is read when no record is a request's.
 */
export async function draftRecordsWalledFor(client: Reader, actor: Actor, records: readonly RecordRef[]): Promise<ReadonlySet<string>> {
  const asked = new Map(records.filter((record) => isRequestRecord(record.recordType)).map((record) => [keyOf(record), record]))
  if (asked.size === 0) return new Set()
  const idsOf = (recordType: string): string[] => [...asked.values()].flatMap((record) => (record.recordType === recordType && isUuid(record.recordId) ? [record.recordId] : []))
  const lineIds = idsOf('PortalOrderRequestLine')
  // A line taken out keeps its files: its request says who reads them.
  const lines = lineIds.length === 0 ? [] : await client.portalOrderRequestLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, requestId: true } })
  const requestOfLine = new Map(lines.map((line) => [line.id, line.requestId]))
  const requestIds = [...new Set([...idsOf('PortalOrderRequest'), ...requestOfLine.values()])]
  const rows = requestIds.length === 0 ? [] : await client.portalOrderRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, status: true, companyId: true, partyId: true } })
  const requests = new Map(rows.map((row) => [row.id, row]))
  const walled = new Set<string>()
  for (const [key, record] of asked) {
    const requestId = record.recordType === 'PortalOrderRequest' ? record.recordId : requestOfLine.get(record.recordId)
    if (!opensRequestFile(actor, (requestId ? requests.get(requestId) : undefined) ?? null)) walled.add(key)
  }
  return walled
}

/** The files a reader outside the office is shown of `files`: one of a draft it does not keep is left out. */
export async function withoutDraftFiles<T extends RecordRef>(client: Reader, actor: Actor, files: readonly T[]): Promise<T[]> {
  const walled = await draftRecordsWalledFor(client, actor, files)
  return walled.size === 0 ? [...files] : files.filter((file) => !walled.has(keyOf(file)))
}

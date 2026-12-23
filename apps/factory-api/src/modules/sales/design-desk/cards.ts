import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { isMeasurementSheet } from '@nexus/factory-domain/files/measurements'
import { holdsFile } from '../../../platform/threads/designer-wall'
import type { WallScope } from '../../../platform/threads/records'
import { ORDER_RECORD, REQUEST_RECORD } from '../orders/on-the-order'

/**
 * What a card of the Design desk carries to work from: the files of the order and of its lines (a logo belongs to its product). The same walls as the order's Files (platform/files/files.ts listFiles),
 * for many orders in one read, and stricter where the desk needs no more: never a file with prices, a measurement sheet, a photo of a body, a voice
 * message or a fiscal paper; never what the customer has not sent yet (its ten seconds). A file of the customer's own words is left out (holdsFile).
 */
export interface DeskFile {
  readonly id: string
  readonly name: string
  readonly contentType: string
  readonly sizeBytes: number
}
export interface DeskFiles {
  readonly files: readonly DeskFile[]
  /** How many there are in all. */
  readonly count: number
}

/** One order of the desk: itself, and the sent order it came from (their files are one work). */
export interface DeskPlace {
  readonly id: string
  readonly type: typeof ORDER_RECORD | typeof REQUEST_RECORD
  readonly requestIds: readonly string[]
  readonly scope: WallScope
}

/** The files a card names; the rest are on the order's page. */
export const CARD_FILES = 12
const FILES_MAX = 4000
const ORDER_LINE = 'SalesOrderLine'
const REQUEST_LINE = 'PortalOrderRequestLine'
const NOT_FOR_THE_DESK: readonly string[] = ['BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO']

export async function deskFilesOf(client: FactoryClient, actor: Actor, places: readonly DeskPlace[]): Promise<Map<string, DeskFiles>> {
  const out = new Map<string, DeskFiles>()
  if (places.length === 0) return out
  const placeOf = new Map<string, DeskPlace>()
  for (const place of places) for (const key of [`${place.type}:${place.id}`, ...place.requestIds.map((id) => `${REQUEST_RECORD}:${id}`)]) placeOf.set(key, place)
  const idsOf = (type: string) => [...placeOf.keys()].filter((key) => key.startsWith(`${type}:`)).map((key) => key.slice(type.length + 1))
  const recordsOf = (types: readonly string[]) => types.map((recordType) => ({ recordType, recordId: { in: idsOf(recordType) } })).filter((part) => part.recordId.in.length > 0)
  const orders = recordsOf([ORDER_RECORD, REQUEST_RECORD])
  // The files of its lines too; those of a line that was taken out are of no work any more.
  const [lines, requestLines] = await Promise.all([
    client.salesOrderLine.findMany({ where: { orderId: { in: idsOf(ORDER_RECORD) }, takenOut: false }, select: { id: true, orderId: true } }),
    client.portalOrderRequestLine.findMany({ where: { requestId: { in: idsOf(REQUEST_RECORD) } }, select: { id: true, requestId: true } }),
  ])
  for (const line of lines) placeOf.set(`${ORDER_LINE}:${line.id}`, placeOf.get(`${ORDER_RECORD}:${line.orderId}`)!)
  for (const line of requestLines) placeOf.set(`${REQUEST_LINE}:${line.id}`, placeOf.get(`${REQUEST_RECORD}:${line.requestId}`)!)
  const records = recordsOf([ORDER_RECORD, REQUEST_RECORD, ORDER_LINE, REQUEST_LINE])
  const [rows, unsent] = await Promise.all([
    client.storedFile.findMany({
      where: { AND: [scopeWhere(actor, FILES_READ, { company: { field: 'companyId', nullable: true } }) as Prisma.StoredFileWhereInput, { OR: records }, { status: 'AVAILABLE', supersededAt: null, priced: false, kind: { notIn: ['AUDIO', 'FISCAL_ARCHIVE'] } }] },
      select: { id: true, recordType: true, recordId: true, originalName: true, contentType: true, sizeBytes: true, kind: true, category: true, visibility: true, createdById: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: FILES_MAX,
    }),
    client.chatWait.findMany({ where: { OR: orders, fromPortal: true, state: { in: ['WAITS', 'GOING', 'FAILED'] } }, select: { attachmentFileIds: true } }),
  ])
  const held = new Set(unsent.flatMap((row) => row.attachmentFileIds))
  for (const row of rows) {
    const place = placeOf.get(`${row.recordType}:${row.recordId}`)
    if (!place || held.has(row.id) || isMeasurementSheet(row) || NOT_FOR_THE_DESK.includes(row.category ?? '') || holdsFile(actor, row.recordType, place.scope, row)) continue
    const before = out.get(place.id) ?? { files: [], count: 0 }
    const file: DeskFile = { id: row.id, name: row.originalName, contentType: row.contentType, sizeBytes: Number(row.sizeBytes) }
    out.set(place.id, { files: before.files.length < CARD_FILES ? [...before.files, file] : before.files, count: before.count + 1 })
  }
  return out
}

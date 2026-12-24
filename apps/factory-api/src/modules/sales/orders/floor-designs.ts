import type { FileAudience } from '@nexus/factory-db'
import { NEW_DESIGN_ON_FLOOR_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { fileLivePartyId } from '../../../platform/files/record-scope'
import { designOf, lineDesigns, orderLinesArtwork } from '../configurator/line-designs'
import { currentPictures, isOnFloor, mayReachFloor, ordersOfOneProduct, PICTURE_FILE, type PictureFile } from './floor-picture'
import type { Reader } from './log'

/**
 * What the floor gets of an order's files: the design of each line (configurator/artwork `designOf`: the page Print prints) and, in an order of ONE
 * product, the order's picture, shared with the floor of the site that makes the line. A floor never gets a file any other way than by this mark on the file.
 *
 *   when      at the print, inside its command (`shareDesignsWithFloor`); when the office or the customer chooses another picture, inside theirs;
 *             and after every upload, removal, put-back or price lock of a file, every release of a work order and every change of the order's
 *             lines (`production.floorDesigns`)
 *   which     only an order with work on the floor (released, not closed). Never a file of ./floor-picture `mayReachFloor`; never one of the whole factory, of another
 *             company or an older version (the database refuses it: it is left as it is, and the print goes on); a file has ONE floor
 *   taken     an older design of a line, an older picture of the order: what this file shared, it takes away. A file a person shared by hand stays
 *   held back the office took a design off the floor by hand: it is never shared again by itself
 *   told      a line whose baskets show another design than the one they were printed with: one row on the line (NEW_DESIGN_ON_FLOOR_ACTION).
 *             The basket reads its hour there ("New design since 10:20")
 */

/** The mark in the history of a file that says: this rule shared it (or took it away), no person did. */
const MARK = 'floorDesigns'
/** The prints before this rule wrote their one share with these words. */
const SHARED_BY_AN_OLDER_PRINT = 'Print and start the work: the floor sees the order picture'

const SHARED_FILE = { ...PICTURE_FILE, companyId: true, supersededAt: true, availableAt: true, recordType: true, recordId: true } as const
type SharedFile = PictureFile & { readonly companyId: string | null; readonly supersededAt: Date | null; readonly availableAt: Date | null; readonly recordType: string; readonly recordId: string }

export interface FloorDesignPlan {
  readonly order: { readonly id: string; readonly tenantId: string; readonly companyId: string; readonly partyId: string }
  readonly share: readonly { readonly file: SharedFile; readonly siteId: string }[]
  readonly take: readonly SharedFile[]
  readonly told: readonly { readonly lineId: string; readonly siteId: string; readonly fileId: string; readonly workOrderIds: readonly string[] }[]
}

type JsonFields = Readonly<Record<string, unknown>> | null

/** What is to change on the floor for one order now (null: nothing). */
export async function floorDesignPlan(db: Reader, orderId: string, when: { readonly atPrint?: boolean } = {}): Promise<FloorDesignPlan | null> {
  const lines = await db.salesOrderLine.findMany({ where: { orderId }, select: { id: true, quoteLineId: true }, orderBy: { seq: 'asc' } })
  const made = new Map<string, { siteId: string; companyId: string; releasedAt: Date | null; workOrderIds: string[] }>()
  const cells = await db.workOrderSize.findMany({
    where: { salesOrderLineId: { in: lines.map((line) => line.id) }, workOrder: { kind: { not: 'REPAIR' }, status: { notIn: ['DRAFT', 'CANCELLED', 'CLOSED'] } } },
    select: { salesOrderLineId: true, workOrder: { select: { id: true, siteId: true, companyId: true, releasedAt: true } } },
    orderBy: [{ workOrder: { number: 'asc' } }, { id: 'asc' }],
  })
  for (const { salesOrderLineId: lineId, workOrder } of cells) {
    if (!lineId) continue
    const at = made.get(lineId) ?? { ...workOrder, workOrderIds: [] }
    if (!at.workOrderIds.includes(workOrder.id)) at.workOrderIds.push(workOrder.id)
    made.set(lineId, at)
  }
  const first = [...made.values()][0]
  if (!first) return null
  const named = await db.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, tenantId: true, companyId: true, partyId: true, pictureFileId: true, pictureSetAt: true } })
  const order = { ...named, pictureFileId: named.pictureFileId && (await currentPictures(db, [named.pictureFileId])).get(named.pictureFileId)! }
  const artwork = await orderLinesArtwork(db, lines)

  // The order's picture. One that is an older drawing of a line is an old design, unless somebody chose it after the newer one came.
  const older = [...artwork.values()].some((files) => {
    const design = designOf(files)
    return design !== null && design.fileId !== order.pictureFileId && files.some((file) => file.fileId === order.pictureFileId) && (order.pictureSetAt === null || Date.parse(design.createdAt) > order.pictureSetAt.getTime())
  })
  const pictureId = older ? null : order.pictureFileId
  // In an order of several products it can show another one than the piece in the hand: no basket shows it (production/baskets/pictures.ts), none is
  // told of it, and the floor does not get it.
  const ofLine = pictureId && (await ordersOfOneProduct(db, [orderId])).has(orderId) ? pictureId : null

  const wanted = new Map<string, { readonly siteId: string; readonly companyId: string }>()
  const shows = [...made].flatMap(([lineId, at]) => {
    const design = designOf(artwork.get(lineId) ?? [])
    const fileId = design?.fileId ?? ofLine
    if (fileId && !wanted.has(fileId)) wanted.set(fileId, at)
    return fileId ? [{ lineId, at, fileId, since: design ? null : order.pictureSetAt }] : []
  })
  if (ofLine && !wanted.has(ofLine)) wanted.set(ofLine, first)

  const drawings = [...new Set([...artwork.values()].flatMap((files) => files.map((file) => file.fileId)))]
  const files = new Map(
    (
      await db.storedFile.findMany({
        where: { OR: [{ id: { in: [...wanted.keys()] } }, { visibility: { has: 'FLOOR' }, status: { not: 'DELETED' }, OR: [{ id: { in: drawings } }, { recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) }, category: 'ARTWORK' }, { recordType: 'SalesOrder', recordId: orderId }] }] },
        select: SHARED_FILE,
      })
    ).map((file) => [file.id, file]),
  )
  const last = await lastSharing(db, [...files.keys()])

  const share = [...wanted].flatMap(([fileId, at]) => {
    const file = files.get(fileId)
    if (!file || !mayReachFloor(file) || file.visibility.includes('FLOOR') || file.companyId !== at.companyId || file.supersededAt !== null || last.get(fileId)?.heldBack) return []
    return [{ file, siteId: at.siteId }]
  })
  const take: SharedFile[] = []
  for (const file of files.values()) {
    if (wanted.has(file.id) || !file.visibility.includes('FLOOR')) continue
    if (file.supersededAt === null && !last.get(file.id)?.ours) continue
    if (file.recordType === 'QuoteLine' && (await usedByAnotherOrder(db, file.recordId, orderId))) continue
    take.push(file)
  }

  // The lines whose baskets now show another picture than the one they were printed with.
  const shared = new Set(share.map(({ file }) => file.id))
  const seen = shows.filter(({ fileId, at }) => shared.has(fileId) || (files.has(fileId) && isOnFloor(files.get(fileId)!, at.siteId)))
  const before = when.atPrint ? new Map<string, string>() : await toldBefore(db, seen.map(({ lineId }) => lineId))
  const told = when.atPrint
    ? []
    : seen.flatMap(({ lineId, at, fileId, since }) => {
        const known = before.get(lineId)
        const came = since ?? files.get(fileId)!.availableAt
        const isNew = known !== undefined ? known !== fileId : (came !== null && at.releasedAt !== null && came > at.releasedAt) || take.some((file) => file.recordId === lineId || (since !== null && file.recordType === 'SalesOrder'))
        return isNew ? [{ lineId, siteId: at.siteId, fileId, workOrderIds: at.workOrderIds }] : []
      })
  return share.length + take.length + told.length === 0 ? null : { order, share, take, told }
}

/** A file of the order as the window of the print names it: the lines it is for, and why the floor does not get it (null: it does). */
export interface FloorFile {
  readonly fileId: string
  readonly name: string
  readonly contentType: string
  readonly of: 'LINE' | 'ORDER'
  readonly lineIds: readonly string[]
  readonly stays: 'PRICES' | 'OTHER' | null
}

/** Which files the floor gets when this order prints: a drawing can hold a price or a name in its lines, so the office reads the list before the press. */
export async function floorFilesAtPrint(db: Reader, order: { readonly id: string; readonly companyId: string }, lines: readonly { readonly id: string; readonly quoteLineId: string | null }[]): Promise<FloorFile[]> {
  const named = (await db.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { pictureFileId: true } })).pictureFileId
  const pictureFileId = named && (await ordersOfOneProduct(db, [order.id])).has(order.id) ? (await currentPictures(db, [named])).get(named)! : null
  const designs = await lineDesigns(db, lines)
  const linesOf = new Map<string, string[]>()
  for (const line of lines) {
    const fileId = designs.get(line.id)?.fileId ?? pictureFileId
    if (fileId) linesOf.set(fileId, [...(linesOf.get(fileId) ?? []), line.id])
  }
  const files = new Map((linesOf.size === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: [...linesOf.keys()] } }, select: { ...SHARED_FILE, originalName: true } })).map((file) => [file.id, file]))
  const own = new Set([...designs.values()].map((design) => design.fileId))
  return [...linesOf].flatMap(([fileId, lineIds]) => {
    const file = files.get(fileId)
    if (!file) return []
    const stays = file.priced ? 'PRICES' : !mayReachFloor(file) || file.companyId !== order.companyId || file.supersededAt !== null ? 'OTHER' : null
    return [{ fileId, name: file.originalName, contentType: file.contentType, of: own.has(fileId) ? 'LINE' : 'ORDER', lineIds, stays }]
  })
}

/** The last word on each file's sharing: this rule's (`ours`), or a person's who took it off the floor (`heldBack`). */
async function lastSharing(db: Reader, fileIds: readonly string[]): Promise<Map<string, { readonly ours: boolean; readonly heldBack: boolean }>> {
  const rows = fileIds.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'StoredFile', recordId: { in: [...fileIds] }, action: 'files.setVisibility' }, select: { recordId: true, before: true, after: true, reason: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }], distinct: ['recordId'] })
  const floor = (fields: JsonFields): boolean => Array.isArray(fields?.visibility) && fields.visibility.includes('FLOOR')
  return new Map(
    rows.map((row) => {
      const after = row.after as JsonFields
      const ours = after?.[MARK] === true || row.reason === SHARED_BY_AN_OLDER_PRINT
      return [row.recordId, { ours, heldBack: !ours && floor(row.before as JsonFields) && !floor(after) }]
    }),
  )
}

/** The design each line's baskets were last told about. */
async function toldBefore(db: Reader, lineIds: readonly string[]): Promise<Map<string, string>> {
  return new Map([...(await newDesignsOf(db, lineIds, null))].map(([lineId, { fileId }]) => [lineId, fileId]))
}

/** The newest "new design" of each line, not older than `after`: the file, and since when the floor has it. */
export async function newDesignsOf(db: Reader, lineIds: readonly string[], after: Date | null): Promise<Map<string, { readonly fileId: string; readonly at: Date }>> {
  if (lineIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { recordType: 'SalesOrderLine', recordId: { in: [...new Set(lineIds)] }, action: NEW_DESIGN_ON_FLOOR_ACTION, ...(after ? { at: { gte: after } } : {}) }, select: { recordId: true, after: true, at: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }], distinct: ['recordId'] })
  return new Map(rows.flatMap((row) => { const fileId = (row.after as JsonFields)?.fileId; return typeof fileId === 'string' ? [[row.recordId, { fileId, at: row.at }] as const] : [] }))
}

/** A drawing of a quote's line serves every order made from that quote. */
async function usedByAnotherOrder(db: Reader, quoteLineId: string, orderId: string): Promise<boolean> {
  const line = await db.quoteLine.findUnique({ where: { id: quoteLineId }, select: { quoteVersion: { select: { quoteId: true } } } })
  return line !== null && (await db.salesOrderLine.count({ where: { orderId: { not: orderId }, quoteLine: { quoteVersion: { quoteId: line.quoteVersion.quoteId } } } })) > 0
}

/** Shares, takes away and tells, inside the caller's command. It never refuses: a file the floor may not have is left as it is. */
export async function shareDesignsWithFloor(tools: Pick<CommandTools, 'tx' | 'audit' | 'emit'>, input: { readonly salesOrderId: string; readonly reason: string; readonly atPrint?: boolean }): Promise<boolean> {
  const { tx } = tools
  // One at a time for an order: two uploads that end together would each take the other one's design away.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.floor-designs', ${input.salesOrderId}::uuid), 0))`
  const plan = await floorDesignPlan(tx, input.salesOrderId, { atPrint: input.atPrint ?? false })
  if (!plan) return false
  const write = async (file: SharedFile, visibility: FileAudience[], floorSiteId: string | null) => {
    await tx.storedFile.update({ where: { id: file.id }, data: { visibility, floorSiteId, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'files.setVisibility', recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { visibility: file.visibility, floorSiteId: file.floorSiteId }, after: { visibility, floorSiteId, [MARK]: true }, reason: input.reason })
    tools.emit({ type: 'file.visibility_changed', subject: file.id, companyId: file.companyId, payload: { fileId: file.id, recordType: file.recordType, recordId: file.recordId, audiences: visibility, partyId: await fileLivePartyId(tx, plan.order.tenantId, file) } })
  }
  for (const file of plan.take) await write(file, file.visibility.filter((audience) => audience !== 'FLOOR') as FileAudience[], null)
  for (const { file, siteId } of plan.share) await write(file, [...(file.visibility as FileAudience[]), 'FLOOR'], siteId)
  for (const { lineId, siteId, fileId } of plan.told) tools.audit({ action: NEW_DESIGN_ON_FLOOR_ACTION, recordType: 'SalesOrderLine', recordId: lineId, companyId: plan.order.companyId, siteId, after: { fileId } })
  for (const [workOrderId, siteId] of new Map(plan.told.flatMap((line) => line.workOrderIds.map((id) => [id, line.siteId] as const)))) {
    tools.emit({ type: 'production.design_on_floor_changed', subject: workOrderId, companyId: plan.order.companyId, siteId, payload: { workOrderId, partyId: plan.order.partyId } })
  }
  return true
}

/** The orders a file belongs to: its own, its line's, or those made from its quote or its request. */
async function ordersOfFile(db: Reader, record: { readonly recordType?: string; readonly recordId?: string }): Promise<string[]> {
  const { recordType, recordId: id } = record
  if (!id) return []
  if (recordType === 'SalesOrder') return [id]
  if (recordType === 'SalesOrderLine') return ((await db.salesOrderLine.findMany({ where: { id }, select: { orderId: true } })).map((line) => line.orderId))
  if (recordType === 'QuoteLine') {
    const line = await db.quoteLine.findUnique({ where: { id }, select: { quoteVersion: { select: { quoteId: true } } } })
    return line ? [...new Set((await db.salesOrderLine.findMany({ where: { quoteLine: { quoteVersion: { quoteId: line.quoteVersion.quoteId } } }, select: { orderId: true } })).map((row) => row.orderId))] : []
  }
  return []
}

/** Another event did the work while this one waited for its turn. */
class NothingToShare extends Error {}

/** A file or a release changed what an order's floor should have (the worker's `production.floorDesigns`): nothing to change, no command. */
export async function followDesignsOnFloor(caller: CommandCaller, record: { readonly recordType?: string; readonly recordId?: string }, causationId: string): Promise<void> {
  for (const orderId of (await caller.withClient((client) => ordersOfFile(client, record))).sort()) {
    if (!(await caller.withClient((client) => floorDesignPlan(client, orderId)))) continue
    await command(caller, { name: 'production.floorDesigns', input: { orderId }, causationId }, async (tools) => {
      if (!(await shareDesignsWithFloor(tools, { salesOrderId: orderId, reason: 'The floor works from the newest design of each line.' }))) throw new NothingToShare()
      return null
    }).catch((error: unknown) => {
      if (!(error instanceof NothingToShare)) throw error
    })
  }
}

import type { Prisma } from '@nexus/factory-db'
import type { CommandTools } from '../../core/command'
import { isLiveFile } from './live'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan of 2026-12-17: N8, plan item 6; the lead: "a MOVE, never a copy") — a file goes with its
 * row: when the factory confirms a draft's row, or a new line the customer asked for, the SAME file row names the order line made from it.
 *
 * Only the record changes, for every version of the file (a replaced one and one no longer there too, so a later version still belongs to
 * its series): its category stays (a measurement sheet stays MEASUREMENTS and never reaches the floor), its customer, its audience, its
 * price lock and its bytes stay. A file taken out (REMOVED, session 3) goes too and stays taken out: it can be put back on the line; it is
 * not among the files the move answers. The database lets nothing else through, and only these moves, by the office
 * (…_s2_files_move_guards: an order request's, its line's or a new-line ask's → a sales order's or its line's; a split's line that moved
 * whole → its line on the new order).
 */
export type FileMoveFrom = 'PortalOrderRequest' | 'PortalOrderRequestLine' | 'OrderLineAsk' | 'SalesOrderLine'
export interface FileMove {
  readonly from: { readonly recordType: FileMoveFrom; readonly recordIds: readonly string[] }
  /** Only these files of it (every version of each is named); absent: all of them. */
  readonly fileIds?: readonly string[]
  readonly to: { readonly recordType: 'SalesOrder' | 'SalesOrderLine'; readonly recordId: string }
  /**
   * Leave a NEW file whose upload is still on its way where it is (its place takes no more uploads once it was answered). A new version of
   * a file that moves goes with it: else it would replace the moved one from a record nobody reads.
   */
  readonly uploadsStay?: boolean
}
export interface MovedFile {
  readonly fileId: string
  readonly name: string
  readonly category: string | null
  readonly from: { readonly recordType: FileMoveFrom; readonly recordId: string }
  readonly to: { readonly recordType: 'SalesOrder' | 'SalesOrderLine'; readonly recordId: string }
  /** The other lines that need the same file: a copy goes there after the command. */
  readonly also?: readonly string[]
}

/** The file in force of its series: not taken out, not replaced, not a new version still waiting for its bytes or its virus scan. */
const inForce = (file: { readonly status: string; readonly supersededAt: Date | null; readonly versionNo: number }): boolean =>
  isLiveFile(file.status) && file.supersededAt === null && (file.versionNo === 1 || file.status === 'AVAILABLE')

/** The files of `from` onto `to`, inside the caller's command (its audit names them). Answers the ones in force it moved (not those gone). */
export async function moveFilesInCommand(tools: Pick<CommandTools, 'tx' | 'now'>, moves: readonly FileMove[]): Promise<MovedFile[]> {
  const { tx, now } = tools
  const moved: MovedFile[] = []
  for (const { from, to, uploadsStay, fileIds } of moves) {
    if (from.recordIds.length === 0 || fileIds?.length === 0) continue
    const where: Prisma.StoredFileWhereInput = { recordType: from.recordType, recordId: { in: [...from.recordIds] }, ...(fileIds ? { id: { in: [...fileIds] } } : {}), ...(uploadsStay ? { NOT: { status: 'PENDING_UPLOAD', versionNo: 1 } } : {}) }
    const files = await tx.storedFile.findMany({ where, select: { id: true, originalName: true, recordId: true, category: true, status: true, supersededAt: true, versionNo: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    if (files.length === 0) continue
    await tx.storedFile.updateMany({ where, data: { recordType: to.recordType, recordId: to.recordId, version: { increment: 1 }, updatedAt: now } })
    moved.push(...files.filter(inForce).map((file) => ({ fileId: file.id, name: file.originalName, category: file.category, from: { recordType: from.recordType, recordId: file.recordId }, to })))
  }
  return moved
}

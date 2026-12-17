import type { CommandTools } from '../../core/command'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan of 2026-12-17: N8, plan item 6; the lead: "a MOVE, never a copy") — a file goes with its
 * row: when the factory confirms a draft's row, or a new line the customer asked for, the SAME file row names the order line made from it.
 *
 * Only the record changes, for every version of the file (a replaced one and one no longer there too, so a later version still belongs to
 * its series): its category stays (a measurement sheet stays MEASUREMENTS and never reaches the floor), its customer, its audience, its
 * price lock and its bytes stay. The database lets nothing else through, and only these moves, by the office
 * (…_s2_files_move_guards: an order request's, its line's or a new-line ask's → a sales order's or its line's; a split's line that moved
 * whole → its line on the new order).
 */
export type FileMoveFrom = 'PortalOrderRequest' | 'PortalOrderRequestLine' | 'OrderLineAsk' | 'SalesOrderLine'
export interface FileMove {
  readonly from: { readonly recordType: FileMoveFrom; readonly recordIds: readonly string[] }
  readonly to: { readonly recordType: 'SalesOrder' | 'SalesOrderLine'; readonly recordId: string }
  /** Leave an upload that is still on its way where it is (its place takes no more uploads once it was answered). */
  readonly uploadsStay?: boolean
}
export interface MovedFile {
  readonly fileId: string
  readonly name: string
  readonly category: string | null
  readonly from: { readonly recordType: FileMoveFrom; readonly recordId: string }
  readonly to: { readonly recordType: 'SalesOrder' | 'SalesOrderLine'; readonly recordId: string }
}

/** The files of `from` onto `to`, inside the caller's command (its audit names them). Answers the current ones it moved (not those gone). */
export async function moveFilesInCommand(tools: Pick<CommandTools, 'tx' | 'now'>, moves: readonly FileMove[]): Promise<MovedFile[]> {
  const { tx, now } = tools
  const moved: MovedFile[] = []
  for (const { from, to, uploadsStay } of moves) {
    if (from.recordIds.length === 0) continue
    const where = { recordType: from.recordType, recordId: { in: [...from.recordIds] }, ...(uploadsStay ? { status: { not: 'PENDING_UPLOAD' as const } } : {}) }
    const files = await tx.storedFile.findMany({ where, select: { id: true, originalName: true, recordId: true, category: true, status: true, supersededAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    if (files.length === 0) continue
    await tx.storedFile.updateMany({ where, data: { recordType: to.recordType, recordId: to.recordId, version: { increment: 1 }, updatedAt: now } })
    moved.push(...files.filter((file) => file.status !== 'DELETED' && file.supersededAt === null).map((file) => ({ fileId: file.id, name: file.originalName, category: file.category, from: { recordType: from.recordType, recordId: file.recordId }, to })))
  }
  return moved
}

import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { SALES_RETURNS_MANAGE } from '@nexus/factory-domain/sales/returns/permissions'
import { OPEN_RETURN_STATUSES } from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller } from '../../../core/command'
import { officeReturn } from './access'
import { openSafetyEntries, type SafetyEntry } from './register'
import { lockReturn, recordOf, takenOutWords, touchReturn } from './rma'
import { LINE_COLUMNS, type ReturnView } from './store'

/**
 * A free row (the customer's own words) names no product, so nobody knows if it is a protective garment, and it is treated as one. The
 * office is asked once: the best answer is the garment itself (./link.ts: its product says it), else yes or no here.
 *
 *   POST /sales/returns/:returnId/lines/:lineId/protective {version, protective: true | false | null}
 *
 * sales.returns.manage over the RMA (who may link the row may say it); a FREE, live row of THIS return, not decided, while the return is
 * open; null takes the answer back. The same answer again changes nothing. Audited `returns.sayProtective`; "yes" on a row returned for a
 * defect says that the PPE register needs it (register.ts: by hand, a free row names no shipment).
 */
export async function sayProtective(
  caller: CommandCaller,
  returnId: string,
  lineId: string,
  body: { readonly version: number; readonly protective: boolean | null },
  idempotencyKey?: string,
): Promise<{ return: ReturnView; registerEntries: SafetyEntry[] }> {
  const { rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  const { result } = await command(caller, { name: 'returns.sayProtective', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const rma = await lockReturn(tools, seen.id, body.version, OPEN_RETURN_STATUSES, 'a free row is named')
    const current = isUuid(lineId) ? await tx.returnLine.findFirst({ where: { id: lineId, returnId: rma.id }, select: LINE_COLUMNS }) : null
    if (!current) throw new NotFoundError('Return line not found.')
    if (current.kind !== 'FREE') throw new InvalidStateError(`Line ${current.seq} names what was sold: its product says if it is a protective garment.`)
    if (current.removedAt !== null) throw new InvalidStateError(takenOutWords(current.seq))
    if (current.disposition !== null) throw new InvalidStateError(`Line ${current.seq} is decided already.`)
    if (current.protective === body.protective) return { registerEntries: [] as SafetyEntry[] }
    const after = await tx.returnLine.update({ where: { id: current.id }, data: { protective: body.protective, updatedAt: now, version: { increment: 1 } }, select: LINE_COLUMNS })
    await touchReturn(tools, rma)
    tools.audit({ action: 'returns.sayProtective', recordType: 'ReturnLine', recordId: current.id, companyId: rma.companyId, siteId: rma.siteId, before: { seq: current.seq, protective: current.protective }, after: { seq: after.seq, protective: after.protective } })
    return { registerEntries: await openSafetyEntries(tools, rma, [after]) }
  })
  return { return: await recordOf(caller, seen.id), registerEntries: result.registerEntries }
}

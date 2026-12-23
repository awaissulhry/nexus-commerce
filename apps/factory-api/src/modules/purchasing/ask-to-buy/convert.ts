import type { CommandTools } from '../../../core/command'
import { StaleVersionError } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import type { Built } from '../requests/build'

const ASKERS_TOLD = 'purchasing.tellAskers'

/**
 * B-W2b-332: requests asked in the office (kind ASKED of the buyer's queue) become CONVERTED with the purchase order line
 * just drafted for each, inside the conversion's command (requests/convert.ts "Draft POs for n", and "Draft a purchase
 * order now" from a shortage). The caller held each request's row (FOR UPDATE) before it was built; the version read is
 * compared here once more, so a request taken back meanwhile refuses the whole batch. The database writes the conversion
 * once, of a line of the request's own material on its site.
 */
export async function markConverted(
  tools: CommandTools,
  context: OfficeContext,
  asked: readonly Built[],
  made: readonly { readonly key: string; readonly purchaseOrderId: string; readonly purchaseOrderLineId: string }[],
  /** `quiet`: the person who asked hears it later, when the order really went (tellAskers): an order with an Undo tells nobody before. */
  options: { readonly quiet?: boolean | undefined } = {},
): Promise<void> {
  for (const entry of asked) {
    const line = made.find((item) => item.key === entry.id)
    if (!line || !entry.asked) continue
    const { count } = await tools.tx.purchaseRequest.updateMany({
      where: { id: entry.refId, version: entry.version, status: 'OPEN' },
      data: { status: 'CONVERTED', convertedAt: tools.now, convertedById: context.actorId, purchaseOrderLineId: line.purchaseOrderLineId, version: { increment: 1 }, updatedAt: tools.now },
    })
    if (count !== 1) throw new StaleVersionError('PurchaseRequest', entry.refId, entry.version + 1, entry.version)
    tools.audit({ action: 'purchasing.askToBuy.converted', recordType: 'PurchaseRequest', recordId: entry.refId, companyId: entry.companyId, siteId: entry.siteId, before: { status: 'OPEN' }, after: { status: 'CONVERTED', purchaseOrderId: line.purchaseOrderId, purchaseOrderLineId: line.purchaseOrderLineId, ...(options.quiet ? { toldWhenSent: true } : {}) } })
    if (options.quiet) continue
    tools.emit({
      type: 'purchase_requests.status_changed',
      subject: entry.refId,
      companyId: entry.companyId,
      siteId: entry.siteId,
      payload: { purchaseRequestId: entry.refId, siteId: entry.siteId, from: 'OPEN', to: 'CONVERTED', purchaseOrderId: line.purchaseOrderId, requestedById: entry.asked.request.requestedById },
    })
  }
}

/**
 * The people who asked for what is on this order hear that it is ordered: when it is sent, whichever way (after its Undo, after a yes it
 * waited for, by hand), and once. Who heard it at the conversion (`quiet` left out) does not hear it again. Inside the send's command.
 */
export async function tellAskers(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly siteId: string }): Promise<number> {
  const rows = await tools.tx.purchaseRequest.findMany({ where: { status: 'CONVERTED', purchaseOrderLine: { is: { purchaseOrderId: order.id } } }, select: { id: true, requestedById: true }, orderBy: { id: 'asc' } })
  if (rows.length === 0 || (await tools.tx.auditLog.count({ where: { recordType: 'PurchaseOrder', recordId: order.id, action: ASKERS_TOLD } })) > 0) return 0
  const waits = new Set((await tools.tx.auditLog.findMany({ where: { recordType: 'PurchaseRequest', recordId: { in: rows.map((row) => row.id) }, action: 'purchasing.askToBuy.converted', AND: [{ after: { path: ['toldWhenSent'], equals: true } }, { after: { path: ['purchaseOrderId'], equals: order.id } }] }, select: { recordId: true } })).map((row) => row.recordId))
  const told = rows.filter((row) => waits.has(row.id))
  if (told.length === 0) return 0
  tools.audit({ action: ASKERS_TOLD, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { told: told.length } })
  for (const row of told) {
    tools.emit({
      type: 'purchase_requests.status_changed',
      subject: row.id,
      companyId: order.companyId,
      siteId: order.siteId,
      payload: { purchaseRequestId: row.id, siteId: order.siteId, from: 'OPEN', to: 'CONVERTED', purchaseOrderId: order.id, requestedById: row.requestedById },
    })
  }
  return told.length
}

/**
 * The way back of `markConverted`: what somebody asked for is to buy again, because the line that bought it leaves a draft (removed from it,
 * or the draft taken back) or its order, or only its line, is cancelled. Called before the line is deleted. The database lets a request open again only while its
 * line is on a draft or a cancelled order, or is cancelled itself.
 */
export async function reopenAsked(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly siteId: string }, lineIds?: readonly string[]): Promise<string[]> {
  const rows = await tools.tx.purchaseRequest.findMany({
    where: { status: 'CONVERTED', purchaseOrderLine: { is: { purchaseOrderId: order.id } }, ...(lineIds ? { purchaseOrderLineId: { in: [...lineIds] } } : {}) },
    select: { id: true, version: true, requestedById: true, purchaseOrderLineId: true },
    orderBy: { id: 'asc' },
  })
  for (const row of rows) {
    const { count } = await tools.tx.purchaseRequest.updateMany({
      where: { id: row.id, version: row.version, status: 'CONVERTED' },
      data: { status: 'OPEN', convertedAt: null, convertedById: null, purchaseOrderLineId: null, version: { increment: 1 }, updatedAt: tools.now },
    })
    if (count !== 1) throw new StaleVersionError('PurchaseRequest', row.id, row.version + 1, row.version)
    tools.audit({ action: 'purchasing.askToBuy.reopened', recordType: 'PurchaseRequest', recordId: row.id, companyId: order.companyId, siteId: order.siteId, before: { status: 'CONVERTED', purchaseOrderId: order.id, purchaseOrderLineId: row.purchaseOrderLineId }, after: { status: 'OPEN' } })
    tools.emit({
      type: 'purchase_requests.status_changed',
      subject: row.id,
      companyId: order.companyId,
      siteId: order.siteId,
      payload: { purchaseRequestId: row.id, siteId: order.siteId, from: 'CONVERTED', to: 'OPEN', purchaseOrderId: null, requestedById: row.requestedById },
    })
  }
  return rows.map((row) => row.id)
}

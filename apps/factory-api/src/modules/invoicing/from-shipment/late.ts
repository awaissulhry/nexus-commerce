import type { Prisma } from '@nexus/factory-db'
import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { businessDate } from '@nexus/factory-domain/core/time'
import { draftDeadline } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { planDeductions } from '@nexus/factory-domain/invoicing/from-shipment/deductions'
import { computeInvoiceTotals } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_MANAGE } from '@nexus/factory-domain/invoicing/permissions'
import { treatmentKey } from '@nexus/factory-domain/tax/vat-treatment'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { onDraft, refreshDraft, storedPrepared, type PreparedLine } from '../drafts'
import { invoiceDetail, officeInvoice, readInvoice, type InvoiceDetail, type InvoiceRow } from '../store'
import { storedSourceOf } from '../terms'
import { COLLECTIVE_CAUSALE, draftFromDdtsInCommand, draftPlanOf, type DraftPlan } from './draft'
import { lockInvoicing } from './locks'
import { depositInvoicesOf, orderPrices, readDdts, type DdtRow } from './store'

/**
 * POST /invoicing/invoices/:invoiceId/normal-now (invoices.manage): the way out of a collective draft (TD24) whose 15th has passed. The law lets
 * nobody issue it any more, and a draft a customs paper names cannot be deleted either. The same draft becomes an ordinary invoice of
 * today (TD01); it goes late, and the adviser has to know. An ordinary invoice is for one delivery: with several, this draft keeps one (the one
 * its customs paper is about, else the first), and each other delivery gets a draft of its own in the same command. The deposits are taken off
 * again, each once. Nothing gets a number here. A collective draft that is still in time stays what it is.
 */
export async function normalInvoiceNow(caller: CommandCaller, invoiceId: string, body: { readonly version?: number | undefined }, idempotencyKey?: string): Promise<{ invoice: InvoiceDetail; others: string[] }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  const scope = { companyId: invoice.companyId, partyId: invoice.buyerPartyId }
  const plan = await draftPlanOf(caller, scope)
  return onDraft(caller, invoice, { name: 'invoices.normalNow', idempotencyKey, input: { invoiceId, ...body }, version: body.version }, async (tools, current) => {
    const { tx } = tools
    if (current.docType !== 'TD24') throw new ConflictError('This draft is no collective invoice.')
    const lines = await storedPrepared(tx, current.id)
    const ddtIds = [...new Set(lines.flatMap((line) => (line.ddtId ? [line.ddtId] : [])))]
    await lockInvoicing(tx, tools.context, 'ddt', ddtIds)
    const ddts = [...(await readDdts(tx, { id: { in: ddtIds } }))].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, undefined, { numeric: true }))
    if (ddts.length === 0) throw new NotFoundError('This draft names no delivery note.')
    const today = businessDate(tools.now)
    const deadline = draftDeadline('TD24', ddts, today)
    if (deadline?.state !== 'LATE') throw new ConflictError(`This collective invoice is still in time: it goes by ${deadline?.dueBy ?? 'its day'}.`)

    const customs = await tx.customsDeclaration.findMany({ where: { invoiceId: current.id }, select: { shipmentId: true } })
    const named = ddts.filter((ddt) => customs.some((paper) => paper.shipmentId === ddt.shipmentId))
    const kept = named.length > 0 ? named : [ddts[0]!]
    const others = ddts.filter((ddt) => !kept.includes(ddt))
    const causale = current.causale === COLLECTIVE_CAUSALE ? null : current.causale
    await tx.invoice.update({ where: { id: current.id }, data: { docType: 'TD01', causale }, select: { id: true } })
    if (others.length > 0) await keepOnly(tools, { ...current, docType: 'TD01', causale }, lines, kept, plan)
    // The goods of the others are free now: a draft each.
    const made: string[] = []
    for (const ddt of others) made.push((await draftFromDdtsInCommand(tools, scope, [ddt.id], { ddtIds: [ddt.id] }, plan, 'invoices.normalNow')).invoice.id)
    tools.audit({
      recordType: 'Invoice',
      recordId: current.id,
      companyId: current.companyId,
      before: { docType: 'TD24', ddts: ddts.map((ddt) => ddt.number), dueBy: deadline.dueBy },
      after: { docType: 'TD01', ddts: kept.map((ddt) => ddt.number), late: true, others: made },
    })
    tools.emit({ type: 'invoice.draft_saved', subject: current.id, companyId: current.companyId, payload: { invoiceId: current.id, docType: 'TD01', created: false, partyId: current.buyerPartyId } })
    return { invoice: await invoiceDetail(tx, (await readInvoice(tx, current.id))!), others: made }
  })
}

/** The draft keeps the goods and charges of these deliveries; its deposits are counted again for what is left on it. */
async function keepOnly(tools: CommandTools, current: InvoiceRow, lines: readonly PreparedLine[], kept: readonly DdtRow[], plan: DraftPlan): Promise<void> {
  const { tx } = tools
  const ids = new Set(kept.map((ddt) => ddt.id))
  const stays = lines.filter((line) => !line.depositInvoiceId && line.ddtId !== null && ids.has(line.ddtId))
  const goods = stays.filter((line) => line.core.kind === 'GOODS')
  const prices = await orderPrices(tx, goods.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))
  const orderIds = [...new Set([...prices.values()].map((price) => price.orderId))]
  const totals = computeInvoiceTotals(goods.map((line) => line.core), current.priceBasis, current.currency)
  const net = new Map<string, number>()
  goods.forEach((line, index) => net.set(treatmentKey(line.core.vat), (net.get(treatmentKey(line.core.vat)) ?? 0) + totals.lines[index]!.netAmount))
  const deposits = await depositInvoicesOf(tx, { orderIds }, { deductions: 'all', except: current.id })
  const deductions = planDeductions(deposits.filter((deposit) => deposit.companyId === current.companyId), net, plan.currency)
  const refs = [...new Set([...prices.values()].flatMap((price) => (price.customerRef ? [price.customerRef.trim().slice(0, 20)] : [])))].slice(0, 20)
  await tx.invoice.update({
    where: { id: current.id },
    data: { salesOrderId: orderIds.length === 1 ? orderIds[0]! : null, ...(refs.length > 0 ? { documentRefs: refs.map((number) => ({ kind: 'PURCHASE_ORDER', number })) as Prisma.InputJsonValue } : {}) },
    select: { id: true },
  })
  await refreshDraft(tools, current, [...stays, ...deductions.lines.map((line) => ({ core: line.core, salesOrderLineId: null, size: null, ddtId: null, depositInvoiceId: line.depositInvoiceId }))], current.priceBasis, storedSourceOf(current.paymentTerms))
}

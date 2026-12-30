import { customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers' // the brand wall: the customer reads the order's reference and lines
import { inWords, ForbiddenError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { SALES_RETURNS_DECIDE } from '@nexus/factory-domain/sales/returns/permissions'
import { RETURN_LIMITS } from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller } from '../../../core/command'
import { makeManualOrderInCommand } from '../orders/manual'
import { mayOn, officeReturn } from './access'
import { lockReturn, recordOf, touchReturn } from './rma'
import { lineKeyOf, readLines, soldFactsOf, type ReturnView } from './store'
import { companyDay } from '../../../core/zones'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The replacement order (B-W2a-43; SAL-352 "Replacement order from the RMA"; design rma.credit "Replacement order (link)
 * with the RMA number", "Make replacement order"). sales.returns.decide on the RMA and orders.manage over its company and
 * customer. ONE command: the RMA row locked at the version read (RECEIVED or INSPECTED, no replacement order yet), every
 * received line decided Replace and not yet replaced becomes a line of ONE new sales order of the same company and
 * customer (B-W2a-30's manual order, made in this command: its number, CONFIRMED, the customer's addresses and terms),
 * one order line per return line: the same style and colourway, the received pieces of the same size, at no price (a
 * garment replaced under the guarantee is not sold again: the accountant confirms how it is invoiced, if at all), its
 * description naming the RMA. Then ReturnAuthorisation.replacementOrderId and each ReturnLine.replacementLineId. The
 * order then runs as any order (stock or production, its shipment, its DDT); events return.replacement_ordered and the
 * order's own sales_order.created.
 */

export interface ReplacementBody {
  readonly version: number
  readonly promiseDate?: BusinessDate | null | undefined
  readonly customerRef?: string | null | undefined
  readonly internalNote?: string | null | undefined
}

export async function makeReplacementOrder(caller: CommandCaller, returnId: string, body: ReplacementBody, idempotencyKey?: string): Promise<{ return: ReturnView; order: { id: string; number: string } }> {
  const { context, rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_DECIDE)
  if (!mayOn(context, ORDERS_MANAGE, seen)) throw new ForbiddenError('Making the replacement order needs the right to work on sales orders over the customer.', 'Per fare l’ordine di sostituzione ti serve il permesso di lavorare sugli ordini di questo cliente.')
  if ((body.customerRef ?? '').trim().length > RETURN_LIMITS.customerRef) throw new ValidationError(`At most ${RETURN_LIMITS.customerRef} characters.`, [{ path: 'body/customerRef', ...inWords(`At most ${RETURN_LIMITS.customerRef} characters.`, `Al massimo ${RETURN_LIMITS.customerRef} caratteri.`) }])
  const { result } = await command(caller, { name: 'returns.makeReplacement', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const rma = await lockReturn(tools, seen.id, body.version, ['RECEIVED', 'INSPECTED'], 'its replacement order is made')
    const ownRef = customerRefOrDash('RETURN', rma.customerSeq)
    if (rma.replacementOrderId) throw new InvalidStateError(`Return ${rma.number} has its replacement order already.`, `Il reso ${rma.number} ha già il suo ordine di sostituzione.`)
    // B-W2b-346 (SAL-351): a size exchange is replaced in the size it is exchanged for (ReturnLine.exchangeSize).
    const lines = (await readLines(tx, rma.id)).filter((line) => (line.disposition === 'REPLACE' || line.disposition === 'SIZE_EXCHANGE') && line.replacementLineId === null)
    if (lines.length === 0) throw new InvalidStateError(`No line of return ${rma.number} is decided Replace or Size exchange.`, `Nessuna riga del reso ${rma.number} è decisa come Sostituire o Cambio taglia.`)
    const sold = await soldFactsOf(tx, lines)
    const problems: Issue[] = []
    const orderLines = lines.flatMap((line) => {
      const facts = sold.get(lineKeyOf(line))
      if (!facts?.orderLine || !line.size) {
        problems.push({ path: `lines/${line.seq}`, ...inWords(`Line ${line.seq} names no style, colour and size: replace it by a typed order instead.`, `La riga ${line.seq} non dice prodotto, colore e taglia: sostituiscila con un ordine scritto a mano.`) })
        return []
      }
      const exchange = line.disposition === 'SIZE_EXCHANGE' && line.exchangeSize ? line.exchangeSize : null
      const description = exchange ? `Size exchange for return ${ownRef} line ${line.seq}: size ${sizeShown(exchange)} instead of ${sizeShown(line.size)}, ${line.description}` : `Replacement for return ${ownRef} line ${line.seq}: ${line.description}`
      return [{ seq: line.seq, lineId: line.id, input: { styleId: facts.orderLine.styleId, colourwayId: facts.orderLine.colourwayId, sizes: [{ size: exchange ?? line.size, quantity: line.receivedQuantity }], unitPrice: '0', description: description.slice(0, 300) } }]
    })
    if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'Some lines cannot be replaced on an order.', problems, problems.length === 1 ? undefined : 'Alcune righe non si possono sostituire con un ordine.')
    if (body.promiseDate && body.promiseDate < (await companyDay(tx, rma.companyId, now))) throw new ValidationError('The promise date is today or later.', [{ path: 'body/promiseDate', ...inWords('Today or later.', 'Oggi o più avanti.') }], 'La data promessa è oggi o più avanti.')
    const made = await makeManualOrderInCommand(
      tools,
      {
        companyId: rma.companyId,
        partyId: rma.partyId,
        ...(rma.contactId ? { contactId: rma.contactId } : {}),
        customerRef: (body.customerRef ?? '').trim() || ownRef,
        promiseDate: body.promiseDate ?? null,
        paymentTermsId: null,
        depositPct: null,
        internalNote: (body.internalNote ?? '').trim() || `Replacement for return ${rma.number}.`,
        lines: orderLines.map((line) => line.input),
      },
      null,
      // B-W2b-304: a replacement of returned goods is not new credit: no credit check.
      null,
    )
    const madeLines = await tx.salesOrderLine.findMany({ where: { orderId: made.orderId }, select: { id: true, seq: true }, orderBy: { seq: 'asc' } })
    for (const [index, line] of orderLines.entries()) {
      const target = madeLines[index]!
      await tx.returnLine.update({ where: { id: line.lineId }, data: { replacementLineId: target.id, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'returns.replaceLine', recordType: 'ReturnLine', recordId: line.lineId, companyId: rma.companyId, siteId: rma.siteId, before: { replacementLineId: null }, after: { replacementLineId: target.id, orderId: made.orderId, orderLineSeq: target.seq } })
    }
    await touchReturn(tools, rma, { replacementOrderId: made.orderId })
    tools.audit({ recordType: 'ReturnAuthorisation', recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, before: { replacementOrderId: null }, after: { replacementOrderId: made.orderId, replacementOrderNumber: made.number } })
    tools.emit({ type: 'return.replacement_ordered', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, orderId: made.orderId, orderNumber: made.number, lineIds: orderLines.map((line) => line.lineId), partyId: rma.partyId /* B-SA-004: the return's customer (the RMA row's own) */ } })
    return { order: { id: made.orderId, number: made.number } }
  })
  return { return: await recordOf(caller, seen.id), order: result.order }
}

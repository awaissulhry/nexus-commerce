import { inWords, InvalidStateError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { SALES_RETURNS_MANAGE } from '@nexus/factory-domain/sales/returns/permissions'
import { aboveSoldWords, OPEN_RETURN_STATUSES } from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller } from '../../../core/command'
import { SYSTEM_SIGHT } from '../service/store'
import { officeReturn } from './access'
import { policyOf } from './policy'
import { openSafetyEntries } from './register'
import { lockSold, returnableRows, soldKeyOf, type ReturnableRow } from './returnable'
import { aboveSoldError, discountOf, lockReturn, recordOf, refuse, takenOutWords, tenantOf, touchReturn } from './rma'
import { currencyOf, LINE_COLUMNS, lineKeyOf, readLines, soldFactsOf, type ReturnView } from './store'

/**
 * s4 (N29; plan-server S7): a FREE row (the customer's own words) linked to what was sold — the office's door.
 *
 *   POST /sales/returns/:returnId/lines/:lineId/link {version, invoiceLineId? | salesOrderLineId + size, reason?}
 *
 * sales.returns.manage over the RMA; while REQUESTED, AUTHORISED, RECEIVED or INSPECTED; a FREE row of THIS return (else "Return
 * line not found."), live, not decided. The line it becomes is one of what may come back to this customer (returnable.ts, the row
 * itself left out of the sums), never above what was sold (the sold number in words; another row of the same item counts), in
 * the return's one currency and in the currency of the row's amounts in force (the guard's
 * factory_return_sold_currency refuses the same). ONE command: the advisory locks of what it names first (lockSold, as an insert
 * takes them), then the RMA; the row becomes SOLD once (the guard: FREE → SOLD once before it is decided, never back) with the
 * sold line's price and discount, its words and pieces kept; the guard's sums run on it. A PPE garment returned for a defect
 * opens its register entry as at the insert. Audit `returns.linkLine` (the price `markMoney('price')`), event
 * `return.lines_changed` LINKED.
 */

export interface LinkBody {
  readonly version: number
  readonly invoiceLineId?: string | null | undefined
  readonly salesOrderLineId?: string | null | undefined
  readonly size?: string | null | undefined
  readonly reason?: string | null | undefined
}

const LINK_REASON_MAX = 500
const blank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/** POST /sales/returns/:returnId/lines/:lineId/link */
export async function linkLine(caller: CommandCaller, returnId: string, lineId: string, body: LinkBody, idempotencyKey?: string): Promise<{ return: ReturnView }> {
  const { rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  const reason = blank(body.reason)
  const shape: Issue[] = []
  if (!body.invoiceLineId && !body.salesOrderLineId) shape.push({ path: 'body/invoiceLineId', ...inWords('Pick what it is: an invoice line, or an order line and size that shipped.', 'Scegli che cos’è: una riga di fattura, o una riga d’ordine con la taglia spedita.') })
  if (reason && reason.length > LINK_REASON_MAX) shape.push({ path: 'body/reason', ...inWords(`At most ${LINK_REASON_MAX} characters.`, `Al massimo ${LINK_REASON_MAX} caratteri.`) })
  if (shape.length > 0) refuse(shape, 'The row cannot be linked like this.', 'La riga non si può collegare così.')
  await command(caller, { name: 'returns.linkLine', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const tenantId = tenantOf(tools)
    const found = isUuid(lineId) ? await tx.returnLine.findFirst({ where: { id: lineId, returnId: seen.id }, select: { id: true } }) : null
    if (!found) throw new NotFoundError('Return line not found.')
    const named = { invoiceLineId: body.invoiceLineId ?? null, salesOrderLineId: body.invoiceLineId ? null : (body.salesOrderLineId ?? null), size: body.invoiceLineId ? null : blank(body.size) }
    await lockSold(tx, tenantId, [named])
    const rma = await lockReturn(tools, seen.id, body.version, OPEN_RETURN_STATUSES, 'a free row is linked')
    const current = await tx.returnLine.findUniqueOrThrow({ where: { id: found.id }, select: LINE_COLUMNS })
    if (current.kind !== 'FREE') throw new InvalidStateError(`Line ${current.seq} names what was sold already.`, `La riga ${current.seq} dice già che cosa è stato venduto.`)
    if (current.removedAt !== null) throw new InvalidStateError(...takenOutWords(current.seq))
    if (current.disposition !== null) throw new InvalidStateError(`Line ${current.seq} is decided already.`, `La riga ${current.seq} è già decisa.`)

    const policy = await policyOf(tx, rma.companyId)
    const rows = await returnableRows(tx, { companyId: rma.companyId, partyId: rma.partyId, exceptLineIds: [current.id] }, policy, now, SYSTEM_SIGHT) // the row and its pieces alone
    let row: ReturnableRow | undefined
    if (named.invoiceLineId) {
      row = rows.find((entry) => entry.invoiceLineId === named.invoiceLineId)
      if (!row) refuse([{ path: 'body/invoiceLineId', ...inWords('Not a line this customer was invoiced by this company.', 'Non è una riga fatturata a questo cliente da questa azienda.') }], 'The row cannot be linked like this.', 'La riga non si può collegare così.')
      if (body.salesOrderLineId && row!.salesOrderLineId !== body.salesOrderLineId) refuse([{ path: 'body/salesOrderLineId', ...inWords('This invoice line bills another order line.', 'Questa riga di fattura è di un’altra riga d’ordine.') }], 'The row cannot be linked like this.', 'La riga non si può collegare così.')
    } else {
      row = rows.find((entry) => soldKeyOf(entry) === soldKeyOf(named))
      if (!row) {
        const invoiced = rows.find((entry) => entry.salesOrderLineId === named.salesOrderLineId && entry.size === named.size && entry.invoiceLineId)
        refuse([{ path: 'body/salesOrderLineId', ...inWords(invoiced ? `These pieces are invoiced: pick the invoice line (${invoiced.invoice?.number ?? 'the invoice'}, line ${invoiced.invoice?.lineSeq}).` : 'Nothing of this order line and size shipped to the customer.', invoiced ? `Questi pezzi sono fatturati: scegli la riga della fattura (${invoiced.invoice?.number ?? 'la fattura'}, riga ${invoiced.invoice?.lineSeq}).` : 'Di questa riga d’ordine e taglia non è stato spedito niente al cliente.') }], 'The row cannot be linked like this.', 'La riga non si può collegare così.')
      }
    }
    const sold = row!
    const live = await readLines(tx, rma.id)
    const words = aboveSoldWords(current.quantity, sold)
    if (words) throw aboveSoldError([{ path: 'body', message: words }])
    // One return credits in one currency: its other live SOLD lines' (rma.ts planLines), and the row's amounts in force.
    const others = live.filter((line) => line.kind === 'SOLD' && line.id !== current.id)
    const facts = await soldFactsOf(tx, others)
    const caseCurrency = others.map((line) => currencyOf(facts.get(lineKeyOf(line)))).find((currency) => currency !== null) ?? null
    if (caseCurrency && sold.currency && caseCurrency !== sold.currency) refuse([{ path: 'body', ...inWords(`This return credits in ${caseCurrency}: the line was sold in ${sold.currency}. Pick a line sold in ${caseCurrency}.`, `Questo reso accredita in ${caseCurrency}, ma la riga è stata venduta in ${sold.currency}: scegli una riga venduta in ${caseCurrency}.`) }], 'The row cannot be linked like this.', 'La riga non si può collegare così.')
    const amounts = await tx.returnPriceProposal.findFirst({ where: { returnLineId: current.id, withdrawnAt: null, currency: { not: sold.currency } }, select: { currency: true } })
    if (amounts) refuse([{ path: 'body', ...inWords(`The amounts of this row are in ${amounts.currency}: link it to a line sold in ${amounts.currency}, or withdraw them first.`, `Gli importi di questa riga sono in ${amounts.currency}: collegala a una riga venduta in ${amounts.currency}, o prima ritirali.`) }], 'The row cannot be linked like this.', 'La riga non si può collegare così.')
    // An invoice line counts against its order line and size too: those locks as well (as createReturnInCommand).
    await lockSold(tx, tenantId, [{ invoiceLineId: sold.invoiceLineId, salesOrderLineId: sold.salesOrderLineId, size: sold.size }])

    const after = await tx.returnLine.update({
      where: { id: current.id },
      data: {
        kind: 'SOLD',
        invoiceLineId: sold.invoiceLineId,
        salesOrderLineId: sold.salesOrderLineId,
        size: sold.salesOrderLineId ? sold.size : null,
        unitPrice: sold.unitPrice,
        discountPct: discountOf(sold.discountPct),
        updatedAt: now,
        version: { increment: 1 },
      },
      select: LINE_COLUMNS,
    })
    await touchReturn(tools, rma)
    tools.audit({
      action: 'returns.linkLine',
      recordType: 'ReturnLine',
      recordId: current.id,
      companyId: rma.companyId,
      siteId: rma.siteId,
      before: { seq: current.seq, kind: 'FREE', description: current.description },
      after: { seq: after.seq, kind: 'SOLD', invoiceLineId: after.invoiceLineId, salesOrderLineId: after.salesOrderLineId, size: after.size, unitPrice: markMoney('price', after.unitPrice === null ? null : after.unitPrice.toString()), discountPct: markMoney('price', after.discountPct === null ? null : after.discountPct.toString()) },
      ...(reason ? { reason } : {}),
    })
    tools.emit({ type: 'return.lines_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, change: 'LINKED', lineIds: [current.id], partyId: rma.partyId } })
    await openSafetyEntries(tools, rma, [after])
    return { lineId: current.id }
  })
  return { return: await recordOf(caller, seen.id) }
}

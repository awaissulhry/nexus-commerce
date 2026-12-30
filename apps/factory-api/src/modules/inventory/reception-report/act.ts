import { THREADS_POST } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { demandOfKey, demandWords, receptionNoteText, REPORT_LIMITS, type NoteLine } from '@nexus/factory-domain/inventory/reception-report/rules'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { INVENTORY_RESERVE } from '@nexus/factory-domain/inventory/reservations/permissions'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { ensureThread, mentionProblems, writeMessage } from '../../../platform/threads/threads'
import { reserveInCommand } from '../reservations/reserve'
import { RECEIPT_COLUMNS } from '../receipts/store'
import { demandPlacesOf, demandsWalled, limitedReader, readReport, reportCan, visibleReceipt, type ReceptionReport, type ReportReader } from './report'

/**
 * The reception report's two acts (B-W2b-300; SCM-119 "shown on the receipt and sent to the buyer"; design pop:rc-reception
 * "Reserve for 3 work orders"), each ONE command:
 *
 *   reserve   the demands chosen (`WORK_ORDER:<id>` / `ORDER_LINE:<id>` of a line of the receipt): the report is read again INSIDE
 *             the command and each chosen demand gets what it proposes now, from this receipt's lots, through the reservations'
 *             own work (reservations/reserve.ts reserveInCommand: its locks, availability, shade rule and refusals in words are
 *             the last word); a demand that has nothing to take now is said, not reserved. inventory.reserve at the site.
 *   send      the report as an internal note on the purchase order's thread, naming its buyer (the order's maker) when they may
 *             read it (a mention: their bell); with `tellBuyer` on reserve it goes in the same command. threads.post over the
 *             order.
 *
 * Audit `inventory.receptionReported` on the receipt; event `inventory.reception_reported` (the reservations also emit
 * inventory.reserved, the note thread.message_posted / thread.user_mentioned).
 */

export interface ReserveBody {
  readonly demands: readonly { readonly receiptLineId: string; readonly key: string }[]
  readonly tellBuyer?: boolean | undefined
  readonly note?: string | null | undefined
}

/**
 * The note's lines: what came, whom it serves (and what was reserved now), what is left to stock. FR-1f (the brand wall): the
 * note lies on the purchase order's thread, which people limited to some customers may read (those who reach the supplier), so
 * it is written from the whole report (every customer's demands, whoever sends it) and names a work order or order only when
 * `named` says every reader of that thread reaches it. The others are one neutral phrase per line — no number, no count, no
 * quantity — and that line gives no figure to stock (it would tell, by difference, what they took). The reception report
 * itself shows each reader the customers they reach.
 */
function noteLinesOf(report: ReceptionReport, reserved: ReadonlyMap<string, string>, locale: string, named: (key: string) => boolean): NoteLine[] {
  const en = locale.startsWith('en')
  return report.lines.map((line) => {
    const waiting = line.serves.filter((serve) => new Dec(serve.open).gt(0) || new Dec(reserved.get(`${line.receiptLineId}|${serve.key}`) ?? '0').gt(0))
    const others = waiting.some((serve) => !named(serve.key)) || line.serves.some((serve) => !named(serve.key) && new Dec(serve.reservedHere).gt(0))
    return {
      label: `${en ? 'Line' : 'Riga'} ${line.seq} ${line.item.code}${line.colour ? ` ${line.colour.code}` : ''}`,
      received: line.received,
      uom: line.item.baseUom,
      serves: waiting
        .filter((serve) => named(serve.key))
        .map((serve) => ({
          label: serve.workOrder ? demandWords(locale, { kind: 'WORK_ORDER', number: serve.workOrder.number }) : demandWords(locale, { kind: 'ORDER_LINE', number: serve.orderLine!.number, seq: serve.orderLine!.seq }),
          open: serve.open,
          reservedNow: reserved.get(`${line.receiptLineId}|${serve.key}`) ?? '0',
        })),
      left: Dec.max(0, new Dec(line.received).minus(line.serves.reduce((sum, serve) => sum.plus(new Dec(reserved.get(`${line.receiptLineId}|${serve.key}`) ?? '0')).plus(new Dec(serve.reservedHere)), new Dec(0)))).toFixed(4),
      others,
    }
  })
}

/**
 * FR-1f: the demands the note may name on the purchase order's thread: those of the thread's own party (the supplier, when it is
 * also the customer) at the thread's company and site — every person who reads that thread reaches them. A work order of no
 * customer is named to every-customer people only (B-PR-03), so not here either.
 */
async function threadNames(tools: CommandTools, report: ReceptionReport, thread: { readonly companyId: string | null; readonly siteId: string | null; readonly partyId: string | null }): Promise<(key: string) => boolean> {
  const places = await demandPlacesOf(tools.tx, [...new Set(report.lines.flatMap((line) => line.serves.map((serve) => serve.key)))])
  return (key) => {
    const place = places.get(key)
    return !!place && place.partyId !== null && place.partyId === thread.partyId && (thread.companyId === null || place.companyId === thread.companyId) && (thread.siteId === null || (place.siteId ?? report.receipt.siteId) === thread.siteId)
  }
}

/** Inside a command: the note on the order's thread, naming the buyer when they may read it. */
async function sendInCommand(tools: CommandTools, context: OfficeContext, report: ReceptionReport, reserved: ReadonlyMap<string, string>, note: string | null | undefined): Promise<{ messageId: string; told: boolean }> {
  const order = report.receipt.purchaseOrder!
  const { thread } = await ensureThread(tools, { type: 'PurchaseOrder', id: order.id }, context.actorId)
  if (!can(actorOf(context), THREADS_POST, { companyId: thread.companyId, siteId: thread.siteId, partyId: thread.partyId })) throw new ForbiddenError("Sending the reception report needs the right to write on the purchase order's thread.", 'Per mandare il rapporto di arrivo serve il permesso di scrivere nella chat dell’ordine d’acquisto.')
  if (thread.status !== 'OPEN') throw new InvalidStateError(`The thread of ${order.number} is closed: reopen it to send the reception report.`, `La chat di ${order.number} è chiusa: riaprila per mandare il rapporto di arrivo.`)
  const buyer = report.buyer && report.buyer.id !== context.actorId && (await mentionProblems(tools.tx, context, thread, [report.buyer.id], tools.now)).length === 0 ? report.buyer : null
  const locale = (buyer ? (await tools.tx.user.findUnique({ where: { id: buyer.id }, select: { locale: true } }))?.locale : null) ?? (await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { locale: true } }))?.locale ?? 'it'
  const author = await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } })
  const message = await writeMessage(tools, thread, {
    direction: 'INTERNAL_NOTE',
    channel: 'APP',
    author: { kind: 'USER', id: context.actorId, name: author?.displayName ?? null },
    bodyText: cleanBody(receptionNoteText(locale, { receipt: report.receipt.number, order: order.number, lines: noteLinesOf(report, reserved, locale, await threadNames(tools, report, thread)), note })),
    mentions: buyer ? [buyer.id] : [],
  })
  return { messageId: message.id, told: buyer !== null }
}

/** POST /inventory/receipts/:receiptId/reception-report/reserve */
export async function reserveFromReport(caller: CommandCaller, receiptId: string, body: ReserveBody, idempotencyKey?: string) {
  const { context, receipt: seen } = await visibleReceipt(caller, receiptId)
  if (!can(actorOf(context), INVENTORY_RESERVE, { companyId: seen.companyId, siteId: seen.siteId })) throw new ForbiddenError(`Reserving needs ${INVENTORY_RESERVE} at the site.`, 'Per riservare la merce serve il permesso di farlo in questo stabilimento.')
  if (body.demands.length === 0 || body.demands.length > REPORT_LIMITS.demands) throw new ValidationError(`Choose 1 to ${REPORT_LIMITS.demands} work orders or orders.`, [{ path: 'body/demands', ...inWords(`1 to ${REPORT_LIMITS.demands}.`, `Da 1 a ${REPORT_LIMITS.demands}.`) }], `Scegli da 1 a ${REPORT_LIMITS.demands} ordini di lavoro o ordini.`)
  const { result } = await command(caller, { name: 'inventory.reserveFromReception', idempotencyKey, input: { receiptId, ...body } }, async (tools) => {
    const receipt = (await tools.tx.goodsReceipt.findUnique({ where: { id: seen.id }, select: RECEIPT_COLUMNS }))!
    // FR-1f: the report as this person reads it (the demands of the customers they reach), proposed as they saw it.
    const reader: ReportReader = { actor: actorOf(context), permission: INVENTORY_STOCK_VIEW }
    const report = await readReport(tools.tx, receipt, reader)
    if (report.held) throw new InvalidStateError(report.held === 'NOT_POSTED' ? `${receipt.number} is not posted: its goods are not in stock yet.` : `${receipt.number} names no purchase order: it has no reception report.`, report.held === 'NOT_POSTED' ? `${receipt.number} non è registrato: la sua merce non è ancora a magazzino.` : `${receipt.number} non ha un ordine d’acquisto: non ha un rapporto di arrivo.`)
    // The whole report (every customer's demands), read before anything is reserved: what the note to the buyer is written from.
    const whole = body.tellBuyer ? (limitedReader(reader) === null ? report : await readReport(tools.tx, receipt)) : null
    // FR-1f, the wall stop: a demand of a customer the person does not reach — to read, or to reserve for — is refused before
    // anything about it is read, in the words of a demand these goods do not serve (it never says the record exists).
    const keys = body.demands.map((chosen) => chosen.key)
    const walledOff = new Set([...(await demandsWalled(tools.tx, reader, receipt.siteId, keys)), ...(await demandsWalled(tools.tx, { actor: reader.actor, permission: INVENTORY_RESERVE }, receipt.siteId, keys))])
    const problems: Issue[] = []
    const reservationIds: string[] = []
    const reserved = new Map<string, string>()
    const skipped: { receiptLineId: string; key: string; held: string }[] = []
    for (const [index, chosen] of body.demands.entries()) {
      const line = report.lines.find((entry) => entry.receiptLineId === chosen.receiptLineId)
      const serve = line?.serves.find((entry) => entry.key === chosen.key)
      const demand = demandOfKey(chosen.key)
      if (walledOff.has(chosen.key) || !line || !serve || !demand) {
        problems.push({ path: `body/demands/${index}`, ...inWords('Not a work order or order these goods serve.', 'Non è un ordine di lavoro né un ordine a cui serve questa merce.') })
        continue
      }
      if (!new Dec(serve.proposed).gt(0)) {
        skipped.push({ receiptLineId: line.receiptLineId, key: serve.key, held: serve.held ?? 'NOTHING_LEFT' })
        continue
      }
      const lines = serve.lots.map((lot) => (lot.lotId ? { lotId: lot.lotId, quantity: lot.quantity, uom: line.item.baseUom } : { itemId: line.item.id, itemColourId: line.colour?.id ?? null, quantity: lot.quantity, uom: line.item.baseUom }))
      const made = await reserveInCommand(tools, context, { id: receipt.siteId, companyId: receipt.companyId }, {
        siteId: receipt.siteId,
        ...(demand.kind === 'WORK_ORDER' ? { workOrderId: demand.id } : { salesOrderLineId: demand.id }),
        note: `Reception report ${receipt.number}${body.note ? `: ${body.note.trim()}` : ''}`.slice(0, 500),
        lines,
      })
      reservationIds.push(...made.reservations.map((row) => row.id))
      reserved.set(`${line.receiptLineId}|${serve.key}`, serve.proposed)
    }
    if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'These cannot be reserved from this receipt.', problems, problems.length === 1 ? undefined : 'Questi non si possono riservare da questo ricevimento.')
    if (reservationIds.length === 0 && !body.tellBuyer) throw new ConflictError('Nothing of these goods is free for the chosen work orders or orders now: read the report again.', 'Ora nulla di questa merce è libero per gli ordini scelti: rileggi il rapporto.')
    // FR-1f: the note is written from the whole report as it stood before this reserve (see noteLinesOf).
    const sent = body.tellBuyer && whole?.receipt.purchaseOrder ? await sendInCommand(tools, context, whole, reserved, body.note) : null
    tools.audit({ action: 'inventory.receptionReported', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, after: { reservationIds, reserved: Object.fromEntries(reserved), skipped, messageId: sent?.messageId ?? null, buyerTold: sent?.told ?? false } })
    tools.emit({ type: 'inventory.reception_reported', subject: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, payload: { receiptId: receipt.id, purchaseOrderId: report.receipt.purchaseOrder!.id, reservationIds, messageId: sent?.messageId ?? null } })
    return { reservationIds, skipped, sent: sent ? { messageId: sent.messageId, buyerTold: sent.told } : null }
  })
  return result
}

/** POST /inventory/receipts/:receiptId/reception-report/send */
export async function sendReport(caller: CommandCaller, receiptId: string, body: { readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const { context, receipt: seen } = await visibleReceipt(caller, receiptId)
  const { result } = await command(caller, { name: 'inventory.sendReceptionReport', idempotencyKey, input: { receiptId, ...body } }, async (tools) => {
    const receipt = (await tools.tx.goodsReceipt.findUnique({ where: { id: seen.id }, select: RECEIPT_COLUMNS }))!
    // FR-1f: the note is written from the whole report and names only what every reader of the thread reaches (noteLinesOf).
    const report = await readReport(tools.tx, receipt)
    if (report.held) throw new InvalidStateError(report.held === 'NOT_POSTED' ? `${receipt.number} is not posted: its goods are not in stock yet.` : `${receipt.number} names no purchase order: it has no buyer to tell.`, report.held === 'NOT_POSTED' ? `${receipt.number} non è registrato: la sua merce non è ancora a magazzino.` : `${receipt.number} non ha un ordine d’acquisto: non c’è chi compra da avvisare.`)
    if (!reportCan(context, report).send) throw new ForbiddenError("Sending the reception report needs the right to write on the purchase order's thread.", 'Per mandare il rapporto di arrivo serve il permesso di scrivere nella chat dell’ordine d’acquisto.')
    const sent = await sendInCommand(tools, context, report, new Map(), body.note)
    tools.audit({ action: 'inventory.receptionReported', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, after: { reservationIds: [], messageId: sent.messageId, buyerTold: sent.told } })
    tools.emit({ type: 'inventory.reception_reported', subject: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, payload: { receiptId: receipt.id, purchaseOrderId: report.receipt.purchaseOrder!.id, reservationIds: [], messageId: sent.messageId } })
    return { sent: { messageId: sent.messageId, buyerTold: sent.told } }
  })
  return result
}

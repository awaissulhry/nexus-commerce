import type { Uom } from '@nexus/factory-db'
import { saidInOne, inWords, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { PURCHASING_SUBCONTRACT_RECEIVE } from '@nexus/factory-domain/purchasing/subcontracting/permissions'
import { backProblems, receiveProblems, statusAfterReceipt, type SubcontractOrderStatus } from '@nexus/factory-domain/purchasing/subcontracting/rules'
import { command, type CommandCaller } from '../../../core/command'
import { postCostsInCommand } from '../../costing/actual/post'
import { postMoves, type MoveDraft } from '../../inventory/ledger/post-moves'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { kitGoods, actFacts, detailInCommand } from './orders'
import { officeOrder, readLocationRow, readOrder, sizesOf } from './store'
import { RECEIPT_ACTION, receiptViews, storedReceipts, type OrderDetailView } from './views'
import type { OutsideReport } from '../../production/scans/outside'
import { lockForOutsideReports, recordReceiptInCommand, reportReceiptInCommand } from './receive-back'
// B-W2b-111: goods back go to incoming inspection first when a rule asks (before stock and before the workshop is paid).
import { heldReports, openForReceiptInCommand, type OpenedForReceipt } from './inspection'
// B-W2b-176: the workshop's send-back named by the receipt, and its requests (../portal-jobs).
import { receiveNoticeInCommand } from '../portal-jobs/acts'
import { settleJobInCommand } from '../portal-jobs/tasks'
// B-W2b-331 (SCM-145): partial returns by bundle — only the bundles the order sent, never more than each carried out.
import { bundleBackProblems } from '@nexus/factory-domain/purchasing/subcontract-depth/bundles'
import { bundlesOutOf } from '../subcontract-depth/bundles'

/**
 * Receive back (B-W2a-25; SCM-142; design purchasing.subcontracting "Received back", floor.kits "Receive back"): what
 * the workshop returns, operation by operation and bundle by bundle (back good, defective, scrapped there), and the
 * unused material and offcuts it sends back. The office here; the floor's kit task (B-W2a-76, floor.ts) runs
 * `receiveBackAs` after its own checks. ONE command on the order (its version bump holds the row):
 *
 *   pieces    the order AT_WORKSHOP or PARTLY_RECEIVED; per operation of the order, at least one piece and at most what is
 *             at the workshop (sent less back); a named bundle is of the order's work order, of a cell the operation
 *             sends (when it is split by size), and never comes back more than its garments per operation over every
 *             receipt; the operation's counts move (the trigger holds back ≤ sent ≤ pieces); the order is RECEIVED once
 *             every operation has all its pieces back, else PARTLY_RECEIVED.
 *   material  each line a TRANSFER out of the workshop's location into a location of the site (ONE postMoves batch: 409
 *             before anything is written when the workshop's location lacks it); also once the order is RECEIVED.
 *   record    W2b (B-W2b-10, receive-back.ts): a SubcontractReceipt with its lines per operation and bundle (the
 *             workshop's DDT, the moves, the note); the audit row (action purchasing.subcontract.receiveBack) is kept
 *             too, and receipts recorded before W2b are read from it.
 *   cost      the workshop's fee for the pieces back good is posted to the work order's cost ledger in the same command
 *             (cost-source.ts through costing's postCostsInCommand; it waits in words when it cannot post).
 *
 * W2b (B-W2b-10): each bundle that came back is reported at its outside operation in the same command (production/scans
 * outside.ts): a REPORT naming the receipt line, no worker, station or device, so the next operation takes the bundle;
 * the answer's `outside` says per line which scan it wrote, or why none.
 *
 * W2b (B-W2b-111, inspection.ts; QHS-036 "goods go to inspection before stock and before the workshop is paid"): when a
 * rule of the company asks for an incoming inspection of the receipt, it is opened in this command; the bundles then
 * wait for its decision (no report at the operation now: `outside` says they wait), their good pieces earn no fee and
 * count in no supplier invoice's match until it is decided; the answer's `inspection` names it.
 */

const refuse = (problems: readonly Issue[]) => new ValidationError(problems.length === 1 ? problems[0]!.message : 'The receipt is not valid as it stands.', problems, problems.length === 1 ? undefined : 'Il ricevimento così non va bene.')
const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

export interface ReceiveInput {
  readonly version: number
  readonly receivedAt?: string | undefined
  readonly lines: readonly { readonly operationId: string; readonly bundleId?: string | undefined; readonly good: number; readonly defective: number; readonly scrapped: number; readonly reason?: string | null | undefined }[]
  readonly returns: readonly { readonly itemId: string; readonly itemColourId?: string | null | undefined; readonly lotId?: string | null | undefined; readonly hideId?: string | null | undefined; readonly quantity: string; readonly uom?: Uom | undefined; readonly toLocationId: string }[]
  readonly supplierDdt?: { readonly number: string; readonly date?: string | null | undefined } | null | undefined
  readonly note?: string | null | undefined
  /** B-W2a-F8: the reason goods back inside a SOFT-locked month are posted anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
  /** B-W2b-176: the workshop's send-back this receipt was written from (it becomes RECEIVED with the receipt). */
  readonly returnNoticeId?: string | undefined
}

export type ReceiveAnswer = { order: OrderDetailView; receipt: OrderDetailView['receipts'][number]; ledger: { posted: number; waiting: string[] }; outside: OutsideReport[]; inspection: OpenedForReceipt | null }

/** purchasing.subcontract.receive: goods back from the workshop. */
export async function receiveBack(caller: CommandCaller, orderId: string, input: ReceiveInput, idempotencyKey?: string): Promise<ReceiveAnswer> {
  await officeOrder(caller, orderId, PURCHASING_SUBCONTRACT_RECEIVE)
  return receiveBackAs(caller, orderId, input, idempotencyKey)
}

/**
 * B-W2a-76: the receipt itself, once the caller's access is checked (the office above; the floor's kit task, floor.ts,
 * runs it as the tenant's system caller after checking the device's site and the floor permission). `floor` names the
 * tablet and its worker in the receipt's audit row (inside the one record).
 */
export async function receiveBackAs(caller: CommandCaller, orderId: string, input: ReceiveInput, idempotencyKey?: string, floor?: { readonly deviceId: string; readonly operatorId: string }): Promise<ReceiveAnswer> {
  if (input.lines.length === 0 && input.returns.length === 0) throw refuse([{ path: 'body/lines', ...inWords('Report the pieces back or the material returned.', 'Scrivi i pezzi tornati o il materiale reso.') }])
  const { result } = await command(
    caller,
    { name: 'purchasing.subcontract.receive', idempotencyKey, input: { orderId, ...input }, record: { type: 'SubcontractOrder', id: orderId, expectedVersion: input.version } },
    async (tools) => {
      const order = (await readOrder(tools.tx, orderId))!
      // B-W2b-10 hook (receive-back.ts): the work order's scan lock before any stock move when bundles come back.
      await lockForOutsideReports(tools, order, input.lines)
      const { operations, facts } = await actFacts(tools.tx, order)
      const piecesBack = input.lines.length > 0
      const problems = receiveProblems(facts, piecesBack)
      if (problems.length > 0) throw new InvalidStateError(saidInOne(problems))
      const receivedAt = input.receivedAt ? parseInstant(input.receivedAt)! : tools.now
      if (receivedAt.getTime() > tools.now.getTime() + 10 * 60_000) throw refuse([{ path: 'body/receivedAt', ...inWords('The goods came back now or before, not later.', 'La merce è tornata adesso o prima, non dopo.') }])
      if (order.issuedAt && receivedAt.getTime() < order.issuedAt.getTime()) throw refuse([{ path: 'body/receivedAt', ...inWords('The goods came back after the order was issued.', 'La merce è tornata dopo la partenza dell’ordine.') }])

      // What earlier receipts brought back per bundle and operation (a bundle never comes back more than its garments).
      const earlier = new Map<string, number>()
      for (const receipt of await storedReceipts(tools.tx, orderId)) {
        for (const line of receipt.lines) if (line.bundleId) earlier.set(`${line.bundleId}|${line.operationId}`, (earlier.get(`${line.bundleId}|${line.operationId}`) ?? 0) + line.good + line.defective + line.scrapped)
      }

      // B-W2b-331 hook (../subcontract-depth/bundles.ts): the bundles that went out with the order, as garments carried out.
      const bundlesOut = input.lines.some((line) => line.bundleId !== undefined) ? await bundlesOutOf(tools.tx, orderId) : { onRecord: false, out: new Map<string, { garments: number }>() }
      const perOperation = new Map<string, { good: number; defective: number; scrapped: number }>()
      const recorded = []
      for (const [index, line] of input.lines.entries()) {
        const at = `body/lines/${index}`
        const operation = operations.find((row) => row.id === line.operationId)
        if (!operation) throw refuse([{ path: `${at}/operationId`, ...inWords('Not an operation of this order.', 'Questa operazione non è di questo ordine.') }])
        if (line.good + line.defective + line.scrapped < 1) throw refuse([{ path: `${at}/good`, ...inWords('Report at least one piece back (good, defective or scrapped).', 'Scrivi almeno un pezzo tornato (buono, difettoso o scartato).') }])
        let bundle: { id: string; code: string; quantity: number } | null = null
        if (line.bundleId !== undefined) {
          const row = isUuid(line.bundleId) ? await tools.tx.bundle.findUnique({ where: { id: line.bundleId }, select: { id: true, code: true, workOrderId: true, workOrderSizeId: true, quantity: true } }) : null
          if (!row || row.workOrderId !== order.workOrderId) throw refuse([{ path: `${at}/bundleId`, ...inWords('Not a bundle of the order’s work order.', 'Questo fascio non è dell’ordine di lavoro di questo ordine.') }])
          const cells = sizesOf(operation.sizes)
          if (cells.length > 0 && !cells.some((size) => size.workOrderSizeId === row.workOrderSizeId)) throw refuse([{ path: `${at}/bundleId`, ...inWords(`Bundle ${row.code} is of a size line ${operation.seq} does not send out.`, `Il fascio ${row.code} è di una taglia che la riga ${operation.seq} non manda fuori.`) }])
          const key = `${row.id}|${operation.id}`
          const total = (earlier.get(key) ?? 0) + line.good + line.defective + line.scrapped
          // B-W2b-331 (SCM-145): once the order's bundles are on record, one it sent; at most the garments it carried out.
          const out = bundlesOut.out.get(row.id)
          const bundleProblems = bundleBackProblems(at, { code: row.code, garments: out?.garments || row.quantity }, { onRecord: bundlesOut.onRecord, sent: out !== undefined, earlier: earlier.get(key) ?? 0, now: line.good + line.defective + line.scrapped, operationSeq: operation.seq })
          if (bundleProblems.length > 0) throw refuse(bundleProblems)
          earlier.set(key, total)
          bundle = { id: row.id, code: row.code, quantity: row.quantity }
        }
        const sum = perOperation.get(operation.id) ?? { good: 0, defective: 0, scrapped: 0 }
        perOperation.set(operation.id, { good: sum.good + line.good, defective: sum.defective + line.defective, scrapped: sum.scrapped + line.scrapped })
        recorded.push({ operationId: operation.id, seq: operation.seq, code: '', bundleId: bundle?.id ?? null, bundleCode: bundle?.code ?? null, good: line.good, defective: line.defective, scrapped: line.scrapped, reason: blankToNull(line.reason) })
      }
      const codes = new Map((await tools.tx.workOrderOperation.findMany({ where: { id: { in: operations.map((row) => row.workOrderOperationId) } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
      for (const entry of recorded) entry.code = codes.get(operations.find((row) => row.id === entry.operationId)!.workOrderOperationId) ?? ''

      // The counts per operation (at most what is at the workshop).
      const after = operations.map((operation) => ({ ...operation }))
      for (const operation of after) {
        const back = perOperation.get(operation.id)
        if (!back) continue
        const problems = backProblems(operation, back)
        if (problems.length > 0) throw refuse(problems.map((problem) => ({ path: `body/lines/${input.lines.findIndex((line) => line.operationId === operation.id)}/${problem.path}`, ...inWords(`Line ${operation.seq}: ${problem.message}`, `Riga ${operation.seq}: ${problem.words?.it ?? problem.message}`) })))
        operation.piecesBackGood += back.good
        operation.piecesBackDefective += back.defective
        operation.piecesScrapped += back.scrapped
        await tools.tx.subcontractOperation.update({
          where: { id: operation.id },
          data: { piecesBackGood: operation.piecesBackGood, piecesBackDefective: operation.piecesBackDefective, piecesScrapped: operation.piecesScrapped, version: { increment: 1 } },
          select: { id: true },
        })
      }

      // The material back: out of the workshop's location into ours (one batch).
      const returns = []
      for (const [index, line] of input.returns.entries()) {
        const at = `body/returns/${index}`
        const goods = await kitGoods(tools.tx, order, line, at)
        const to = await readLocationRow(tools.tx, line.toLocationId)
        if (!to || to.siteId !== order.siteId) throw refuse([{ path: `${at}/toLocationId`, ...inWords('Not a location of the order’s site.', 'Questa ubicazione non è della sede dell’ordine.') }])
        if (to.status !== 'ACTIVE') throw refuse([{ path: `${at}/toLocationId`, ...inWords(`Location ${to.code} is archived.`, `L’ubicazione ${to.code} è archiviata.`) }])
        if (to.kind === 'SUBCONTRACTOR') throw refuse([{ path: `${at}/toLocationId`, ...inWords(`Location ${to.code} is a workshop's: material comes back into one of our places.`, `L’ubicazione ${to.code} è di un terzista: il materiale torna in una nostra.`) }])
        returns.push({ goods, to })
      }
      const drafts: MoveDraft[] = returns.map(({ goods, to }) => ({
        siteId: order.siteId,
        reason: 'TRANSFER',
        itemId: goods.item.id,
        itemColourId: goods.itemColourId,
        lotId: goods.lotId,
        hideId: goods.hideId,
        fromLocationId: order.locationId,
        toLocationId: to.id,
        quantity: goods.quantity,
        uom: goods.uom,
        baseQuantity: goods.baseQuantity,
        reference: order.number,
        note: `Back from the workshop of subcontract order ${order.number}`,
      }))
      const posted =
        drafts.length > 0
          ? await postMoves(tools, drafts, {
              key: `purchasing.subcontract.receive:${idempotencyKey ?? newId()}`,
              issuePath: (index) => `body/returns/${index}`,
              // What comes back unused was given by hand: a protective garment does not come back among the good ones that way.
              byHand: true,
              periodLockOverride: input.periodLockOverride,
            })
          : []

      const to: SubcontractOrderStatus = piecesBack ? statusAfterReceipt(after) : (order.status as SubcontractOrderStatus)
      if (to !== order.status) await tools.tx.subcontractOrder.update({ where: { id: orderId }, data: { status: to }, select: { id: true } })

      const receiptId = newId()
      // B-W2b-10 hook (receive-back.ts): the receipt and its lines as records, and each bundle reported at its outside
      // operation (the scan names the receipt line, never a worker or station).
      const stored = await recordReceiptInCommand(tools, order, {
        receiptId,
        receivedAt,
        lines: recorded.map((line) => ({ operationId: line.operationId, bundleId: line.bundleId, good: line.good, defective: line.defective, scrapped: line.scrapped, reason: line.reason })),
        returnMoveIds: posted.map((move) => move.id),
        supplierDdt: input.supplierDdt ?? null,
        note: blankToNull(input.note),
        deviceId: floor?.deviceId ?? null,
      })
      // B-W2b-176 hook (../portal-jobs): the send-back it was written from is RECEIVED; the requests that no longer apply end.
      await receiveNoticeInCommand(tools, order, input.returnNoticeId, receiptId)
      await settleJobInCommand(tools, orderId)
      const totals = [...perOperation.values()].reduce((sum, back) => ({ good: sum.good + back.good, defective: sum.defective + back.defective, scrapped: sum.scrapped + back.scrapped }), { good: 0, defective: 0, scrapped: 0 })
      // B-W2b-111 hook (inspection.ts): the incoming inspection a rule asks for, opened now; then the bundles wait for it.
      const inspection = totals.good + totals.defective > 0 ? await openForReceiptInCommand(tools, order, receiptId, totals.good + totals.defective) : null
      const outside = inspection ? await heldReports(tools.tx, order.workOrderId, operations, stored, inspection.words.en) : await reportReceiptInCommand(tools, order, operations, stored)
      tools.audit({
        action: RECEIPT_ACTION,
        recordType: 'SubcontractOrder',
        recordId: orderId,
        companyId: order.companyId,
        siteId: order.siteId,
        before: { status: order.status },
        after: {
          receiptId,
          receivedAt: toUtcIso(receivedAt),
          status: to,
          lines: recorded,
          returns: returns.map(({ goods, to: place }, index) => ({ moveId: posted[index]!.id, itemId: goods.item.id, itemColourId: goods.itemColourId, lotId: goods.lotId, hideId: goods.hideId, quantity: goods.quantity, uom: goods.uom, toLocationId: place.id })),
          supplierDdt: input.supplierDdt ? { number: input.supplierDdt.number.trim(), date: input.supplierDdt.date ?? null } : null,
          note: blankToNull(input.note),
          ...(floor ? { floor } : {}),
          ...(inspection ? { incomingInspection: { id: inspection.id, number: inspection.number } } : {}),
        },
      })

      // The workshop's fee for the pieces back good, onto the work order's cost ledger (in this command).
      const cost = totals.good > 0 ? await postCostsInCommand(tools, order.workOrderId, { subcontractOrderIds: [orderId] }) : { posted: [], waiting: [] }
      tools.emit({
        type: 'subcontract_order.received',
        subject: orderId,
        companyId: order.companyId,
        siteId: order.siteId,
        payload: { subcontractOrderId: orderId, number: order.number, status: to, receiptId, good: totals.good, defective: totals.defective, scrapped: totals.scrapped, bundles: recorded.filter((line) => line.bundleId !== null).length, returnedLines: posted.length },
      })
      // The audit row is written when the command ends: the answer shows this receipt from what it recorded.
      const [receipt] = await receiptViews(tools.tx, [
        {
          receiptId,
          receivedAt: toUtcIso(receivedAt),
          lines: recorded,
          returns: returns.map(({ goods, to: place }, index) => ({ moveId: posted[index]!.id, itemId: goods.item.id, itemColourId: goods.itemColourId, lotId: goods.lotId, hideId: goods.hideId, quantity: goods.quantity, uom: goods.uom, toLocationId: place.id })),
          supplierDdt: input.supplierDdt ? { number: input.supplierDdt.number.trim(), date: input.supplierDdt.date ?? null } : null,
          note: blankToNull(input.note),
          recordedAt: tools.now,
          byId: tools.context.audience === 'office' ? tools.context.actorId : null,
        },
      ])
      const detail = await detailInCommand(tools, orderId)
      return {
        order: { ...detail, receipts: [...detail.receipts, receipt!] },
        receipt: receipt!,
        ledger: { posted: cost.posted.filter((entry) => entry.kind === 'SUBCONTRACT').length, waiting: cost.waiting.filter((entry) => entry.sourceType === 'SubcontractOrder').map((entry) => entry.words) },
        outside,
        inspection,
      }
    },
  )
  return result
}

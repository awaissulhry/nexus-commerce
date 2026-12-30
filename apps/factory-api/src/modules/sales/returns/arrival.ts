import { inWords, DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { OWN_UNDO_MINUTES, undoSecondsLeft } from '@nexus/factory-domain/inventory/stock-now/acts'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { SALES_RETURNS_RECEIVE } from '@nexus/factory-domain/sales/returns/permissions'
import { expectedPieces, type ParcelCondition, type ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asTenantSystem } from '../../production/bundles/codes'
import { floorOf } from '../../production/scans/access'
import { splitLine } from '../returns-outcomes/split'
import { dockReturn } from './access'
import { getDock, receiveInCommand } from './dock'
import { namedBy, openAtDock } from './find'
import { lockReturn, touchReturn } from './rma'
import { FLOOR_LINE_COLUMNS, FLOOR_RMA_COLUMNS } from './store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * "THE GOODS ARE HERE", on the warehouse's phone (sales.returns.receive at the device's own site): which returns are waited for, found by what
 * stands on the parcel, one press with the pieces that came, and that press back.
 *
 *   the list     the returns whose goods still come, by the customer's own number and what is in them. NO CUSTOMER IS NAMED: two of them may both
 *                have a #4, and what is inside tells them apart
 *   the press    the dock's own receipt (./dock receiveInCommand); the event of it tells the return's owner, and Quality reads it on Today
 *   the way back by who pressed, for some minutes, while nobody looked at the goods and nothing else came. The receipt stays in the books, with a
 *                row that says it was a mistake; it counts nowhere any more
 */

export const RETURNS_MOST = 30
const SAID = 'returns.saidHere'

const refused = (code: 'CHANGED' | 'NOT_YOURS' | 'TOO_LATE', words: string, it: string): DomainError => new DomainError('conflict', words, [{ path: `refusal/${code}`, ...inWords(words, it) }], { en: words, it })
const LINE = { id: true, description: true, size: true, quantity: true, receivedQuantity: true, grade: true, creditWithoutReturn: true, outcomeWanted: true } as const

/** The returns whose goods are waited for here, until everything that came is decided; `code`: those it names (also one that is all here already: the page says so). */
export async function returnsComing(caller: CommandCaller, day: BusinessDate, code?: string) {
  const context = floorOf(caller)
  const rows = await caller.withClient((db) =>
    db.returnAuthorisation.findMany({
      where: { AND: [openAtDock(context), code === undefined ? { status: { not: 'INSPECTED' } } : namedBy(code)] },
      orderBy: [{ goodsDueBy: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, number: true, customerSeq: true, customerRef: true, goodsDueBy: true, receivedAt: true, lines: { where: { removedAt: null }, orderBy: { seq: 'asc' }, select: LINE } },
    }),
  )
  const cards = rows.map((row) => {
    const waits = row.lines.map((line) => ({ line, pieces: line.creditWithoutReturn ? 0 : Math.max(0, expectedPieces(line) - line.receivedQuantity) })).filter((entry) => entry.pieces > 0)
    const due = row.goodsDueBy ? row.goodsDueBy.toISOString().slice(0, 10) : null
    const first = (waits[0]?.line ?? row.lines[0]) as (typeof row.lines)[number] | undefined
    return {
      id: row.id,
      number: customerRefOf('RETURN', row.customerSeq) ?? row.number,
      customerRef: row.customerRef,
      first: first ? [first.description, sizeShown(first.size)].filter(Boolean).join(' · ') : '',
      things: waits.length,
      pieces: waits.reduce((sum, entry) => sum + entry.pieces, 0),
      due,
      late: due !== null && due < day,
      cameBefore: row.receivedAt !== null,
    }
  })
  const shown = code === undefined ? cards.filter((card) => card.pieces > 0) : cards
  return { returns: shown.slice(0, RETURNS_MOST), more: Math.max(0, shown.length - RETURNS_MOST) }
}

export interface ArrivalBody {
  readonly version: number
  readonly parcels: number
  readonly parcelCondition: ParcelCondition
  readonly lines: readonly { readonly lineId: string; readonly quantity: number }[]
}

interface Said {
  readonly receiptId: string
  readonly workerId: string
  readonly was: { readonly inspectedAt: string | null; readonly lines: readonly { readonly id: string; readonly quantity: number; readonly received: number; readonly receivedAt: string | null; readonly receiptId: string | null }[] }
}

/**
 * A piece that comes late, after what came before it was looked at: its row has a grade and takes nothing more. The row is split first (as the
 * office does it by hand), and the late piece arrives on a row of its own, for Quality to look at. A press that is sent again splits nothing twice.
 */
async function withLateRows(caller: CommandCaller, returnId: string, body: ArrivalBody, key: string | undefined): Promise<ArrivalBody> {
  const rows = await caller.withClient((db) => db.returnLine.findMany({ where: { returnId, id: { in: body.lines.map((line) => line.lineId) } }, select: { id: true, quantity: true, receivedQuantity: true, grade: true } }))
  const late = new Set(rows.filter((row) => row.grade !== null && row.receivedQuantity > 0 && row.receivedQuantity < row.quantity).map((row) => row.id))
  let version = body.version
  const lines: { lineId: string; quantity: number }[] = []
  for (const line of body.lines) {
    if (!late.has(line.lineId)) {
      lines.push(line)
      continue
    }
    const split = await splitLine(caller, returnId, line.lineId, { version }, key && `${key}.late.${line.lineId}`).catch((error: unknown) => {
      if (error instanceof DomainError) return null
      throw error
    })
    // Refused: it is an older press sent again (the pieces were looked at since), or the return moved. The press goes on as it came: the
    // command gives its first answer to a key it knows, and refuses by itself any other.
    if (!split) return body
    version = split.return.version
    lines.push({ lineId: split.newLine.id, quantity: line.quantity })
  }
  return { ...body, version, lines }
}

/** POST /inventory/warehouse-phone/returns/:returnId/here */
export async function goodsAreHere(caller: CommandCaller, returnId: string, body: ArrivalBody, idempotencyKey: string | undefined) {
  const context: FloorContext = floorOf(caller)
  const { rma } = await dockReturn(caller, returnId, SALES_RETURNS_RECEIVE)
  const now = await withLateRows(caller, rma.id, body, idempotencyKey)
  const { result } = await command(caller, { name: 'returns.goodsAreHere', idempotencyKey, input: { returnId: rma.id, ...body } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT 1 FROM "ReturnAuthorisation" WHERE "id" = ${rma.id}::uuid FOR UPDATE`
    const before = await tools.tx.returnAuthorisation.findUniqueOrThrow({ where: { id: rma.id }, select: FLOOR_RMA_COLUMNS })
    const lines = await tools.tx.returnLine.findMany({ where: { returnId: rma.id, id: { in: now.lines.map((line) => line.lineId) } }, select: { ...FLOOR_LINE_COLUMNS, receiptId: true, receivedAt: true } })
    const { receiptId, pieces } = await receiveInCommand(tools, context, rma.id, now)
    const said: Said = {
      receiptId,
      workerId: context.actorId,
      was: {
        inspectedAt: before.inspectedAt ? toUtcIso(before.inspectedAt) : null,
        lines: lines.map((line) => ({ id: line.id, quantity: line.quantity, received: line.receivedQuantity, receivedAt: line.receivedAt ? toUtcIso(line.receivedAt) : null, receiptId: line.receiptId })),
      },
    }
    tools.audit({ action: SAID, recordType: 'ReturnReceipt', recordId: receiptId, companyId: rma.companyId, siteId: rma.siteId, after: { ...said, pieces, deviceId: context.deviceId } })
    return { receiptId, pieces, undoUntil: toUtcIso(new Date(tools.now.getTime() + OWN_UNDO_MINUTES * 60_000)) }
  })
  const { return: dock } = await getDock(caller, rma.id)
  const left = dock.lines.reduce((sum, line) => sum + line.expected, 0)
  return { returnId: rma.id, number: dock.customerNumber ?? dock.number, receiptId: result.receiptId, pieces: result.pieces, missing: left, place: dock.places.inspection, undoSeconds: undoSecondsLeft(result.undoUntil, serverClock.now()) }
}

/** POST /inventory/warehouse-phone/returns/:returnId/here/back: one's own press, by its receipt. */
export async function goodsAreNotHere(caller: CommandCaller, returnId: string, body: { readonly receiptId: string }, idempotencyKey: string | undefined) {
  const context = floorOf(caller)
  const { rma: seen } = await dockReturn(caller, returnId, SALES_RETURNS_RECEIVE)
  // The floor reads no history and moves a return only forward: the system writes the way back, and the history names the worker.
  const system = asTenantSystem(caller, context)
  const { result } = await command(system, { name: 'returns.goodsAreNotHere', idempotencyKey: idempotencyKey && `${idempotencyKey}.back`, input: { returnId: seen.id, ...body, workerId: context.actorId } }, async (tools) => {
    const { tx, now } = tools
    const rma = await lockReturn(tools, seen.id, undefined, ['RECEIVED'], 'an arrival is taken back')
    const receipt = await tx.returnReceipt.findFirst({ where: { id: body.receiptId, returnId: rma.id }, select: { id: true, receivedAt: true, back: { select: { id: true } } } })
    const row = receipt ? await tx.auditLog.findFirst({ where: { recordType: 'ReturnReceipt', recordId: receipt.id, action: SAID }, select: { after: true } }) : null
    if (!receipt || !row) throw new NotFoundError('Arrival not found.')
    const said = row.after as unknown as Said & { readonly pieces: number }
    if (said.workerId !== context.actorId) throw refused('NOT_YOURS', 'Only who said it takes it back.', 'Lo ritira solo chi l’ha detto.')
    if (receipt.back) throw refused('CHANGED', 'It was taken back already.', 'È già stato ritirato.')
    if (now.getTime() - receipt.receivedAt.getTime() > OWN_UNDO_MINUTES * 60_000) throw refused('TOO_LATE', 'Too late to take it back.', 'È troppo tardi per ritirarlo.')
    const lines = await tx.returnLine.findMany({ where: { returnId: rma.id }, select: { id: true, quantity: true, receiptId: true, grade: true, disposition: true, parentLineId: true } })
    const mine = lines.filter((line) => line.receiptId === receipt.id)
    const was = new Map(said.was.lines.map((line) => [line.id, line]))
    // Looked at, split, or more of it came: the office has gone on with it.
    if (mine.length !== was.size || mine.some((line) => line.grade !== null || line.disposition !== null || was.get(line.id)?.quantity !== line.quantity || lines.some((other) => other.parentLineId === line.id))) {
      throw refused('CHANGED', 'Somebody looked at the goods already, or more of them came.', 'Qualcuno ha già guardato la merce, o ne è arrivata altra.')
    }
    for (const line of said.was.lines) {
      await tx.returnLine.update({ where: { id: line.id }, data: { receivedQuantity: line.received, receivedAt: line.receivedAt ? new Date(line.receivedAt) : null, receiptId: line.receiptId, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    }
    await tx.returnReceiptBack.create({ data: { id: newId(), siteId: rma.siteId, returnId: rma.id, receiptId: receipt.id, requestId: tools.context.requestId, createdAt: now }, select: { id: true } })
    // No other arrival stands: nothing of it is here. Else it stays received, or inspected when every piece that is here is decided (as a
    // decision does it): also a decision made since this arrival.
    const others = await tx.returnReceipt.count({ where: { returnId: rma.id, id: { not: receipt.id }, back: null } })
    const here = await tx.returnLine.findMany({ where: { returnId: rma.id, receivedQuantity: { gt: 0 } }, select: { disposition: true, decidedAt: true } })
    const to: ReturnStatus = others === 0 ? 'AUTHORISED' : here.every((line) => line.disposition !== null) ? 'INSPECTED' : 'RECEIVED'
    const decided = here.map((line) => line.decidedAt ?? now).reduce((last, at) => (at > last ? at : last), new Date(0))
    await touchReturn(tools, rma, { status: to, receivedAt: others === 0 ? null : rma.receivedAt, inspectedAt: to === 'INSPECTED' ? (said.was.inspectedAt ? new Date(said.was.inspectedAt) : decided) : null })
    tools.audit({ action: 'returns.saidHereBack', recordType: 'ReturnReceipt', recordId: receipt.id, companyId: rma.companyId, siteId: rma.siteId, before: { pieces: said.pieces }, after: { pieces: 0, returnId: rma.id, status: to, workerId: context.actorId, deviceId: context.deviceId } })
    if (to !== rma.status) tools.emit({ type: 'return.status_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, from: rma.status as ReturnStatus, to, partyId: rma.partyId } })
    tools.emit({ type: 'return.received_back', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, receiptId: receipt.id, pieces: said.pieces, partyId: rma.partyId } })
    return { returnId: rma.id }
  })
  return result
}

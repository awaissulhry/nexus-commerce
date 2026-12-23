import { ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { OWN_UNDO_MINUTES } from '@nexus/factory-domain/inventory/stock-now/acts'
import { INVENTORY_TRANSFERS_HAND } from '@nexus/factory-domain/inventory/transfers/permissions'
import { IN_TRANSIT_STATUSES, isInTransit, type TransferStatus } from '@nexus/factory-domain/inventory/transfers/rules'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { asTenantSystem } from '../../production/bundles/codes'
import { floorOf } from '../../production/scans/access'
import { reachesWholeWarehouse } from '../ledger/access'
import { queueArrivedLabels } from '../receiving/tags'
import { arrivalBackInCommand, leavingBackInCommand, UsedSince } from '../transfers/back'
import { receiveInCommand } from '../transfers/receive'
import { leaveInCommand } from '../transfers/ship'
import { decOf, inTransitByLine, LINE_SELECT, TRANSFER_SELECT, type Reader, type TransferRowData } from '../transfers/store'
import { deliveryRefused, keyFor } from './delivery'
import { withUndoLeft } from './undo-left'

/**
 * A PALLET BETWEEN OUR PLANTS on the warehouse's phone (inventory.transfers.hand at the device's own site). A transfer is the office's: the
 * floor reads neither its rows nor its paper, and the database refuses a floor session's move of one. So the system reads and writes, and the
 * record names the worker. The phone makes NO paper and NO number: it says two things only.
 *
 *   it left      only of a transfer whose paper the office made before (../transfers/ship prepareTransfer), at the plant that sends
 *   it came      of a transfer on its way, at the plant that receives: all of it, or of a thing less. What did not come stays on its way, and
 *                the office says why. What came gets the numbers and the labels of this plant
 *   the way back by the person who pressed, for some minutes, while nothing of it was used
 *   its own side the plant that sends reads its shelves and never what the other did with the goods; the plant that receives reads what comes
 *                and never where it lay. Nobody at a third plant reads it at all
 */

export const TRANSFERS_MOST = 20
/** The diary's own word for this press, not the command's name: receiving writes its row under that one. */
const CAME = 'inventory.transfers.saidItCame'

type Side = 'COMES' | 'GOES'

function handOf(caller: CommandCaller): FloorContext {
  const context = floorOf(caller)
  if (!can(actorOf(context), INVENTORY_TRANSFERS_HAND, { siteId: context.siteId })) throw new ForbiddenError('This needs the right to load and unload transfers at this site.')
  return context
}
/** Its goods are any customer's, so the right reaches every customer at this plant (as the office's, ../transfers/store). */
const reaches = (context: FloorContext, row: TransferRowData, side: Side): boolean =>
  reachesWholeWarehouse(actorOf(context), INVENTORY_TRANSFERS_HAND, side === 'COMES' ? { companyId: row.toCompanyId, siteId: row.toSiteId } : { companyId: row.companyId, siteId: row.fromSiteId })

const COMES = (siteId: string) => ({ toSiteId: siteId, status: { in: [...IN_TRANSIT_STATUSES] } })
const GOES = (siteId: string) => ({ fromSiteId: siteId, status: 'DRAFT' as const, preparedAt: { not: null } })

const plantOf = (row: TransferRowData, side: Side): string => (side === 'COMES' ? row.fromSite.name : row.toSite.name)
const dayText = (value: Date | null): string | null => (value ? value.toISOString().slice(0, 10) : null)

/** What is on its way to this plant, and what waits to leave it. */
export async function transferRows(caller: CommandCaller, context: FloorContext, day: BusinessDate) {
  return asTenantSystem(caller, context).withClient(async (db) => {
    const read = async (side: Side) => {
      const rows = await db.transferOrder.findMany({
        where: side === 'COMES' ? COMES(context.siteId) : GOES(context.siteId),
        select: { ...TRANSFER_SELECT, lines: { select: { item: { select: { name: true } }, itemColour: { select: { name: true } } }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] } },
        orderBy: [{ expectedOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
      })
      const mine = rows.filter((row) => reaches(context, row, side))
      return {
        rows: mine.slice(0, TRANSFERS_MOST).map((row) => {
          const names = [...new Set(row.lines.map((line) => [line.item.name, line.itemColour?.name].filter(Boolean).join(' ')))]
          const due = dayText(row.expectedOn)
          return { id: row.id, number: row.number, plant: plantOf(row, side), things: names.length, first: names[0] ?? '', packages: row.packages, due, late: side === 'COMES' && due !== null && due < day, startedBefore: row.status === 'PARTLY_RECEIVED' }
        }),
        more: Math.max(0, mine.length - TRANSFERS_MOST),
      }
    }
    return { comes: await read('COMES'), goes: await read('GOES') }
  })
}

/** The transfer as this plant may know it now; nothing for anybody else. A resend finds it too, whatever became of it. */
async function oneOf(db: Reader, context: FloorContext, transferId: string): Promise<{ row: TransferRowData; side: Side }> {
  const row = isUuid(transferId) ? await db.transferOrder.findUnique({ where: { id: transferId }, select: TRANSFER_SELECT }) : null
  const side: Side | null = !row ? null : row.toSiteId === context.siteId && row.shippedAt !== null ? 'COMES' : row.fromSiteId === context.siteId && row.preparedAt !== null ? 'GOES' : null
  if (!row || !side || !reaches(context, row, side)) throw new NotFoundError('Transfer not found.')
  return { row, side }
}

/** GET /inventory/warehouse-phone/transfers/:transferId */
export async function transferAtDoor(caller: CommandCaller, transferId: string) {
  const context = handOf(caller)
  return asTenantSystem(caller, context).withClient(async (db) => {
    const { row, side } = await oneOf(db, context, transferId)
    const open = side === 'COMES' ? isInTransit(row.status as TransferStatus) : row.status === 'DRAFT'
    const lines = await db.transferLine.findMany({ where: { transferId: row.id }, select: LINE_SELECT, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
    const transit = side === 'COMES' && open ? await inTransitByLine(db, row.transitLocationId, lines.map((line) => line.id)) : new Map()
    return {
      transfer: { id: row.id, number: row.number, version: row.version, side, plant: plantOf(row, side), paper: row.ddtNumber, packages: row.packages, due: dayText(row.expectedOn) },
      closed: !open,
      lines: !open
        ? []
        : lines.flatMap((line) => {
            const quantity = side === 'COMES' ? (transit.get(line.id) ?? ZERO) : decOf(line.baseQuantity)
            if (quantity.isZero()) return []
            const place = line.fromLocation ?? row.fromLocation
            // The label that is on it now; where it lies is only for the plant where it lies.
            return [{ id: line.id, name: line.item.name, colour: line.itemColour?.name ?? null, uom: line.item.baseUom, quantity: quantityText(quantity), hide: line.hideId !== null, code: line.hide?.code ?? line.lot?.code ?? null, shelf: side === 'GOES' ? (place?.code ?? null) : null }]
          }),
    }
  })
}

/** The transfer's row for this command, as it is now; the version the phone read. */
async function taken(tools: CommandTools, context: FloorContext, transferId: string, side: Side, version?: number): Promise<TransferRowData> {
  await tools.tx.$queryRaw`SELECT 1 FROM "TransferOrder" WHERE "id" = ${transferId}::uuid FOR UPDATE`
  const now = await oneOf(tools.tx, context, transferId)
  if (now.side !== side || (version !== undefined && now.row.version !== version)) throw deliveryRefused('CHANGED', 'Somebody said it already, or the office changed it: read it again.')
  if (version !== undefined) await tools.tx.transferOrder.update({ where: { id: transferId }, data: { version: { increment: 1 } }, select: { id: true } })
  return now.row
}
const undoUntil = (now: Date): string => toUtcIso(new Date(now.getTime() + OWN_UNDO_MINUTES * 60_000))
const inTime = (tools: CommandTools, at: Date | null): void => {
  if (at === null || tools.now.getTime() - at.getTime() > OWN_UNDO_MINUTES * 60_000) throw deliveryRefused('TOO_LATE', 'Too late to take it back. Tell the office what is true.')
}
const own = (mine: boolean): void => {
  if (!mine) throw deliveryRefused('NOT_YOURS', 'Only who said it takes it back.')
}

interface Logger {
  readonly log?: { warn(details: object, message: string): void }
}

/** POST /inventory/warehouse-phone/transfers/:transferId/left */
export async function sayItLeft(caller: CommandCaller, transferId: string, body: { readonly version: number }, idempotencyKey: string | undefined) {
  const context = handOf(caller)
  const system = asTenantSystem(caller, context)
  await system.withClient((db) => oneOf(db, context, transferId))
  const { result } = await command(system, { name: 'inventory.transfers.sayLeft', idempotencyKey: idempotencyKey && keyFor('transfer-left', idempotencyKey), input: { transferId, ...body, workerId: context.actorId } }, async (tools) => {
    const row = await taken(tools, context, transferId, 'GOES', body.version)
    if (row.status !== 'DRAFT') throw deliveryRefused('CHANGED', 'It left already: read it again.')
    await leaveInCommand(tools, row, { id: context.actorId, from: 'FLOOR', deviceId: context.deviceId })
    return { transferId, number: row.number, plant: plantOf(row, 'GOES'), undoUntil: undoUntil(tools.now) }
  })
  return withUndoLeft(result)
}

/** POST /inventory/warehouse-phone/transfers/:transferId/left/back */
export async function itDidNotLeave(caller: CommandCaller, transferId: string, idempotencyKey: string | undefined) {
  const context = handOf(caller)
  const system = asTenantSystem(caller, context)
  await system.withClient((db) => oneOf(db, context, transferId))
  const key = keyFor('transfer-left-back', idempotencyKey ?? '')
  const { result } = await command(system, { name: 'inventory.transfers.sayLeftBack', idempotencyKey: idempotencyKey && key, input: { transferId, workerId: context.actorId } }, async (tools) => {
    const row = await taken(tools, context, transferId, 'GOES')
    if (row.status !== 'SHIPPED') throw deliveryRefused('CHANGED', row.status === 'DRAFT' ? 'It was taken back already.' : 'The other plant took it in already.')
    own(row.shippedById === context.actorId)
    inTime(tools, row.shippedAt)
    await leavingBackInCommand(tools, row, { id: context.actorId, deviceId: context.deviceId }, `inventory.transfers.leaveBack:${key}`)
    await tools.tx.transferOrder.update({ where: { id: row.id }, data: { version: { increment: 1 } }, select: { id: true } })
    return { transferId, number: row.number }
  })
  return result
}

export interface CameBody {
  readonly version: number
  /** Only what came less than the paper says; the rest came whole. */
  readonly less: readonly { readonly id: string; readonly came: string }[]
}

/** POST /inventory/warehouse-phone/transfers/:transferId/came */
export async function sayItCame(caller: CommandCaller & Logger, transferId: string, body: CameBody, idempotencyKey: string | undefined) {
  const context = handOf(caller)
  const system = asTenantSystem(caller, context)
  await system.withClient((db) => oneOf(db, context, transferId))
  const key = keyFor('transfer-came', idempotencyKey ?? '')
  const { result } = await command(system, { name: 'inventory.transfers.sayCame', idempotencyKey: idempotencyKey && key, input: { transferId, ...body, workerId: context.actorId } }, async (tools) => {
    const row = await taken(tools, context, transferId, 'COMES', body.version)
    if (!isInTransit(row.status as TransferStatus)) throw deliveryRefused('CHANGED', 'It is here already: read it again.')
    const lines = await tools.tx.transferLine.findMany({ where: { transferId: row.id }, select: LINE_SELECT, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
    const transit = await inTransitByLine(tools.tx, row.transitLocationId, lines.map((line) => line.id))
    const less = new Map(body.less.map((entry) => [entry.id, new Dec(entry.came)]))
    if (less.size !== body.less.length || [...less.keys()].some((id) => !lines.some((line) => line.id === id))) throw deliveryRefused('CHANGED', 'This is not on its paper any more: read it again.')
    const came = lines.flatMap((line) => {
      const waits = transit.get(line.id) ?? ZERO
      const quantity = less.get(line.id) ?? waits
      if (quantity.gt(waits)) throw deliveryRefused('MORE', 'More came than its paper says: take in what it says, and tell the office of the rest.')
      return quantity.isZero() ? [] : [{ line, quantity }]
    })
    if (came.length === 0) throw deliveryRefused('NOT_THERE', 'Nothing came: say how many of at least one thing.')
    // Where the office said, else at the door.
    const dock = await tools.tx.location.findFirst({ where: { siteId: context.siteId, kind: 'RECEIVING', status: 'ACTIVE', blockedAt: null }, orderBy: { code: 'asc' }, select: { id: true } })
    const placeOf = (line: (typeof lines)[number]) => line.toLocationId ?? row.toLocationId ?? dock?.id
    if (came.some(({ line }) => !placeOf(line))) throw new InvalidStateError('This site has no place for what comes in: the office makes one.')
    const { status, moveIds, arrived } = await receiveInCommand(tools, row, { version: row.version, lines: came.map(({ line, quantity }) => ({ lineId: line.id, quantity: quantityText(quantity), toLocationId: placeOf(line)! })) }, context.actorId, `inventory.transfers.came:${key}`)
    tools.audit({ action: CAME, recordType: 'TransferOrder', recordId: row.id, companyId: row.toCompanyId, siteId: row.toSiteId, after: { number: row.number, workerId: context.actorId, deviceId: context.deviceId, status, moveIds } })
    const codes = new Map([
      ...(await tools.tx.lot.findMany({ where: { id: { in: arrived.flatMap((one) => (one.toLotId ? [one.toLotId] : [])) } }, select: { id: true, code: true } })).map((lot) => [lot.id, lot.code] as const),
      ...(await tools.tx.hide.findMany({ where: { id: { in: arrived.flatMap((one) => (one.toHideId ? [one.toHideId] : [])) } }, select: { id: true, code: true } })).map((hide) => [hide.id, hide.code] as const),
    ])
    const places = new Map((await tools.tx.location.findMany({ where: { id: { in: arrived.map((one) => one.toLocationId) } }, select: { id: true, code: true } })).map((place) => [place.id, place.code]))
    const nameOf = (line: (typeof lines)[number]) => [line.item.name, line.itemColour?.name].filter(Boolean).join(' ')
    const marked = arrived.flatMap((one) => (one.toHideId ?? one.toLotId ? [{ name: nameOf(one.line), code: codes.get((one.toHideId ?? one.toLotId)!)!, place: places.get(one.toLocationId) ?? null, old: one.line.hide?.code ?? one.line.lot?.code ?? null }] : []))
    return {
      transferId,
      number: row.number,
      companyId: row.toCompanyId,
      things: came.length,
      lots: [...new Set(arrived.flatMap((one) => (one.toLotId && !one.toHideId ? [one.toLotId] : [])))].map((id) => ({ id, quantity: quantityText(arrived.filter((one) => one.toLotId === id).reduce((sum, one) => sum.plus(one.quantity), ZERO)) })),
      hideIds: arrived.flatMap((one) => (one.toHideId ? [one.toHideId] : [])),
      /** The same roll on two lines is one roll. */
      toMark: marked.filter((entry, index) => marked.findIndex((other) => other.code === entry.code) === index),
      placed: arrived.flatMap((one) => (one.toLotId ? [] : [{ name: nameOf(one.line), quantity: quantityText(one.quantity), uom: one.line.item.baseUom as string, place: places.get(one.toLocationId)! }])),
      missing: lines.flatMap((line) => {
        const left = (transit.get(line.id) ?? ZERO).minus(came.find((entry) => entry.line.id === line.id)?.quantity ?? ZERO)
        return left.gt(0) ? [{ name: nameOf(line), quantity: quantityText(left), uom: line.item.baseUom as string }] : []
      }),
      undoUntil: undoUntil(tools.now),
    }
  })
  const { companyId, lots, hideIds, ...answer } = result
  const printed = await queueArrivedLabels(caller, context, { companyId, lots, hideIds, press: key }, (error, code) => caller.log?.warn({ err: error, code }, 'warehouse phone: a label was refused')).catch((error: unknown) => {
    caller.log?.warn({ err: error, transferId }, 'warehouse phone: the labels were not printed')
    return new Set<string>()
  })
  return { ...withUndoLeft(answer), labels: printed.size > 0 ? printed.size : null, toMark: answer.toMark.filter((entry) => !printed.has(entry.code)) }
}

/** POST /inventory/warehouse-phone/transfers/:transferId/came/back: one's own last "It came" of it. */
export async function itDidNotCome(caller: CommandCaller, transferId: string, idempotencyKey: string | undefined) {
  const context = handOf(caller)
  const system = asTenantSystem(caller, context)
  await system.withClient((db) => oneOf(db, context, transferId))
  const key = keyFor('transfer-came-back', idempotencyKey ?? '')
  const { result } = await command(system, { name: 'inventory.transfers.cameBack', idempotencyKey: idempotencyKey && key, input: { transferId, workerId: context.actorId } }, async (tools) => {
    const row = await taken(tools, context, transferId, 'COMES')
    const said = await tools.tx.auditLog.findMany({ where: { recordType: 'TransferOrder', recordId: row.id, action: CAME }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true, after: true } })
    const presses = said.map((one) => ({ at: one.at, ...(one.after as { workerId: string; moveIds: string[] }) }))
    const back = new Set((await tools.tx.stockMove.findMany({ where: { reversalOfId: { in: presses.flatMap((press) => press.moveIds) } }, select: { reversalOfId: true } })).map((move) => move.reversalOfId))
    const standing = presses.filter((press) => !press.moveIds.some((id) => back.has(id)))
    if (standing.length === 0) throw deliveryRefused('CHANGED', 'It was taken back already, or the office took it in.')
    const press = standing.find((one) => one.workerId === context.actorId)
    own(press !== undefined)
    inTime(tools, press!.at)
    const lines = await tools.tx.transferLine.findMany({ where: { transferId: row.id }, select: { differenceReasonCode: true } })
    if (lines.some((line) => line.differenceReasonCode !== null)) throw deliveryRefused('CHANGED', 'The office wrote already what was missing: tell it what is true.')
    try {
      await arrivalBackInCommand(tools, row, press!.moveIds, { id: context.actorId, deviceId: context.deviceId }, `inventory.transfers.cameBack:${key}`)
    } catch (error) {
      if (error instanceof UsedSince) throw deliveryRefused('USED', 'A part of it was moved or used already. Bring that back first.')
      throw error
    }
    await tools.tx.transferOrder.update({ where: { id: row.id }, data: { version: { increment: 1 } }, select: { id: true } })
    return { transferId, number: row.number }
  })
  return result
}

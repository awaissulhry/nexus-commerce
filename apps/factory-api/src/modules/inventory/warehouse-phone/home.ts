import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { INVENTORY_COUNTS_SCAN } from '@nexus/factory-domain/inventory/counts-depth/permissions'
import { INVENTORY_ISSUE, INVENTORY_RECEIVE, INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { INVENTORY_TRANSFERS_HAND } from '@nexus/factory-domain/inventory/transfers/permissions'
import { SALES_RETURNS_RECEIVE } from '@nexus/factory-domain/sales/returns/permissions'
import { DomainError } from '@nexus/factory-domain/core/errors'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { floorOf } from '../../production/scans/access'
import { phoneHome } from '../../shipping/packing-phone/read'
import { toCount } from '../counts-depth/scans'
import { returnsComing } from '../../sales/returns/arrival'
import { listExpected } from '../receiving/read'
import { inbox } from '../tasks/floor'
import { materialCalls } from './calls'
import type { PARTS } from './contract'
import { customerGoodsRows } from './customer-goods'
import { giveList } from './give'
import { transferRows } from './transfers'

/**
 * GET /inventory/warehouse-phone: "what now?" for a person at the warehouse, in one read. Every part is the answer of the module that
 * owns it (deliveries of ../receiving, put away of ../tasks, boxes of shipping/packing-phone, counts of ../counts-depth); only "give" and
 * the calls are read here. A part the person may not do is null. A part that could not be read is named in `unread` and leaves the others
 * alone: a phone must never read "nothing to do" because one table was slow.
 */

const PUT_AWAY = ['PUT_AWAY', 'MOVE', 'QUARANTINE'] as const
const PUT_AWAY_MOST = 20
const COUNT_MOST = 20

interface Logger {
  readonly log?: { warn(details: object, message: string): void }
}

/** Today where the device stands. */
export async function siteToday(caller: CommandCaller) {
  const context = floorOf(caller)
  const site = await caller.withClient((db) => db.site.findUniqueOrThrow({ where: { id: context.siteId }, select: { timezone: true } }))
  return businessDate(serverClock.now(), site.timezone)
}

export async function warehouseHome(caller: CommandCaller & Logger) {
  const context = floorOf(caller)
  const now = serverClock.now()
  const site = await caller.withClient((db) => db.site.findUniqueOrThrow({ where: { id: context.siteId }, select: { companyId: true, timezone: true } }))
  const today = businessDate(now, site.timezone)
  const may = (permission: Permission) => can(actorOf(context), permission, { companyId: site.companyId, siteId: context.siteId })
  const unread: (typeof PARTS)[number][] = []
  const part = async <T>(name: (typeof PARTS)[number], allowed: boolean, read: () => Promise<T>): Promise<T | null> => {
    if (!allowed) return null
    try {
      return await read()
    } catch (error) {
      caller.log?.warn({ err: error, part: name }, 'warehouse phone: a part could not be read')
      if (error instanceof DomainError && error.code === 'unauthenticated') throw error
      unread.push(name)
      return null
    }
  }
  // The calls with their words are for who gives, receives or moves material, never for every worker of the site.
  const calls = await part('calls', may(INVENTORY_ISSUE) || may(INVENTORY_RECEIVE) || may(INVENTORY_TRANSFER), () => caller.withClient((db) => materialCalls(db, context, now)))
  const give = await part('give', may(INVENTORY_ISSUE), () => caller.withClient((db) => giveList(db, context)))
  const comesIn = await part('comesIn', may(INVENTORY_RECEIVE), async () => {
    const { orders } = await listExpected(caller, { limit: 200 })
    const due = orders.filter((order) => order.due === null || order.due <= today)
    return {
      rows: due.map((order) => ({ id: order.id, number: order.number, supplier: order.supplier.name, due: order.due, late: order.due !== null && order.due < today, things: order.openLines, startedBefore: order.receivedBefore })),
      later: orders.length - due.length,
      ...(await customerGoodsRows(caller, context)),
    }
  })
  const comesBack = await part('comesBack', may(SALES_RETURNS_RECEIVE), async () => {
    // Only what still comes: a return whose pieces are all here waits for Quality, not for the warehouse.
    const { returns, more } = await returnsComing(caller, today)
    return returns.length + more
  })
  const putAway = await part('putAway', may(INVENTORY_TRANSFER), async () => {
    const { tasks, more } = await inbox(caller, now)
    const mine = tasks.filter((task) => (PUT_AWAY as readonly string[]).includes(task.kind))
    return { tasks: mine.slice(0, PUT_AWAY_MOST), more: more || mine.length > PUT_AWAY_MOST }
  })
  const send = await part('send', may('shipping.pack'), async () => {
    const boxes = await phoneHome(caller)
    return { boxes: boxes.toPack.length, more: boxes.more }
  })
  const count = await part('count', may(INVENTORY_COUNTS_SCAN), async () => {
    // What this person counted themselves waits for somebody else.
    const places = (await toCount(caller, {}, now)).bins.filter((bin) => !bin.yours).map((bin) => ({ countId: bin.count.id, number: bin.count.number, locationId: bin.location.id, code: bin.location.labelCode ?? bin.location.code, name: bin.location.name, things: bin.lines }))
    return { places: places.slice(0, COUNT_MOST), more: Math.max(0, places.length - COUNT_MOST) }
  })
  const transfers = await part('transfers', may(INVENTORY_TRANSFERS_HAND), () => transferRows(caller, context, today))
  return { asOf: toUtcIso(now), today, calls, give, comesIn, comesBack, putAway, send, count, transfers, unread }
}

import { z } from 'zod'
import { orderIsConfirmed, UNDO_NOTICE_WAIT_MS } from '@nexus/factory-domain/portal/notifications/undo-wait'
import type { CommandCaller } from '../../core/command'
import { defineHandler, type EventHandler } from '../../platform/outbox/dispatch'
import { latestDoneRun } from './inputs'
import { runPlanAfterOrder } from './run'
import { SITE_COLUMNS, type SiteRow } from './store'

/**
 * "WHAT TO BUY" COUNTS AFTER EACH CONFIRM (the worker's handler of an order that was confirmed, taken back or cancelled): the plan of the
 * order's sites is worked out again, so the buyer sees what the new order needs the same minute and not tomorrow morning.
 *
 *   when     the seconds of the Confirm's own Undo are over (an order taken back by then changes nothing)
 *   where    the sites the order's lines are made at (a line without one: the company's only plant), and only where the plan runs every
 *            morning by itself: a site that plans on demand keeps deciding when
 *   once     orders confirmed one after another are one count: a plan that started after this order was confirmed has it already. A plan
 *            that is going right now is waited for (the job tries again)
 */

export const AFTER_CONFIRM_HANDLER = 'planning.afterConfirm'
/** A little after the last Undo can arrive. */
const WAIT_MS = UNDO_NOTICE_WAIT_MS + 3_000

const created = z.object({ orderId: z.uuid() })
const moved = z.object({ orderId: z.uuid(), from: z.string(), to: z.string() })

/** The order this event is about, when it changes what the plan needs; null: it does not. */
export function countsAgain(event: { readonly type: string; readonly payload: unknown }): { readonly orderId: string; readonly confirmed: boolean } | null {
  if (event.type === 'sales_order.created') {
    const read = created.safeParse(event.payload)
    return read.success ? { orderId: read.data.orderId, confirmed: true } : null
  }
  const read = moved.safeParse(event.payload)
  if (!read.success) return null
  const { orderId, from, to } = read.data
  if (from === 'PENDING_APPROVAL' && orderIsConfirmed(to)) return { orderId, confirmed: true }
  return orderIsConfirmed(from) && !orderIsConfirmed(to) ? { orderId, confirmed: false } : null
}

/** The sites whose plan this order belongs to, where the plan runs by itself. */
async function sitesOf(caller: CommandCaller, orderId: string, confirmed: boolean): Promise<SiteRow[]> {
  return caller.withClient(async (client) => {
    const order = await client.salesOrder.findUnique({ where: { id: orderId }, select: { status: true, companyId: true, lines: { select: { siteId: true } } } })
    // Confirmed and taken back before we looked: nothing to count.
    if (!order || orderIsConfirmed(order.status) !== confirmed) return []
    const named = [...new Set(order.lines.flatMap((line) => (line.siteId ? [line.siteId] : [])))]
    const plants = order.lines.some((line) => line.siteId === null) ? await client.site.findMany({ where: { companyId: order.companyId, kind: 'PLANT', status: 'ACTIVE' }, select: { id: true } }) : []
    const ids = [...new Set([...named, ...(plants.length === 1 ? [plants[0]!.id] : [])])]
    const settings = ids.length === 0 ? [] : await client.planningSettings.findMany({ where: { siteId: { in: ids }, scheduledRunTime: { not: null }, site: { status: 'ACTIVE' } }, select: { site: { select: SITE_COLUMNS } }, orderBy: { siteId: 'asc' } })
    return settings.map((row) => row.site)
  })
}

/** Counts the plan of the order's sites again (the handler; tests call it with the system caller). */
export async function countAfterOrder(caller: CommandCaller, event: { readonly eventId: string; readonly type: string; readonly occurredAt: string; readonly payload: unknown }): Promise<{ readonly ran: number; readonly counted: number }> {
  const asks = countsAgain(event)
  if (!asks) return { ran: 0, counted: 0 }
  let ran = 0
  let counted = 0
  for (const site of await sitesOf(caller, asks.orderId, asks.confirmed)) {
    const latest = await caller.withClient((client) => latestDoneRun(client, site.id))
    if (latest && latest.startedAt.getTime() > Date.parse(event.occurredAt)) {
      counted++
      continue
    }
    await runPlanAfterOrder(caller, site, event.eventId)
    ran++
  }
  return { ran, counted }
}

export function afterConfirmHandler(): EventHandler {
  return defineHandler({
    name: AFTER_CONFIRM_HANDLER,
    events: ['sales_order.created', 'sales_order.status_changed'],
    // A plan of the site that is going refuses a second one: tried again for about four minutes.
    attempts: 9,
    delayMs: (event) => (countsAgain(event) ? WAIT_MS : 0),
    async handle(event, tools) {
      await countAfterOrder(tools.caller, event)
    },
  })
}

import type { FactoryClient } from '@nexus/factory-db'
import { businessDate, businessDayRange } from '@nexus/factory-domain/core/time'
import { expectsGoods } from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { ifNothingChanged, NothingChanged } from '../../../core/nothing-changed'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { closeOne, moveDueInCommand, openTaskInCommand, reopenInCommand, tasksOfRecord, type TaskRow } from '../../../platform/portal/tasks/store'
import { goodsHereAlready } from './goods-here'
import { RETURN_GOODS_SOURCE, returnGoodsKey } from './send-source'

/**
 * "Send back return #4 (by 30 Oct)": what a return we said yes to asks of its customer, ONE task of the portal's one list. So their Home
 * says it until the goods are sent, its badge counts it, and one reminder comes before the day (factory-domain portal/tasks/rules
 * REMINDED_ONCE). Kept to the return's facts in the worker, in its own command as the system, read again under the return's lock: an event is
 * only the trigger, a repeat or a late one changes nothing.
 *
 *   open       AUTHORISED, and at least one piece comes back (not "Only tell us", not credited without the goods); due at the end of its day
 *   moved      with the day of the return
 *   done       the goods are here, or the customer marked them as sent (that one is never opened again by us)
 *   cancelled  the return was cancelled, or nothing comes back any more; put back, it opens again
 *
 * Nobody is told of it here: our yes is its own news (platform/portal/notifications/rules/returns.ts), with the day.
 */

export const RETURN_RECORD = 'ReturnAuthorisation'
type Client = FactoryClient | CommandTx

export type SendMove = { readonly do: 'open' | 'reopen' | 'move' | 'done' | 'cancel'; readonly dueAt: Date | null }

/** The end of a business day (Europe/Rome), the last millisecond: asked for that day, it is late the next. */
const endOfDay = (day: Date | null): Date | null => (day ? new Date(businessDayRange(businessDate(day)).end.getTime() - 1) : null)
const sameTime = (a: Date | null, b: Date | null): boolean => (a?.getTime() ?? null) === (b?.getTime() ?? null)

/** What the task needs to follow the return (pure); null: nothing. */
export function sendMoveOf(
  rma: { readonly status: string; readonly goodsDueBy: Date | null; /** At least one piece is still with the customer. */ readonly comesBack: boolean },
  task: Pick<TaskRow, 'status' | 'dueAt' | 'doneById'> | null,
): SendMove | null {
  const dueAt = endOfDay(rma.goodsDueBy)
  if (rma.status === 'AUTHORISED' && rma.comesBack) {
    if (!task) return { do: 'open', dueAt }
    if (task.status === 'OPEN') return sameTime(task.dueAt, dueAt) ? null : { do: 'move', dueAt }
    return task.doneById !== null ? null : { do: 'reopen', dueAt }
  }
  if (task?.status !== 'OPEN') return null
  return { do: ['RECEIVED', 'INSPECTED', 'CLOSED'].includes(rma.status) ? 'done' : 'cancel', dueAt: null }
}

/** Does at least one piece still come back? */
export const goodsComeBack = (lines: readonly { readonly outcomeWanted: string | null; readonly creditWithoutReturn: boolean }[]): boolean => lines.some((line) => expectsGoods(line) && !line.creditWithoutReturn)

async function factsOf(db: Client, returnId: string) {
  const rma = await db.returnAuthorisation.findUnique({ where: { id: returnId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, status: true, goodsDueBy: true } })
  if (!rma) return null
  const lines = await db.returnLine.findMany({ where: { returnId, removedAt: null }, select: { outcomeWanted: true, creditWithoutReturn: true } })
  const [task] = await tasksOfRecord(db, RETURN_RECORD, returnId, { sourceKey: returnGoodsKey(returnId) })
  return { rma, task: task ?? null, move: sendMoveOf({ status: rma.status, goodsDueBy: rma.goodsDueBy, comesBack: goodsComeBack(lines) && !(await goodsHereAlready(db, [returnId])).has(returnId) }, task ?? null) }
}

/** Keeps the return's task to its facts. What it did, or null. */
export async function followReturnGoods(caller: CommandCaller, returnId: string, causationId?: string): Promise<SendMove['do'] | null> {
  const planned = await caller.withClient((db) => factsOf(db, returnId))
  if (!planned?.move) return null
  const done = await command(caller, { name: 'portalReturns.goodsTask', input: { returnId }, ...(causationId ? { causationId } : {}) }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "ReturnAuthorisation" WHERE id = ${returnId}::uuid FOR UPDATE`
    const facts = await factsOf(tools.tx, returnId)
    const move = facts?.move ?? null
    // Another event of the same return was quicker: nothing is left to do, and nothing is written.
    if (!facts || !move) throw new NothingChanged()
    const { rma, task } = facts
    if (move.do === 'open')
      await openTaskInCommand(tools, { companyId: rma.companyId, partyId: rma.partyId, kind: 'SEND_GOODS_BACK', record: { type: RETURN_RECORD, id: rma.id, label: rma.number }, sourceKey: returnGoodsKey(rma.id), dueAt: move.dueAt, askedBy: null })
    else if (move.do === 'move') await moveDueInCommand(tools, task!, move.dueAt)
    else if (move.do === 'reopen') {
      await reopenInCommand(tools, task!, false)
      if (!sameTime(task!.dueAt, move.dueAt)) await moveDueInCommand(tools, { ...task!, status: 'OPEN', version: task!.version + 1 }, move.dueAt)
    } else await closeOne(tools, task!, move.do === 'done' ? 'DONE' : 'CANCELLED', null, false)
    tools.audit({ action: 'portalReturns.goodsTask', recordType: RETURN_RECORD, recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, after: { task: move.do } })
    return { did: move.do }
  }).catch(ifNothingChanged(() => null))
  return done?.result.did ?? null
}

export function returnGoodsHandlers(): EventHandler[] {
  return [
    defineHandler({
      name: RETURN_GOODS_SOURCE.name,
      events: ['return.authorised', 'return.status_changed', 'return.changed', 'return.lines_changed', 'return.received', 'return.credited_without_return'],
      attempts: 10,
      async handle(event, { caller }) {
        const { returnId } = event.payload as { returnId?: string }
        if (returnId) await followReturnGoods(caller, returnId, event.eventId)
      },
    }),
  ]
}

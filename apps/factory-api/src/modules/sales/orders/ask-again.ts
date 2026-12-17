import { acceptedAndNow, leftToAccept } from '@nexus/factory-domain/sales/amendments/waiting'
import type { ApprovalLocale } from '@nexus/factory-domain/approvals-out/kinds'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { askRevisedInCommand, openRevisedAsks, orderChangedAgain, prepareRevisedAsk, type RevisedAsk } from './ask-revised'
import type { OrderRow } from './store'
import { NOTHING_LEFT_ACTION, theirOwnPrices, waitingChangesOf } from './waiting-changes'
import { withdrawOpenInCancel } from '../../../platform/approvals-out/office'

/**
 * An order that waits for the customer's yes, and then changes again (owner round 2026-12-17, session 2; the lead's points): the ask
 * open on the older version can no longer be answered, and before this nobody asked about the newest one — the order waited for a yes
 * nobody could give, and its reminders went on. This is the LAST step of every act that changes such an order (Apply changes, a priced
 * change, a split, a change put back, a price typed on Finance › Prices), in the same command:
 *
 *   still something to accept   the newest version is asked, quietly: one mail ten minutes after the last change (./ask-revised.ts)
 *   nothing left to accept      the order is back at what the customer accepted, or asks less of it: it stops waiting, nobody is asked
 *   the order page's window     asks itself right after a change that needs a yes: only the older ask is taken back here, so ONE comes out
 *
 * In every case an ask of an older version is taken back: its links, its task and its reminders end with it.
 */

/** Who asks for the yes a change itself needs: the order page's own window after it, or this step. */
export type WhoAsks = 'WINDOW' | 'HERE'
export type AskAgain = (tools: CommandTools, done?: { /** The version this change put back. */ readonly putBack?: number }) => Promise<void>

const NOTHING_LEFT = { en: 'Nothing is left to accept on this order: no answer is needed.', it: 'Su questo ordine non resta nulla da accettare: non serve una vostra risposta.' } as const satisfies Record<ApprovalLocale, string>

/** Before the command: the step, or null — an order that waits for nothing asks nothing more than its window does. */
export async function askAgainStep(caller: CommandCaller, context: OfficeContext, order: OrderRow, who: WhoAsks): Promise<AskAgain | null> {
  if (who === 'WINDOW' && order.reapprovalNeededAt === null) return null
  const ask = await prepareRevisedAsk(caller, context, order, 'quiet')
  return (tools, done) => askAgainInCommand(tools, context, order.id, ask, who, done?.putBack)
}

async function askAgainInCommand(tools: CommandTools, context: OfficeContext, orderId: string, ask: RevisedAsk, who: WhoAsks, putBackNow: number | undefined): Promise<void> {
  const { tx, now } = tools
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, companyId: true, currency: true, taxMode: true, status: true, reapprovalNeededAt: true } })
  if (order.status === 'CLOSED' || order.status === 'CANCELLED') return
  const newest = await tx.salesOrderAmendment.findFirst({ where: { orderId }, orderBy: { revision: 'desc' }, select: { revision: true, reacceptanceNeeded: true } })
  if (!newest) return
  let why = NOTHING_LEFT[ask.locale]
  if (order.reapprovalNeededAt !== null) {
    if (newest.reacceptanceNeeded ? who === 'HERE' : await somethingLeft(tools, order, putBackNow)) {
      await askRevisedInCommand(tools, context, orderId, ask)
      return
    }
    if (newest.reacceptanceNeeded) why = orderChangedAgain(newest.revision, ask.locale)
    else {
      await tx.salesOrder.update({ where: { id: orderId }, data: { reapprovalNeededAt: null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: NOTHING_LEFT_ACTION, recordType: 'SalesOrder', recordId: orderId, companyId: order.companyId, before: { reapprovalNeededAt: order.reapprovalNeededAt.toISOString() }, after: { reapprovalNeededAt: null, revision: newest.revision } })
    }
  }
  for (const open of await openRevisedAsks(tx, orderId)) await withdrawOpenInCancel(tools, open.id, context.actorId, why)
}

/** Whether the customer still has something to accept on the order as it is now (factory-domain leftToAccept). */
async function somethingLeft(tools: CommandTools, order: Pick<OrderRow, 'id' | 'currency' | 'taxMode'>, putBackNow: number | undefined): Promise<boolean> {
  const { waiting, putBack } = await waitingChangesOf(tools.tx, order.id)
  const theirs = await theirOwnPrices(tools.tx, order, acceptedAndNow(waiting)?.now.lines ?? [])
  return leftToAccept(waiting, putBackNow === undefined ? putBack : new Set([...putBack, putBackNow]), theirs)
}

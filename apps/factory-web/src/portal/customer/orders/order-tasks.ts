import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import type { Locale } from '../../../lib/i18n/locales'
import { taskWordsOf, type WaitingTask } from '../home/model'

/**
 * owr-s2-31 (look round 5 M-40; prototype rec.js waitingOf + waitingGroups 'portal': ONE row per thing that waits, never a generic "We are
 * waiting for you on this order") — the frame's ONE task list (shell TasksView's rows, the same list Home's Waiting for you reads) as the
 * order page's rows: the open tasks of THIS order only — a task whose link is the order's own (`/open/SalesOrder/<id>`, `/orders/<id>`), or
 * whose partner label names the customer's own number of this order (an approval of a revised order "#11 · revision 1", a design proof
 * "#11 · line 30", a new date, a counter-offer; a shipment's or a line's task "#11 · …"). Each says what to do in the reader's words
 * (Home's rule, taskWordsOf) with its own verb and link. Pure: the list is the frame's (this party's own tasks), nothing is read here.
 * owr-s2-36 step 6 (owr-s3-21 § 4): the order an approval names is the server's `yours` (ORDER + its number), no more read back from the
 * label (Home's label read-back work-around is gone); an older read without `yours` matches by its link only.
 */

/** A row of the frame's task list (shell/view/TasksView's TaskRowState fits). */
export interface FrameTask {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly verb: string
  readonly record: string
  readonly href: string
  readonly done?: unknown
  /** owr-s2-36: owr-s3-21's fields, passed through by the frame (absent: an older read). */
  readonly yours?: WaitingTask['yours']
  readonly detail?: WaitingTask['detail']
  /** owr-s2-43 (owr-s3-22 #2514): the approval's kind the task answers, from the party's own approval; absent on every other task. */
  readonly approval?: ApprovalKind
  /** The deposit it asks to pay. */
  readonly depositRequestId?: string
}

/** One open task of the order, as its Asks & changes row says it. */
export interface OrderTask {
  readonly id: string
  readonly kind: string
  /** The approval's kind when the task answers one (the server's `approval`, owr-s3-22), else null. */
  readonly approval: ApprovalKind | null
  readonly depositRequestId?: string
  /** What to do, in the reader's words ("Re-confirm the changed order · revision 1"). */
  readonly text: string
  /** Its own verb (the row's door: "Re-confirm", "Approve", "Upload"). */
  readonly verb: string
  readonly href: string
}

const ORDER_LINK = /\/(?:open\/SalesOrder|orders)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i

/** The open tasks of ONE order (its id; `seq` the customer's own number of it, null: none yet), in the list's order. */
export function orderTasksOf(groups: readonly { readonly rows: readonly FrameTask[] }[], order: { readonly id: string; readonly seq: number | null }, locale: Locale): OrderTask[] {
  return groups.flatMap((group) =>
    group.rows.flatMap((task): OrderTask[] => {
      if (task.done) return []
      const named = taskWordsOf(task, locale)
      const own = ORDER_LINK.exec(task.href)?.[1]?.toLowerCase() === order.id.toLowerCase()
      if (!own && (order.seq === null || named.order?.no !== order.seq)) return []
      return [{ id: task.id, kind: task.kind, approval: task.approval ?? null /* owr-s2-43: the server's kind, never read back from the label */, text: named.record ? `${named.title} · ${named.record}` : named.title, verb: task.verb, href: task.href, ...(task.depositRequestId ? { depositRequestId: task.depositRequestId } : {}) }]
    }),
  )
}

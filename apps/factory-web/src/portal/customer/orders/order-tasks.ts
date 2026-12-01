import { KIND_RULES, type ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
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
 * label (Home's work-around `approvalLabelOf` is gone); an older read without `yours` matches by its link only.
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
}

/** One open task of the order, as its Asks & changes row says it. */
export interface OrderTask {
  readonly id: string
  readonly kind: string
  /** The approval's kind when the task answers one (its kind's name heads the label: `approvalKindOf`), else null. */
  readonly approval: ApprovalKind | null
  /** What to do, in the reader's words ("Re-confirm the changed order · revision 1"). */
  readonly text: string
  /** Its own verb (the row's door: "Re-confirm", "Approve", "Upload"). */
  readonly verb: string
  readonly href: string
}

/**
 * owr-s2-36 step 6: the approval's kind of a task that answers one — the server sends no kind field; its label starts with the kind's ONE
 * name (the domain's KIND_RULES, in the language the office asked in: either). Only the order page uses it, so that a row above that
 * says it already ("The designer waits for your approval of the design") is not said twice. null: no approval, or no kind's name.
 */
export function approvalKindOf(task: Pick<FrameTask, 'href' | 'record'>): ApprovalKind | null {
  if (!/\/open\/ApprovalRequest\//i.test(task.href)) return null
  const head = task.record.split(' · ')[0]?.trim() ?? ''
  return (Object.keys(KIND_RULES) as ApprovalKind[]).find((kind) => KIND_RULES[kind].name.it === head || KIND_RULES[kind].name.en === head) ?? null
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
      return [{ id: task.id, kind: task.kind, approval: approvalKindOf(task), text: named.record ? `${named.title} · ${named.record}` : named.title, verb: task.verb, href: task.href }]
    }),
  )
}

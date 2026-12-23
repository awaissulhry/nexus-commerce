import type { WaitReason } from '@nexus/factory-domain/sales/orders-depth/rules'
import { askersOfTask, decidersOf, type Reader } from '../../../platform/approvals/store'
import { creditHoldOf } from '../credit/check'

/**
 * Whose yes a waiting order waits for, so that a list says "Waits for Finance: Fiona" and never "Confirm the order", which its page does not
 * offer. Of the credit first: the order goes on only after it. `asked` false: the order is held and nobody asked for the yes yet, which is
 * the reader's own next act. A name and a role, nothing of a limit or an amount.
 */
export interface WhoseYes {
  readonly what: 'CREDIT' | 'YES' | 'MEASUREMENTS'
  readonly asked: boolean
  readonly role: { readonly key: string; readonly name: string } | null
  readonly people: string[]
}

/** The most waiting orders one list asks this for; the others say that they wait, without a name. */
const ORDERS_MAX = 25
const NAMES_MAX = 3
const TASK = { id: true, approverRoleId: true, approverUserId: true, companyId: true, siteId: true, requestedById: true, createdById: true, requestedByWorkerId: true, kind: true, recordType: true, recordId: true } as const

export async function whoseYesOf(db: Reader, tenantId: string, waits: ReadonlyMap<string, readonly WaitReason[]>, now: Date): Promise<Map<string, WhoseYes>> {
  const out = new Map<string, WhoseYes>()
  for (const [orderId, reasons] of [...waits].filter(([, all]) => !all.includes('NO_REQUEST')).slice(0, ORDERS_MAX)) {
    const credit = reasons.includes('CREDIT_HOLD')
    if (!credit && !reasons.includes('REQUEST_PENDING')) {
      out.set(orderId, { what: 'MEASUREMENTS', asked: true, role: null, people: [] })
      continue
    }
    const what = credit ? 'CREDIT' : 'YES'
    const taskId = credit ? (await creditHoldOf(db, orderId))?.pendingTaskId : (await db.approvalTask.findFirst({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: orderId, status: 'PENDING' }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: { id: true } }))?.id
    const task = taskId ? await db.approvalTask.findUnique({ where: { id: taskId }, select: TASK }) : null
    if (!task) {
      out.set(orderId, { what, asked: false, role: null, people: [] })
      continue
    }
    const role = task.approverRoleId ? await db.role.findUnique({ where: { id: task.approverRoleId }, select: { key: true, name: true } }) : null
    const people = await decidersOf(db, tenantId, task, task, await askersOfTask(db, task), now)
    out.set(orderId, { what, asked: true, role, people: people.slice(0, NAMES_MAX).map((person) => person.name) })
  }
  return out
}

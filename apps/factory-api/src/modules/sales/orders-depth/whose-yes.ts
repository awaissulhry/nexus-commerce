import type { WaitReason } from '@nexus/factory-domain/sales/orders-depth/rules'
import { recheckSubject } from '../../../platform/approvals/engine'
import { kindOf } from '../../../platform/approvals/kinds'
import { askersOfTask, decidersOf, peopleNames, type Reader } from '../../../platform/approvals/store'
import { creditHoldOf } from '../credit/check'

/**
 * Whose yes a waiting order waits for, so that a list says "Waits for Finance: Fiona" and never "Confirm the order", which its page does not
 * offer. Of the credit first: the order goes on only after it. A name and a role, nothing of a limit or an amount.
 */
export interface WhoseYes {
  /** MEASUREMENTS: the factory looks at a rider's measures; MORE_MEASURES: the customer was asked for more of them. */
  readonly what: 'CREDIT' | 'YES' | 'MEASUREMENTS' | 'MORE_MEASURES'
  /** false: the order is held and nobody asked for the yes yet, which is the reader's own next act; null: not looked up (a long list). */
  readonly asked: boolean | null
  /** It changed after the yes was asked: nobody can give it any more, so the order waits for who manages it and not for the one who decides. */
  readonly changed: { readonly by: string | null; readonly mine: boolean; readonly takeBack: boolean } | null
  readonly role: { readonly key: string; readonly name: string } | null
  readonly people: string[]
}

/** Who reads the list; `decides`: they may take somebody else's request back (approvals.decide over the order's company). */
export interface YesReader {
  readonly tenantId: string
  readonly id: string
  readonly decides: (companyId: string) => boolean
}

/** The most waiting orders one list looks this up for; the others say that they wait, and never for whom. */
const ORDERS_MAX = 25
const NAMES_MAX = 3
const TASK = { id: true, approverRoleId: true, approverUserId: true, companyId: true, siteId: true, requestedById: true, createdById: true, requestedByWorkerId: true, kind: true, recordType: true, recordId: true, preview: true, fingerprint: true } as const
const NOBODY = { changed: null, role: null, people: [] }

export async function whoseYesOf(db: Reader, reader: YesReader, waits: ReadonlyMap<string, readonly WaitReason[]>, now: Date): Promise<Map<string, WhoseYes>> {
  const out = new Map<string, WhoseYes>()
  let looked = 0
  for (const [orderId, reasons] of waits) {
    if (reasons.includes('NO_REQUEST')) continue
    const credit = reasons.includes('CREDIT_HOLD')
    if (!credit && !reasons.includes('REQUEST_PENDING')) {
      out.set(orderId, { ...NOBODY, what: reasons.includes('MORE_MEASURES') ? 'MORE_MEASURES' : 'MEASUREMENTS', asked: true })
      continue
    }
    const what = credit ? 'CREDIT' : 'YES'
    if (++looked > ORDERS_MAX) {
      out.set(orderId, { ...NOBODY, what, asked: null })
      continue
    }
    const taskId = credit ? (await creditHoldOf(db, orderId))?.pendingTaskId : (await db.approvalTask.findFirst({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: orderId, status: 'PENDING' }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: { id: true } }))?.id
    const task = taskId ? await db.approvalTask.findUnique({ where: { id: taskId }, select: TASK }) : null
    if (!task) {
      out.set(orderId, { ...NOBODY, what, asked: false })
      continue
    }
    const askers = await askersOfTask(db, task)
    if (await changedSince(db, task)) {
      const mine = askers.includes(reader.id)
      const by = task.requestedById ? ((await peopleNames(db, [task.requestedById])).get(task.requestedById) ?? null) : null
      out.set(orderId, { ...NOBODY, what, asked: true, changed: { by, mine, takeBack: mine || reader.decides(task.companyId) } })
      continue
    }
    const role = task.approverRoleId ? await db.role.findUnique({ where: { id: task.approverRoleId }, select: { key: true, name: true } }) : null
    const people = await decidersOf(db, reader.tenantId, task, task, askers, now, task)
    out.set(orderId, { what, asked: true, changed: null, role, people: people.slice(0, NAMES_MAX).map((person) => person.name) })
  }
  return out
}

/** What was asked is not what stands there now (or it is gone): the engine takes no yes for it. What cannot be read counts as unchanged. */
async function changedSince(db: Reader, task: Parameters<typeof recheckSubject>[0]): Promise<boolean> {
  const kind = kindOf(task.kind)
  if (!kind || kind.recordType !== task.recordType) return false
  try {
    return recheckSubject(task, kind, await kind.read(db, task.recordId)).state !== 'CURRENT'
  } catch {
    return false
  }
}

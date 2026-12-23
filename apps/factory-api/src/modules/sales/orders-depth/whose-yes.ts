import { ORDER_STEPS } from '@nexus/factory-domain/sales/credit/credit'
import type { WaitReason } from '@nexus/factory-domain/sales/orders-depth/rules'
import { recheckSubject } from '../../../platform/approvals/engine'
import { kindOf } from '../../../platform/approvals/kinds'
import { askersOfTask, decidersOf, peopleNames, type Reader } from '../../../platform/approvals/store'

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
const ORDERS_MAX = 50
const NAMES_MAX = 3
const TASK = { id: true, approverRoleId: true, approverUserId: true, companyId: true, siteId: true, requestedById: true, createdById: true, requestedByWorkerId: true, kind: true, recordType: true, recordId: true, preview: true, fingerprint: true } as const
const NOBODY = { changed: null, role: null, people: [] }

export async function whoseYesOf(db: Reader, reader: YesReader, waits: ReadonlyMap<string, readonly WaitReason[]>, now: Date): Promise<Map<string, WhoseYes>> {
  const out = new Map<string, WhoseYes>()
  const looked: { readonly orderId: string; readonly what: 'CREDIT' | 'YES' }[] = []
  for (const [orderId, reasons] of waits) {
    if (reasons.includes('NO_REQUEST')) continue
    const credit = reasons.includes('CREDIT_HOLD')
    const what = credit ? 'CREDIT' : 'YES'
    if (!credit && !reasons.includes('REQUEST_PENDING')) out.set(orderId, { ...NOBODY, what: reasons.includes('MORE_MEASURES') ? 'MORE_MEASURES' : 'MEASUREMENTS', asked: true })
    else if (looked.length >= ORDERS_MAX) out.set(orderId, { ...NOBODY, what, asked: null })
    else looked.push({ orderId, what })
  }
  const tasks = await requestsOf(db, looked)
  const all = [...tasks.values()]
  const names = await peopleNames(db, all.map((task) => task.requestedById))
  const roleIds = [...new Set(all.flatMap((task) => (task.approverRoleId ? [task.approverRoleId] : [])))]
  const roles = new Map((roleIds.length === 0 ? [] : await db.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, key: true, name: true } })).map(({ id, ...role }) => [id, role]))
  // Most orders of one customer wait for the same people: they are read once. Of another customer, or about another kind of record, it may be others.
  const customers = new Map((all.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: [...tasks.keys()] } }, select: { id: true, partyId: true } })).map((order) => [order.id, order.partyId]))
  const deciders = new Map<string, readonly { readonly name: string }[]>()
  for (const { orderId, what } of looked) {
    const task = tasks.get(orderId)
    if (!task) {
      out.set(orderId, { ...NOBODY, what, asked: false })
      continue
    }
    const askers = await askersOfTask(db, task)
    if (await changedSince(db, task)) {
      const mine = askers.includes(reader.id)
      out.set(orderId, { ...NOBODY, what, asked: true, changed: { by: (task.requestedById && names.get(task.requestedById)) || null, mine, takeBack: mine || reader.decides(task.companyId) } })
      continue
    }
    const same = [customers.get(orderId) ?? orderId, task.recordType, task.approverRoleId, task.approverUserId, task.companyId, task.siteId, ...[...askers].sort()].join('|')
    const people = deciders.get(same) ?? (await decidersOf(db, reader.tenantId, task, task, askers, now, task))
    deciders.set(same, people)
    out.set(orderId, { what, asked: true, changed: null, role: (task.approverRoleId && roles.get(task.approverRoleId)) || null, people: people.slice(0, NAMES_MAX).map((person) => person.name) })
  }
  return out
}

/** The request each order waits for, in two reads for the whole list: of the credit the one on its newest check, else the one on the order. */
async function requestsOf(db: Reader, looked: readonly { readonly orderId: string; readonly what: 'CREDIT' | 'YES' }[]) {
  const of = (what: 'CREDIT' | 'YES') => looked.filter((entry) => entry.what === what).map((entry) => entry.orderId)
  const [credit, yes] = [of('CREDIT'), of('YES')]
  const checks = credit.length === 0 ? [] : await db.creditCheck.findMany({ where: { recordType: 'SalesOrder', recordId: { in: credit }, step: { in: [...ORDER_STEPS] } }, distinct: ['recordId'], orderBy: [{ recordId: 'asc' }, { checkedAt: 'desc' }, { id: 'desc' }], select: { id: true, recordId: true } })
  const orderOf = new Map([...checks.map((check) => [check.id, check.recordId] as const), ...yes.map((id) => [id, id] as const)])
  const found = looked.length === 0 ? [] : await db.approvalTask.findMany({
    where: { status: 'PENDING', OR: [{ kind: 'CREDIT_OVERRIDE', recordType: 'CreditCheck', recordId: { in: checks.map((check) => check.id) } }, { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: { in: yes } }] },
    orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    select: TASK,
  })
  const out = new Map<string, (typeof found)[number]>()
  for (const task of found) {
    const orderId = orderOf.get(task.recordId)
    if (orderId && !out.has(orderId)) out.set(orderId, task)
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

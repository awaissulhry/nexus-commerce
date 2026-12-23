import type { FactoryClient } from '@nexus/factory-db'

type Reader = Pick<FactoryClient, 'paymentAllocation'>
const summed = (rows: readonly (readonly [string, number])[]): Map<string, number> => rows.reduce((sums, [id, amount]) => sums.set(id, (sums.get(id) ?? 0) + amount), new Map<string, number>())

export interface MovedDepositMoney {
  readonly depositRequestId: string
  readonly invoiceId: string
  readonly amount: number
}
/** The money of these deposits that was placed on an invoice of their goods and stands there. */
export async function movedFromDeposits(db: Reader, requestIds: readonly string[]): Promise<MovedDepositMoney[]> {
  if (requestIds.length === 0) return []
  const moved = await db.paymentAllocation.findMany({ where: { carriedFrom: { depositRequestId: { in: [...requestIds] } } }, select: { id: true, amount: true, invoiceId: true, carriedFrom: { select: { depositRequestId: true } } } })
  if (moved.length === 0) return []
  const back = new Set((await db.paymentAllocation.findMany({ where: { reversalOfId: { in: moved.map((row) => row.id) } }, select: { reversalOfId: true } })).map((row) => row.reversalOfId))
  return moved.flatMap((row) => (back.has(row.id) || !row.invoiceId || !row.carriedFrom?.depositRequestId ? [] : [{ depositRequestId: row.carriedFrom.depositRequestId, invoiceId: row.invoiceId, amount: row.amount }]))
}

/**
 * What was PAID on each deposit: what lies on it, and what was moved from it onto the invoice of its goods and stands there. THE one count of
 * every place that asks for a deposit, says how much of it is paid, or says it paid. (What merely lies on it is another question: what may
 * come off it, and what its own invoices say.)
 */
export async function paidOnDeposits(db: Reader, requestIds: readonly string[]): Promise<Map<string, number>> {
  if (requestIds.length === 0) return new Map()
  const lies = await db.paymentAllocation.groupBy({ by: ['depositRequestId'], where: { depositRequestId: { in: [...requestIds] } }, _sum: { amount: true } })
  return summed([...lies.flatMap((row) => (row.depositRequestId ? [[row.depositRequestId, row._sum.amount ?? 0] as const] : [])), ...(await movedFromDeposits(db, requestIds)).map((row) => [row.depositRequestId, row.amount] as const)])
}
export const paidOnDeposit = async (db: Reader, requestId: string): Promise<number> => (await paidOnDeposits(db, [requestId])).get(requestId) ?? 0

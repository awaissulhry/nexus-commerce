import type { FactoryClient } from '@nexus/factory-db'
import { changeOfMoney, type OrderSnapshot } from '@nexus/factory-domain/sales/amendments/amendments'
import { reasonWithoutTyped } from '@nexus/factory-domain/sales/amendments/reasons'
import type { CommandTx } from '../../core/command'

/**
 * Why an order was changed is typed once and kept on the change itself and on its row of the log. Of a change about money it is for who reads what is typed
 * about prices; what the change changes with it (lines, an address, work orders) never gets those words (factory-domain reasonHandedOn).
 */
type Reader = FactoryClient | CommandTx
export const MONEY_CHANGE_COLUMNS = { before: true, after: true, priceDeltaLines: true, feeAmount: true } as const
interface Stored {
  readonly before: unknown
  readonly after: unknown
  readonly priceDeltaLines: unknown
  readonly feeAmount: number | null
}
const ofMoney = (row: Stored): boolean => changeOfMoney({ before: row.before as OrderSnapshot, after: row.after as OrderSnapshot, priceDeltaLines: row.priceDeltaLines, feeAmount: row.feeAmount })

/** The reason of a change as this person reads it; `reasonHeld`: somebody typed one, and it is not for them. */
export function reasonFor(change: Stored & { readonly reason: string }, readsPrices: boolean): { readonly reason: string | null; readonly reasonHeld: boolean } {
  if (readsPrices || !ofMoney(change)) return { reason: change.reason, reasonHeld: false }
  const reason = reasonWithoutTyped(change.reason)
  return { reason, reasonHeld: reason === null }
}

/** Of these rows of the log, the ones whose reason is that of a change about money, with what of it everybody reads. */
export async function reasonsOfMoneyChanges(db: Reader, rows: readonly { readonly id: string; readonly reason?: string | null | undefined }[]): Promise<Map<string, string | null>> {
  const typed = rows.filter((row) => row.reason && reasonWithoutTyped(row.reason) !== row.reason)
  if (typed.length === 0) return new Map()
  const requests = new Map((await db.auditLog.findMany({ where: { id: { in: typed.map((row) => row.id) } }, select: { id: true, requestId: true } })).map((row) => [row.id, row.requestId]))
  const wanted = [...new Set([...requests.values()].filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  const changes = (await db.salesOrderAmendment.findMany({ where: { requestId: { in: wanted }, reason: { in: [...new Set(typed.map((row) => row.reason!))] } }, select: { requestId: true, reason: true, ...MONEY_CHANGE_COLUMNS } })).filter(ofMoney)
  const held = new Set(changes.map((change) => `${change.requestId}|${change.reason}`))
  return new Map(typed.filter((row) => held.has(`${requests.get(row.id)}|${row.reason}`)).map((row) => [row.id, reasonWithoutTyped(row.reason!)]))
}

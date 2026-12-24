import { actorOf, type OfficeContext } from '../../../core/context'
import { readsPeople } from '../../sales/portal-ordering/people'
import { whoseLinesOf } from '../../sales/portal-ordering/whose-lines'

/** By the line's number: for whom it is, as the customer typed it (sales/portal-ordering/whose-lines); nobody can say: not in it. */
async function namesByLine(db: Parameters<typeof whoseLinesOf>[0], partyId: string, lines: readonly { readonly id: string; readonly seq: number }[]): Promise<Map<number, string>> {
  const facts = await db.salesOrderLine.findMany({ where: { id: { in: lines.map((line) => line.id) } }, select: { id: true, seq: true, orderId: true, quantity: true } })
  const whose = await whoseLinesOf(db, partyId, facts)
  return new Map(facts.flatMap((line) => { const names = whose.get(line.id)?.names ?? []; return names.length > 0 ? [[line.seq, names.join(', ')] as const] : [] }))
}

/** The same, for a person: empty where they may not read the people of this customer. */
export const namesFor = async (db: Parameters<typeof whoseLinesOf>[0], context: OfficeContext, order: { readonly companyId: string; readonly partyId: string }, lines: readonly { readonly id: string; readonly seq: number }[]): Promise<Map<number, string>> =>
  lines.length > 0 && readsPeople(actorOf(context), { companyId: order.companyId, partyId: order.partyId }) ? namesByLine(db, order.partyId, lines) : new Map()

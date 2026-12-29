import { customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers'
import type { Reader } from './store'

/**
 * A repair as its customer names it: "#3", the third repair made for them at that company, by the time it was made. A cancelled one keeps its
 * place, and nothing of a repair is ever deleted, so a number never moves. Counted when it is read: the row keeps the office's number alone, and
 * that one says how many repairs we have for everybody. Whoever reads sees all repairs of the customer: the customer their own, the office the house's.
 */
interface Counted {
  readonly id: string
  readonly companyId: string
  readonly partyId: string
}

const placeOf = (repair: Omit<Counted, 'id'>): string => `${repair.companyId}:${repair.partyId}`

/** The place of each repair of these customers in their own row. */
async function counted(db: Reader, places: readonly Omit<Counted, 'id'>[] | null): Promise<Map<string, number>> {
  const distinct = [...new Map((places ?? []).map((place) => [placeOf(place), { companyId: place.companyId, partyId: place.partyId }])).values()]
  const seqs = new Map<string, number>()
  if (places && distinct.length === 0) return seqs
  const last = new Map<string, number>()
  for (const row of await db.repairOrder.findMany({ where: places ? { OR: distinct } : {}, select: { id: true, companyId: true, partyId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })) {
    const seq = (last.get(placeOf(row)) ?? 0) + 1
    last.set(placeOf(row), seq)
    seqs.set(row.id, seq)
  }
  return seqs
}

/** "#3" for each of these repairs. */
export async function repairRefsOf(db: Reader, repairs: readonly Counted[]): Promise<(id: string) => string> {
  const seqs = await counted(db, repairs)
  return (id) => customerRefOrDash('REPAIR', seqs.get(id))
}

export const repairRefOf = async (db: Reader, repair: Counted): Promise<string> => (await repairRefsOf(db, [repair]))(repair.id)

/** The same as a number, for a sentence ("your repair 3"). */
export const repairSeqOf = async (db: Reader, repair: Counted): Promise<number | null> => (await counted(db, [repair])).get(repair.id) ?? null

/** The repairs that stand at this place in their customer's row, among these customers' (none given: every customer the reader sees). */
export async function repairsNumbered(db: Reader, seq: number, places?: readonly Omit<Counted, 'id'>[]): Promise<string[]> {
  return [...(await counted(db, places ?? null))].flatMap(([id, at]) => (at === seq ? [id] : []))
}

/**
 * When a repair is made, for its row: now, and never before the customer's newest one. A press that waited for another one carries the earlier time,
 * and written so it would push the other's number on. Call it after allocateNumber: whoever makes a repair at this company waits there.
 */
export async function repairMadeAt(db: Reader, place: Omit<Counted, 'id'>, now: Date): Promise<Date> {
  const newest = await db.repairOrder.findFirst({ where: { companyId: place.companyId, partyId: place.partyId }, select: { createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  return newest && newest.createdAt.getTime() >= now.getTime() ? new Date(newest.createdAt.getTime() + 1) : now
}

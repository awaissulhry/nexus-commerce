import type { Prisma } from '@nexus/factory-db'
import { LIVE_REQUEST_STATUSES } from '@nexus/factory-domain/purchasing/ask-to-buy/ask-to-buy'
import { namesOf } from '../ask-to-buy/store'
import type { Reader } from '../store'

/**
 * What the buyer of a site has on the list already, by material and colour, for the pages where a person sees that something is missing:
 * nobody asks a second time for what the app or a colleague asked for. No permission is checked here (the caller asks for a site its reader
 * reaches), and no price, supplier or customer is in the answer.
 */

/** Something to buy: a suggestion above 0, or a firm planned order. */
export const TO_BUY: Prisma.MaterialRequirementWhereInput = { action: 'BUY', OR: [{ suggestedQuantity: { gt: 0 } }, { firmQuantity: { not: null } }] }

export interface OnBuyersList {
  /** The app counted it for the orders. */
  readonly counted: boolean
  /** Who asked for it, the first one first. */
  readonly askedBy: string[]
}

const keyOf = (row: { readonly itemId: string | null; readonly itemColourId: string | null }): string => `${row.itemId}|${row.itemColourId ?? ''}`

/** By `item|colour`; a material that is not on the list has no entry. */
export async function onBuyersList(db: Reader, siteId: string, itemIds: readonly string[]): Promise<Map<string, OnBuyersList>> {
  const out = new Map<string, OnBuyersList>()
  if (itemIds.length === 0) return out
  const here = { siteId, itemId: { in: [...new Set(itemIds)] } }
  const run = await db.planningRun.findFirst({ where: { siteId, status: 'DONE' }, select: { id: true } })
  const counted = run ? await db.materialRequirement.findMany({ where: { AND: [here, TO_BUY, { runId: run.id, decision: 'OPEN' }] }, select: { itemId: true, itemColourId: true } }) : []
  for (const row of counted) out.set(keyOf(row), { counted: true, askedBy: [] })
  const asked = await db.purchaseRequest.findMany({ where: { ...here, status: { in: [...LIVE_REQUEST_STATUSES] } }, select: { itemId: true, itemColourId: true, requestedById: true }, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }] })
  if (asked.length === 0) return out
  const people = await namesOf(db, asked.map((row) => row.requestedById))
  for (const row of asked) {
    const known = out.get(keyOf(row)) ?? { counted: false, askedBy: [] }
    const name = people.get(row.requestedById)
    out.set(keyOf(row), { ...known, askedBy: name === undefined || known.askedBy.includes(name) ? known.askedBy : [...known.askedBy, name] })
  }
  return out
}

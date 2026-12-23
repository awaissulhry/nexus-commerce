import type { FactoryClient, Prisma } from '@nexus/factory-db'

/**
 * "New from orders": the drafts that a customer's order or the portal made and nobody filled yet. Made for a customer, never in use, no
 * material and no step of its own. THE one rule of the window's list of designs (./offer.ts), of the product list's filter and its number
 * (../styles/styles.ts) and of the line in the product's page, so they never disagree. A read of what a fill takes too (factory-domain
 * new-product fillRefusal).
 */
export const WAITING_DESIGN = {
  status: 'DRAFT',
  brandPartyId: { not: null },
  revisions: { every: { status: 'DRAFT', bomLines: { none: {} }, routing: { none: {} } } },
} as const satisfies Prisma.StyleWhereInput

/** Whether one product waits to be filled. */
export const waitsToBeFilled = async (db: Pick<FactoryClient, 'style'>, styleId: string): Promise<boolean> => (await db.style.count({ where: { AND: [{ id: styleId }, WAITING_DESIGN] } })) > 0

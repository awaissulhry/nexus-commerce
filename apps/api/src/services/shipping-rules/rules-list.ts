import prisma from '../../db.js'

/**
 * GET /api/fulfillment/shipping-rules — the rules in the order they are checked, and every tag of the business by name: a rule keeps the id
 * of a tag, so the page needs the names, and the list to pick from.
 */
export async function shippingRulesList() {
  const [items, tags] = await Promise.all([
    prisma.shippingRule.findMany({ orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] }),
    prisma.tag.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ])
  return { items, tags }
}

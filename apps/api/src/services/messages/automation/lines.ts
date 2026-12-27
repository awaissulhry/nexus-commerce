/**
 * Messages › Automatic — the product lines a message can be about (a parent with its sizes, or a product that stands alone),
 * their type and family by name, and how many wrong-size returns there were. READ ONLY.
 */
import type { Prisma } from '@prisma/client'
import type { RuleKind, RuleScope } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { returnFitDirection } from '../../reviews/review-fit.js'

export interface Line { id: string; sku: string; name: string; type: string | null; familyId: string | null; family: string | null; sizes: boolean }
/** "PROTECTIVE_GEAR" → "Protective gear". */
export const typeName = (type: string): string => { const words = type.replace(/[_-]+/g, ' ').trim().toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1) }

const LINE_LIMIT = 2_000
export async function readLines(): Promise<Line[]> {
  const rows = await prisma.product.findMany({
    where: { parentId: null, deletedAt: null }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: LINE_LIMIT,
    select: { id: true, sku: true, name: true, productType: true, familyId: true, family: { select: { label: true } }, children: { where: { deletedAt: null }, take: 1, select: { productType: true, familyId: true } } },
  })
  return rows.map((row) => ({ id: row.id, sku: row.sku, name: row.name, type: row.productType ?? row.children[0]?.productType ?? null, familyId: row.familyId ?? row.children[0]?.familyId ?? null, family: row.family?.label ?? null, sizes: row.children.length > 0 }))
}
/** A size question needs sizes; the other messages are about every product. */
export const linesOfKind = (lines: readonly Line[], kind: RuleKind): Line[] => (kind === 'SIZE_CHECK' ? lines.filter((line) => line.sizes) : [...lines])
export const lineInScope = (scope: RuleScope, line: Pick<Line, 'id' | 'type' | 'familyId'>): boolean =>
  !scope.never.includes(line.id) && (scope.all || (!!line.type && scope.types.includes(line.type)) || (!!line.familyId && scope.familyIds.includes(line.familyId)) || scope.lineIds.includes(line.id))

/** Types and families with their number of lines, the biggest first. */
export function choicesOf(lines: readonly Line[]) {
  const count = (key: (line: Line) => string | null, name: (line: Line) => string) => {
    const map = new Map<string, { id: string; name: string; lines: number }>()
    for (const line of lines) { const id = key(line); if (!id) continue; const row = map.get(id) ?? { id, name: name(line), lines: 0 }; row.lines++; map.set(id, row) }
    return [...map.values()].sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name))
  }
  return { types: count((l) => l.type, (l) => typeName(l.type!)), families: count((l) => (l.family ? l.familyId : null), (l) => l.family!) }
}

// ── Wrong-size returns ──────────────────────────────────────────────

/** Fewer orders than this say nothing: the page writes "Not known yet". */
const ENOUGH = 20
const DAY = 86_400_000
/** A buyer needs time to try it on and to send it back. */
const TIME_TO_RETURN = 14 * DAY

function itemsIn(scope: RuleScope): Prisma.OrderItemWhereInput | null {
  if (scope.all) return { productId: { not: null } }
  const product: Prisma.ProductWhereInput[] = [
    ...(scope.types.length ? [{ productType: { in: scope.types } }, { parent: { productType: { in: scope.types } } }] : []), ...(scope.familyIds.length ? [{ familyId: { in: scope.familyIds } }, { parent: { familyId: { in: scope.familyIds } } }] : []),
    ...(scope.lineIds.length ? [{ parentId: { in: scope.lineIds } }, { id: { in: scope.lineIds } }] : []), ...(scope.productIds.length ? [{ id: { in: scope.productIds } }] : []),
  ]
  return product.length ? { product: { OR: product } } : null
}
async function share(where: Prisma.OrderWhereInput): Promise<number | null> {
  const orders = await prisma.order.count({ where })
  if (orders < ENOUGH) return null
  const returns = await prisma.return.findMany({ where: { order: where, reason: { not: null } }, select: { orderId: true, reason: true, notes: true } })
  return Math.round((new Set(returns.filter((r) => returnFitDirection(r.reason, r.notes)).map((r) => r.orderId)).size / orders) * 100)
}
/**
 * How many orders came back for a wrong size, in percent: the 90 days before the first question, and the orders that were
 * asked. Only parcels we ship ourselves, and only orders old enough to have come back.
 */
export async function wrongSizeReturns(ruleId: string | null, scope: RuleScope, now: Date): Promise<{ before: number | null; after: number | null }> {
  const items = itemsIn(scope)
  if (!items) return { before: null, after: null }
  const first = ruleId ? await prisma.buyerMessage.findFirst({ where: { run: { ruleId }, status: 'SENT' }, orderBy: { sentAt: 'asc' }, select: { sentAt: true } }) : null
  const until = new Date(Math.min(first?.sentAt?.getTime() ?? now.getTime(), now.getTime() - TIME_TO_RETURN))
  const shipped = { deletedAt: null, status: { in: ['SHIPPED' as const, 'DELIVERED' as const] }, items: { some: items } } satisfies Prisma.OrderWhereInput
  const [before, after] = await Promise.all([
    share({ ...shipped, OR: [{ fulfillmentMethod: null }, { fulfillmentMethod: { not: 'FBA' } }], purchaseDate: { gte: new Date(until.getTime() - 90 * DAY), lt: until } }),
    ruleId ? share({ ...shipped, messageRuleRuns: { some: { ruleId, state: 'SENT' } }, purchaseDate: { lt: new Date(now.getTime() - TIME_TO_RETURN) } }) : null,
  ])
  return { before, after }
}

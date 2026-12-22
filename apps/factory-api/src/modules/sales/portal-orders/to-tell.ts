import { hasNoLeather } from '@nexus/factory-domain/sales/other-products/rules'
import type { Reader } from '../orders/store'
import { styleLeatherNamesOf } from '../portal-ordering/choice-leather'

/**
 * What only the customer can still say about a line, and what still changes something: its leather while there is one to choose, its
 * sizes. Home asks these and nothing else.
 *
 *   leather   not told yet, and the product is offered in more than one (a product of one leather, or of none that can be chosen, asks
 *             nothing: there is no answer to give). A line in the customer's own words names no product: its leather is theirs to say,
 *             unless its words name a piece that has none (a T-shirt, a hoodie, labels)
 *   sizes     not told yet
 *   neither   once the factory works on the line: its pieces are cut from what was known then
 *
 * Read in the tenant's scope, for the party's own lines the partner read found, of the products it may name. No name leaves here.
 */
export const TO_TELL = ['leather', 'sizes'] as const
export type ToTell = (typeof TO_TELL)[number]

export interface LineToTell {
  readonly id: string
  /** The product it names; null: the customer's own words. */
  readonly styleId: string | null
  /** The customer's own words of a line without a product, and the kind of garment it picked. */
  readonly words?: string | null
  readonly garmentType?: string | null
  readonly material: string | null
  readonly sizes: string | null
}

/** Which of these products are offered in more than one leather. */
export async function leatherChoicesOf(db: Reader, styleIds: readonly string[]): Promise<ReadonlySet<string>> {
  const names = await styleLeatherNamesOf(db, styleIds)
  return new Set([...names].filter(([, leathers]) => leathers.length > 1).map(([styleId]) => styleId))
}

/** The lines of these confirmed orders the factory works on, or worked on: on a work order that is no draft. */
export async function linesInWork(db: Reader, orderLineIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (orderLineIds.length === 0) return new Set()
  const rows = await db.workOrderSize.findMany({
    where: { salesOrderLineId: { in: [...orderLineIds] }, workOrder: { is: { kind: { not: 'REPAIR' }, status: { notIn: ['DRAFT', 'CANCELLED'] } } } },
    select: { salesOrderLineId: true },
    distinct: ['salesOrderLineId'],
  })
  return new Set(rows.flatMap((row) => (row.salesOrderLineId ? [row.salesOrderLineId] : [])))
}

export function toTellOf(line: LineToTell, facts: { readonly choices: ReadonlySet<string>; readonly inWork: ReadonlySet<string> }): ToTell[] {
  if (facts.inWork.has(line.id)) return []
  const leather = line.material === null && (line.styleId === null ? !hasNoLeather(line.words ?? null, line.garmentType) : facts.choices.has(line.styleId))
  return [...(leather ? (['leather'] as const) : []), ...(line.sizes === null ? (['sizes'] as const) : [])]
}

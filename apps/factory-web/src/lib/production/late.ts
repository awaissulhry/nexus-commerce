import { LATE_WHYS, type Late } from '@nexus/factory-domain/production/late'
import { z } from 'zod'

/**
 * "Late" as every answer says it (factory-domain production/late, the one rule): the promised day is over (DAY_OVER) or the floor says it
 * will be (FLOOR_SAYS), and the days. The words name which of the two it is: "4 days over", "The floor says 2 days".
 */
export const lateSchema = z.object({ why: z.enum(LATE_WHYS), days: z.number() })

/** The word's key inside a page's own catalogue (`<at>.dayOver`, `<at>.floorSays`, both counted). */
export const lateKeyOf = (at: string, late: Late): string => `${at}.${late.why === 'DAY_OVER' ? 'dayOver' : 'floorSays'}`

/** An order's "late" as its read says it (null: not late, or it has left); an answer that does not say which of the two it is: its day is over. */
export const lateOfOrder = (order: { readonly late?: Late | null | undefined; readonly daysLate: number | null }): Late | null =>
  order.late !== undefined ? order.late : (order.daysLate ?? 0) > 0 ? { why: 'DAY_OVER', days: order.daysLate! } : null

/** A work order's risk as "late": its days over, or what the floor says; null: it is not late. */
export function lateOfRisk(risk: { readonly state: string; readonly daysLate: number | null; readonly floorSays?: number | null } | null | undefined): Late | null {
  if (!risk || risk.state !== 'LATE') return null
  if (risk.daysLate) return { why: 'DAY_OVER', days: risk.daysLate }
  return risk.floorSays ? { why: 'FLOOR_SAYS', days: risk.floorSays } : null
}

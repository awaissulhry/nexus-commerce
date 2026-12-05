import { z } from 'zod'
import { id, input, instant, output } from '../../core/contracts'
import { money } from '../../money/marked'
import { HISTORY_SOURCES } from '../../product/history/rules'
import { COST_LOG_CODES } from './rules'

/**
 * owr-s5-f5 (PRODUCTS row 11; prototype cost.js:84 + :88): GET /costing/styles/:styleId/cost-log — the last changes of a price or a rate
 * (./rules). `lines` is a money.cost field: the grain filter drops it for everyone without the cost grain, and the route reads none of
 * it for such a reader (`{}`).
 */

export const costLogParams = input({ styleId: id() })

export const costLogLineView = output({
  code: z.enum(COST_LOG_CODES),
  /** Data: a material's, an other cost's or a department's name; null: none. */
  subject: z.string().nullable(),
  /** Decimal strings: an amount in `currency`, or a percent (EFFICIENCY, OVERHEAD: `currency` null). */
  from: z.string().nullable(),
  to: z.string().nullable(),
  currency: z.string().nullable(),
  at: instant(),
  /** ONE allow-list: OFFICE (by name), FLOOR, CUSTOMER, SYSTEM. */
  source: z.enum(HISTORY_SOURCES),
  by: z.string().nullable(),
})

export const costLogView = output({
  /** The newest five, newest first; absent without the cost grain. */
  lines: money.cost(z.array(costLogLineView)),
})
export type CostLogView = z.output<typeof costLogView>
export type CostLogLineView = z.output<typeof costLogLineView>

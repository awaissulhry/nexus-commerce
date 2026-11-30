import { z } from 'zod'
import { id, input, instant, output } from '../../core/contracts'
import { money } from '../../money/marked'
import { COST_CODES, HISTORY_CODES, HISTORY_SOURCES } from './rules'

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prototype prod.js:114-131): GET /product/styles/:styleId/history — the product's "What
 * changed", newest first (rules.ts). No money in `lines`; the owner's cost lines are a money.cost field (the grain filter drops it
 * for everyone without the cost grain, and the route does not read them for such a reader). `people` names the office people of
 * the style's revisions (who made or released each), so the revision rows say a name where today's office rules allow it.
 */

export const historyParams = input({ styleId: id() })

const who = {
  at: instant(),
  /** ONE allow-list: OFFICE (by name), FLOOR, CUSTOMER (portal or link), SYSTEM. */
  source: z.enum(HISTORY_SOURCES),
  /** The office person's name (source OFFICE); null: not an office person, or the name is not known. */
  by: z.string().nullable(),
}

export const historyLineView = output({
  code: z.enum(HISTORY_CODES),
  /** Data, not words: a revision number, a logo's letter or name, the pins named ("2, 3"), an ask's words. */
  subject: z.string().nullable(),
  /** "from → to" values (data): a name, a CE class, sizes "50 · 52", a status code, MADE_TO_MEASURE / IN_SIZES, an ask's words. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  ...who,
})

export const costHistoryLineView = output({
  code: z.enum(COST_CODES),
  /** A cost sheet's version, an other cost's name. */
  subject: z.string().nullable(),
  /** An other cost's amounts for one piece before and after, decimal strings in `currency`. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  /** The currency of `from` / `to` (the company's); null: none. */
  currency: z.string().nullable(),
  ...who,
})

export const productHistoryView = output({
  lines: z.array(historyLineView),
  /** The owner's own lines (prod.js:116, 123): only with the cost grain. */
  costLines: money.cost(z.array(costHistoryLineView)),
  people: z.array(output({ id: id(), name: z.string() })),
})
export type ProductHistoryView = z.output<typeof productHistoryView>
export type HistoryLineView = z.output<typeof historyLineView>
export type CostHistoryLineView = z.output<typeof costHistoryLineView>

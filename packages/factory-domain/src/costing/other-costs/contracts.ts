import { z } from 'zod'
import { id, input, output } from '../../core/contracts'
import { money, notMoney } from '../../money/marked'
import { OTHER_COST_CATEGORIES, OTHER_COST_NAME_MAX } from './rules'

/**
 * owb-pd-lm7s: the Cost tab's "Other costs" and "Add a cost" (GET / POST / PATCH / DELETE /costing/styles/:styleId/other-costs).
 * Every answer is the style's whole list for the company. The amount carries the cost grain: without it the read and every write
 * are refused (403), so the list never shows a name without its figure.
 */

const amountText = () => z.string().regex(/^\d{1,5}(\.\d{1,6})?$/, 'Expected an amount above 0, at most 99999, with at most 6 decimals.')
const name = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(OTHER_COST_NAME_MAX)
    .regex(/^[^\r\n\t]*$/, 'One line.')

export const otherCostView = output({
  id: id(),
  name: z.string(),
  category: z.enum(OTHER_COST_CATEGORIES),
  /** For one piece, in the company's currency. */
  amount: money.cost(z.string()),
  version: z.number().int(),
})
export type OtherCostView = z.infer<typeof otherCostView>

/** The style's other costs for the company, oldest first (the order they were added in). */
export const otherCostsView = output({ otherCosts: notMoney(z.array(otherCostView)) })
export type OtherCostsView = z.infer<typeof otherCostsView>

export const otherCostsParams = input({ styleId: id() })
/** `costId` is the row's id, not an amount (check-money-grains: a name that only looks like money). */
export const otherCostParams = input({ styleId: id(), costId: notMoney(id()) })
/** A tenant-wide style: the company whose costs these are (else the company the page works in). */
export const otherCostsQuery = input({ companyId: id().optional() })
export type OtherCostsQuery = z.output<typeof otherCostsQuery>

export const createOtherCostBody = input({
  companyId: id().optional(),
  name: name(),
  category: z.enum(OTHER_COST_CATEGORIES),
  amount: money.cost(amountText()),
})
export type CreateOtherCostBody = z.output<typeof createOtherCostBody>

export const updateOtherCostBody = input({
  version: z.number().int().min(1),
  name: name().optional(),
  category: z.enum(OTHER_COST_CATEGORIES).optional(),
  amount: money.cost(amountText().optional()),
})
export type UpdateOtherCostBody = z.output<typeof updateOtherCostBody>

export const removeOtherCostQuery = input({ version: z.coerce.number().int().min(1) })
export type RemoveOtherCostQuery = z.output<typeof removeOtherCostQuery>

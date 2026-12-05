import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import type { Actor } from '@nexus/factory-domain/core/permissions'

/**
 * owr-b-81 (the lead's wall check, 12-05: the cost twin of read.ts's PRICE_HELD_RECORDS / priceHeld, B-CP-025). ONE rule for "may this
 * reader see that a cost or a rate changed": the audit read (read.ts — GET /audit, a record's history, the search, its export, one entry,
 * an entry's siblings, the views' counts) and S5's cost log (GET /costing/styles/:styleId/cost-log) both use it, so the two never differ.
 *
 * A cost row names a cost or a rate even where the amounts are masked — the action, an other cost's name, who and when: a person without
 * the cost grain reads none of them. Sales, Production manager, Read-only and Administrator hold audit.read without it.
 * Three lists, each a row the person does not read: a record whose whole history is a cost, an action of the costing area (every one of
 * its commands is named `costing.…`, whatever record it writes: a style's kept cost, a work order's posted costs, a shipment's landed
 * cost), and a cost action of another area on a record whose other history stays readable.
 */
export function seesCostChanges(actor: Actor): boolean {
  return heldGrains(actor).has('cost')
}

/** The audit record types whose whole history is a cost, whichever command wrote the row. */
export const COST_HELD_RECORDS: readonly string[] = Object.freeze([
  'StyleOtherCost',
  'LabourRate',
  'CostingSettings',
  'CostSheet',
  'StandardCost',
  'OverheadRule',
  'CostPerMinuteCalc',
  'LandedCostAllocation',
  'MaterialCostUplift',
  'LeatherCostBasis',
  'WorkOrderCostEntry',
  'StyleCost',
  'OrderCostLine',
  'ActualCostSettings',
  'CostOfSalesEntry',
  'PurchasePriceVariance',
])

/** The costing area's actions: every command of modules/costing is named `costing.…` (and no other command is). */
export const COST_HELD_ACTION_PREFIXES: readonly string[] = Object.freeze(['costing.'])

/**
 * Cost actions of other areas, on a record whose other history is NOT a cost: a material (Item) keeps its name, code, units and suppliers
 * readable, only THAT its standard cost was set is held; a nonconformity keeps its history, its cost lines (the cost grain) are held.
 */
export const COST_HELD_ACTIONS: readonly string[] = Object.freeze([
  'product.materials.setStandardCost',
  'quality.addNcrCostLine',
  'quality.editNcrCostLine',
  'quality.removeNcrCostLine',
  'quality.computeNcrCost',
])

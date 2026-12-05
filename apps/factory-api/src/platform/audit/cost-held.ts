import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import type { Actor } from '@nexus/factory-domain/core/permissions'

/**
 * owr-s5-f5 (PRODUCTS row 11; design prototype cost.js:11 "NO LOOPHOLE: a cost never goes into a history that other people read") —
 * the ONE rule for who may read that a cost or a rate changed, beside the price wall's PRICE_HELD_RECORDS (./read.ts). BASE's b-81 adds
 * the audit read's use of it to this file (the names and shapes stay): owr-s5-f5's cost log (modules/costing/cost-log) reads cost and
 * rate changes only for a reader it lets through.
 */

/** May this reader see that a cost or a rate changed (and its amounts): the cost grain (`money.cost`). */
export function seesCostChanges(actor: Actor): boolean {
  return heldGrains(actor).has('cost')
}

/**
 * The audit record types of cost and rate records: their whole history is a cost (an other cost of a product, a rate of a department,
 * the costing settings, a cost sheet version). Not `Item`: a material's history is every change of it (name, code, units, suppliers);
 * only its standard cost is a cost, and those values are marked (`markMoney('cost')`) in its audit rows.
 */
export const COST_HELD_RECORDS: readonly string[] = Object.freeze(['StyleOtherCost', 'LabourRate', 'CostingSettings', 'CostSheet'])

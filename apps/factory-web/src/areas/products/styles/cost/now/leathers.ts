import { earnedOf, flagOf, floorPriceOf, marginPctOf } from '@nexus/factory-domain/costing/keep/rules'
import type { LeatherCost, LeatherCosts, PriceAgainstCost } from './api'
import type { Kept, Rough } from './model'

/**
 * owr-s4-6 (C9; prototype cost.js:46-49, walk 100 / 102) — the Cost tab "in <leather>", pure: with more than one leather the answer line
 * carries the chips "The material of the cost sheet"; the cost now, the standard and Price against cost follow the chip. The main
 * leather is the cost sheet's own (the server's figures as read); another leather reads its own cost now and standard (owr-s4-5a
 * leather-costs: the kept total + its own cost today, worked out, or the rough standard), and its agreed prices (the rows that name it)
 * against that cost — with the server's own rules (costing/keep/rules: margin a share of the price, the flag against the target, the
 * floor price), never a second rule. Keep keeps ONE total, the main leather's (S4 lead answer 2): it does not follow the chip.
 */

/** The chips: only with more than one leather; the one pressed (the person's, else the main one). Null: one leather or none. */
export function leatherChipsOf(costs: LeatherCosts | null, picked: string | null): { readonly chips: readonly { readonly valueId: string; readonly name: string }[]; readonly picked: LeatherCost } | null {
  const rows = costs?.leathers ?? []
  if (rows.length < 2) return null
  const chosen = rows.find((row) => row.valueId === picked) ?? rows.find((row) => row.main) ?? rows[0]!
  return { chips: rows.map((row) => ({ valueId: row.valueId, name: row.name })), picked: chosen }
}

/** The standard the orders count with in a leather, as the answer line says it: kept (with the kept version), or rough, or none. */
export function leatherStandardOf(row: LeatherCost, costs: LeatherCosts, kind: string): { readonly kept: Kept | null; readonly rough: Rough | null } {
  if (row.standard === null) return { kept: null, rough: null }
  if (row.from === 'ROUGH') return { kept: null, rough: { amount: row.standard, kind } }
  return costs.kept ? { kept: { amount: row.standard, version: costs.kept.version, keptAt: costs.kept.keptAt }, rough: null } : { kept: null, rough: null }
}

/** Price against cost in another leather: the agreed prices that name it, against its cost (its standard, else its cost now). */
export function priceInLeatherOf(pac: PriceAgainstCost, row: LeatherCost): PriceAgainstCost {
  const basis = row.standard ?? row.costNow
  return {
    ...pac,
    costNow: row.costNow,
    rows: pac.rows
      .filter((price) => price.material === row.name)
      .map((price) => {
        // A price in another currency has no cost on the server (EUR only): it stays without one here too.
        const cost = price.cost === null ? null : basis
        const marginPct = marginPctOf(price.price, cost)
        return { ...price, cost, earned: earnedOf(price.price, cost), marginPct, flag: flagOf(marginPct, pac.targetPct) }
      }),
    lowestPriceForTarget: floorPriceOf(basis, pac.targetPct),
  }
}

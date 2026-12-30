import { saidAlways, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import { optionCosts, type OptionCost } from '@nexus/factory-domain/costing/option-cost/rules'
import { COMPONENT_REFUSAL_WORDS } from '@nexus/factory-domain/costing/sheet-components/rules'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { LeatherCostsQuery, LeatherCostsView } from '@nexus/factory-domain/product/leathers/contracts'
import { leatherCostOf } from '@nexus/factory-domain/product/leathers/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { contextOf, findRevision } from '../../product/bom/store'
import { leathersOf } from '../../product/leathers/leathers'
import { loadGarment, readValueCosts } from '../option-cost/store'
import { costNowOf, standardOf } from '../price-against-cost/store'
import { companyFor, readStyleFor } from '../store'
import { companyDay } from '../../../core/zones'

/**
 * owr-s4-5a (S4 step 1.3 = C9; brief owr-s4-server-B.md § 1 1.3 + § 6; S4 lead answer 2; design cost.js:45-49 "the cost in
 * <leather>", :116-118 Keep) — GET /costing/styles/:styleId/leather-costs?revisionId=&companyId=: for each leather the customer can
 * pick (product/leathers leathersOf: the ACTIVE values of the product's leather group, the main one first):
 *
 *   costNow    one piece now in the base size: the product's cost now (price-against-cost/store costNowOf — the cost sheet's own
 *              garment, with the main line's leather; the SAME number Keep keeps and price against cost reads) + that leather's own
 *              cost (costing/option-cost optionCosts: the garment with its value chosen − without; for the main leather nothing)
 *   standard   the kept standard (keptOf: the frozen standard in force of the product's base-size SKUs, EUR) for the main leather;
 *              another leather's = the kept total + its own cost today, worked out here (`workedOut`) — Keep keeps ONE total, as
 *              today (no new storage). owr-s4-5 step 2: none kept → the rough standard of the product's kind (store standardOf;
 *              `from` ROUGH; another leather's = the rough standard + its own cost, worked out); none either: null.
 *
 * Who: costing.view over the style's company and brand (another customer's product is not found), and the cost grain (403 in
 * words otherwise). Decimal sums, never a float. A product of every company is costed for the company asked for, else the one
 * the page works in.
 */

export const NO_COST_GRAIN_WORDS = saidAlways('The cost of each leather is a cost: it needs the cost right.', 'Il costo di ogni pelle è un costo: ti serve il permesso di vedere i costi.')

const WORDS = Object.freeze({
  it: "Il costo di adesso di ogni pelle: il costo di adesso del prodotto nella sua taglia base, con quella pelle nella riga principale al posto del materiale principale. Lo standard: il costo tenuto (quello della pelle principale), se nessuno è tenuto il costo standard indicativo del suo tipo; per un'altra pelle è calcolato: lo standard più la differenza di costo di quella pelle oggi.",
  en: "Each leather's cost now: the product's cost now in its base size, with that leather in the main line in place of the main material. The standard: the kept cost (the main leather's), or while none is kept the rough standard of its kind; for another leather it is worked out: the standard plus that leather's cost difference today.",
})

export async function leatherCosts(caller: CommandCaller, styleId: string, query: LeatherCostsQuery): Promise<LeatherCostsView> {
  const context = contextOf(caller)
  const style = await readStyleFor(caller, styleId)
  if (!holds(actorOf(context), 'money.cost')) throw new ForbiddenError(NO_COST_GRAIN_WORDS)
  // A product of every company is costed for the company asked for, else the one the page works in.
  const asked = query.companyId ?? (style.companyId === null && context.audience === 'office' ? context.companyId : undefined)
  const company = await companyFor(caller, style, asked ?? undefined, 'querystring/companyId')
  if (company.id === null) throw new ValidationError(COMPONENT_REFUSAL_WORDS.NO_COMPANY, [{ path: 'querystring/companyId', message: COMPONENT_REFUSAL_WORDS.NO_COMPANY }])
  const costing = { id: company.id, currency: company.currency }
  return caller.withClient(async (db) => {
    const on = await companyDay(db, costing.id, serverClock.now())
    const revision = await findRevision(db, styleId, query.revisionId)
    const { leathers } = await leathersOf(db, styleId, revision.id)
    const now = await costNowOf(db, style, revision, costing, on)
    const standard = await standardOf(db, styleId, costing, on, now.baseSize)
    const kept = standard.kept
    const valueIds = leathers.map((leather) => leather.valueId)
    // Each leather's own cost: the garment with its value chosen − without (the same components, rates and leather bases).
    const own: { readonly values: readonly OptionCost[] } = valueIds.length === 0 ? { values: [] } : optionCosts((await loadGarment(db, style, revision, costing, on, { colourwayId: now.colourwayId }, valueIds)).garment, await readValueCosts(db, valueIds))
    const nowMissing = now.total === null ? [...new Set(now.missing.map((entry) => entry.message))] : []
    return {
      styleId,
      revision: { id: revision.id, revision: revision.revision, status: revision.status },
      companyId: costing.id,
      currency: costing.currency,
      baseSize: now.baseSize,
      on,
      kept: kept ? { version: kept.version, keptAt: kept.keptAt } : null,
      leathers: leathers.map((leather) => {
        const cost = own.values.find((entry) => entry.valueId === leather.valueId)
        const atBase = now.baseSize === null ? null : (cost?.bySize.find((entry) => entry.size === now.baseSize)?.total ?? null)
        const figures = leatherCostOf({ main: leather.main, costNow: now.total, own: leather.main ? '0' : atBase, kept: standard.amount, from: standard.from })
        const missing = [...nowMissing, ...(leather.main || atBase !== null ? [] : (cost?.missing ?? []))]
        return {
          valueId: leather.valueId,
          itemId: leather.itemId,
          name: leather.name,
          main: leather.main,
          costNow: asMoney('cost', figures.costNow),
          standard: asMoney('cost', figures.standard),
          from: figures.from,
          workedOut: figures.workedOut,
          missing: [...new Set(missing)],
        }
      }),
      words: { ...WORDS },
    }
  })
}

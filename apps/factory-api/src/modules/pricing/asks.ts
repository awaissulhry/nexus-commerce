import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, grantsFor, holds, NO_ROWS, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { PriceAsksQuery, PriceAsksView } from '@nexus/factory-domain/pricing/contracts'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { listPriceText } from '@nexus/factory-domain/sales/pricelists/pricelists'
import type { CommandCaller, CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { contextOf } from '../parties/store'
import { NOT_A_PRICE_HOLDER } from '../sales/brand-prices/store'
import type { BusinessDate } from '@nexus/factory-domain/core/time' // owr-s4-f3
import { yearOfDay } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price' // owr-s4-f3: the agreed prices' year rule

/**
 * A customer's price asks (owr-s4-1 step 1.4; reader 6 of the S4 server brief; design rec.js "Incoming & price asks" › Price asks,
 * "Before an order: … n prices asked"): the asks the customer made in its portal's Agreed prices (AgreedPriceAsk, OPEN) that wait
 * for the factory.
 *
 *   GET /pricing/agreed/asks?partyId=   office; pricelists.view over the customer (out of reach or unknown: "Customer not found.",
 *                                       the brand wall: never another customer's asks) and the price grain (403 "Shown to people
 *                                       who see prices.": a wish is a price). The open asks of that customer, of every year, oldest
 *                                       first: the product + leather (`ref`), their names, the quantity step in figures and as
 *                                       `from` / `upTo` numbers (owr-s4-2: the web words "101 and more"), the wish, when. Answered (DONE) and withdrawn asks are not listed.
 *   openPriceAskCounts                  the same open asks counted per customer (the customer page's "n prices asked", Before an
 *                                       order: sales/before-order counts.ts), only for a reader who holds pricelists.view and the
 *                                       price grain (`seesPriceAsks`; else the part is left out, never 0) and only of the customers
 *                                       pricelists.view reaches.
 *
 * Only asks that name a product are read: every ask the portal makes names one (owr-s4-2 step 2.2); the table allows one with words
 * only, which no route makes. A read: no command, no audit row, no event.
 */

type Reader = FactoryClient | CommandTx

/** A reader who may see price asks: pricelists.view (any grant; each customer by its scope) and the price grain. */
export const seesPriceAsks = (actor: Actor): boolean => grantsFor(actor, PRICE_LISTS_VIEW).length > 0 && holds(actor, 'money.price')

const OPEN_ASK = { state: 'OPEN', styleId: { not: null } } as const

/**
 * The open price asks of each customer (asked ids; out of reach: 0), for a reader who sees them (else every count is 0). Without ids: of
 * every customer in reach that has one.
 */
export async function openPriceAskCounts(db: Reader, actor: Actor, partyIds?: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>((partyIds ?? []).map((partyId) => [partyId, 0]))
  const ids = partyIds ? [...new Set(partyIds.filter((partyId) => isUuid(partyId)))] : null
  if (ids?.length === 0 || !seesPriceAsks(actor)) return out
  const scope = scopeWhere(actor, PRICE_LISTS_VIEW, { party: 'partyId' })
  if (scope === NO_ROWS) return out
  const rows = await db.agreedPriceAsk.groupBy({ by: ['partyId'], where: { AND: [scope as Prisma.AgreedPriceAskWhereInput, { ...(ids ? { partyId: { in: ids } } : {}), ...OPEN_ASK }] }, _count: { _all: true } })
  for (const row of rows) out.set(row.partyId, row._count._all)
  return out
}

/**
 * owr-s4-f3 (PRODUCTS row 14; design rec.js:245 `offers = money ? plistOf(c).rows…filter((x) => x.state === 'offer').length : 0`): the
 * agreed-price OFFERS of each customer that wait for the customer's yes — its cells in state OFFER of the year that holds on `day` or a
 * later one (an offer for next year waits too); asked ids, out of reach: 0. Only for a reader who sees the asks (pricelists.view and the
 * price grain: seesPriceAsks); for anyone else every count is 0 and the callers leave the part out (never a 0 shown).
 */
export async function openOfferCounts(db: Reader, actor: Actor, partyIds: readonly string[], day: BusinessDate): Promise<Map<string, number>> {
  const out = new Map<string, number>(partyIds.map((partyId) => [partyId, 0]))
  const ids = [...new Set(partyIds.filter((partyId) => isUuid(partyId)))]
  if (ids.length === 0 || !seesPriceAsks(actor)) return out
  const scope = scopeWhere(actor, PRICE_LISTS_VIEW, { company: 'companyId', party: 'partyId' })
  if (scope === NO_ROWS) return out
  const rows = await db.agreedPrice.groupBy({ by: ['partyId'], where: { AND: [scope as Prisma.AgreedPriceWhereInput, { partyId: { in: ids }, state: 'OFFER', year: { gte: yearOfDay(day) } }] }, _count: { _all: true } })
  for (const row of rows) out.set(row.partyId, row._count._all)
  return out
}

/** A quantity step in figures: "1 – 50", the last open "101+". */
export function stepWords(fromQty: number, nextFromQty: number | null): string {
  return nextFromQty === null ? `${fromQty}+` : `${fromQty} – ${nextFromQty - 1}`
}

function officeOf(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** GET /pricing/agreed/asks (see the file's head). */
export async function readPriceAsks(caller: CommandCaller, query: PriceAsksQuery): Promise<PriceAsksView> {
  const actor = actorOf(officeOf(caller))
  const party = isUuid(query.partyId) ? await caller.withClient((client) => client.party.findUnique({ where: { id: query.partyId }, select: { id: true, companyId: true } })) : null
  // A customer out of reach is as unknown as a wrong id (the brand wall): the same words.
  if (!party || !can(actor, PRICE_LISTS_VIEW, { companyId: party.companyId, partyId: party.id })) throw new NotFoundError('Customer not found.')
  if (!holds(actor, 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  return caller.withClient(async (client) => {
    const rows = await client.agreedPriceAsk.findMany({
      where: { partyId: party.id, ...OPEN_ASK },
      select: { id: true, year: true, styleId: true, materialValueId: true, stepId: true, wish: true, askedAt: true, style: { select: { code: true, name: true } }, materialValue: { select: { name: true } }, step: { select: { fromQty: true } } },
      orderBy: [{ askedAt: 'asc' }, { id: 'asc' }],
    })
    const years = [...new Set(rows.map((row) => row.year))]
    const steps = years.length === 0 ? [] : await client.agreedPriceStep.findMany({ where: { partyId: party.id, year: { in: years } }, select: { year: true, fromQty: true } })
    const nextFrom = (year: number, fromQty: number): number | null =>
      steps
        .filter((step) => step.year === year && step.fromQty > fromQty)
        .map((step) => step.fromQty)
        .sort((a, b) => a - b)[0] ?? null
    return {
      asks: rows.map((row) => {
        // owr-s4-2: the step's first and last quantity beside its figures (the web words "101 and more"); no step: both null.
        const next = row.step ? nextFrom(row.year, row.step.fromQty) : null
        return {
          id: row.id,
          ref: { styleId: row.styleId!, materialValueId: row.materialValueId },
          product: row.style?.name?.trim() || row.style?.code || '',
          material: row.materialValue?.name ?? null,
          step: row.step ? stepWords(row.step.fromQty, next) : '',
          from: row.step ? row.step.fromQty : null,
          upTo: row.step && next !== null ? next - 1 : null,
          wish: asMoney('price', row.wish === null ? null : listPriceText(row.wish.toString())),
          at: toUtcIso(row.askedAt),
        }
      }),
    }
  })
}

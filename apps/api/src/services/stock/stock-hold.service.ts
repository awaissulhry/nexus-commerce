/**
 * MCP full control 08 S6 — holds placed and released by a person (the stock page and Claude's reserve-stock). Moved
 * out of routes/stock.routes.ts (`POST /stock/reserve`, `/stock/release/:id`; stock-change.vitest.test.ts holds the
 * routes' answers):
 *   placeHold      refuses a product that sells from shared stock (a hold on own stock would hold nothing buyers see),
 *                  reserves through reserveStock, which re-advertises the product after the commit (AS.5; K3).
 *   releaseHold    releases through releaseReservationFromStockPage, whose release re-advertises the freed units.
 * A hold changes `available` but runs no movement; the re-push lives in stock-level.service (`recascadeHeldProducts`),
 * the one place every hold change goes through.
 */
import prisma from '../../db.js'
import { releaseReservationFromStockPage, reserveStock, type ReserveStockArgs } from '../stock-level.service.js'

/** A product that sells from shared stock: a hold on this business's own stock would hold nothing buyers see. */
export class PooledHoldRefusal extends Error {
  readonly code = 'pooled_product' as const
  constructor() {
    super('This product sells from shared stock. Its listings follow that stock, so a hold on your own stock would not hold anything buyers see. Holds for orders are made in the shared stock automatically.')
    this.name = 'PooledHoldRefusal'
  }
}

export async function placeHold(input: ReserveStockArgs & { actor: string }) {
  const { pooledNow } = await import('../stock-pool/pool-guard.js')
  if ((await pooledNow(prisma, [input.productId])).has(input.productId)) throw new PooledHoldRefusal()
  return await reserveStock(input)
}

export async function releaseHold(reservationId: string, opts: { actor: string }) {
  return await releaseReservationFromStockPage(reservationId, { actor: opts.actor })
}

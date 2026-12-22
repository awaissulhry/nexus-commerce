import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import type { PricesAct, PriceTab } from '../../../../lib/prices-sheet/model'
import { notEqualSchema, priceLineAnswerSchema, pricesReadSchema, type PriceLine, type PriceOrder, type PricesRead } from '../../../../lib/prices-sheet/schema'
import { changeLine, holdDiscards } from '../../neworder/api'
import { saveBrandPrices } from '../../orders/price-check'

/**
 * owr-s4-4 step 4.2 — Orders › Prices' calls (server A, build/briefs/owr-s4-server-A.md § "Shape", portal routes; the session's own party):
 *   GET  /portal/pricing/prices?tab=&q=&f=       portal.salesOrders.view + the partner price grain (else 403 "Prices are not part of your access.");
 *                                                N33 F1: `f` the filter bar (asked before the newest 500 are taken; `cut` says there are more)
 *   POST /portal/pricing/prices/take-factory     one or many lines → { taken }: the server writes each with today's writer
 *   PUT  /portal/pricing/prices/own              the own price of a SENT request line (D6, BASE wave 2)
 *   GET  /portal/pricing/prices/not-equal        the ONE red count of the party's lines ({ notEqual }), for the menu's Prices row
 * Typing the own price on a DRAFT line and on an ORDER line goes through today's writers, imported, never copied (server A 2.3 / 2.4):
 * the draft's line (`changeLine`, `brandUnitPrice`) and the order's brand prices (`saveBrandPrices`).
 * owr-s4-23: the draft row's bin deletes through today's delete of drafts with its way back, imported, never copied (neworder
 * `holdDiscards` / `bringBack`, the calls of the Orders page), at the draft's own version (`order.version`).
 */

export const readPortalPrices = (api: ApiClient, query: { readonly tab: PriceTab; readonly q: string; /** N33 F1: the filter bar's term. */ readonly f?: string }, signal?: AbortSignal): Promise<PricesRead> =>
  api.get('/portal/pricing/prices', { query: { tab: query.tab, q: query.q.trim() || undefined, f: query.f || undefined }, schema: pricesReadSchema, signal })

/** The ONE red count (owr-s4-2 `notEqualCount`): the party's lines whose own price is not the factory's. */
export const readPortalNotEqual = (api: ApiClient, signal?: AbortSignal): Promise<number> =>
  api.get('/portal/pricing/prices/not-equal', { schema: notEqualSchema, signal }).then((answer) => answer.notEqual)

/** Each line at its own price's version (`own.version`: null when the customer gave none yet). */
export const takeFactory = (api: ApiClient, lines: ReadonlyArray<{ order: PriceOrder; line: PriceLine }>) =>
  api.post('/portal/pricing/prices/take-factory', {
    body: { lines: lines.map(({ order, line }) => ({ kind: order.kind, orderId: order.id, lineId: line.lineId, version: line.own.version })) },
    schema: z.object({ taken: z.number() }),
    idempotencyKey: newIdempotencyKey(),
  })

export const setSentOwnPrice = (api: ApiClient, body: { requestId: string; lineId: string; price: string | null; version: number }) =>
  api.request('PUT', '/portal/pricing/prices/own', { body, schema: priceLineAnswerSchema, idempotencyKey: newIdempotencyKey() })

/**
 * The customer's own price on one line, by the line's kind (owr-s4-2's final Shape): DRAFT = a draft command at the DRAFT's own version
 * (`order.version`, today's draft writer); SENT = D6 at the request line's version (`own.version`); ORDER = today's brand prices, the
 * row's version when the customer gave one before (`own.version`), none for a first price.
 */
async function writeOwnPrice(api: ApiClient, order: PriceOrder, line: PriceLine, price: string | null): Promise<void> {
  if (order.kind === 'DRAFT') {
    await changeLine(api, order.id, line.lineId, { version: order.version, brandUnitPrice: price })
    return
  }
  if (order.kind === 'SENT') {
    await setSentOwnPrice(api, { requestId: order.id, lineId: line.lineId, price, version: line.own.version ?? 0 })
    return
  }
  if (price === null) throw new OwnPriceClearOnOrder()
  await saveBrandPrices(api, order.id, { currency: 'EUR', rows: [{ lineId: line.lineId, unitPrice: price, ...(line.own.version === null ? {} : { version: line.own.version }) }], remove: [] })
}

/** An order's own price is changed, never emptied from the sheet (the order's price check takes one away): the typed text stays. */
export class OwnPriceClearOnOrder extends Error {
  constructor() {
    super('agreed prices: an order line\'s own price is changed, not emptied, from the Prices sheet')
  }
}

/** One act of the Prices sheet through its portal route: how many lines it changed. */
export async function runPortalPricesAct(api: ApiClient, act: PricesAct): Promise<number> {
  switch (act.kind) {
    case 'own':
      await writeOwnPrice(api, act.order, act.line, act.price)
      return 1
    case 'take':
      return (await takeFactory(api, act.lines)).taken
    case 'deleteDraft':
      // owr-s4-23: a DRAFT only (the bin stands on no other row); a sent request or an order is never deleted from here (no call)
      if (act.order.kind !== 'DRAFT') throw new Error(`prices: only a draft is deleted, not a ${act.order.kind} row`)
      // It can be brought back for some seconds: the page offers the Undo.
      if (!(await holdDiscards(api, [{ id: act.order.id, version: act.order.version }])).results.every((result) => result.ok)) throw new ApiError('conflict', 409, 'conflict', 'The draft changed.')
      return 1
    case 'ours':
    case 'back':
      // The factory's own acts: the customer never types the factory's price nor puts the agreed price back.
      throw new Error(`prices: "${act.kind}" is not a portal act`)
  }
}

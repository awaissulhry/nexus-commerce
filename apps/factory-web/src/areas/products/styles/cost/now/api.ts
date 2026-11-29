import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'

/**
 * owb-pd5b step 5.3 (S4; brief owb-pd-server.md § Shape "pd3") — the Cost tab's own calls, with this web's own zod (checked against pd3
 * as landed by owb-pd8b: every field the page draws is read, a new one never breaks it): price against cost (every CUSTOMER price list
 * entry of the product against its cost, the target, the kept standard cost and the cost now; the answer is the view itself, no wrapper
 * — the price, the cost AND the margin grain, else 403: the page does not ask then) and Keep
 * (ONE command: kept by the same person when the company allows it, else sent for approval to Finance — four eyes). EUR only.
 */

const enc = encodeURIComponent

const kept = z.object({ amount: z.string(), version: z.number().int(), keptAt: z.string() })

export const priceAgainstCost = z.object({
  currency: z.string(),
  /** The margin target, a share of the price (SalesSettings.marginFloorPct). */
  targetPct: z.string(),
  costNow: z.string().nullable(),
  kept: kept.nullable(),
  rows: z.array(
    z.object({
      customer: z.object({ id: z.string(), code: z.string(), name: z.string() }),
      material: z.string().nullable(),
      minQty: z.number().int(),
      price: z.string(),
      cost: z.string().nullable(),
      earned: z.string().nullable(),
      marginPct: z.string().nullable(),
      flag: z.enum(['OK', 'UNDER_TARGET', 'UNDER_COST']).nullable(),
    }),
  ),
  lowestPriceForTarget: z.string().nullable(),
})
export type PriceAgainstCost = z.infer<typeof priceAgainstCost>
export type PriceAgainstCostRow = PriceAgainstCost['rows'][number]

/** `GET /costing/styles/:styleId/price-against-cost?revisionId=` (the price, the cost and the margin grain). */
export function readPriceAgainstCost(api: ApiClient, styleId: string, revisionId: string, signal?: AbortSignal): Promise<PriceAgainstCost> {
  return api.get(`/costing/styles/${enc(styleId)}/price-against-cost`, { query: { revisionId }, schema: priceAgainstCost, signal })
}

export const keepAnswer = z.object({ mode: z.enum(['KEPT', 'SENT_FOR_APPROVAL']), costSheetId: z.string(), kept: kept.nullable() })
export type KeepAnswer = z.infer<typeof keepAnswer>

/**
 * `POST /costing/styles/:styleId/revisions/:revisionId/keep { reason, expectedTotal, piecesPerCarton? }` — the cost now as the standard
 * cost. owb-pd-f4w (server owb-pd-f4): with the garments per carton typed under More, Keep sends them; the version keeps the number and
 * the live cost reuses it after.
 */
export function keepCost(api: ApiClient, styleId: string, revisionId: string, body: { reason: string; expectedTotal: string; piecesPerCarton?: number }): Promise<KeepAnswer> {
  return api.post(`/costing/styles/${enc(styleId)}/revisions/${enc(revisionId)}/keep`, { body, schema: keepAnswer, idempotencyKey: newIdempotencyKey() })
}

// ---- owb-pd-lm6: the other costs of one piece (the server: owb-pd-lm7s) ----------------------------------------------------

/** The kinds of an other cost (the prototype's Freight · Duty · Packaging · Commission · Outside work · Other). */
export const OTHER_COST_KINDS = ['FREIGHT', 'DUTY', 'PACKAGING', 'COMMISSION', 'SUBCONTRACT', 'OTHER'] as const
export type OtherCostKind = (typeof OTHER_COST_KINDS)[number]

export const otherCostRow = z.object({
  id: z.string(),
  name: z.string(),
  /** A kind this web does not know yet is drawn as Other. */
  category: z.string(),
  /** For one piece, in the company's currency (the cost grain: without it the server refuses the read). */
  amount: z.string(),
  version: z.number().int(),
})
export type OtherCostRow = z.infer<typeof otherCostRow>

/** Every answer of the four calls is the style's whole list for the company, oldest first. */
export const otherCostsAnswer = z.object({ otherCosts: z.array(otherCostRow) })

const otherUrl = (styleId: string) => `/costing/styles/${enc(styleId)}/other-costs`

/** `GET /costing/styles/:styleId/other-costs[?companyId]` (costing.view + the cost grain). `companyId`: only for a tenant-wide style. */
export function readOtherCosts(api: ApiClient, styleId: string, companyId: string | null, signal?: AbortSignal): Promise<OtherCostRow[]> {
  return api.get(otherUrl(styleId), { query: { companyId: companyId ?? undefined }, schema: otherCostsAnswer, signal }).then((answer) => answer.otherCosts)
}

export interface NewOtherCost {
  readonly name: string
  readonly category: OtherCostKind
  /** A decimal above 0, at most 99999 (two decimals as typed). */
  readonly amount: string
}

/** `POST …/other-costs { companyId?, name, category, amount }` (costing.sheets.manage + the cost grain) → the list. */
export function addOtherCost(api: ApiClient, styleId: string, companyId: string | null, body: NewOtherCost): Promise<OtherCostRow[]> {
  return api.post(otherUrl(styleId), { body: { ...(companyId ? { companyId } : {}), ...body }, schema: otherCostsAnswer, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.otherCosts)
}

/** `PATCH …/other-costs/:costId { version, name?, category?, amount? }` → the list. */
export function changeOtherCost(api: ApiClient, styleId: string, cost: Pick<OtherCostRow, 'id' | 'version'>, patch: Partial<NewOtherCost>): Promise<OtherCostRow[]> {
  return api
    .request('PATCH', `${otherUrl(styleId)}/${enc(cost.id)}`, { body: { version: cost.version, ...patch }, schema: otherCostsAnswer, idempotencyKey: newIdempotencyKey() })
    .then((answer) => answer.otherCosts)
}

/** `DELETE …/other-costs/:costId?version=` → the list. */
export function removeOtherCost(api: ApiClient, styleId: string, cost: Pick<OtherCostRow, 'id' | 'version'>): Promise<OtherCostRow[]> {
  return api.request('DELETE', `${otherUrl(styleId)}/${enc(cost.id)}`, { query: { version: cost.version }, schema: otherCostsAnswer, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.otherCosts)
}

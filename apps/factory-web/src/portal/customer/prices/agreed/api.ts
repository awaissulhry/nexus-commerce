import { z } from 'zod'
import { nextStepFrom } from '@nexus/factory-domain/pricing/agreed'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { onceMore } from '../../../../lib/undo/once-more'
import type { AgreedAct, CellPick } from '../../../../lib/agreed-grid/model'
import { agreedSheetSchema, sheetAnswerSchema, type AgreedRef, type AgreedSheet } from '../../../../lib/agreed-grid/schema'

/**
 * owr-s4-3 step 3.3 — Orders › Agreed prices' calls (server A, build/briefs/owr-s4-server-A.md § "Shape", portal routes): the session's own
 * party only. The read needs portal.salesOrders.view AND the partner price grain (else 403 "Prices are not part of your access."); the
 * acts (Yes, Ask, a new row, a new step) need the answer right — lead 68's answer 1: portal.salesOrders.ask + the price grain — and the
 * read says which the person holds (`may`). The customer never sets a price: there is no portal call for it.
 */

export const portalAgreedReadSchema = z.object({
  year: z.number(),
  years: z.array(z.number()),
  sheet: agreedSheetSchema,
  may: z.object({ yes: z.boolean(), ask: z.boolean() }),
  /** This person's own yeses that still wait, press by press, with the seconds their Undo still stands. */
  waiting: z.array(z.object({ cells: z.array(z.object({ ref: z.object({ styleId: z.string(), materialValueId: z.string().nullable() }), stepId: z.string() })), undoSeconds: z.number() })).optional().catch(undefined),
})
export type PortalAgreedRead = z.infer<typeof portalAgreedReadSchema>

/** `f` (N33 F1): the filter bar's term — the rows it keeps, their counts and the new row's choices; none: the whole sheet. */
export const readPortalAgreed = (api: ApiClient, year?: number, signal?: AbortSignal, f?: string): Promise<PortalAgreedRead> =>
  api.get('/portal/pricing/agreed', { query: { year, f: f || undefined }, schema: portalAgreedReadSchema, signal })

/**
 * "Yes" on one offer, "Yes to the new prices" (ticked rows) or "Yes to all n new prices": each offer becomes agreed. The same yes has the same
 * key: when no answer came it goes once more, and the server, which may have it already, answers what it did the first time.
 */
export const sayYes = (api: ApiClient, body: { year: number; cells: readonly CellPick[] }, idempotencyKey: string) =>
  onceMore(() => api.post('/portal/pricing/agreed/yes', { body, schema: z.object({ agreed: z.number(), undoSeconds: z.number().nullable().default(null), sheet: agreedSheetSchema }), idempotencyKey }))

/** Undo of a yes that still waits its seconds on the server. */
export const undoYes = (api: ApiClient, body: { year: number; cells: ReadonlyArray<{ ref: AgreedRef; stepId: string }> }, idempotencyKey: string) =>
  api.post('/portal/pricing/agreed/yes/undo', { body, schema: sheetAnswerSchema, idempotencyKey })

/** An ask nobody answered yet is taken back. */
export const takeAsksBack = (api: ApiClient, body: { year: number; askIds: readonly string[] }, idempotencyKey: string = newIdempotencyKey()) =>
  api.post('/portal/pricing/agreed/asks/take-back', { body, schema: sheetAnswerSchema, idempotencyKey })

/** "Ask" on a cell (a wish or none) or "Ask for a better price" (ticked rows): no price changes before the factory answers. */
export const askPrices = (api: ApiClient, body: { year: number; cells: ReadonlyArray<{ ref: AgreedRef; stepId: string }>; wish: string | null }) =>
  api.post('/portal/pricing/agreed/asks', { body, schema: z.object({ asked: z.number(), sheet: agreedSheetSchema }), idempotencyKey: newIdempotencyKey() })

/** "Ask the factory for a price": a new row, an ask on each of its cells. */
export const askRow = (api: ApiClient, body: { year: number; ref: AgreedRef }) => api.post('/portal/pricing/agreed/rows', { body, schema: sheetAnswerSchema, idempotencyKey: newIdempotencyKey() })

/**
 * "Quantity step" (owr-s4-9, walk 17): a new step after the last one, an ask (no wish) on each row's new cell. `fromQty`: the step the
 * screen draws next (a second press on the same screen is refused 409: the prices are read again).
 */
export const askStep = (api: ApiClient, body: { year: number; fromQty?: number }) => api.post('/portal/pricing/agreed/steps', { body, schema: sheetAnswerSchema, idempotencyKey: newIdempotencyKey() })

/** The key of a yes: a new one for new words, the same one for the same yes pressed again. */
export function yesKeys(): (body: unknown) => string {
  let last: { readonly body: string; readonly key: string } | null = null
  return (body) => {
    const text = JSON.stringify(body)
    if (last?.body !== text) last = { body: text, key: newIdempotencyKey() }
    return last.key
  }
}

/** One act of the agreed grid through its portal route (`sheet`: the one on the screen; `keyOf`: the page's keys of its yeses): the sheet as it is now, and how many cells it agreed or asked. */
export async function runPortalAct(api: ApiClient, year: number, act: AgreedAct, sheet?: AgreedSheet, keyOf: (body: unknown) => string = newIdempotencyKey): Promise<{ readonly sheet: AgreedSheet; readonly count: number; readonly undoSeconds?: number | null }> {
  switch (act.kind) {
    case 'yes': {
      const body = { year, cells: act.cells }
      const answer = await sayYes(api, body, keyOf(body))
      return { sheet: answer.sheet, count: answer.agreed, undoSeconds: answer.undoSeconds }
    }
    case 'ask': {
      const answer = await askPrices(api, { year, cells: act.cells, wish: act.wish })
      return { sheet: answer.sheet, count: answer.asked }
    }
    case 'askBack':
      return { sheet: (await takeAsksBack(api, { year, askIds: act.askIds })).sheet, count: act.askIds.length }
    case 'rowAdd':
      return { sheet: (await askRow(api, { year, ref: act.ref })).sheet, count: 1 }
    case 'stepAdd':
      return { sheet: (await askStep(api, sheet ? { year, fromQty: nextStepFrom(sheet.steps.map((step) => step.from)) } : { year })).sheet, count: 1 }
    case 'price':
    case 'takeBack':
    case 'undoAccept':
    case 'stepUpTo':
    case 'stepOut':
    case 'percent':
    case 'accept':
      // The factory's acts: a customer never types a price, a step's end or a percent, and never agrees to its own ask.
      throw new Error(`agreed prices: "${act.kind}" is not a portal act`)
  }
}

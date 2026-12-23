import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import type { AgreedAct } from '../../../lib/agreed-grid/model'
import { agreedSheetSchema, sheetAnswerSchema, type AgreedRef, type AgreedSheet } from '../../../lib/agreed-grid/schema'

/**
 * owr-s4-3 step 3.2 — Finance › Agreed prices' calls (server A, build/briefs/owr-s4-server-A.md § "Shape", office routes): the read needs
 * the office price right (pricelists.view) AND the price grain; every write pricelists.manage AND the price grain (else 403 "Shown to
 * people who see prices."). Each write answers the customer's sheet as it is now. Answers are checked (zod); money stays decimal strings.
 */

export const officeAgreedReadSchema = z.object({
  year: z.number(),
  years: z.array(z.number()),
  customers: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })),
  sheets: z.array(agreedSheetSchema),
  /** gh-s4 (glitch hunt AP-8): more customers than one read holds (the first 500 by legal name). */
  truncated: z.boolean().optional(),
})
export type OfficeAgreedRead = z.infer<typeof officeAgreedReadSchema>

/** Every customer the person reaches (no `partyId`), or one; the year of today unless one is asked. */
export const readAgreed = (api: ApiClient, query: { readonly year?: number; readonly partyId?: string; /** N33: the filter bar's term (AGREED_PRICE_FILTERS). */ readonly f?: string } = {}, signal?: AbortSignal): Promise<OfficeAgreedRead> =>
  api.get('/pricing/agreed', { query: { year: query.year, partyId: query.partyId, f: query.f || undefined }, schema: officeAgreedReadSchema, signal })

export const setCell = (api: ApiClient, body: { partyId: string; year: number; ref: AgreedRef; stepId: string; price: string | null; version: number | null }) =>
  api.request('PUT', '/pricing/agreed/cells', { body, schema: sheetAnswerSchema })

export const addStep = (api: ApiClient, body: { partyId: string; year: number }) => api.post('/pricing/agreed/steps', { body, schema: sheetAnswerSchema, idempotencyKey: newIdempotencyKey() })

/** owr-s4-29: a step names the sheet it was read on (its customer + year): a step of a year never started is not stored yet. */
export const setStepUpTo = (api: ApiClient, stepId: string, body: { upTo: number; version: number; partyId: string; year: number }) =>
  api.request('PUT', `/pricing/agreed/steps/${encodeURIComponent(stepId)}`, { body, schema: sheetAnswerSchema })

export const takeStepOut = (api: ApiClient, stepId: string, query: { version: number; partyId: string; year: number }) =>
  api.request('DELETE', `/pricing/agreed/steps/${encodeURIComponent(stepId)}`, { query, schema: sheetAnswerSchema })

/** 409 `DUPLICATE`: the product + leather has a row already. */
export const addRow = (api: ApiClient, body: { partyId: string; year: number; ref: AgreedRef }) => api.post('/pricing/agreed/rows', { body, schema: sheetAnswerSchema, idempotencyKey: newIdempotencyKey() })

export const changeByPercent = (api: ApiClient, body: { partyId: string; year: number; refs: readonly AgreedRef[]; pct: string }) =>
  api.post('/pricing/agreed/percent', { body, schema: z.object({ changed: z.number(), sheet: agreedSheetSchema }), idempotencyKey: newIdempotencyKey() })

/** One tick or the bulk "Agree to the asked prices": each ask's wish becomes the agreed price. */
export const acceptAsks = (api: ApiClient, body: { partyId: string; askIds: readonly string[] }) =>
  api.post('/pricing/agreed/asks/accept', { body, schema: z.object({ agreed: z.number(), sheet: agreedSheetSchema }), idempotencyKey: newIdempotencyKey() })

/** A new price taken back while it waits: the one agreed before is the price again. */
export const takeBackCell = (api: ApiClient, body: { partyId: string; year: number; ref: AgreedRef; stepId: string; version: number }) => api.post('/pricing/agreed/cells/take-back', { body, schema: sheetAnswerSchema, idempotencyKey: newIdempotencyKey() })
/** A yes to asked prices taken back: each price is what it was, each ask waits again. */
export const undoAccepted = (api: ApiClient, body: { partyId: string; askIds: readonly string[] }) => api.post('/pricing/agreed/asks/undo', { body, schema: z.object({ undone: z.number(), sheet: agreedSheetSchema }), idempotencyKey: newIdempotencyKey() })

/** One act of the agreed grid through its office route: the customer's sheet as it is now, and how many cells it changed or agreed. */
export async function runOfficeAct(api: ApiClient, sheet: Pick<AgreedSheet, 'party' | 'year'>, act: AgreedAct): Promise<{ readonly sheet: AgreedSheet; readonly count: number }> {
  const partyId = sheet.party.id
  const year = sheet.year
  switch (act.kind) {
    case 'price':
      return { sheet: (await setCell(api, { partyId, year, ref: act.ref, stepId: act.stepId, price: act.price, version: act.version })).sheet, count: 1 }
    case 'takeBack':
      return { sheet: (await takeBackCell(api, { partyId, year, ref: act.ref, stepId: act.stepId, version: act.version })).sheet, count: 1 }
    case 'undoAccept': {
      const answer = await undoAccepted(api, { partyId, askIds: act.askIds })
      return { sheet: answer.sheet, count: answer.undone }
    }
    case 'stepUpTo':
      return { sheet: (await setStepUpTo(api, act.stepId, { upTo: act.upTo, version: act.version, partyId, year })).sheet, count: 1 }
    case 'stepOut':
      return { sheet: (await takeStepOut(api, act.stepId, { version: act.version, partyId, year })).sheet, count: 1 }
    case 'stepAdd':
      return { sheet: (await addStep(api, { partyId, year })).sheet, count: 1 }
    case 'rowAdd':
      return { sheet: (await addRow(api, { partyId, year, ref: act.ref })).sheet, count: 1 }
    case 'percent': {
      const answer = await changeByPercent(api, { partyId, year, refs: act.refs, pct: act.pct })
      return { sheet: answer.sheet, count: answer.changed }
    }
    case 'accept': {
      const answer = await acceptAsks(api, { partyId, askIds: act.askIds })
      return { sheet: answer.sheet, count: answer.agreed }
    }
    case 'yes':
    case 'ask':
    case 'askBack':
      // The customer's acts: the office never says yes for the customer, nor asks a price of itself.
      throw new Error(`agreed prices: "${act.kind}" is not an office act`)
  }
}

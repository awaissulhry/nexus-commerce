import { GRID_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import type { Locale } from '../../../../lib/i18n/locales'
import type { CellMark } from '../../../../lib/lines-grid/model'
import type { asksOf } from '../../../../lib/lines-grid/order/asks'
import { askRequest, type AskImpact, type ChangeBody, type ChangeRequest } from '../api'
import { productionAskRefusal } from '../ask-model'
import { putAskRows, type LineAsksRead } from './api'
import { refusedAsk } from './model'

/** What "Ask the factory" did: everything that went is out of the page, everything else stays typed. */
export interface AsksSent {
  /** The change of the order's lines went (all of it: the server takes it whole or not at all). */
  readonly changed: boolean
  /** The change as the factory has it (null: none went): what Undo takes back. */
  readonly request: ChangeRequest | null
  /** The new lines that went, by their key in the grid. */
  readonly gone: readonly string[]
  /** … and as asks, for Undo. */
  readonly made: readonly { readonly id: string; readonly version: number }[]
  /** The new lines that could not be asked: why, in the cell it is about. */
  readonly left: readonly CellMark[]
  /** The new lines as they are now (null: none went). */
  readonly asks: LineAsksRead | null
  /** It stopped here: an order word's key, or the server's own words (null: it answered everything). */
  readonly problem: { readonly key: string } | { readonly words: string | null } | null
  /** The order changed meanwhile: read it again. */
  readonly stale: boolean
}

/** The change of the order's lines as one ask. */
export function changeBodyOf({ cells, colourways, lineFields }: NonNullable<ReturnType<typeof asksOf>['change']>, why: string): ChangeBody {
  const note = why.trim()
  return { kind: 'CHANGE', cells, ...(colourways.length > 0 ? { colourways } : {}), ...(lineFields.length > 0 ? { lineFields } : {}), ...(note ? { note } : {}) }
}

/**
 * Whether the person reads what the change means before it goes: a part of it is fixed or has a price, or what it means could not be read. Then
 * the window opens, and its press sends; everything else goes at once.
 */
export const readFirst = (impact: Pick<AskImpact, 'frozen' | 'blocked' | 'priced'> | null): boolean => impact === null || impact.blocked || impact.priced || impact.frozen.length > 0

/**
 * Session 2 PR 4 (N10; design 3) — "Ask the factory": the change of the order's lines first, then the new lines, each with its own answer.
 * A change that is refused stops everything (nothing went); a new line that is refused stays alone, with its words. `keyFor`: the same
 * body pressed again is the same ask, never a second one.
 */
export async function sendAsks(api: ApiClient, orderId: string, asked: ReturnType<typeof asksOf>, why: string, keyFor: (body: unknown) => string, locale: Locale): Promise<AsksSent> {
  let sent: AsksSent = { changed: false, request: null, gone: [], made: [], left: [], asks: null, problem: null, stale: false }
  if (asked.change) {
    const body = changeBodyOf(asked.change, why)
    try {
      const { request } = await askRequest(api, orderId, body, keyFor(body))
      sent = { ...sent, changed: true, request }
    } catch (error) {
      const refusal = productionAskRefusal(error)
      return { ...sent, problem: { key: refusal.key }, stale: refusal.reread }
    }
  }
  for (let at = 0; at < asked.rows.length; at += GRID_LIMITS.rowsPerWrite) {
    const rows = asked.rows.slice(at, at + GRID_LIMITS.rowsPerWrite)
    try {
      const answer = await putAskRows(api, orderId, rows, keyFor(rows))
      const left = answer.rows.flatMap((verdict): CellMark[] => {
        if (verdict.ok) return []
        const result = refusedAsk(verdict, rows.find((row) => row.key === verdict.key) ?? {}, locale)
        return result.ok ? [] : [{ key: result.key, cell: result.cell ?? 'product', words: result.words }]
      })
      const ids = new Set(answer.rows.flatMap((verdict) => (verdict.ok ? [verdict.askId] : [])))
      const made = answer.asks.filter((ask) => ids.has(ask.id)).map(({ id, version }) => ({ id, version }))
      sent = { ...sent, asks: answer, made: [...sent.made, ...made], gone: [...sent.gone, ...answer.rows.flatMap((verdict) => (verdict.ok ? [verdict.key] : []))], left: [...sent.left, ...left] }
    } catch (error) {
      return { ...sent, problem: { words: isApiError(error) && error.kind === 'conflict' && error.message ? error.message : null }, stale: true }
    }
  }
  return sent
}

import { GRID_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import type { Locale } from '../../../../lib/i18n/locales'
import type { CellMark } from '../../../../lib/lines-grid/model'
import type { asksOf } from '../../../../lib/lines-grid/order/asks'
import { askRequest, type ChangeBody } from '../api'
import { productionAskRefusal } from '../ask-model'
import { putAskRows, type LineAsksRead } from './api'
import { refusedAsk } from './model'

/** What "Ask the factory" did: everything that went is out of the page, everything else stays typed. */
export interface AsksSent {
  /** The change of the order's lines went (all of it: the server takes it whole or not at all). */
  readonly changed: boolean
  /** The new lines that went, by their key in the grid. */
  readonly gone: readonly string[]
  /** The new lines that could not be asked: why, in the cell it is about. */
  readonly left: readonly CellMark[]
  /** The new lines as they are now (null: none went). */
  readonly asks: LineAsksRead | null
  /** It stopped here: an order word's key, or the server's own words (null: it answered everything). */
  readonly problem: { readonly key: string } | { readonly words: string | null } | null
  /** The order changed meanwhile: read it again. */
  readonly stale: boolean
}

/**
 * Session 2 PR 4 (N10; design 3) — "Ask the factory": the change of the order's lines first, then the new lines, each with its own answer.
 * A change that is refused stops everything (nothing went); a new line that is refused stays alone, with its words. `keyFor`: the same
 * body pressed again is the same ask, never a second one.
 */
export async function sendAsks(api: ApiClient, orderId: string, asked: ReturnType<typeof asksOf>, why: string, keyFor: (body: unknown) => string, locale: Locale): Promise<AsksSent> {
  let sent: AsksSent = { changed: false, gone: [], left: [], asks: null, problem: null, stale: false }
  if (asked.change) {
    const { cells, colourways, lineFields } = asked.change
    const note = why.trim()
    const body: ChangeBody = { kind: 'CHANGE', cells, ...(colourways.length > 0 ? { colourways } : {}), ...(lineFields.length > 0 ? { lineFields } : {}), ...(note ? { note } : {}) }
    try {
      await askRequest(api, orderId, body, keyFor(body))
    } catch (error) {
      const refusal = productionAskRefusal(error)
      return { ...sent, problem: { key: refusal.key }, stale: refusal.reread }
    }
    sent = { ...sent, changed: true }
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
      sent = { ...sent, asks: answer, gone: [...sent.gone, ...answer.rows.flatMap((verdict) => (verdict.ok ? [verdict.key] : []))], left: [...sent.left, ...left] }
    } catch (error) {
      return { ...sent, problem: { words: isApiError(error) && error.kind === 'conflict' && error.message ? error.message : null }, stale: true }
    }
  }
  return sent
}

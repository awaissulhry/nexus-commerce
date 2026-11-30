'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import type { ApiClient } from '../../../../../lib/api/client'
import { isApiError } from '../../../../../lib/api/errors'
import { acceptAsks } from '../../../../finance/agreed-prices/api'

/**
 * owr-s2-7 step 2 (R3 § 1 C; prototype rec.js:209 — the customer page's "Incoming & price asks" › Price asks): the customer's open price
 * asks — S4's ONE read (owr-s4-1 step 1.4, `GET /pricing/agreed/asks?partyId=`, contract `packages/factory-domain/src/pricing/contracts.ts`
 * `priceAsksView`). Only a factory price holder reads it: pricelists.view AND the price grain (the server checks again: 403 "Shown to
 * people who see prices."); Sales, the designers and the floor make NO call and read the design's one line "Prices are not part of your
 * access.". Accept (a wished price only) = S4's `POST /pricing/agreed/asks/accept` (pricelists.manage AND the grain): the wish becomes
 * the agreed price — the ONE price function reads it from then on; this file holds no price of its own.
 */

const askSchema = z.object({
  id: z.string(),
  ref: z.object({ styleId: z.string(), materialValueId: z.string().nullable() }),
  product: z.string(),
  material: z.string().nullable(),
  step: z.string(),
  from: z.number().int().nullable().catch(null),
  upTo: z.number().int().nullable().catch(null),
  /** Money (a decimal string, marked money.price on the server): the price the customer wishes; null: "what is your price?". */
  wish: z.string().nullable(),
  at: z.string(),
})
export const priceAsksSchema = z.object({ asks: z.array(askSchema) })
export type PriceAsk = z.infer<typeof askSchema>

/** GET /pricing/agreed/asks?partyId= — the customer's open price asks (its own only: the brand wall is the server's). */
export const fetchPriceAsks = (api: ApiClient, partyId: string, signal?: AbortSignal): Promise<{ asks: PriceAsk[] }> =>
  api.get('/pricing/agreed/asks', { query: { partyId }, schema: priceAsksSchema, signal })

/** Who reads and who answers the price asks (the money grain: never Sales, a designer or the floor). */
export function priceAsksRights(permissions: readonly string[]): { readonly read: boolean; readonly accept: boolean } {
  const grain = permissions.includes('money.price')
  return { read: grain && permissions.includes('pricelists.view'), accept: grain && permissions.includes('pricelists.manage') }
}

/** The words of one ask's line (prototype: "<b>Race suit Kangaroo</b> · 1 – 50 pieces — what is your price?" / "asks € 480"). */
export interface AskLine {
  readonly name: string
  /** The quantity step's words, or null when the ask names every quantity. */
  readonly step: { readonly key: 'priceAsks.stepRange' | 'priceAsks.stepOpen'; readonly params: Readonly<Record<string, number>> } | null
  /** The wished price (a decimal string) or null ("what is your price?"). */
  readonly wish: string | null
  /** Accept is offered only for a wished price (prototype: `cell.ask.want != null`). */
  readonly acceptable: boolean
}

export function askLineOf(ask: PriceAsk): AskLine {
  const name = [ask.product, ask.material ?? ''].filter((part) => part.trim() !== '').join(' ')
  const step =
    ask.from === null
      ? null
      : ask.upTo === null
        ? ({ key: 'priceAsks.stepOpen', params: { from: ask.from } } as const)
        : ({ key: 'priceAsks.stepRange', params: { from: ask.from, upTo: ask.upTo } } as const)
  return { name, step, wish: ask.wish, acceptable: ask.wish !== null }
}

export type PriceAsksState =
  | { readonly state: 'withheld' }
  | { readonly state: 'reading' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly asks: readonly PriceAsk[] }

export interface PriceAsksHook {
  readonly model: PriceAsksState
  /** The ask being answered (its Accept holds). */
  readonly busy: string | null
  /** The last answer's words: "Agreed." / the server's own refusal. */
  readonly said: { readonly tone: 'success' | 'danger'; readonly key: string; readonly text?: string } | null
  readonly onAccept: (ask: PriceAsk) => void
  readonly onRetry: () => void
}

/** The section's read (only for a price holder: `read` false makes no call at all) and its Accept. */
export function usePriceAsks(api: ApiClient, partyId: string, rights: { readonly read: boolean; readonly accept: boolean }): PriceAsksHook {
  const [model, setModel] = useState<PriceAsksState>(rights.read ? { state: 'reading' } : { state: 'withheld' })
  const [busy, setBusy] = useState<string | null>(null)
  const [said, setSaid] = useState<PriceAsksHook['said']>(null)
  const seq = useRef(0)

  const load = useCallback(() => {
    if (!rights.read) {
      setModel({ state: 'withheld' })
      return undefined
    }
    const mine = ++seq.current
    const controller = new AbortController()
    setModel((now) => (now.state === 'ready' ? now : { state: 'reading' }))
    fetchPriceAsks(api, partyId, controller.signal)
      .then((read) => (mine === seq.current ? setModel({ state: 'ready', asks: read.asks }) : undefined))
      .catch((error: unknown) => {
        if (controller.signal.aborted || mine !== seq.current) return
        // A refusal of the grain (403) is the design's one withheld line, never a failure.
        setModel(isApiError(error) && error.status === 403 ? { state: 'withheld' } : { state: 'failed' })
      })
    return () => controller.abort()
  }, [api, partyId, rights.read])

  useEffect(() => load(), [load])

  const onAccept = useCallback(
    (ask: PriceAsk) => {
      if (!rights.accept || busy !== null || ask.wish === null) return
      setBusy(ask.id)
      setSaid(null)
      acceptAsks(api, { partyId, askIds: [ask.id] })
        .then((answer) => {
          setSaid(answer.agreed > 0 ? { tone: 'success', key: 'priceAsks.agreed' } : { tone: 'danger', key: 'priceAsks.nothing' })
          load()
        })
        .catch((error: unknown) => setSaid({ tone: 'danger', key: 'priceAsks.failed', ...(isApiError(error) && error.message ? { text: error.message } : {}) }))
        .finally(() => setBusy(null))
    },
    [api, partyId, rights.accept, busy, load],
  )

  return { model, busy, said, onAccept, onRetry: () => void load() }
}

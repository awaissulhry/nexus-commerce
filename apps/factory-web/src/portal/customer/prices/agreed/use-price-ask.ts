'use client'

import { useEffect, useMemo, useState } from 'react'
import { refKey, sameRef } from '../../../../lib/agreed-grid/model'
import type { AgreedRef, AgreedSheet } from '../../../../lib/agreed-grid/schema'
import type { ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import type { PriceAsk, PriceAskAnswer, PriceAskLine } from '../../../../lib/lines-grid/price-ask'
import { askPrices, askRow, readPortalAgreed } from './api'

/** A row's product and leather as the list of agreed prices names them (a leather by its name, case aside); null: not of the list. */
export function askRefOf(choices: AgreedSheet['choices'], line: PriceAskLine): AgreedRef | null {
  const leather = line.material?.trim().toLowerCase()
  const choice = leather ? choices.find((entry) => entry.styleId === line.product?.id && entry.materialValueId !== null && entry.material?.trim().toLowerCase() === leather) : undefined
  return choice ? { styleId: choice.styleId, materialValueId: choice.materialValueId } : null
}

/** Asks the price of every quantity step of a product in its leather, through today's two calls; what was asked already is not asked again. */
export async function askPriceOf(api: ApiClient, ref: AgreedRef): Promise<PriceAskAnswer> {
  try {
    const { year, sheet } = await readPortalAgreed(api)
    const row = sheet.rows.find((entry) => sameRef(entry, ref))
    if (!row) {
      await askRow(api, { year, ref })
      return 'asked'
    }
    const cells = row.cells.filter((cell) => cell.ask === null).map((cell) => ({ ref, stepId: cell.stepId }))
    if (cells.length === 0) return 'before'
    return (await askPrices(api, { year, cells, wish: null })).asked > 0 ? 'asked' : 'before'
  } catch (error) {
    // These three the server says in the reader's language: in the list already, no longer offered, not this person's to ask.
    return { words: isApiError(error) && (error.kind === 'conflict' || error.kind === 'invalid' || error.kind === 'forbidden') ? error.message : null }
  }
}

/**
 * "Ask for a price" for the rows of a lines grid. `on`: this person has the price right and may ask, and something may be written now.
 * MONEY WALL: without it nothing is read, and no row says a word of a price. Null until the list is read: no entry then either.
 */
export function usePriceAsk(api: ApiClient, on: boolean): PriceAsk | null {
  const [choices, setChoices] = useState<AgreedSheet['choices'] | null>(null)
  useEffect(() => {
    if (!on) return setChoices(null)
    const abort = new AbortController()
    readPortalAgreed(api, undefined, abort.signal)
      .then((read) => !abort.signal.aborted && setChoices(read.may.ask ? read.sheet.choices : null))
      .catch(() => undefined)
    return () => abort.abort()
  }, [api, on])
  return useMemo(() => {
    if (!choices) return null
    const waiting = new Map<string, Promise<PriceAskAnswer>>()
    return {
      offers: (line) => askRefOf(choices, line) !== null,
      ask: (line) => {
        const ref = askRefOf(choices, line)
        if (!ref) return Promise.resolve({ words: null })
        // A second press while the first is on its way is the same ask.
        const key = refKey(ref)
        const going = waiting.get(key) ?? askPriceOf(api, ref).finally(() => waiting.delete(key))
        waiting.set(key, going)
        return going
      },
    }
  }, [api, choices])
}

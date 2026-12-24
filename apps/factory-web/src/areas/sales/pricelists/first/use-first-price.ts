import { createElement, useCallback, useEffect, useState, type ReactNode } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { readFirstPrice, type FirstPrice } from './api'
import { FirstPriceWindow } from './FirstPriceWindow'
import { typesPrices } from './model'

export interface ProductPrice {
  /** What it costs for every customer today; null: not read (no price right), or not yet. */
  readonly answer: FirstPrice | null
  /** Opens "What does it cost?"; null: this reader types no price of it (one for every customer is there, and they keep no customer's). */
  readonly open: (() => void) | null
  readonly window: ReactNode
  /** Moves when a price was written or taken back here. */
  readonly round: number
}

/** The price of one product for every customer, on its own page, with the window that writes the first one. `styleId` null: nothing is read. */
export function useProductPrice(input: { readonly api: ApiClient; readonly styleId: string | null; readonly companyId: string | null; readonly permissions: readonly string[] }): ProductPrice {
  const { api, styleId, companyId } = input
  const reads = input.permissions.includes('pricelists.view') && input.permissions.includes('money.price')
  const [answer, setAnswer] = useState<FirstPrice | null>(null)
  const [shown, setShown] = useState(false)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!reads || styleId === null || companyId === null) return setAnswer(null)
    const abort = new AbortController()
    readFirstPrice(api, { companyId, styleId }, abort.signal).then(setAnswer, () => (abort.signal.aborted ? undefined : setAnswer(null)))
    return () => abort.abort()
  }, [api, reads, styleId, companyId, round])
  const show = useCallback(() => setShown(true), [])
  const may = answer !== null && typesPrices(input.permissions) && answer.product?.open === true && ((answer.may.everyone && answer.everyone?.no !== 'PRICED') || answer.may.customer)
  return {
    answer,
    open: may ? show : null,
    window: shown && styleId !== null && companyId !== null ? createElement(FirstPriceWindow, { companyId, styleId, onClose: () => setShown(false), onDone: () => setRound((current) => current + 1) }) : null,
    round,
  }
}

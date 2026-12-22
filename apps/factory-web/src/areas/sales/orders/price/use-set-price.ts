import { createElement, useCallback, useState, type ReactNode } from 'react'
import type { PriceKind } from './api'
import { setsPrices } from './model'
import { SetPriceWindow } from './SetPriceWindow'

/** "Set the price" of one page's order: `open` (null: this reader sets no prices) and its window, over the page. The page reads itself again once it is set, or taken back. */
export function useSetPrice(input: { readonly kind: PriceKind; readonly recordId: string | null; readonly permissions: readonly string[]; readonly onDone: () => void }): { readonly open: (() => void) | null; readonly window: ReactNode } {
  const { kind, recordId, onDone } = input
  const [shown, setShown] = useState(false)
  const show = useCallback(() => setShown(true), [])
  return {
    open: recordId !== null && setsPrices(input.permissions) ? show : null,
    window: shown && recordId !== null ? createElement(SetPriceWindow, { of: { kind, recordId }, onClose: () => setShown(false), onDone }) : null,
  }
}

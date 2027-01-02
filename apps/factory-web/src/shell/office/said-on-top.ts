'use client'

import { createContext } from 'react'

/** Whose e-invoicing the strip over every page speaks for: one company, or (null) every company the person works in. */
export interface SaidOnTop {
  readonly companyId: string | null
  /**
   * The strip rests (test-mode-rest.ts): the companies it would name. A page of invoices says it then, at once and without asking anybody: who makes an
   * invoice there shall know that it does not go to the tax office. Null or absent: the strip stands there.
   */
  readonly resting?: readonly { readonly companyId: string; readonly name: string }[] | null
}

/**
 * The strip over every page says when e-invoicing is in test mode; null: it says nothing of it now (not read yet, a test server that hides it, outside the
 * shell). A page does not say the same once more under it, but a company the strip does not speak for is still the page's to name.
 */
export const EInvoicingSaidOnTop = createContext<SaidOnTop | null>(null)

/** Is all that a page would say of these companies said by the strip, or known to it while it rests? */
export const allSaidOnTop = (top: SaidOnTop | null, shown: readonly string[]): boolean => top !== null && (top.companyId === null || shown.every((id) => id === top.companyId))

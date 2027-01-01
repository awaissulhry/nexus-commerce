'use client'

import { createContext } from 'react'

/** Whose e-invoicing the strip over every page speaks for: one company, or (null) every company the person works in. */
export interface SaidOnTop {
  readonly companyId: string | null
}

/**
 * The strip over every page says when e-invoicing is in test mode; null: it says nothing of it now (not read yet, a test server that hides it, outside the
 * shell). A page does not say the same once more under it, but a company the strip does not speak for is still the page's to name.
 */
export const EInvoicingSaidOnTop = createContext<SaidOnTop | null>(null)

/** Is all that a page would say of these companies (null: every one it shows) said by the strip? */
export const allSaidOnTop = (top: SaidOnTop | null, shown: readonly string[]): boolean => top !== null && (top.companyId === null || shown.every((id) => id === top.companyId))

'use client'

import { createContext, useContext, type ReactNode } from 'react'

/** Where an order's view says that its VAT 0 does not hold (./VatCheck.tsx reads and acts; without its provider — a design case, a test — nothing is drawn). */
export const VatCheckContext = createContext<((orderId: string, version: number | string | null) => ReactNode) | null>(null)
export function VatCheckSlot({ orderId, version = null }: { readonly orderId: string; /** The order's version: read again when it changes. */ readonly version?: number | string | null }) {
  const render = useContext(VatCheckContext)
  return render ? <>{render(orderId, version)}</> : null
}

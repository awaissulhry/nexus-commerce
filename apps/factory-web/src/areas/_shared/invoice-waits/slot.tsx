'use client'

import { createContext, useContext, type ReactNode } from 'react'

/** Where an order says that an invoice of it waits (./InvoiceWaits.tsx reads and acts; without its provider — a design case, a test — nothing is drawn). */
export const InvoiceWaitsContext = createContext<((orderId: string, version: number | string | null) => ReactNode) | null>(null)
export function InvoiceWaitsSlot({ orderId, version = null }: { readonly orderId: string; /** The order's version: read again when it changes. */ readonly version?: number | string | null }) {
  const render = useContext(InvoiceWaitsContext)
  return render ? <>{render(orderId, version)}</> : null
}

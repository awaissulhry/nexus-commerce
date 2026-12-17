'use client'

import { useMemo, type ReactNode } from 'react'
import type { ApiClient } from '../../api/client'

/**
 * s4 (N29) — the ONE window "New return or claim", both doors. A page mounts it once: `const ask = useNewReturnWindow(door, onSent)`, draws
 * `ask.element`, and opens it with `ask.open()` (the button, `c`, `?start=…`); an order's line may seed it with its order.
 */
export type NewReturnDoor =
  | { readonly door: 'portal'; readonly api: ApiClient; readonly person: string; readonly seesPrices: boolean; readonly offline: boolean }
  | { readonly door: 'office'; readonly api: ApiClient; readonly person: string; readonly seesPrices: boolean; readonly offline: boolean; readonly companyId: string; readonly readsCustomers: boolean }

/** What was sent: the case the page opens or flashes ("Case #7", "R-2026-0041"). */
export interface NewReturnSent {
  readonly id: string
  readonly number: string
}

export interface NewReturnWindow {
  readonly open: (seed?: { readonly orderId?: string | null }) => void
  readonly isOpen: boolean
  readonly element: ReactNode
}

export function useNewReturnWindow(_door: NewReturnDoor, _onSent: (sent: NewReturnSent) => void): NewReturnWindow {
  // Built on session 2's lines grid (W5), as soon as it is merged.
  return useMemo(() => ({ open: () => undefined, isOpen: false, element: null }), [])
}

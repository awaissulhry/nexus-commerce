'use client'

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { ToastProvider } from '@nexus/ui/components'
import { keepClear } from './foot'
import { watchReach } from './reach'

/**
 * Where the short messages at the foot of the page stand: ONE place for each shell. Two places draw at the same spot, one over the other, and
 * a message with a button under another cannot be pressed.
 *
 *   ToastPlace   in a shell, inside its own ToastProvider: says that a place stands above, and how a record is opened from here. It keeps the
 *                messages clear of the bars, the open chat and a window's buttons (./foot.ts)
 *   OwnToasts    around a page or part that is also drawn with no shell (the design pages, a test): mounts a place only when none stands above
 */
export interface ToastPlaceValue {
  /** The address of a record from a message ("Shipment SH-12 left"); null: this reader has no page for it. */
  readonly hrefOf: ((record: { readonly type: string; readonly id: string; readonly label: string }) => string | null) | null
}

const Place = createContext<ToastPlaceValue | null>(null)

export function ToastPlace({ hrefOf, children }: { readonly hrefOf: ToastPlaceValue['hrefOf']; readonly children?: ReactNode }) {
  const value = useMemo<ToastPlaceValue>(() => ({ hrefOf }), [hrefOf])
  useEffect(() => keepClear(), [])
  useEffect(() => watchReach(), [])
  return <Place.Provider value={value}>{children}</Place.Provider>
}

const NOWHERE: ToastPlaceValue = Object.freeze({ hrefOf: null })
export const useToastPlace = (): ToastPlaceValue => useContext(Place) ?? NOWHERE

export function OwnToasts({ children }: { readonly children?: ReactNode }) {
  const above = useContext(Place)
  if (above) return <>{children}</>
  return (
    <ToastProvider>
      <ToastPlace hrefOf={null}>{children}</ToastPlace>
    </ToastProvider>
  )
}

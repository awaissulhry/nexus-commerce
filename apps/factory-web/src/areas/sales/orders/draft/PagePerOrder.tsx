'use client'

import { Fragment, useRef, type ReactNode } from 'react'

export interface ShownPage {
  readonly key: number
  /** The order its address names; null: the start of a new one. */
  readonly id: string | null
}

/**
 * The page for this address: the one that stands while its order stays the same, also when the start page has just made that very order (what is
 * being typed goes on); for every other order a new one.
 */
export function pageFor(before: ShownPage, id: string | null, made: { readonly key: number; readonly id: string } | null): ShownPage {
  if (before.id === id) return before
  if (before.id === null && made !== null && made.key === before.key && made.id === id) return { key: before.key, id }
  return { key: before.key + 1, id }
}

/**
 * Every draft and sent order gets a page of its own, though they share one address (`/sales/orders/new`). What an order's page still waits for (an
 * answer, a slow save, an Undo at the foot, an open window) ends with it, and never lands on the page of the order that was opened after it.
 */
export function PagePerOrder({ id, children }: { readonly id: string | null; readonly children: (made: (id: string) => void) => ReactNode }) {
  const shown = useRef<ShownPage>({ key: 0, id })
  const made = useRef<{ readonly key: number; readonly id: string } | null>(null)
  shown.current = pageFor(shown.current, id, made.current)
  const { key } = shown.current
  return <Fragment key={key}>{children((order) => void (made.current = { key, id: order }))}</Fragment>
}

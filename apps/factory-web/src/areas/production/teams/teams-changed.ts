'use client'

import { useEffect } from 'react'

/**
 * owr-a-f8b (the lead's answer (c) on f8a, 2026-12-05) — "the order's teams changed": the order's Team part tells it after a give (Give to a
 * team… saved), and the Order structure part above it reads the order's teams again, so its note "Its structure names …" never stays
 * beside a team just given. ONE window event, as the thread's Remind me asks its dialog (areas/_shared/record-thread/use-thread-reminder.tsx).
 */
export const ORDER_TEAMS_CHANGED = 'factory:order-teams-changed'

export interface OrderTeamsChanged {
  readonly orderId: string
}

/**
 * The order's teams were saved: by the Team part (a give), or — owr-a-f8c (the lead's f8b follow-up 2) — by the Order structure part (a
 * structure saved, back to the rules, a rule saved: each re-plans a confirmed order's teams), so the Team part reads them again.
 * A listener never tells (no loop).
 */
export function tellOrderTeamsChanged(orderId: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<OrderTeamsChanged>(ORDER_TEAMS_CHANGED, { detail: { orderId } }))
}

/** A part of the same order: `onChanged` runs when that order's teams were saved (another order's: nothing). */
export function useOrderTeamsChanged(orderId: string, onChanged: () => void): void {
  useEffect(() => {
    const listen = (event: Event) => {
      if ((event as CustomEvent<OrderTeamsChanged>).detail?.orderId === orderId) onChanged()
    }
    window.addEventListener(ORDER_TEAMS_CHANGED, listen)
    return () => window.removeEventListener(ORDER_TEAMS_CHANGED, listen)
  }, [orderId, onChanged])
}

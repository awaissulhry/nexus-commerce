'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useLiveChanges } from '../../../record-panels/live'
import type { LiveChange } from '../../../record-panels/model'
import type { BasketRead } from '../api'
import { waitsAheadOf } from '../check/model'
import { homeReadsAgainOn } from '../home/live'

/**
 * An open basket page renews itself: a leader said "Solved", the designer answered, somebody moved the basket — the person at the machine
 * reads it without touching the phone. It reads again
 *   on the live changes the start page (../home/live.ts) and the board read again on, when they are about this basket (or do not say which);
 *   when the phone wakes, or its page comes to the front;
 *   every 30 seconds while a call or a question of the basket is open, or its release waits for the office: a change this phone may not be
 *   told, or that got lost.
 * Never under the person's hands: while they type, while an act is on its way or a window asks them something, it waits, and reads once
 * they are done. A renewing read is quiet: when it fails, the page stays as it is (BasketPage's `read`).
 */

/** How often an open call is read again. */
export const CALL_OPEN_MS = 30_000
/** Changes that come together are one read. */
const TOGETHER_MS = 400

export interface RenewBasket {
  readonly id: string
  readonly workOrderId: string
}

/** Does this live change ask the basket's page to read again? */
export function basketReadsAgainOn(change: LiveChange, basket: RenewBasket | null): boolean {
  if (!(homeReadsAgainOn(change.type) || change.type.startsWith('production.') || change.type.startsWith('help_call.'))) return false
  if (!basket) return true
  const { workOrderId, bundleId, bundleIds } = change.fields
  if (typeof workOrderId === 'string' && workOrderId !== basket.workOrderId) return false
  if (Array.isArray(bundleIds)) return bundleIds.includes(basket.id) || bundleId === basket.id
  return typeof bundleId !== 'string' || bundleId === basket.id
}

/** A call for help or a question of the basket still waits. */
export function callIsOpen(flags: BasketRead['flags'] | null | undefined): boolean {
  const waits = (call: { readonly state: string } | null | undefined): boolean => Boolean(call) && call!.state !== 'SOLVED' && call!.state !== 'CANCELLED'
  return waits(flags?.problem) || waits(flags?.ask)
}

/** A checked basket waits for a paper, a certificate or a label that the office gives: the page says so until it is there. */
export const releaseWaits = (check: BasketRead['check']): boolean => (check?.standing ? check.standing.release === null && check.standing.waits.length > 0 : waitsAheadOf(check).length > 0)

/** The person writes in a field (its words, or the keyboard under their thumbs, must not jump). */
export function isTyping(active: Pick<HTMLElement, 'tagName' | 'isContentEditable'> | null | undefined): boolean {
  return Boolean(active) && (active!.tagName === 'TEXTAREA' || active!.tagName === 'INPUT' || active!.tagName === 'SELECT' || active!.isContentEditable === true)
}

/** Reads now, or keeps ONE read for the moment nothing holds it any more. Pure. */
export function renewGate(input: { readonly held: () => boolean; readonly read: () => void }): { readonly ask: () => void; readonly settle: () => void } {
  let due = false
  const settle = () => {
    if (!due || input.held()) return
    due = false
    input.read()
  }
  return {
    ask: () => {
      due = true
      settle()
    },
    settle,
  }
}

export function useRenew(input: { readonly enabled: boolean; readonly basket: RenewBasket | null; readonly waits: boolean; readonly held: boolean; readonly read: () => void }): void {
  const { enabled, basket, waits, held } = input
  const latest = useRef(input)
  latest.current = input
  const gate = useRef(renewGate({ held: () => !latest.current.enabled || latest.current.held || document.visibilityState === 'hidden' || isTyping(document.activeElement as HTMLElement | null), read: () => latest.current.read() }))
  const timer = useRef<number | null>(null)
  const soon = useCallback(() => {
    if (timer.current !== null) return
    timer.current = window.setTimeout(() => {
      timer.current = null
      gate.current.ask()
    }, TOGETHER_MS)
  }, [])
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }, [])

  useLiveChanges({ onChange: (change) => (basketReadsAgainOn(change, basket) ? soon() : undefined), onReconnect: soon }, enabled)

  // The phone wakes, or the page comes to the front; the field is left.
  useEffect(() => {
    if (!enabled) return
    const wakes = () => {
      if (document.visibilityState === 'visible') soon()
    }
    const left = () => window.setTimeout(() => gate.current.settle(), 0)
    document.addEventListener('visibilitychange', wakes)
    window.addEventListener('focus', wakes)
    document.addEventListener('focusout', left)
    return () => {
      document.removeEventListener('visibilitychange', wakes)
      window.removeEventListener('focus', wakes)
      document.removeEventListener('focusout', left)
    }
  }, [enabled, soon])

  useEffect(() => {
    if (!enabled || !waits) return
    const every = window.setInterval(() => gate.current.ask(), CALL_OPEN_MS)
    return () => window.clearInterval(every)
  }, [enabled, waits])

  // The act went, the window closed: what waited is read now.
  useEffect(() => {
    if (!held) gate.current.settle()
  }, [held])
}

'use client'

/**
 * ISR v2 FW-4 — the supply page badges (X14), ONE read for the whole page: the rail draws them, the bell says how old
 * they are when its own read fails (X17 "Page badges still show the last counts (09:12)") and reads them again on
 * `supply.status_changed`. A module store, so the rail and the bell share one poll.
 *
 * Every 60 s while anything listens, never stacked (the rail's own rule: one poll in flight, with a timeout so the
 * flag always clears). A failed read keeps the last badges and their time.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { NO_SUPPLY_BADGES, SUPPLY_BADGES_URL, supplyBadgesOf, type SupplyBadges } from './supplyBadgesModel'

export interface SupplyBadgesState {
  badges: SupplyBadges
  /** When the badges shown were read; null before the first good read. */
  at: Date | null
  /** The last read failed (the badges are the last good ones). */
  failed: boolean
}

const POLL_MS = 60_000
const TIMEOUT_MS = 20_000

let state: SupplyBadgesState = { badges: NO_SUPPLY_BADGES, at: null, failed: false }
const listeners = new Set<() => void>()
let inFlight = false
let timer: ReturnType<typeof setInterval> | null = null
const pollers = new Set<symbol>()

function set(next: SupplyBadgesState) {
  state = next
  for (const fn of listeners) fn()
}

/** Read the badges again now (the bell calls it on `supply.status_changed`). */
export async function refreshSupplyBadges(): Promise<void> {
  if (inFlight || typeof window === 'undefined') return
  inFlight = true
  try {
    const res = await fetch(`${getBackendUrl()}${SUPPLY_BADGES_URL}`, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })
    const badges = res.ok ? supplyBadgesOf(await res.json().catch(() => null)) : null
    set(badges ? { badges, at: new Date(), failed: false } : { ...state, failed: true })
  } catch {
    set({ ...state, failed: true })
  } finally {
    inFlight = false
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

const read = () => state
const onServer = () => state

/** The badges (and their time). `poll`: this caller keeps the 60 s read going while it is mounted (the rail). */
export function useSupplyBadges(poll = false): SupplyBadgesState {
  useEffect(() => {
    if (!poll) return
    const owner = Symbol('poller')
    pollers.add(owner)
    if (!timer) {
      void refreshSupplyBadges()
      timer = setInterval(() => void refreshSupplyBadges(), POLL_MS)
    }
    return () => {
      pollers.delete(owner)
      if (pollers.size === 0 && timer) { clearInterval(timer); timer = null }
    }
  }, [poll])
  return useSyncExternalStore(subscribe, read, onServer)
}


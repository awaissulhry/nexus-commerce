'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { getPlace, getPlaces, readAgain } from './imagesApi'
import { placeId, type PlaceRead, type PlaceRef, type PlacesRead } from './places'

/**
 * What only the server knows about the places (2026-12-24): their state words and what is on sale. The board never waits for
 * it. What was read stays on screen while it is read again, and a saved edit asks once, a moment after the last one.
 */
const AFTER_EDIT = 700
const ASK_EVERY = 2000

export interface PlaceStore {
  places: PlacesRead | null
  /** Why the states are not there (the photos are). */
  error: string | null
  of(ref: PlaceRef): PlaceRead | null
  failure(ref: PlaceRef): string | null
  load(ref: PlaceRef): void
  /** "Read again": the photos on sale, from the channel. */
  readAgain(ref: PlaceRef): Promise<void>
  refresh(): void
}

/** `saved`: changes with every edit the server stored. */
export function usePlaces(productId: string, here: PlaceRef, saved: string): PlaceStore {
  const [places, setPlaces] = useState<PlacesRead | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reads, setReads] = useState<ReadonlyMap<string, { read: PlaceRead | null; error: string | null; stale: boolean }>>(new Map())
  const alive = useRef(true), asked = useRef(new Map<string, number>()), hereRef = useRef(here), polls = useRef(new Map<string, number>())
  hereRef.current = here
  useEffect(() => { alive.current = true; const timers = polls.current; return () => { alive.current = false; for (const t of timers.values()) window.clearTimeout(t); timers.clear() } }, [])

  const loadPlaces = useCallback(async () => {
    try { const next = await getPlaces(productId); if (alive.current) { setPlaces(next); setError(null) } } catch (e) { if (alive.current) setError((e as Error).message) }
  }, [productId])

  const load = useCallback(async (ref: PlaceRef) => {
    if (!ref.key) return
    const id = placeId(ref), turn = (asked.current.get(id) ?? 0) + 1
    asked.current.set(id, turn)
    try {
      const read = await getPlace(productId, ref)
      if (!alive.current || asked.current.get(id) !== turn) return
      setReads(m => new Map(m).set(id, { read, error: null, stale: false }))
      window.clearTimeout(polls.current.get(id))
      // The channel is being read: ask until it has answered. The live event may come first.
      if (read.live.state === 'READING') polls.current.set(id, window.setTimeout(() => void load(ref), ASK_EVERY))
      else if (polls.current.delete(id)) void loadPlaces()
    } catch (e) {
      if (alive.current && asked.current.get(id) === turn) setReads(m => new Map(m).set(id, { read: m.get(id)?.read ?? null, error: (e as Error).message, stale: false }))
    }
  }, [loadPlaces, productId])

  // Another place: its answer is asked once and kept.
  const at = placeId(here)
  const known = reads.get(at)
  const need = here.key !== null && (!known || known.stale)
  useEffect(() => { if (need) void load(hereRef.current) }, [at, need, load])

  const refresh = useCallback(() => {
    setReads(m => new Map([...m].map(([id, r]) => [id, { ...r, stale: true }])))
    void loadPlaces()
  }, [loadPlaces])
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; void loadPlaces(); return }
    const timer = window.setTimeout(refresh, AFTER_EDIT)
    return () => window.clearTimeout(timer)
  }, [saved, loadPlaces, refresh])

  // A read or a send ended somewhere: the worker, another window.
  useInvalidationChannel(['product-media.changed'], event => {
    if (typeof event.meta?.layer === 'string' && /^(LIVE|PUBLISH):/.test(event.meta.layer)) refresh()
  })

  const again = useCallback(async (ref: PlaceRef) => {
    const id = placeId(ref)
    setReads(m => { const r = m.get(id); return r?.read ? new Map(m).set(id, { ...r, read: { ...r.read, live: { ...r.read.live, state: 'READING', error: null } } }) : m })
    try { await readAgain(productId, ref) } catch (e) { await load(ref); throw e }
    polls.current.set(id, 0)
    await load(ref)
  }, [load, productId])

  return { places, error, of: ref => reads.get(placeId(ref))?.read ?? null, failure: ref => reads.get(placeId(ref))?.error ?? null, load: ref => { const r = reads.get(placeId(ref)); if (!r || r.stale) void load(ref) }, readAgain: again, refresh }
}

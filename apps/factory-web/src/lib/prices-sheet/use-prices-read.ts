'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { FLASH_MS, afterFailedRead, changedKeysOf, readTermsKey, touchesPrices, type PriceTab } from './model'
import type { PricesRead } from './schema'

/**
 * owr-s4-4 step 4.4 — the Prices pages' ONE read (both doors): read at once on the first view, on a tab and on a door's own key (the
 * office's customer chip); a search is read 300 ms after the last key; a live change (an agreed price, a customer's price, an order or a
 * request line) is read once its burst is over (400 ms) and the rows it changed flash once (walk 10). The door brings its own call and its
 * own live channel (`onLive`).
 * owr-s4-15a (honest error; look round 3: after a 429 the page once read all zeros with no words): a failed read ALWAYS says so (`state`
 * 'failed': the page's Banner with Try again) — before, a failed re-read kept the old read without a word, even under another tab. What
 * was read for the SAME terms stays under the words; a read of other terms (another tab, a search, another customer) is dropped
 * (`afterFailedRead`), and with no read the sheet draws only the words, never zero tiles or zero totals (`sheetFaceOf`).
 */
export interface PricesReadState {
  readonly read: PricesRead | null
  readonly state: 'loading' | 'failed' | 'ready'
  readonly reloading: boolean
  readonly flashKeys: readonly string[]
  /** Reads again now (after an act); `flash` marks the rows that changed. */
  readonly load: (flash?: boolean) => void
  readonly retry: () => void
  readonly onLive: (type: string) => void
  readonly onReconnect: () => void
}

const SEARCH_MS = 300
const LIVE_MS = 400

export function usePricesRead(readOf: (terms: { readonly tab: PriceTab; readonly q: string }, signal: AbortSignal) => Promise<PricesRead>, tab: PriceTab, q: string, doorKey: string): PricesReadState {
  const [read, setRead] = useState<PricesRead | null>(null)
  const [state, setState] = useState<PricesReadState['state']>('loading')
  const [reloading, setReloading] = useState(false)
  const [flashKeys, setFlashKeys] = useState<readonly string[]>([])
  const readRef = useRef<PricesRead | null>(null)
  /** The terms of the read on screen (`readTermsKey`). */
  const shownRef = useRef<string | null>(null)
  const control = useRef<AbortController | null>(null)
  const readOfRef = useRef(readOf)
  readOfRef.current = readOf
  const terms = useRef({ tab, q })
  terms.current = { tab, q }
  const doorKeyRef = useRef(doorKey)
  doorKeyRef.current = doorKey
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback((flash = false) => {
    control.current?.abort()
    const abort = new AbortController()
    control.current = abort
    setReloading(true)
    const asked = readTermsKey(terms.current, doorKeyRef.current)
    readOfRef.current(terms.current, abort.signal)
      .then((value) => {
        if (abort.signal.aborted) return
        const keys = flash ? changedKeysOf(readRef.current, value) : []
        readRef.current = value
        shownRef.current = asked
        setRead(value)
        setState('ready')
        if (keys.length > 0) {
          if (flashTimer.current) clearTimeout(flashTimer.current)
          setFlashKeys(keys)
          flashTimer.current = setTimeout(() => setFlashKeys([]), FLASH_MS)
        }
      })
      .catch(() => {
        if (abort.signal.aborted) return
        // owr-s4-15a: the words always; the read on screen only when it answers the same terms.
        if (readRef.current !== null && afterFailedRead(readRef.current, shownRef.current, asked) === null) {
          readRef.current = null
          shownRef.current = null
          setRead(null)
        }
        setState('failed')
      })
      .finally(() => {
        if (!abort.signal.aborted) setReloading(false)
      })
  }, [])

  // The first read, a tab, the door's own key (the customer chip): at once.
  useEffect(() => {
    load(false)
  }, [load, tab, doorKey])
  // A search: once the person stops typing (the first render is the read above).
  const searched = useRef(false)
  useEffect(() => {
    if (!searched.current) {
      searched.current = true
      return
    }
    const timer = setTimeout(() => load(false), SEARCH_MS)
    return () => clearTimeout(timer)
  }, [load, q])

  const onLive = useCallback(
    (type: string) => {
      if (!touchesPrices(type)) return
      if (liveTimer.current) clearTimeout(liveTimer.current)
      liveTimer.current = setTimeout(() => load(true), LIVE_MS)
    },
    [load],
  )
  const onReconnect = useCallback(() => load(true), [load])
  const retry = useCallback(() => {
    setState('loading')
    load(false)
  }, [load])

  useEffect(
    () => () => {
      control.current?.abort()
      if (liveTimer.current) clearTimeout(liveTimer.current)
      if (flashTimer.current) clearTimeout(flashTimer.current)
    },
    [],
  )

  return { read, state, reloading, flashKeys, load, retry, onLive, onReconnect }
}

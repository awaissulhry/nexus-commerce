'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { isApiError } from '../../../lib/api/errors'
import type { ApiClient } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { fetchAgreement, isAgreementGate, refusalWordsOf, type Agreement } from './api'
import { BOOK_NS } from './model'

/**
 * owr-s3-2 — the book's read of a page: the art. 28 gate first (the agreement read is the one route open before the brand accepted),
 * then the page's own read (Your customers' list, Payments' grid, owr-s3-3's customer). A route that answers 403 `agreement` later
 * (the text changed) brings the acceptance screen back. A refusal is said in words: the server's own (in the person's language) or
 * the page's by the error's kind, never an English log line.
 */

export type BookState<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'agreement'; readonly agreement: Agreement }
  | { readonly kind: 'ready'; readonly data: T }

export function useBookRead<T>(api: ApiClient, read: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<BookState<T>>({ kind: 'loading' })
  const [tick, setTick] = useState(0)
  const latest = useLatest(read)
  const reload = useCallback(() => setTick((value) => value + 1), [])

  useEffect(() => {
    const abort = new AbortController()
    setState((current) => (current.kind === 'ready' ? current : { kind: 'loading' }))
    void (async () => {
      try {
        const agreement = await fetchAgreement(api, abort.signal)
        if (!agreement.accepted) {
          setState({ kind: 'agreement', agreement })
          return
        }
        const data = await latest.current(abort.signal)
        setState({ kind: 'ready', data })
      } catch (error) {
        if (abort.signal.aborted) return
        if (isAgreementGate(error)) {
          try {
            setState({ kind: 'agreement', agreement: await fetchAgreement(api, abort.signal) })
            return
          } catch {
            /* falls to failed */
          }
        }
        setState({ kind: 'failed' })
      }
    })()
    return () => abort.abort()
  }, [api, key, tick, latest])

  /** A write's answer changes the page's data in place. */
  const change = useCallback((next: (data: T) => T) => setState((current) => (current.kind === 'ready' ? { kind: 'ready', data: next(current.data) } : current)), [])
  return { state, reload, change }
}

/** A refusal in the page's words: the server's own when it gave them, else by the kind of the error. */
export function useRefusalWords(): (error: unknown) => string {
  const t = useT(BOOK_NS)
  return useCallback(
    (error: unknown) => {
      const own = refusalWordsOf(error)
      if (own) return own
      if (isAgreementGate(error)) return t('refused.agreement')
      if (isApiError(error)) {
        if (error.kind === 'conflict') return t('refused.conflict')
        if (error.kind === 'forbidden') return t('refused.forbidden')
        if (error.kind === 'unavailable' && error.code === 'network') return t('refused.offline')
      }
      return t('refused.failed')
    },
    [t],
  )
}

/** The latest value in a ref (a grid's cell reads it at the time of the press). */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/** The autosave's state (the grids' "✓ Autosave on" · "Saving…" · "Saved" · a refusal in words). */
export type SaveState = { readonly kind: 'idle' | 'saving' | 'saved' } | { readonly kind: 'refused'; readonly words: string }

/**
 * One write of the page: the autosave words follow it; a refusal is said in words (a stale version or the agreement gate reads the
 * page again). Answers the write's value, or null when it was refused.
 */
export function useBookWrite(onReadAgain: () => void) {
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const words = useRefusalWords()
  const latest = useLatest(onReadAgain)
  const run = useCallback(
    async <T,>(work: () => Promise<T>): Promise<T | null> => {
      setSave({ kind: 'saving' })
      try {
        const value = await work()
        setSave({ kind: 'saved' })
        return value
      } catch (error) {
        setSave({ kind: 'refused', words: words(error) })
        if (isAgreementGate(error) || (isApiError(error) && error.kind === 'conflict' && !refusalWordsOf(error))) latest.current()
        return null
      }
    },
    [words, latest],
  )
  const refuse = useCallback((text: string) => setSave({ kind: 'refused', words: text }), [])
  return { save, run, refuse }
}

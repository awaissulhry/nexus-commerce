'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { isApiError } from '../../../lib/api/errors'
import type { ApiClient } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { fetchAgreement, fetchBook, refusalOf, refusalWordsOf, type Agreement, type Book, type BookCustomer, type BookTerms } from './api'
import { BOOK_NS } from './model'

/**
 * owr-s3-2 — the book of the page (both grids read ONE book: `GET /portal/brand-book`): the art. 28 gate first (the agreement read is
 * the one route open before the brand accepted), then the book; a write answers the whole customer, which replaces its row. A refusal
 * is said in the page's own words (`refused.<CODE>` / the error's kind), never the API's sentence.
 */

export type BookState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'agreement'; readonly agreement: Agreement }
  | { readonly kind: 'ready'; readonly book: Book }

/**
 * N33 F2 (next round PR-9): `terms` — the page's bar (`f` Your customers, `f2` Payments, as the address holds it): the server keeps the
 * rows and counts the chips; a new term reads the book again (the rows on screen stay while it reads).
 */
export function useBook(api: ApiClient, archive: boolean, terms: BookTerms = {}) {
  const [state, setState] = useState<BookState>({ kind: 'loading' })
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((value) => value + 1), [])
  const { f, f2 } = terms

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
        const book = await fetchBook(api, archive, abort.signal, { f, f2 })
        setState({ kind: 'ready', book })
      } catch (error) {
        if (abort.signal.aborted) return
        if (refusalOf(error) === 'BOOK_NOT_ACCEPTED') {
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
  }, [api, archive, f, f2, tick])

  /** A write's answer: the customer's row is replaced (or added at the end); a customer that left the shown list (archived) goes. */
  const put = useCallback(
    (customer: BookCustomer) =>
      setState((current) => {
        if (current.kind !== 'ready') return current
        const inList = archive ? customer.archivedAt !== null : customer.archivedAt === null
        const others = current.book.customers.filter((row) => row.id !== customer.id)
        const at = current.book.customers.findIndex((row) => row.id === customer.id)
        const customers = !inList ? others : at < 0 ? [...current.book.customers, customer] : current.book.customers.map((row) => (row.id === customer.id ? customer : row))
        // an order now linked leaves the free list
        const linked = new Set(customer.orders.map((link) => `${link.order.recordType}:${link.order.recordId}`))
        const free = current.book.free.filter((order) => !linked.has(`${order.recordType}:${order.recordId}`))
        // N33 F2: a new customer of the list counts on its kind's chip at once (a change of kind or money reads the book again)
        const counts = inList && at < 0 ? { ...current.book.counts, kinds: { ...current.book.counts.kinds, [customer.kind]: current.book.counts.kinds[customer.kind] + 1 } } : current.book.counts
        return { kind: 'ready', book: { ...current.book, customers, free, counts } }
      }),
    [archive],
  )

  const accepted = useCallback(() => reload(), [reload])

  return { state, reload, put, accepted }
}

/**
 * owr-s3-3 — one read of a page that is not the book (the customer page): the same gate first (the agreement), then the page's read; a
 * later 409 `refusal/BOOK_NOT_ACCEPTED` brings the acceptance screen back. `change` redraws the data with a write's answer.
 */
export type ReadState<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'agreement'; readonly agreement: Agreement }
  | { readonly kind: 'ready'; readonly data: T }

export function useBookRead<T>(api: ApiClient, read: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<ReadState<T>>({ kind: 'loading' })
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
        if (refusalOf(error) === 'BOOK_NOT_ACCEPTED') {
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
  const change = useCallback((next: (data: T) => T) => setState((current) => (current.kind === 'ready' ? { kind: 'ready', data: next(current.data) } : current)), [])
  return { state, reload, change }
}

/** A refusal in the page's words: the API's `refusal/<CODE>`, else the kind of the error. */
export function useRefusalWords(): (error: unknown) => string {
  const t = useT(BOOK_NS)
  return useCallback(
    (error: unknown) => {
      // the server says each refusal in the person's language; else the code's words here; else the error's kind
      const own = refusalWordsOf(error)
      if (own) return own
      const code = refusalOf(error)
      if (code) {
        const words = t(`refused.${code}`)
        if (words !== `refused.${code}`) return words
      }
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
 * One write of the page: the autosave words follow it; a refusal is said in words (and a stale version reads the book again).
 * Answers the write's value, or null when it was refused.
 */
export function useBookWrite(onConflict: () => void) {
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const words = useRefusalWords()
  const latest = useLatest(onConflict)
  const run = useCallback(
    async <T,>(work: () => Promise<T>): Promise<T | null> => {
      setSave({ kind: 'saving' })
      try {
        const value = await work()
        setSave({ kind: 'saved' })
        return value
      } catch (error) {
        setSave({ kind: 'refused', words: words(error) })
        if (isApiError(error) && error.kind === 'conflict' && !refusalOf(error)) latest.current()
        return null
      }
    },
    [words, latest],
  )
  const refuse = useCallback((text: string) => setSave({ kind: 'refused', words: text }), [])
  return { save, run, refuse }
}

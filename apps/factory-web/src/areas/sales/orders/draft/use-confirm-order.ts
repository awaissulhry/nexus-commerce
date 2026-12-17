'use client'

import { useCallback, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient } from '../../../../lib/api/client'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { Locale } from '../../../../lib/i18n/locales'
import { productRowsOf } from '../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override' // owr-s2-ov2a: the override kit
import { readStyle, type StyleDetail } from '../../inquiries/api'
import type { ConfirmAnswer, ConfirmBody } from './api'
import { confirmBodyOf, confirmHeldOf, confirmRowsOf, productHeldOf, promiseProblemOf, promiseStartOf, type ConfirmEntry } from './confirm-model'

/** The Confirm window's state: each row's entry, the promised day, a send running, its refusal in words. */
export interface ConfirmState {
  entries: Record<string, ConfirmEntry>
  /** owb-of5 step 4: the promised day (YYYY-MM-DD; empty until typed). */
  promise: string
  /** owr-s2-ov2a (BLOCKS A14): "No date yet" — the order is confirmed with no promised day. */
  noDate: boolean
  busy: boolean
  failed: string | null
  /** Session 2 PR 4: why, in the server's own words, line by line ("Line 2: Size 54 is not offered …"); absent: nothing more is known. */
  why?: readonly string[]
  /**
   * owr-s2-ov2a (BLOCKS A8, A12; the override kit): the Confirm refused with warnings only (ONE 409, every code) — the ONE "Do it
   * anyway…" window asks why, then the SAME body goes again with `override` (a new idempotency key: another body). Null: none.
   */
  anyway: { readonly warnings: readonly OverrideWarning[]; readonly body: Omit<ConfirmBody, 'version'> } | null
}

export interface ConfirmActions {
  onOpen?: () => void
  onStyle?: (rowId: string, styleId: string) => void
  onEntry?: (rowId: string, patch: Partial<ConfirmEntry>) => void
  onPromise?: (value: string) => void
  /** owr-s2-ov2a (A14): "No date yet" ticked or not. */
  onNoDate?: (on: boolean) => void
  onSend?: () => void
  /** owr-s2-ov2a (A12): "Confirm as order" — a custom-size row confirmed as an order (the server asks why). */
  onSendAsOrder?: () => void
  /** owr-s2-ov2a: the "Do it anyway…" window's act (the reason and every code) and its Cancel. */
  onAnyway?: (override: OverrideInput) => void
  onAnywayClose?: () => void
  onClose?: () => void
  /** owr-s1-f4c (prototype office.js:145 `sheetGo`): a text order's "Open the sheet" — the window closes, the page goes to the sheet. */
  onOpenSheet?: (href: string) => void
}

/**
 * owb-of5 step 4 — the ONE Confirm window's state and its send (THE SIMPLE ORDER START od-w2.2, now with the promised day): the draft
 * page, the orders sheet and Incoming open the same window (ConfirmOrderWindow), each through this hook. `send` is the host's door
 * (today's `POST /sales/order-requests/:id/confirm`: send if still a draft + accept, the body's `promiseDate`); nothing is sent while a
 * line has no product (A-5), the promised day is empty (without "No date yet") or past, or a row still needs its colour or pieces (the
 * stops of today, L1). owr-s2-ov2a: a refusal of warnings only opens the "Do it anyway…" window; its act sends the body again with the
 * reason (`override`).
 */
export function useConfirmOrder(input: { api: ApiClient; record: DraftRecord | null; locale: Locale; today: string; send: (body: Omit<ConfirmBody, 'version'>) => Promise<ConfirmAnswer>; onDone: (made: ConfirmAnswer['made']) => void; /** gh-s1-quote (D6): the host reads the draft again (a refusal said it changed). */ onReread?: () => void }): { state: ConfirmState | null; details: Readonly<Record<string, StyleDetail>>; actions: ConfirmActions } {
  const { api, record, locale, today, send, onDone } = input
  const router = useRouter() // owr-s1-f4c: a text order's "Open the sheet"
  const [state, setState] = useState<ConfirmState | null>(null)
  const [details, setDetails] = useState<Record<string, StyleDetail>>({})
  const latest = useRef({ record, state, send, onDone, onReread: input.onReread })
  latest.current = { record, state, send, onDone, onReread: input.onReread }

  const onOpen = useCallback(() => {
    const current = latest.current.record
    if (!current) return
    const entries = Object.fromEntries(confirmRowsOf(productRowsOf(current.request, locale)).map((entry) => [entry.rowId, entry]))
    setState({ entries, promise: promiseStartOf(current.request.requestedDate, today), noDate: false, busy: false, failed: null, anyway: null })
  }, [locale, today])

  const onStyle = useCallback(
    (rowId: string, styleId: string) => {
      setState((now) => (now ? { ...now, entries: { ...now.entries, [rowId]: { ...now.entries[rowId]!, styleId: styleId || null, colourwayId: null } } } : now))
      if (styleId)
        readStyle(api, styleId)
          .then((detail) => setDetails((now) => ({ ...now, [styleId]: detail })))
          .catch(() => undefined)
    },
    [api],
  )

  // owr-s2-ov2a: one send for the window's act, "Confirm as order" and the "Do it anyway…" window's act (the body with its override).
  const run = useCallback((body: Omit<ConfirmBody, 'version'>) => {
    const { send: door, onDone: done } = latest.current
    setState((now) => (now ? { ...now, busy: true, failed: null, why: [] } : now))
    door(body).then(
      (answer) => {
        setState(null)
        done(answer.made)
      },
      (error: unknown) => {
        const warnings = overrideWarningsOf(error)
        const { override: _sent, ...asked } = body
        // gh-s1-quote (glitch hunt 12-07, D6): our own words per kind (the API's message is English, for logs); a conflict reads the
        // draft again, so the next Confirm sends its new version.
        const failed = warnings ? null : confirmProblemOf(error)
        if (failed === 'cf.changed') latest.current.onReread?.()
        setState((then) => (then ? { ...then, busy: false, anyway: warnings ? { warnings, body: asked } : null, failed, why: failed ? confirmWhyOf(error) : [] } : then))
      },
    )
  }, [])

  const onSend = useCallback(
    (as?: 'ORDER') => {
      const { record: current, state: now } = latest.current
      if (!current || !now || now.busy) return
      const rows = productRowsOf(current.request, locale)
      if (productHeldOf(rows, now.entries) || promiseProblemOf(now.promise, today, now.noDate) || confirmHeldOf(rows, now.entries)) return
      run({ ...confirmBodyOf(rows, now.entries, current.seesPrices), ...(as ? { as } : {}), promiseDate: now.noDate ? null : now.promise.trim() })
    },
    [locale, today, run],
  )

  return {
    state,
    details,
    actions: {
      onOpen,
      onStyle,
      onEntry: (rowId, patch) => setState((now) => (now ? { ...now, entries: { ...now.entries, [rowId]: { ...now.entries[rowId]!, ...patch } } } : now)),
      onPromise: (value) => setState((now) => (now ? { ...now, promise: value } : now)),
      onNoDate: (on) => setState((now) => (now ? { ...now, noDate: on } : now)),
      onSend: () => onSend(),
      onSendAsOrder: () => onSend('ORDER'),
      onAnyway: (override) => {
        const asked = latest.current.state?.anyway
        if (asked && !latest.current.state?.busy) run({ ...asked.body, override })
      },
      onAnywayClose: () => setState((now) => (now && !now.busy ? { ...now, anyway: null } : now)),
      onClose: () => setState((now) => (now?.busy ? now : null)),
      onOpenSheet: (href) => {
        setState(null)
        router.push(href)
      },
    },
  }
}

/** Session 2 PR 4 (list point 11): the words of a refusal, each once; the draft's version is no reason (it is read again by itself). */
export function confirmWhyOf(error: unknown): string[] {
  if (!isApiError(error) || (error.kind !== 'invalid' && error.kind !== 'conflict')) return []
  const said = error.issues.filter((issue) => !['version', 'lastEditedBy'].includes(issuePath(issue))).flatMap((issue) => issue.message?.trim() || [])
  return [...new Set(said)]
}

/** gh-s1-quote (D6): a Confirm refusal that is no "Do it anyway…" warning, in the window's own words (order-record-flow cf.*). */
export function confirmProblemOf(error: unknown): string {
  if (!isApiError(error)) return 'cf.failed'
  if (error.kind === 'conflict') return 'cf.changed'
  if (error.kind === 'forbidden') return 'cf.forbidden'
  if (error.kind === 'not_found') return 'cf.gone'
  if (error.kind === 'invalid') return 'cf.invalid'
  return 'cf.failed'
}

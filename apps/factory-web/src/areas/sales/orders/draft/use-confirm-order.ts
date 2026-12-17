'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import type { Locale } from '../../../../lib/i18n/locales'
import { productRowsOf } from '../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override' // owr-s2-ov2a: the override kit
import type { LineAsk } from '../confirm-row/model'
import { useConfirmLines, type ConfirmLinesActions } from '../confirm-row/use-lines'
import { confirmWhyOf, type LineWhy, type SentLines } from '../confirm-row/why'
import { readOtherRows, type ConfirmAnswer, type ConfirmBody, type OtherRows } from './api'
import { confirmBodyOf, confirmHeldOf, linesAskedOf, promiseProblemOf, promiseStartOf } from './confirm-model'

/** A Confirm as it went: its body, and which line stands at each place of it (a refusal names the place). */
interface SentConfirm {
  readonly body: Omit<ConfirmBody, 'version'>
  readonly sent: SentLines
}

/** The Confirm window's state: the promised day, a send running, its refusal in words; its lines are beside it (`lines`). */
export interface ConfirmState {
  /** owb-of5 step 4: the promised day (YYYY-MM-DD; empty until typed). */
  promise: string
  /** owr-s2-ov2a (BLOCKS A14): "No date yet" — the order is confirmed with no promised day. */
  noDate: boolean
  busy: boolean
  failed: string | null
  /** Session 2 PR 4: why, each at its line; absent: nothing more is known. */
  why?: readonly LineWhy[]
  /**
   * owr-s2-ov2a (BLOCKS A8, A12; the override kit): the Confirm refused with warnings only (ONE 409, every code) — the ONE "Do it
   * anyway…" window asks why, then the SAME body goes again with `override` (a new idempotency key: another body). Null: none.
   */
  anyway: ({ readonly warnings: readonly OverrideWarning[] } & SentConfirm) | null
}

/** The lines the window asks (confirm-row); `ready` false: what the server says of them is being read. */
export type ConfirmOrderLines = Pick<ReturnType<typeof useConfirmLines>, 'entries' | 'facts' | 'unread'> & { readonly asks: readonly LineAsk[]; readonly ready: boolean }

export interface ConfirmActions {
  onOpen?: () => void
  lines?: ConfirmLinesActions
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
}

const NO_ASKS: readonly LineAsk[] = []

/**
 * owb-of5 step 4 — the ONE Confirm window's state and its send (THE SIMPLE ORDER START od-w2.2, now with the promised day): the draft
 * page, the orders sheet and Incoming open the same window (ConfirmOrderWindow), each through this hook. `send` is the host's door
 * (today's `POST /sales/order-requests/:id/confirm`: send if still a draft + accept, the body's `promiseDate`); nothing is sent while the
 * promised day is empty (without "No date yet") or past, or a line still needs its product or its pieces. Session 2 PR 4 (D3, D7): the
 * window opens with what the server says of the lines without a product (`GET …/other-rows`); a colour never holds it. owr-s2-ov2a: a
 * refusal of warnings only opens the "Do it anyway…" window; its act sends the body again with the reason (`override`).
 */
export function useConfirmOrder(input: {
  api: ApiClient
  record: DraftRecord | null
  companyId: string | null
  /** The order's customer (the office read's party): no colour made for another one is offered (the brand wall). */
  customerId: string | null
  /** The reader may make products (product.styles.manage), while the server has not said it of this order. */
  mayMake: boolean
  locale: Locale
  today: string
  send: (body: Omit<ConfirmBody, 'version'>) => Promise<ConfirmAnswer>
  onDone: (made: ConfirmAnswer['made']) => void
  /** gh-s1-quote (D6): the host reads the draft again (a refusal said it changed). */
  onReread?: () => void
}): { state: ConfirmState | null; lines: ConfirmOrderLines; actions: ConfirmActions } {
  const { api, record, companyId, customerId, mayMake, locale, today, send, onDone } = input
  const [state, setState] = useState<ConfirmState | null>(null)
  const open = state !== null
  const requestId = record?.request.id ?? null
  const version = record?.request.version ?? null

  const [others, setOthers] = useState<OtherRows | null>(null)
  useEffect(() => {
    if (!open) return setOthers(null)
    if (requestId === null) return
    const abort = new AbortController()
    readOtherRows(api, requestId, abort.signal).then(setOthers, () => (abort.signal.aborted ? undefined : setOthers((now) => now ?? { mayMake, rows: [] })))
    return () => abort.abort()
  }, [api, open, requestId, version, mayMake])
  const asks = useMemo(() => (open && record ? linesAskedOf(productRowsOf(record.request, locale), others) : NO_ASKS), [open, record, others, locale])
  const lines = useConfirmLines({ api, companyId, customerId, asks, mayMake: others?.mayMake ?? false, locale })
  const { entries, facts, unread } = lines
  const ready = others !== null

  const latest = useRef({ record, state, send, onDone, onReread: input.onReread, asks, entries, facts, ready, openLines: lines.open })
  latest.current = { record, state, send, onDone, onReread: input.onReread, asks, entries, facts, ready, openLines: lines.open }

  const { start } = lines
  const onOpen = useCallback(() => {
    const current = latest.current.record
    if (!current) return
    start()
    setState({ promise: promiseStartOf(current.request.requestedDate, today), noDate: false, busy: false, failed: null, anyway: null })
  }, [start, today])

  // owr-s2-ov2a: one send for the window's act, "Confirm as order" and the "Do it anyway…" window's act (the body with its override).
  const run = useCallback((confirm: SentConfirm, override?: OverrideInput) => {
    const { send: door, onDone: done } = latest.current
    setState((now) => (now ? { ...now, busy: true, failed: null, why: [] } : now))
    door(override ? { ...confirm.body, override } : confirm.body).then(
      (answer) => {
        setState(null)
        done(answer.made)
      },
      (error: unknown) => {
        const warnings = overrideWarningsOf(error)
        // gh-s1-quote (glitch hunt 12-07, D6): our own words per kind (the API's message is English, for logs); a conflict reads the
        // draft again, so the next Confirm sends its new version.
        const failed = warnings ? null : confirmProblemOf(error)
        if (failed === 'cf.changed') latest.current.onReread?.()
        const { asks: asked, entries: typed, openLines } = latest.current
        const codeOf = (ask: LineAsk): string | null => {
          const styleId = typed.lines[ask.id]?.styleId ?? null
          return ask.style?.id === styleId ? ask.style.code : (ask.close.find((product) => product.styleId === styleId)?.code ?? (styleId ? latest.current.facts.details[styleId]?.code : null) ?? null)
        }
        const why = failed ? confirmWhyOf(error, confirm.sent, asked.map((ask) => ({ id: ask.id, seq: ask.seq, code: codeOf(ask) }))) : []
        // A line that went as it is and was refused asks its product and colour after all.
        openLines(asked.filter((ask) => ask.mayChange && why.some((entry) => entry.lineId === ask.id)).map((ask) => ask.id))
        setState((then) => (then ? { ...then, busy: false, anyway: warnings ? { warnings, ...confirm } : null, failed, why } : then))
      },
    )
  }, [])

  const onSend = useCallback(
    (as?: 'ORDER') => {
      const { record: current, state: now, asks: asked, entries: typed, facts: known, ready: read } = latest.current
      if (!current || !now || now.busy || !read) return
      if (promiseProblemOf(now.promise, today, now.noDate) || confirmHeldOf(asked, typed, known)) return
      const { body, sent } = confirmBodyOf(asked, typed, known, current.seesPrices)
      run({ body: { ...body, ...(as ? { as } : {}), promiseDate: now.noDate ? null : now.promise.trim() }, sent })
    },
    [today, run],
  )

  return {
    state,
    lines: { asks, entries, facts, unread, ready },
    actions: {
      onOpen,
      lines: lines.actions,
      onPromise: (value) => setState((now) => (now ? { ...now, promise: value } : now)),
      onNoDate: (on) => setState((now) => (now ? { ...now, noDate: on } : now)),
      onSend: () => onSend(),
      onSendAsOrder: () => onSend('ORDER'),
      onAnyway: (override) => {
        const asked = latest.current.state?.anyway
        if (asked && !latest.current.state?.busy) run({ body: asked.body, sent: asked.sent }, override)
      },
      onAnywayClose: () => setState((now) => (now && !now.busy ? { ...now, anyway: null } : now)),
      onClose: () => setState((now) => (now?.busy ? now : null)),
    },
  }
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

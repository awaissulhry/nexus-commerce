'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CHECK_ISSUE, OVERRIDE_ISSUE, tickPasses } from '@nexus/factory-domain/core/overrides'
import { addressesNow, addressOfIssue, type AddressShown } from '@nexus/factory-domain/parties/address-approval'
import type { SizePick } from '@nexus/factory-domain/sales/other-products/planned-sizes'
import type { OptionPick } from '@nexus/factory-domain/sales/portal-ordering/option-picks'
import type { ApiClient } from '../../../../lib/api/client'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { Locale } from '../../../../lib/i18n/locales'
import { productRowsOf } from '../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import { codeNowOf, type LineAsk } from '../confirm-row/model'
import { useConfirmLines, type ConfirmLinesActions } from '../confirm-row/use-lines'
import { confirmWhyOf, type LineWhy, type SentLines } from '../confirm-row/why'
import { readOtherRows, type ConfirmAnswer, type ConfirmBody, type OtherRows } from './api'
import { confirmBodyOf, confirmHeldOf, linesAskedOf, promiseProblemOf, promiseStartOf } from './confirm-model'
import { lookAtConfirm, type Ahead, type ChoiceAsked, type ConfirmLook, type Question, type SizeAsked } from './look-api'
import { addressesNamed, unreadAddressesOf } from './new-addresses'
import { answersBody, choiceKey, choicesShown, NO_ANSWERS, offerAnswers, openCount, pressedChoice, questionsShown, sizeKey, sizesShown, withLate, type ChoiceShown, type ConfirmAnswers, type Pick as SizePicked } from './questions'

/** A Confirm as it went: its body, and which line stands at each place of it (a refusal names the place). */
interface SentConfirm {
  readonly body: Omit<ConfirmBody, 'version'>
  readonly sent: SentLines
}

/** The Confirm window's state: the promised day, the questions of the look and their answers, a send running, its refusal in words; its lines are beside it (`lines`). */
export interface ConfirmState {
  /** owb-of5 step 4: the promised day (YYYY-MM-DD; empty until filled in). */
  promise: string
  /** owr-s2-ov2a (BLOCKS A14): "No date yet" — the order is confirmed with no promised day. */
  noDate: boolean
  /** PR-3 (B8): the person typed a day or pressed the act — only then does the promised day's field say its problem. Absent: not yet. */
  touched?: boolean
  busy: boolean
  failed: string | null
  /** What the window was opened for: the order, or first an offer of it (absent: the order). */
  as?: 'ORDER' | 'QUOTE'
  /** Session 2 PR 4: why, each at its line; absent: nothing more is known. */
  why?: readonly LineWhy[]
  /** What the server would ask of this very body, read before the press; null: being read (or a line still lacks something). */
  look: ConfirmLook | null
  /** The body changed and is being looked at again: the questions of before stay drawn, the press waits. */
  reading: boolean
  /** Every size question asked so far: an answered one stays with its pick. */
  sizes: readonly SizeAsked[]
  /** The same for a choice that a product wants first. */
  choices?: readonly ChoiceShown[]
  answers: ConfirmAnswers
  /** The new delivery addresses as they stand above the button: the press names these, and no other. */
  addresses: readonly AddressShown[]
  /** A press was refused for an address nobody had read, or one that changed since: the window says to read it first. */
  readAddress?: boolean
}

/** The lines the window asks (confirm-row); `ready` false: what the server says of them is being read. */
export type ConfirmOrderLines = Pick<ReturnType<typeof useConfirmLines>, 'entries' | 'facts' | 'unread'> & { readonly asks: readonly LineAsk[]; readonly ready: boolean }

export interface ConfirmActions {
  onOpen?: () => void
  /** "Send me an offer first": the same window for a quote; what only an order asks (an address, their order number) is not asked. */
  onOpenQuote?: () => void
  lines?: ConfirmLinesActions
  onPromise?: (value: string) => void
  /** owr-s2-ov2a (A14): "No date yet" ticked or not. */
  onNoDate?: (on: boolean) => void
  /** The size picked for the customer's words, at its line. */
  onPick?: (asked: SizeAsked, pick: SizePicked) => void
  /** A value pressed where a product wants a choice first. */
  onChoose?: (asked: ChoiceAsked, valueId: string) => void
  onTick?: (code: string, on: boolean) => void
  /** The words for the stops that need some; the customer's own order number. */
  onWords?: (words: string) => void
  onNumber?: (number: string) => void
  /** The factory's first size lists were made from here: every size is looked at anew. */
  onSizesMade?: () => void
  onSend?: () => void
  /** A made-to-measure order as a quote first. */
  onSendAsQuote?: () => void
  onClose?: () => void
}

const NO_ASKS: readonly LineAsk[] = []

/** How long a typed change waits before the server is asked again (a pick or a new line asks at once enough). */
const LOOK_AFTER_MS = 250
/** A look that could not be read never stops the press: the server asks then, and its questions come into this same window. */
/** The look did not come: the window says so, and never that all is clear. The press still asks what is missing. */
const NOT_CHECKED: ConfirmLook = Object.freeze({ usualDay: null, sizes: [], questions: [], notes: [], newAddresses: [], lineAddresses: [], held: null, ahead: [], unread: true }) as ConfirmLook
const NOTHING_SEEN: ConfirmLook = Object.freeze({ usualDay: null, sizes: [], questions: [], notes: [], newAddresses: [], lineAddresses: [], held: null, ahead: [] }) as ConfirmLook

/**
 * owb-of5 step 4 — the ONE Confirm window's state and its send: the draft page, the orders sheet, Incoming and Today open the same window
 * (ConfirmOrderWindow), each through this hook. `send` is the host's door (`POST /sales/order-requests/:id/confirm`: send if still a draft +
 * accept). Everything the server would ask is read BEFORE the press (`POST …/confirm/look`, the same body, nothing written) and answered in this
 * one window: the size of the customer's words at its line, a tick for each normal stop, words only where somebody decides. The press waits
 * until every question has its answer; a stop that came up only with the press joins the others here, never a second window. The day starts
 * as the factory's usual day (read from its last orders), else the day the customer wants.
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
}): { state: ConfirmState | null; lines: ConfirmOrderLines; ahead: readonly Ahead[]; actions: ConfirmActions } {
  const { api, record, companyId, customerId, mayMake, locale, today, send, onDone } = input
  const [state, setState] = useState<ConfirmState | null>(null)
  const open = state !== null
  const openedFor = state?.as ?? 'ORDER'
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
  const lines = useConfirmLines({ api, companyId, customerId, asks, mayMake: others?.mayMake ?? false, locale, keepAs: requestId === null ? null : `${requestId}:${version}` })
  const { entries, facts, unread } = lines
  const ready = others !== null

  const latest = useRef({ record, state, send, onDone, onReread: input.onReread, asks, entries, facts, ready, openLines: lines.open })
  latest.current = { record, state, send, onDone, onReread: input.onReread, asks, entries, facts, ready, openLines: lines.open }

  const { start } = lines
  const openAs = useCallback((as: 'ORDER' | 'QUOTE') => {
    const current = latest.current.record
    if (!current) return
    start()
    // An offer may go without a day: it is said only when one is typed or wanted.
    const promise = promiseStartOf(current.request.requestedDate, today)
    setState({ as, promise, noDate: as === 'QUOTE' && promise === '', busy: false, failed: null, look: null, reading: true, sizes: [], answers: NO_ANSWERS, addresses: [] })
  }, [start, today])
  const onOpen = useCallback(() => openAs('ORDER'), [openAs])
  const onOpenQuote = useCallback(() => openAs('QUOTE'), [openAs])

  // ---- what stands in the way, all of it, from the first moment: also while a line still asks its product. Back from the page where one of them
  // was solved (it opens beside this window, nothing typed here is lost), it is asked again.
  const [ahead, setAhead] = useState<readonly Ahead[]>([])
  const [back, setBack] = useState(0)
  useEffect(() => {
    if (!open || requestId === null || version === null) return setAhead([])
    const abort = new AbortController()
    lookAtConfirm(api, requestId, { version, as: openedFor }, abort.signal).then((look) => setAhead(aheadShown(look.ahead)), () => undefined)
    return () => abort.abort()
  }, [api, open, requestId, version, back, openedFor])
  const waits = ahead.length > 0
  useEffect(() => {
    if (!open || !waits) return
    const again = () => setBack((now) => now + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [open, waits])

  // ---- the look: the same body, before the press ------------------------------------------------------------------------------------
  const held = open && ready ? confirmHeldOf(asks, entries, facts) : null
  const built = useMemo(() => (open && record && ready && held === null ? confirmBodyOf(asks, entries, facts, record.seesPrices) : null), [open, record, ready, held === null, asks, entries, facts])
  const bodyKey = built ? JSON.stringify(built.body) : null
  const picks = state?.answers.picks
  const picksKey = state && picks ? JSON.stringify([picks, answersBody(null, [], state.answers, state.choices).optionPicks ?? []]) : ''
  // Another product or colour on a line: its size is asked anew.
  const lastBody = useRef<string | null>(null)
  useEffect(() => {
    if (bodyKey === null || !api || requestId === null || version === null || !built) {
      setState((now) => (now && !now.reading ? { ...now, reading: true } : now))
      return
    }
    const fresh = lastBody.current !== bodyKey
    lastBody.current = bodyKey
    setState((now) => (now ? { ...now, reading: true, ...(fresh ? { sizes: [], choices: [] } : {}) } : now))
    const abort = new AbortController()
    const before = latest.current.state
    const { sizePicks: sent = [], optionPicks: taken = [] } = answersBody(null, fresh ? [] : (before?.sizes ?? []), before?.answers ?? NO_ANSWERS, fresh ? [] : before?.choices)
    const timer = setTimeout(() => {
      lookAtConfirm(api, requestId, { version, ...built.body, as: openedFor, ...(sent.length > 0 ? { sizePicks: sent } : {}), ...(taken.length > 0 && openedFor === 'ORDER' ? { optionPicks: taken } : {}) }, abort.signal).then(
        (look) => setState((now) => (now ? seen(now, look, sent, latest.current.record?.request.requestedDate, today, taken) : now)),
        (error: unknown) => {
          if (abort.signal.aborted) return
          if (isApiError(error) && error.kind === 'conflict') latest.current.onReread?.()
          setState((now) => (now ? notChecked(now, fresh) : now))
        },
      )
    }, LOOK_AFTER_MS)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
    // `built` is said by `bodyKey`: the same body is looked at once.
  }, [api, requestId, version, bodyKey, picksKey, today, back, openedFor])

  // owr-s2-ov2a: one send for the window's act and "As a quote".
  const run = useCallback((confirm: SentConfirm) => {
    const { send: door, onDone: done } = latest.current
    setState((now) => (now ? { ...now, busy: true, failed: null, why: [], readAddress: false } : now))
    door(confirm.body).then(
      (answer) => {
        setState(null)
        done(answer.made)
      },
      (error: unknown) => {
        const met = lateQuestionsOf(error, confirm.body.override?.codes ?? [])
        // What the window asked or said already and the server says again is no new question: then it is said that it did not go.
        const before = latest.current.state?.look?.questions ?? []
        const late = met && met.some((question) => !before.some((own) => own.code === question.code)) ? met : null
        const unread = unreadAddressesOf(error)
        // gh-s1-quote (glitch hunt 12-07, D6): our own words per kind (the API's message is English, for logs); a conflict reads the
        // draft again, so the next Confirm sends its new version.
        const failed = late ? null : confirmProblemOf(error)
        if (failed === 'cf.changed') latest.current.onReread?.()
        // The same body is not looked at twice by itself: a refusal looks again, so the next press goes with what is true now.
        if (failed === 'cf.changed' || unread.length > 0) setBack((now) => now + 1)
        const { asks: asked, entries: typed, openLines } = latest.current
        const why = failed ? confirmWhyOf(error, confirm.sent, asked.map((ask) => ({ id: ask.id, seq: ask.seq, code: codeNowOf(ask, typed, latest.current.facts) }))) : []
        // A line that went as it is and was refused asks its product and colour after all.
        openLines(asked.filter((ask) => ask.mayChange && why.some((entry) => entry.lineId === ask.id)).map((ask) => ask.id))
        setState((then) => (then ? afterRefusal(then, { late: late ?? [], unread, failed, why }) : then))
      },
    )
  }, [])

  const onSend = useCallback(
    (as: 'ORDER' | 'QUOTE' = 'ORDER') => {
      const { record: current, state: now, asks: asked, entries: typed, facts: known, ready: read } = latest.current
      if (!current || !now || now.busy || !read) return
      // PR-3 (B8): a press shows the promised day's problem at its field (nothing is sent while it stands).
      if (!now.touched) setState((then) => (then ? { ...then, touched: true } : then))
      if (promiseProblemOf(now.promise, today, now.noDate) || confirmHeldOf(asked, typed, known)) return
      // A question still open, or not read yet: the window says it, nothing goes. An offer does not wait for a choice of its product: it is made on the offer.
      if (now.look === null || now.reading || now.look.held !== null || openCount(now.sizes, questionsShown(now.look, now.answers, now.sizes), now.answers, as === 'QUOTE' ? [] : now.choices) > 0) return
      const { body, sent } = confirmBodyOf(asked, typed, known, current.seesPrices)
      const answers = answersBody(now.look, now.sizes, now.answers, now.choices)
      run({ body: { ...body, ...addressesNamed(now.addresses), as, ...(as === 'QUOTE' ? offerAnswers(answers) : answers), promiseDate: now.noDate ? null : now.promise.trim() }, sent })
    },
    [today, run],
  )
  const answer = (over: (answers: ConfirmAnswers) => Partial<ConfirmAnswers>) => setState((now) => (now ? { ...now, answers: { ...now.answers, ...over(now.answers) } } : now))

  return {
    state,
    lines: { asks, entries, facts, unread, ready },
    ahead,
    actions: {
      onOpen,
      onOpenQuote,
      lines: lines.actions,
      onPromise: (value) => setState((now) => (now ? { ...now, promise: value, touched: true } : now)),
      onNoDate: (on) => setState((now) => (now ? { ...now, noDate: on } : now)),
      onPick: (asked, pick) => answer((answers) => ({ picks: { ...answers.picks, [sizeKey(asked)]: pick } })),
      onChoose: (asked, valueId) => answer((answers) => ({ chosen: pressedChoice(asked, answers, valueId, latest.current.state?.choices ?? []) })),
      onTick: (code, on) => answer((answers) => ({ ticks: { ...answers.ticks, [code]: on } })),
      onWords: (words) => answer(() => ({ words })),
      onNumber: (number) => answer(() => ({ number })),
      onSizesMade: () => {
        lastBody.current = null
        setBack((now) => now + 1)
      },
      onSend: () => onSend('ORDER'),
      onSendAsQuote: () => onSend('QUOTE'),
      onClose: () => setState((now) => (now?.busy ? now : null)),
    },
  }
}

/** What the window lists: a line that lacks something says it at the line itself. */
export const aheadShown = (ahead: readonly Ahead[]): readonly Ahead[] => ahead.filter((entry) => entry.code !== 'HELD')

/** A look that arrived: its questions, and the day while nobody typed one. A pick the server still asks about (a size this colour does not have) is taken off. */
export function seen(now: ConfirmState, look: ConfirmLook, sent: readonly SizePick[], requested: string | null | undefined, today: string, taken: readonly OptionPick[] = []): ConfirmState {
  const refused = new Set(look.sizes.map(sizeKey).filter((key) => sent.some((pick) => sizeKey(pick) === key)))
  const picks = Object.fromEntries(Object.entries(now.answers.picks).filter(([key]) => !refused.has(key)))
  const again = new Set((look.choices ?? []).map(choiceKey).filter((key) => taken.some((pick) => choiceKey(pick) === key)))
  const chosen = Object.fromEntries(Object.entries(now.answers.chosen ?? {}).filter(([key]) => !again.has(key)))
  const promise = now.touched || now.noDate ? now.promise : (look.usualDay?.day ?? promiseStartOf(requested, today))
  const answers: ConfirmAnswers = { ...now.answers, picks, ...(now.answers.chosen ? { chosen } : {}) }
  return { ...now, look, reading: false, sizes: sizesShown(now.sizes, look), choices: choicesShown(now.choices ?? [], look, answers), answers, promise, addresses: look.newAddresses }
}

/** The window after a refusal: its questions beside the others, and an address nobody had read, or that changed since, above the button. */
export function afterRefusal(then: ConfirmState, refusal: { readonly late: readonly Question[]; readonly unread: readonly AddressShown[]; readonly failed: string | null; readonly why: readonly LineWhy[] }): ConfirmState {
  return { ...then, busy: false, look: withLate(then.look ?? NOTHING_SEEN, refusal.late), failed: refusal.failed, why: refusal.why, addresses: addressesNow(then.addresses, refusal.unread), readAddress: refusal.unread.length > 0 }
}
/**
 * A look that did not come: the window says so. What stands above the button stays: the press names it, and the server asks the rest. What a
 * refusal of this very body asked stays too (`fresh`: another body, its questions are not these).
 */
export const notChecked = (now: ConfirmState, fresh: boolean): ConfirmState => ({ ...now, look: { ...NOT_CHECKED, questions: fresh ? [] : (now.look?.questions ?? []) }, reading: false })

/** The questions of a refusal that came only with the press; null: another refusal (or one that was answered and still refused). */
export function lateQuestionsOf(error: unknown, passed: readonly string[]): Question[] | null {
  if (!isApiError(error) || error.status !== 409 || error.issues.length === 0) return null
  const rest = error.issues.filter((issue) => addressOfIssue({ path: issuePath(issue), message: issue.message }) === null) // an address stands above the button
  const questions = rest.map((issue): Question | null => {
    const path = issuePath(issue)
    const [kind, code] = [path.slice(0, path.indexOf('/') + 1), path.slice(path.indexOf('/') + 1)]
    if (code === '' || passed.includes(code) || (kind !== OVERRIDE_ISSUE && kind !== CHECK_ISSUE)) return null
    return { code, words: issue.message ?? '', answer: kind === CHECK_ISSUE ? 'STOP' : tickPasses(code) ? 'TICK' : 'WORDS' }
  })
  return questions.every((question) => question !== null) ? (questions as Question[]) : null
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

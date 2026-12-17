'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors' // F-OC fx4: an ask that still waits is no failure
import { getStyle, type StyleDetail } from '../../quotes/api'
import { getLeathers } from '../../../products/styles/api' // owr-s2-f2b: a model's leathers (the window's Material)
import { applyAmendment, listStylesForOrder, NOTHING_FOLLOWED, previewAmendment, type AmendPreview, type Order } from '../api'
import { ADD_LINE_EMPTY, addLineHeldOf, newLineOf, styleIdOf, type AddLineState } from './add-line' // owr-s2-f2b (finish row 6) · owr-s2-addline: the model value
import { modelValueOf } from '../../../../lib/order-lines/model' // owr-s2-addline
import { applyPricedChange, type Freeze } from '../depth/api'
import { frozenOffer, frozenProblemsOf, PRICED_EMPTY, pricedBodyOf } from '../depth/model'
import { readProblem, writeProblem, type OrderAbilities } from '../model'
import { askRevisedOrder, askTargetOf, type AskReach } from './revised-order-ask' // F-OC-201: the customer's new yes, asked on the revision
import { rowAnchor } from './dock/discuss'
import { changedBy } from './live'
import {
  addLines,
  addSize,
  askDefaultOf,
  bodyLinesOf,
  customerQuestionOf,
  draftKeyOf,
  EMPTY_HISTORY,
  haveLinesOf,
  isEmptyDraft,
  newLineKey,
  putBack,
  rebaseDraft,
  removeLine,
  savedNotice,
  setCell,
  setNewLine,
  setPrice,
  setText,
  takeTheirs,
  undoLast,
  withoutClash,
  type Clash,
  type DraftHistory,
  type NewLine,
} from './lines-draft'
import { cellId, priceCellId, serverFiguresOf } from './lines-table'
import { leavingHrefOf } from './leave-guard' // F-OL-07
import type { LinesTabActions, LinesTabModel, MovedState, ReviewState } from './lines-tab-model'
import type { RecordActsBase } from './record-model'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-ov-b2 (B45)
import { overrideWarningsOf } from '../../../../lib/window-shell/override'

/**
 * F-OL-03 (Order LINES lane, plan v2 §1; 10-design-tab §11, §12, §15; 18-lead-settles F10, F22, F25, F31) — the Lines tab's container:
 * the draft of MY changes (always there, an undo stack of its steps), its rebase when another person saves (my cells kept, the
 * moved lines named, a cell both changed waits for Keep mine / Take theirs), "Review and save" (the server's preview of THIS draft,
 * Why optional, ONE tick "Ask {customer} to accept the new order", the extra cut pieces pre-picked "Leave the cut pieces to production" (owr-s1-s7-2: LEFTOVER's true words), the words
 * for the customer), and ONE save: the amendment with the order's version — or, frozen by a company rule, the priced change in the
 * SAME window (fee optional, 0 allowed) — then the ask (`POST /approvals-out` REVISED_ORDER; a failure never undoes the save: "Ask
 * again") and the words in the order's conversation. A 409 reads the order again, rebases and says so inside the window. Also: the
 * order's own style search for Add a style, + Add a colour, the line's options window and the doors that land on a box. Mounted by
 * OrderRecord.tsx; the view draws what it returns and fetches nothing.
 */

export interface LinesDraftInput extends RecordActsBase {
  readonly order: Order | null
  readonly can: OrderAbilities
  /** The company's freeze rules as read (the priced path; the locks). */
  readonly freeze: Freeze | null
  /** The office person's language (who saved meanwhile, in words). */
  readonly language: 'it' | 'en'
  /** Show the Lines tab (the container writes the address; nothing when it shows). */
  readonly showLines: () => void
  /** The page's one focus (an element by its id, once it is drawn). */
  readonly focus: (id: string) => void
  /** Today's options window of one saved line (OrderLineOptions, its own container); null: none. */
  readonly options: (lineId: string, onClose: () => void) => ReactNode
  /** F-OL-07: go to an in-app address (the router's push) — after "Leave and discard". */
  readonly go: (href: string) => void
}

const REVIEW_EMPTY = { phase: 'reading', preview: null, problem: null, words: '', ask: null, tell: { words: '' }, extraOutcome: null, fee: '', changedMeanwhile: false } as const
/** F-OL-09: the server's figures of the draft are asked this long after the last edit (one call at a time; a stale answer dropped). */
const FIGURES_AFTER_MS = 600

export function useLinesDraft(input: LinesDraftInput): { model: LinesTabModel; actions: LinesTabActions; hasDraft: () => boolean; /** gh-s1-lines (B11) */ leaveTo: (href: string) => void } {
  const { api, orderId, current, write, setNotice, load, order, can, freeze, language, showLines, focus, options, go } = input
  const [history, setHistoryState] = useState<DraftHistory>(EMPTY_HISTORY)
  const historyRef = useRef(history)
  const setHistory = useCallback((next: DraftHistory | ((known: DraftHistory) => DraftHistory)) => {
    const value = typeof next === 'function' ? next(historyRef.current) : next
    historyRef.current = value
    setHistoryState(value)
  }, [])
  const [clashes, setClashes] = useState<readonly Clash[]>([])
  const [moved, setMoved] = useState<MovedState | null>(null)
  const [styles, setStyles] = useState<Record<string, StyleDetail | null | undefined>>({})
  const [unlisted, setUnlisted] = useState<ReadonlySet<string>>(new Set())
  const [review, setReviewState] = useState<ReviewState | null>(null)
  const reviewRef = useRef<ReviewState | null>(null)
  const setReview = useCallback((next: ReviewState | null | ((known: ReviewState | null) => ReviewState | null)) => {
    const value = typeof next === 'function' ? next(reviewRef.current) : next
    reviewRef.current = value
    setReviewState(value)
  }, [])
  const [addLine, setAddLine] = useState<AddLineState | null>(null) // owr-s2-f2b
  const [addColour, setAddColour] = useState<{ styleId: string } | null>(null)
  // F-OC-201: the ask that could not be sent — its revision and the question, for "Ask again".
  const [askFailed, setAskFailed] = useState<{ readonly amendmentId: string; readonly question: string } | null>(null)
  // gh-s1-lines (glitch hunt 12-07, B10): "Ask again" is held while its ask runs (a second press sent it twice). Every end of the ask sets
  // askFailed (null when it went, a new failure when not), so that change ends the busy state.
  const [askingAgain, setAskingAgain] = useState(false)
  useEffect(() => setAskingAgain(false), [askFailed])
  const [optionsFor, setOptionsFor] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // F-OL-09: the last preview of a draft (its key): the table's server figures while it is THIS draft's.
  const [seen, setSeen] = useState<{ readonly key: string; readonly preview: AmendPreview } | null>(null)
  const searchSeq = useRef(0)
  const askingStyles = useRef(new Set<string>())

  // ---- two people: the order the draft is typed on; another person's save rebases the draft on the fresh order (10 §15) ----
  const baseRef = useRef<Order | null>(null)
  const version = order?.version ?? null
  useEffect(() => {
    if (!order) return
    const base = baseRef.current
    baseRef.current = order
    if (!base || base.version === order.version || isEmptyDraft(historyRef.current.draft)) return
    const rebased = rebaseDraft(base, order, historyRef.current.draft)
    setHistory((known) => ({ draft: rebased.draft, undo: known.undo.map((entry) => rebaseDraft(base, order, entry).draft), last: null }))
    setClashes((known) => [...known.filter((clash) => rebased.clashes.every((entry) => entry.lineId !== clash.lineId || JSON.stringify(entry.field) !== JSON.stringify(clash.field))), ...rebased.clashes])
    const by = changedBy(order.lastChange, ['order'], language)
    if (rebased.moved.length > 0 || rebased.gone.length > 0) setMoved({ by: by.name, at: by.at ?? new Date().toISOString(), lineIds: rebased.moved, gone: rebased.gone })
    if (reviewRef.current) setReview((known) => (known ? { ...known, changedMeanwhile: true } : known))
    // The order's version is the only thing this follows (a new read of the same version changes nothing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])

  // ---- Review and save: the preview of THIS draft (asked when the window opens and whenever the draft or the version moves) ----
  const reviewOpen = review !== null
  const key = order ? draftKeyOf(history.draft, order) : null
  const asking = useRef<string | null>(null)
  useEffect(() => {
    if (!reviewOpen || !key || !order) return
    if (asking.current === key) return
    const known = reviewRef.current
    if (known && known.key === key && known.phase !== 'failed') return
    asking.current = key
    setReview((open) => (open ? { ...open, key, phase: 'reading', preview: null, problem: null } : open))
    previewAmendment(api, orderId, { version: order.version, lines: bodyLinesOf(historyRef.current.draft, order) })
      .then((preview) => {
        setSeen({ key, preview }) // F-OL-09: the table's figures too
        setReview((open) => {
          if (!open || open.key !== key) return open
          // Pieces already cut beyond the new figures: "Leave the cut pieces to production" (owr-s1-s7-2: LEFTOVER's true words) picked for you (never "put in stock").
          const extraOutcome: ExtraOutcome | null = open.extraOutcome ?? ((preview.workOrders?.extra.length ?? 0) > 0 ? 'LEFTOVER' : null)
          return { ...open, phase: 'ready', preview, problem: null, extraOutcome }
        })
      })
      .catch((error: unknown) => {
        const words = writeProblem(error)
        setReview((open) => (open && open.key === key ? { ...open, phase: 'failed', preview: null, problem: words, changedMeanwhile: open.changedMeanwhile || words.reload } : open))
        if (words.reload) void load()
      })
      .finally(() => {
        if (asking.current === key) asking.current = null
      })
  }, [reviewOpen, key, api, orderId, order, load, setReview])

  // ---- F-OL-09: honest money while editing — the preview of THIS draft, asked in the background for a price reader (Sales reads no
  // money: nothing asked), 600 ms after the last edit; its figures replace the table's client estimate once they are back (the
  // estimate only fills the gap). Review's own preview gives them too. A refused draft keeps the estimate (Review says why). ----
  const seenKey = seen?.key ?? null
  const draftEmpty = isEmptyDraft(history.draft)
  const figuresSeq = useRef(0)
  useEffect(() => {
    if (!can.price || !order || !key || draftEmpty || reviewOpen || seenKey === key) return
    const timer = setTimeout(() => {
      const mine = ++figuresSeq.current
      previewAmendment(api, orderId, { version: order.version, lines: bodyLinesOf(historyRef.current.draft, order) })
        .then((preview) => mine === figuresSeq.current && setSeen({ key, preview }))
        .catch(() => undefined) // the estimate stays; Review asks again and says why
    }, FIGURES_AFTER_MS)
    return () => clearTimeout(timer)
  }, [can.price, order, key, draftEmpty, reviewOpen, seenKey, api, orderId])
  const figures = can.price && order && seen && seen.key === key ? serverFiguresOf(seen.preview, order) : null
  // ---- end F-OL-09

  // ---- F-OL-07 (D-k, W2): leaving the order with changes asks first — an in-app link to another page (another order too) waits for
  // "Leave and discard"; a tab of this order keeps the draft and asks nothing; closing the browser tab asks through the browser, on
  // every tab of the order (the save bar's own guard lives on Lines only). Back / forward are the browser's and are not held. ----
  const [leaving, setLeaving] = useState<string | null>(null)
  useEffect(() => {
    if (draftEmpty) return
    const onClick = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      const href = leavingHrefOf(event, anchor instanceof HTMLAnchorElement ? { href: anchor.href, target: anchor.target, download: anchor.hasAttribute('download') } : null, window.location)
      if (!href) return
      // Before the link's own handler (the router's): the capture phase on the window, then nothing else hears the click.
      event.preventDefault()
      event.stopPropagation()
      setLeaving(href)
    }
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [draftEmpty])
  const discard = () => {
    setHistory(EMPTY_HISTORY)
    setClashes([])
    setMoved(null)
    setReview(null)
  }
  // ---- end F-OL-07

  // ---- the line's options window (today's container) ----
  const optionsNode = optionsFor ? options(optionsFor, () => setOptionsFor(null)) : null

  /** The style a card or a new row needs (its sizes, colourways, offered sizes): read once. */
  const readStyle = useCallback(
    (styleId: string) => {
      if (askingStyles.current.has(styleId)) return
      askingStyles.current.add(styleId)
      getStyle(api, styleId)
        .then((style) => setStyles((known) => ({ ...known, [styleId]: style })))
        .catch(() => setStyles((known) => ({ ...known, [styleId]: null })))
    },
    [api],
  )

  /** A door lands on a row: the Lines tab, then its first box (or its price box), else the row itself. */
  const land = (lineId: string | null, box: 'first' | 'price') => {
    showLines()
    const value = current.current
    if (!value) return
    const line = (lineId ? value.lines.find((entry) => entry.id === lineId) : null) ?? value.lines.find((entry) => entry.kind === 'SIZE_GRID' && !entry.closedShort) ?? value.lines.find((entry) => entry.kind !== 'FEE') ?? null
    if (!line) return
    const firstSize = line.sizes.find((size) => size.size !== null)?.size ?? null
    const typeable = can.manage && line.kind === 'SIZE_GRID' && !line.closedShort && !historyRef.current.draft.lines[line.id]?.removed
    if (typeable && box === 'price' && can.price) focus(priceCellId(line.id))
    else if (typeable && firstSize) focus(cellId(line.id, firstSize))
    else focus(rowAnchor('SalesOrderLine', line.id))
  }

  /** The new rows a style adds (its active colourways picked), and the size columns its card shows from now on. */
  const newRows = (style: StyleDetail, colourwayIds: readonly string[], copy: Readonly<Record<string, number>> = {}): NewLine[] =>
    style.colourways
      .filter((colourway) => colourwayIds.includes(colourway.id) && colourway.status === 'ACTIVE')
      .map((colourway) => ({ key: newLineKey(style.id, colourway.id), styleId: style.id, colourwayId: colourway.id, colour: `${colourway.code} · ${colourway.name}`, style: { code: style.code, name: style.name }, sizes: Object.fromEntries(Object.entries(copy).filter(([size, pieces]) => pieces > 0 && colourway.offeredSizes.includes(size))), price: '', description: '', note: '' }))

  const addRows = (style: StyleDetail, rows: readonly NewLine[]) => {
    const value = current.current
    if (!value || rows.length === 0) return
    const shown = new Set(value.lines.filter((line) => line.styleId === style.id).flatMap((line) => line.sizes.flatMap((size) => (size.size === null ? [] : [size.size]))))
    const offered = [...new Set(rows.flatMap((row) => style.colourways.find((entry) => entry.id === row.colourwayId)?.offeredSizes ?? []))]
    const columns = (offered.length > 0 ? offered : style.sizes).filter((size) => !shown.has(size))
    setHistory((known) => addLines(known, value, rows, columns.length > 0 ? { [style.id]: columns } : {}))
    setStyles((known) => ({ ...known, [style.id]: style }))
    const first = rows[0]!
    const firstSize = style.colourways.find((entry) => entry.id === first.colourwayId)?.offeredSizes[0] ?? style.sizes[0]
    if (firstSize) focus(cellId(first.key, firstSize))
  }

  // ---- the save ----
  const save = (reason: string | undefined, question: string, override?: OverrideInput) => {
    const open = reviewRef.current
    const draft = historyRef.current.draft
    if (!open?.preview || open.phase !== 'ready') return
    const frozen = open.preview.ok ? [] : frozenProblemsOf(open.preview.problems)
    // owr-ov-b2 (BLOCKS B45): locked for good and passable — the plain change, "Change anyway" with the kit's reason (never priced).
    const priced = frozen.length > 0 && open.preview.frozenPassable !== true && frozenOffer(frozen, freeze) === 'priced'
    const ask = priced ? true : (open.ask ?? askDefaultOf(open.preview, can.price))
    const idempotency = newIdempotencyKey()
    void write(
      async () => {
        const value = current.current
        if (!value) return null
        const lines = bodyLinesOf(draft, value)
        const extra = (open.preview?.workOrders?.extra.length ?? 0) > 0 && open.extraOutcome ? { extraOutcome: open.extraOutcome } : {}
        setSaving(true)
        try {
          const done = priced
            ? await applyPricedChange(api, orderId, { ...pricedBodyOf({ ...PRICED_EMPTY, fee: can.price ? open.fee : '' }, { lines }, can.price), version: value.version, ...(reason ? { reason } : {}), ...extra, askCustomer: true, ...(override ? { override } : {}) /* s2-lines-tabs */ }, idempotency)
            : await applyAmendment(api, orderId, { version: value.version, lines, ...(reason ? { reason } : {}), ...extra, askCustomer: ask, ...(override ? { override } : {}) }, idempotency)
          // The draft empties BEFORE the answered order lands, so the order is never "rebased" on my own save.
          setHistory(EMPTY_HISTORY)
          setClashes([])
          setMoved(null)
          setReview(null)
          // F-OC-201 (L5, R1): the ask on the REVISION the save made — a plain change with the tick, a priced change always (nobody else
          // asks it); its failure never undoes the save. F-OL-08: the question in the customer's language (the words typed, else the
          // default in the order's language), never the office's. F-OC-304: the notice says where the ask went, once it went.
          const target = askTargetOf(done)
          const reach = ask && target ? await askCustomer(target, customerQuestionOf(value, question), value) : null
          // gh-s1-ask-links (B1): no e-mail went — the link, once, in the notice (asked in the portal all the same).
          if (reach !== 'waits') setNotice({ tone: 'success', words: savedNotice(done.workOrders, reach?.reach ?? null, value.party?.legalName ?? ''), ...(reach?.reach === 'link' ? { linkOnce: reach.url } : {}) })
          // owr-s2-42 (item 4, the S2 lead's review; prototype rec.js leSave: the words go with the ask ONLY — `say(id, words || …)` when
          // the tick is on): no second message in the order's conversation; the window has no conversation tick.
          return done.order
        } catch (error) {
          // owr-ov-b2 (BLOCKS B45): refused only by a freeze rule's lock for good — "Change anyway" asks why (the kit's window).
          const warnings = overrideWarningsOf(error)
          if (warnings) {
            setReview((known) => (known ? { ...known, anyway: { warnings, reason, question } } : known))
            return null
          }
          const words = writeProblem(error)
          if (words.key === 'problem.write.moved') {
            // Someone saved meanwhile: the order is read again (the draft rebased), the window says so and asks its preview again.
            setReview((known) => (known ? { ...known, changedMeanwhile: true } : known))
            return null
          }
          setReview((known) => (known ? { ...known, problem: words } : known))
          return null
        } finally {
          setSaving(false)
        }
      },
      null,
      true,
    )
  }

  // F-OC-201: ONE helper asks (revised-order-ask.ts): on the revision, to the confirmation's own recipient (no e-mail: the portal only).
  // F-OC fx4 (the lead's note on fx3): a network retry resends the SAME body with the SAME key (the API answers from its receipt);
  // "Ask again" is a new ask (a new key) — and when the first one did go and still waits (one open ask per revision: 409
  // `conflict`), that is said in words, never "could not be sent" with another "Ask again".
  const askCustomer = async (amendmentId: string, question: string, value: Order): Promise<AskReach | 'waits' | null> => {
    try {
      const reach = await askRevisedOrder(api, value, amendmentId, question, { quotes: can.viewQuotes })
      setAskFailed(null)
      return reach
    } catch (error) {
      if (isApiError(error) && error.code === 'conflict') {
        setAskFailed(null)
        setNotice({ tone: 'info', words: { key: 'changesTab.saved.askedAlready', params: { customer: value.party?.legalName ?? '' } } })
        return 'waits'
      }
      setAskFailed({ amendmentId, question })
      return null
    }
  }


  const order0 = () => current.current
  const actions: LinesTabActions = {
    onCell: (key, size, pieces) => {
      const value = order0()
      if (!value) return
      setHistory((known) => (key.startsWith('new:') ? setNewLine(known, key, { size, pieces }) : setCell(known, value, key, size, pieces)))
    },
    onPrice: (key, text) => {
      const value = order0()
      if (!value) return
      setHistory((known) => (key.startsWith('new:') ? setNewLine(known, key, { price: text }) : setPrice(known, value, key, text)))
    },
    onText: (key, field, text) => {
      const value = order0()
      if (!value) return
      setHistory((known) => (key.startsWith('new:') ? setNewLine(known, key, { field, text }) : setText(known, value, key, field, text)))
    },
    onRemove: (key) => {
      const value = order0()
      if (!value) return
      setHistory((known) => removeLine(known, value, key))
      // From Overview's ⋯ too: the Lines tab with the struck row in view.
      if (!key.startsWith('new:')) {
        showLines()
        focus(rowAnchor('SalesOrderLine', key))
      }
    },
    onPutBack: (lineId) => {
      const value = order0()
      if (!value) return
      setHistory((known) => putBack(known, value, lineId))
    },
    onUndo: () => setHistory((known) => undoLast(known)),
    onDiscard: () => discard(),
    // F-OL-07: Stay keeps every change; Leave and discard empties the draft, then goes where the link pointed.
    onLeaveStay: () => setLeaving(null),
    onLeaveGo: () => {
      const href = leaving
      discard()
      setLeaving(null)
      if (href) go(href)
    },
    onAddSize: (styleId, size) => setHistory((known) => addSize(known, styleId, size)),
    onReadStyle: (styleId) => {
      if (styles[styleId] === undefined) readStyle(styleId)
    },
    // ---- Review and save ----
    onReview: () => {
      // owr-s4-f7 (OFFICE-ORDERS row 23): ⌘S / Ctrl+S again while Review and save is open keeps the window as it is (the words typed in it).
      if (!order || reviewRef.current) return
      setReview({ ...REVIEW_EMPTY, key: '' })
    },
    onReviewClose: () => setReview(null),
    onReviewRetry: () => setReview((known) => (known ? { ...known, key: '', phase: 'reading' } : known)),
    onReviewWords: (text) => setReview((known) => (known ? { ...known, words: text } : known)),
    onReviewAsk: (on) => setReview((known) => (known ? { ...known, ask: on } : known)),
    onReviewTell: (next) => setReview((known) => (known ? { ...known, tell: { ...known.tell, ...next } } : known)),
    onReviewOutcome: (outcome) => setReview((known) => (known ? { ...known, extraOutcome: outcome } : known)),
    onReviewFee: (text) => setReview((known) => (known ? { ...known, fee: text } : known)),
    onSave: ({ reason, question }) => save(reason, question),
    // owr-ov-b2 (BLOCKS B45)
    onSaveAnyway: (override) => {
      const asked = reviewRef.current?.anyway
      if (asked) save(asked.reason, asked.question, override)
    },
    onAnywayClose: () => setReview((known) => (known ? { ...known, anyway: null } : known)),
    onAskAgain: () => {
      if (askingAgain) return
      const value = order0()
      if (value && askFailed !== null) setAskingAgain(true)
      if (value && askFailed !== null) void askCustomer(askFailed.amendmentId, askFailed.question, value).then((reach) => reach && reach !== 'waits' && setNotice({ tone: 'success', words: savedNotice(NOTHING_FOLLOWED, reach.reach, value.party?.legalName ?? ''), ...(reach.reach === 'link' ? { linkOnce: reach.url } : {}) }))
    },
    onAskDismiss: () => setAskFailed(null),
    // ---- two people ----
    onKeepMine: (clash) => setClashes((known) => withoutClash(known, clash)),
    onTakeTheirs: (clash) => {
      const value = order0()
      if (!value) return
      setHistory((known) => takeTheirs(known, value, clash))
      setClashes((known) => withoutClash(known, clash))
    },
    onMovedDismiss: () => setMoved(null),
    // ---- owr-s2-f2b (finish row 6; prototype oplus.js:112-118 laddModal): "Add a line" — the order's styles read once (Your designs /
    // The factory's range), a model picked (its colours and sizes, its leathers), the material, the colour when it has several, the
    // pieces and the sizes in words; ONE draft row added, which Review and save writes (the one amendment path).
    onAddLineOpen: () => {
      const mine = ++searchSeq.current
      setAddLine(ADD_LINE_EMPTY)
      listStylesForOrder(api, orderId)
        .then((list) => mine === searchSeq.current && setAddLine((known) => (known ? { ...known, styles: list } : known)))
        .catch((error: unknown) => mine === searchSeq.current && setAddLine((known) => (known ? { ...known, styles: [], problem: { key: readProblem(error) } } : known)))
    },
    onAddLineClose: () => setAddLine(null),
    onAddLinePick: (styleId) => {
      // owr-s2-addline: the state holds the Model select's value (`style:<id>`, lib/order-lines modelValueOf) — a confirmed order picks styles only.
      if (!styleId) return setAddLine((known) => (known ? { ...known, model: '', style: null, leathers: null, leatherId: '', colourwayId: null } : known))
      setAddLine((known) => (known ? { ...known, model: modelValueOf({ kind: 'STYLE', styleId }), style: null, leathers: null, leatherId: '', colourwayId: null, problem: null } : known))
      Promise.all([getStyle(api, styleId), getLeathers(api, styleId)])
        .then(([style, read]) => {
          setStyles((known) => ({ ...known, [style.id]: style }))
          const leathers = read.leathers.map((entry) => ({ valueId: entry.valueId, name: entry.name }))
          // P (oplus.js:47): the one leather when the model offers only one; else "Not decided yet".
          setAddLine((known) => (known && styleIdOf(known.model) === styleId ? { ...known, style, leathers, leatherId: leathers.length === 1 ? leathers[0]!.valueId : '' } : known))
        })
        .catch((error: unknown) => setAddLine((known) => (known && styleIdOf(known.model) === styleId ? { ...known, leathers: [], problem: { key: readProblem(error) } } : known)))
    },
    onAddLineField: (field, value) => setAddLine((known) => (known ? { ...known, [field]: value } : known)),
    onAddLineAdd: () => {
      const open = addLine
      const value = current.current
      if (!open?.style || !value) return
      if (addLineHeldOf(open, { have: haveLinesOf(value, history.draft), seesPrices: can.price, customer: '' }) !== null) return
      const row = newLineOf(open)
      if (!row) return
      // A colour no price list prices for this customer: who sees prices adds it, and Review says it (the old dialog's rule).
      if (open.styles?.find((entry) => entry.id === row.styleId)?.colourways?.find((entry) => entry.id === row.colourwayId)?.listPriced === false) setUnlisted((known) => new Set([...known, row.colourwayId]))
      setAddLine(null)
      addRows(open.style, [row])
    },
    // ---- + Add a colour: a colour of the card's style not on the order yet; "Copy the sizes of: {colour}" ----
    onAddColourOpen: (styleId) => {
      setAddColour(styleId ? { styleId } : null)
      if (styleId && styles[styleId] === undefined) readStyle(styleId)
    },
    onAddColour: (styleId, colourwayId, copyFrom) => {
      const style = styles[styleId]
      const value = order0()
      if (!style || !value) return
      const draft = historyRef.current.draft
      const source = copyFrom ? value.lines.find((line) => line.id === copyFrom) : null
      const copy: Record<string, number> = source
        ? Object.fromEntries(source.sizes.flatMap((size) => (size.size === null ? [] : [[size.size, draft.lines[source.id]?.sizes?.[size.size] ?? size.quantity]])))
        : { ...(draft.added.find((line) => line.key === copyFrom)?.sizes ?? {}) }
      setAddColour(null)
      addRows(style, newRows(style, [colourwayId], copy))
    },
    onOptions: (lineId) => setOptionsFor(lineId),
    onLand: ({ lineId, box }) => land(lineId, box),
  }

  return {
    model: { draft: history.draft, canUndo: history.undo.length > 0, clashes, moved, styles, unlisted, review, addLine, addColour, askFailed: askFailed !== null, askAgainBusy: askingAgain /* B10 */, options: optionsNode, saving, leaving: leaving !== null, figures },
    actions,
    hasDraft: () => !isEmptyDraft(historyRef.current.draft),
    // gh-s1-lines (glitch hunt 12-07, B11): a page's own move to another address (Make the invoice → the invoice) passes the same leave guard
    // as a link: with changes not saved it asks first ("Leave with n changes not saved?"); none: it goes at once.
    leaveTo: (href: string) => (isEmptyDraft(historyRef.current.draft) ? go(href) : setLeaving(href)),
  }
}

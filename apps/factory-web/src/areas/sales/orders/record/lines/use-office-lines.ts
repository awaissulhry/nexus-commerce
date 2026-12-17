'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-ov-b2 (B45)
import { addRow, setCell } from '../../../../finance/agreed-prices/api'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { isApiError } from '../../../../../lib/api/errors' // F-OC fx4: an ask that still waits is no failure
import type { RowColour } from '../../../../../lib/lines-grid/draft/row-product'
import { isOrderLine, orderGridLinesOf } from '../../../../../lib/lines-grid/order/model'
import { isNewKey, stepOf, typedCellsOf, typedCount, withoutRows, type Typed } from '../../../../../lib/lines-grid/order/typed'
import { ownColumnsOfRecord } from '../../../../../lib/order-lines/model'
import { overrideWarningsOf } from '../../../../../lib/window-shell/override'
import { readStyle, type StyleDetail } from '../../../inquiries/api'
import { applyAmendment, NOTHING_FOLLOWED, previewAmendment, type AmendPreview, type Order } from '../../api'
import { applyPricedChange, type Freeze } from '../../depth/api'
import { frozenOffer, frozenProblemsOf, PRICED_EMPTY, pricedBodyOf } from '../../depth/model'
import { writeProblem, type OrderAbilities } from '../../model'
import { leavingHrefOf } from '../leave-guard' // F-OL-07
import { askDefaultOf, customerQuestionOf, goodsLines, savedNotice } from '../lines-draft'
import { serverFiguresOf } from '../lines-table'
import type { GridPlace, LinesReads, LinesTabActions, LinesTabModel, MovedState, ReviewState } from '../lines-tab-model'
import { changedBy } from '../live'
import type { RecordActsBase } from '../record-model'
import { askRevisedOrder, askTargetOf, type AskReach } from '../revised-order-ask' // F-OC-201: the customer's new yes, asked on the revision
import { coloursOf, keepsALine, keepTargetOf, keptPricesOf, lostOf, officeLinesIn, officeSameOf, ownValuesTyped, rebaseTyped, sameClash, saveBodyOf, withoutCell, type OfficeClash, type SaveBody } from './office-model'

/**
 * F-OL-03, Session 2 PR 4 (O1, O2, D5, D6) — the Lines tab's container: what I typed in the grid and did not save (the steps are the page's
 * own, so they stay while another tab of the order is open); its rebase when another person saves (my cells kept, the lines that moved named,
 * a cell both changed waits for Keep mine / Take theirs); "Review and save" (the server's preview of THIS body, Why optional, ONE tick "Ask
 * {customer} to accept the new order", the cut pieces' outcome, the words for the customer); and ONE save — the amendment at the order's
 * version, or, held by a company rule, the priced change in the SAME window — then what hangs on it: the ask, the prices kept as the agreed
 * ones, the own values of a new line. None of those ever undoes the save: what did not go is said. Mounted by OrderRecord.tsx.
 */
export interface OfficeLinesInput extends RecordActsBase {
  readonly order: Order | null
  readonly can: OrderAbilities
  /** The company's freeze rules as read (the priced path; the locks). */
  readonly freeze: Freeze | null
  /** The office person's language (who saved meanwhile, in words). */
  readonly language: 'it' | 'en'
  /** Show this tab of the order (the container writes the address; nothing when it shows). */
  readonly showTab: (tab: 'lines' | 'files') => void
  /** Today's options window of one saved line (OrderLineOptions, its own container); null: none. */
  readonly options: (lineId: string, onClose: () => void) => ReactNode
  /** F-OL-07: go to an in-app address (the router's push) — after "Leave and discard". */
  readonly go: (href: string) => void
  readonly reads: LinesReads
  /** The tab's own acts (use-lines-reads.ts): the own values of a line just added go through them. */
  readonly readsActs: Pick<LinesTabActions, 'onOwnValue'>
  /** What did not go with a save, in words: "line 2: the agreed price". */
  readonly leftWords: (what: 'agreed' | 'own', seq: number | null) => string
}

const REVIEW_EMPTY = { phase: 'reading', preview: null, problem: null, words: '', ask: null, tell: { words: '' }, extraOutcome: null, fee: '', changedMeanwhile: false } as const
/** F-OL-09: the server's figures of what is typed are asked this long after the last change (a stale answer is dropped). */
const FIGURES_AFTER_MS = 600
const NO_TYPED: Typed = []
const rowsOf = (order: Pick<Order, 'lines'>) => orderGridLinesOf({ lines: officeLinesIn(order, () => null), asks: [] }).rows
const keyOf = (body: Pick<SaveBody, 'lines' | 'lineDetails'>, version: number) => JSON.stringify([version, body.lines, body.lineDetails])
const bodyOf = (body: Pick<SaveBody, 'lines' | 'lineDetails'>) => ({ lines: body.lines, ...(body.lineDetails.length > 0 ? { lineDetails: body.lineDetails } : {}) })

export function useOfficeLines(input: OfficeLinesInput): { model: LinesTabModel; actions: LinesTabActions; /** gh-s1-lines (B11) */ leaveTo: (href: string) => void } {
  const { api, orderId, current, write, setNotice, load, order, can, freeze, language, showTab, options, go, reads, readsActs, leftWords } = input
  const [typed, showTyped] = useState<Typed>(NO_TYPED)
  const typedNow = useRef<Typed>(NO_TYPED)
  const setTyped = useCallback<Dispatch<SetStateAction<Typed>>>((next) => {
    typedNow.current = typeof next === 'function' ? next(typedNow.current) : next
    showTyped(typedNow.current)
  }, [])
  const [clashes, setClashes] = useState<readonly OfficeClash[]>([])
  const [moved, setMoved] = useState<MovedState | null>(null)
  const [review, setReviewState] = useState<ReviewState | null>(null)
  const reviewRef = useRef<ReviewState | null>(null)
  const setReview = useCallback((next: ReviewState | null | ((known: ReviewState | null) => ReviewState | null)) => {
    const value = typeof next === 'function' ? next(reviewRef.current) : next
    reviewRef.current = value
    setReviewState(value)
  }, [])
  // F-OC-201: the ask that could not be sent — its revision and the question, for "Ask again". gh-s1-lines (B10): held while it runs.
  const [askFailed, setAskFailed] = useState<{ readonly amendmentId: string; readonly question: string } | null>(null)
  const [askingAgain, setAskingAgain] = useState(false)
  useEffect(() => setAskingAgain(false), [askFailed])
  const [optionsFor, setOptionsFor] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [place, setPlace] = useState<GridPlace | null>(null)

  // ---- products as this customer's order may take them (the brand wall: no colour made for another customer), each read once ----
  const [styles, setStyles] = useState<Record<string, StyleDetail | null | undefined>>({})
  const stylesNow = useRef(styles)
  stylesNow.current = styles
  const reading = useRef(new Map<string, Promise<StyleDetail>>())
  const partyId = order?.partyId ?? null
  const styleOf = useCallback(
    (styleId: string): Promise<StyleDetail> => {
      const known = stylesNow.current[styleId]
      if (known) return Promise.resolve(known)
      const now = reading.current.get(styleId)
      if (now) return now
      const asked = readStyle(api, styleId, undefined, partyId)
      reading.current.set(styleId, asked)
      asked
        .then((style) => setStyles((before) => ({ ...before, [styleId]: style })))
        .catch(() => setStyles((before) => ({ ...before, [styleId]: null })))
        .finally(() => reading.current.delete(styleId))
      return asked
    },
    [api, partyId],
  )
  const readColours = useCallback((styleId: string): Promise<readonly RowColour[]> => styleOf(styleId).then((style) => coloursOf(style)), [styleOf])

  // ---- what is typed, against the order as read ----
  const rows = useMemo(() => (order ? rowsOf(order) : []), [order])
  const cells = useMemo(() => typedCellsOf(typed, rows, order ? officeSameOf(order) : undefined), [typed, rows, order])
  // A product picked in a new row: its colours and sizes say what the row still needs.
  useEffect(() => {
    for (const [key, row] of cells) if (isNewKey(key) && row.product?.kind === 'pick' && styles[row.product.value] === undefined) styleOf(row.product.value).catch(() => undefined)
  }, [cells, styles, styleOf])
  const body = useMemo(() => (order && cells.size > 0 ? saveBodyOf(order, rows, cells, (styleId) => styles[styleId], can.price) : null), [order, rows, cells, styles, can.price])
  const key = body && order ? keyOf(body, order.version) : null
  const nothingTyped = cells.size === 0
  const latest = useRef({ rows, cells, body, key, reads, styles })
  latest.current = { rows, cells, body, key, reads, styles }

  // ---- two people: the order what is typed stands on; another person's save rebases it on the fresh order (10-design-tab §15) ----
  const base = useRef<Order | null>(null)
  const version = order?.version ?? null
  useEffect(() => {
    if (!order) return
    const before = base.current
    base.current = order
    if (!before || before.version === order.version || typedNow.current.length === 0) return
    const rebased = rebaseTyped(typedNow.current, { order: before, rows: rowsOf(before) }, { order, rows: rowsOf(order) })
    if (rebased.gone.length > 0) setTyped((known) => withoutRows(known, new Set(rebased.gone)))
    setClashes((known) => [...known.filter((clash) => !rebased.gone.includes(clash.rowId) && !rebased.clashes.some((entry) => sameClash(entry, clash))), ...rebased.clashes])
    const by = changedBy(order.lastChange, ['order'], language)
    if (rebased.moved.length > 0 || rebased.gone.length > 0) setMoved({ by: by.name, at: by.at ?? new Date().toISOString(), lineIds: rebased.moved, gone: rebased.gone.length })
    if (reviewRef.current) setReview((known) => (known ? { ...known, changedMeanwhile: true } : known))
    // The order's version is the only thing this follows (a new read of the same version changes nothing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])

  // ---- Review and save: the preview of THIS body (asked when the window opens and whenever what is typed or the version moves) ----
  const [seen, setSeen] = useState<{ readonly key: string; readonly preview: AmendPreview } | null>(null)
  const reviewOpen = review !== null
  const asking = useRef<string | null>(null)
  useEffect(() => {
    if (!reviewOpen || !key || !order || asking.current === key) return
    const known = reviewRef.current
    if (known && known.key === key && known.phase !== 'failed') return
    asking.current = key
    setReview((open) => (open ? { ...open, key, phase: 'reading', preview: null, problem: null } : open))
    previewAmendment(api, orderId, { version: order.version, ...bodyOf(latest.current.body!) })
      .then((preview) => {
        setSeen({ key, preview }) // F-OL-09: the totals' figures too
        // Pieces already cut beyond the new figures: "Leave the cut pieces to production" picked for you (never "put in stock").
        setReview((open) => (open && open.key === key ? { ...open, phase: 'ready', preview, problem: null, extraOutcome: open.extraOutcome ?? ((preview.workOrders?.extra.length ?? 0) > 0 ? ('LEFTOVER' as ExtraOutcome) : null) } : open))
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

  // ---- F-OL-09: honest money while changing — the same preview in the background for a price reader (Sales reads no money: nothing is
  // asked), a moment after the last change; its figures stand in the totals once they are back. Refused: the saved figures stay. ----
  const seenKey = seen?.key ?? null
  const figuresSeq = useRef(0)
  useEffect(() => {
    if (!can.price || !order || !key || reviewOpen || seenKey === key) return
    const timer = setTimeout(() => {
      const mine = ++figuresSeq.current
      previewAmendment(api, orderId, { version: order.version, ...bodyOf(latest.current.body!) })
        .then((preview) => mine === figuresSeq.current && setSeen({ key, preview }))
        .catch(() => undefined) // Review asks again and says why
    }, FIGURES_AFTER_MS)
    return () => clearTimeout(timer)
  }, [can.price, order, key, reviewOpen, seenKey, api, orderId])
  const figures = can.price && order && key && seen?.key === key ? serverFiguresOf(seen.preview) : null

  // ---- F-OL-07 (D-k, W2): leaving the order with changes asks first — an in-app link to another page (another order too) waits for "Leave
  // and discard"; a tab of this order keeps them and asks nothing; closing the browser tab asks through the browser. Back and forward are
  // the browser's and are not held. ----
  const [leaving, setLeaving] = useState<string | null>(null)
  useEffect(() => {
    if (nothingTyped) return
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
  }, [nothingTyped])
  const discard = () => {
    setTyped(NO_TYPED)
    setClashes([])
    setMoved(null)
    setReview(null)
  }

  // ---- the save ----
  const save = (reason: string | undefined, question: string, override?: OverrideInput) => {
    const open = reviewRef.current
    const { rows, cells, body: sent, reads } = latest.current
    if (!open?.preview || open.phase !== 'ready' || !sent) return
    const frozen = open.preview.ok ? [] : frozenProblemsOf(open.preview.problems)
    // owr-ov-b2 (BLOCKS B45): locked for good and passable — the plain change, "Change anyway" with the kit's reason (never priced).
    const priced = frozen.length > 0 && open.preview.frozenPassable !== true && frozenOffer(frozen, freeze) === 'priced'
    const ask = priced ? true : (open.ask ?? askDefaultOf(open.preview, can.price))
    const idempotency = newIdempotencyKey()
    void write(
      async () => {
        const value = current.current
        if (!value) return null
        const extra = (open.preview?.workOrders?.extra.length ?? 0) > 0 && open.extraOutcome ? { extraOutcome: open.extraOutcome } : {}
        const rest = { version: value.version, ...bodyOf(sent), ...(reason ? { reason } : {}), ...extra, ...(override ? { override } : {}) }
        setSaving(true)
        try {
          const done = priced
            ? await applyPricedChange(api, orderId, { ...pricedBodyOf({ ...PRICED_EMPTY, fee: can.price ? open.fee : '' }, { lines: sent.lines }, can.price), ...rest, askCustomer: true }, idempotency)
            : await applyAmendment(api, orderId, { ...rest, askCustomer: ask }, idempotency)
          // What was typed goes BEFORE the answered order lands, so the order is never "rebased" on my own save.
          discard()
          // F-OC-201 (L5, R1): the ask on the REVISION the save made — a plain change with the tick, a priced change always (nobody else
          // asks it). F-OL-08: the question in the customer's language. F-OC-304: the notice says where the ask went, once it went.
          const target = askTargetOf(done)
          const reach = ask && target ? await askCustomer(target, customerQuestionOf(value, question), value) : null
          // What hangs on the save and has its own door: it never undoes the save; what did not go is said.
          const left = [...(await keepPrices(value, rows, cells, reads)), ...(await ownOfNew(value, done.order, sent, cells))]
          if (left.length > 0) setNotice({ tone: 'warning', words: { key: 'save.partly', params: { count: left.length, what: left.join(' · ') } } })
          // gh-s1-ask-links (B1): no e-mail went — the link, once, in the notice (asked in the portal all the same).
          else if (reach !== 'waits') setNotice({ tone: 'success', words: savedNotice(done.workOrders, reach?.reach ?? null, value.party?.legalName ?? ''), ...(reach?.reach === 'link' ? { linkOnce: reach.url } : {}) })
          return done.order
        } catch (error) {
          // Refused only by rules a person may pass with a reason: the kit's window asks why.
          const warnings = overrideWarningsOf(error)
          if (warnings) {
            setReview((known) => (known ? { ...known, anyway: { warnings, reason, question } } : known))
            return null
          }
          const words = writeProblem(error)
          // Someone saved meanwhile: the order is read again (what I typed rebased), the window says so and asks its preview again.
          setReview((known) => (known ? (words.key === 'problem.write.moved' ? { ...known, changedMeanwhile: true } : { ...known, problem: words }) : known))
          return null
        } finally {
          setSaving(false)
        }
      },
      null,
      true,
    )
  }
  /** D6: the typed prices whose tick is on become the customer's agreed prices (his yes is asked there, on his own page). The names of those that did not. */
  const keepPrices = async (value: Order, rows: typeof latest.current.rows, cells: typeof latest.current.cells, reads: LinesReads): Promise<string[]> => {
    let sheet = reads.agreed
    const left: string[] = []
    for (const kept of keptPricesOf(rows, cells)) {
      const line = value.lines.find((entry) => entry.id === kept.lineId) ?? null
      const at = keepTargetOf(value, line, sheet)
      if (!at || !sheet) {
        left.push(leftWords('agreed', line?.seq ?? null))
        continue
      }
      const ref = { styleId: at.styleId, materialValueId: at.materialValueId }
      try {
        // A product without a row in the sheet yet gets one first.
        if (!sheet.rows.some((row) => row.styleId === ref.styleId && row.materialValueId === ref.materialValueId)) sheet = (await addRow(api, { partyId: value.partyId, year: at.year, ref })).sheet
        const version = sheet.rows.find((row) => row.styleId === ref.styleId && row.materialValueId === ref.materialValueId)?.cells.find((cell) => cell.stepId === at.stepId)?.version ?? null
        sheet = (await setCell(api, { partyId: value.partyId, year: at.year, ref, stepId: at.stepId, price: kept.price, version })).sheet
      } catch {
        left.push(leftWords('agreed', line?.seq ?? null))
      }
    }
    return left
  }
  /** The own columns typed in a new row: the line has its id only now. */
  const ownOfNew = async (before: Order, after: Order, sent: SaveBody, cells: typeof latest.current.cells): Promise<string[]> => {
    const had = new Set(before.lines.map((line) => line.id))
    const made = goodsLines(after).filter((line) => !had.has(line.id))
    const left: string[] = []
    for (const [index, rowKey] of sent.added.entries()) {
      const line = made[index]
      const values = ownValuesTyped(cells.get(rowKey) ?? {}, ownColumnsOfRecord(after.ownColumns))
      for (const { columnId, value } of values) if (!line || (await readsActs.onOwnValue?.(line.id, columnId, value))) left.push(leftWords('own', line?.seq ?? null))
    }
    return [...new Set(left)]
  }

  // F-OC-201: ONE helper asks (revised-order-ask.ts). F-OC fx4: "Ask again" is a new ask (a new key) — and when the first one did go and
  // still waits (one open ask per revision: 409 `conflict`), that is said in words, never "could not be sent" with another "Ask again".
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

  const goTo = (lineId: string | null, cell: string) => {
    showTab('lines')
    setPlace({ at: Date.now(), lineId, cell })
  }
  const actions: LinesTabActions = {
    setTyped,
    onDiscard: discard,
    readColours,
    // ---- Review and save: ⌘S again while the window is open keeps it as it is (the words typed in it). ----
    onReview: () => {
      if (order && !reviewRef.current) setReview({ ...REVIEW_EMPTY, key: '' })
    },
    onReviewClose: () => setReview(null),
    onReviewRetry: () => setReview((known) => (known ? { ...known, key: '', phase: 'reading' } : known)),
    onReviewWords: (text) => setReview((known) => (known ? { ...known, words: text } : known)),
    onReviewAsk: (on) => setReview((known) => (known ? { ...known, ask: on } : known)),
    onReviewTell: (next) => setReview((known) => (known ? { ...known, tell: { ...known.tell, ...next } } : known)),
    onReviewOutcome: (outcome) => setReview((known) => (known ? { ...known, extraOutcome: outcome } : known)),
    onReviewFee: (text) => setReview((known) => (known ? { ...known, fee: text } : known)),
    onSave: ({ reason, question }) => save(reason, question),
    onSaveAnyway: (override) => {
      const asked = reviewRef.current?.anyway
      if (asked) save(asked.reason, asked.question, override)
    },
    onAnywayClose: () => setReview((known) => (known ? { ...known, anyway: null } : known)),
    onAskAgain: () => {
      const value = current.current
      if (askingAgain || !value || askFailed === null) return
      setAskingAgain(true)
      void askCustomer(askFailed.amendmentId, askFailed.question, value).then((reach) => reach && reach !== 'waits' && setNotice({ tone: 'success', words: savedNotice(NOTHING_FOLLOWED, reach.reach, value.party?.legalName ?? ''), ...(reach.reach === 'link' ? { linkOnce: reach.url } : {}) }))
    },
    onAskDismiss: () => setAskFailed(null),
    // ---- two people ----
    onKeepMine: (clash) => setClashes((known) => known.filter((entry) => !sameClash(entry, clash))),
    onTakeTheirs: (clash) => {
      setTyped((known) => withoutCell(known, clash, latest.current.rows))
      setClashes((known) => known.filter((entry) => !sameClash(entry, clash)))
    },
    onMovedDismiss: () => setMoved(null),
    // ---- doors of other tabs ----
    onOptions: (lineId) => setOptionsFor(lineId),
    onTakeOut: (lineIds) => {
      const { rows } = latest.current
      const gone = rows.filter((row) => isOrderLine(row) && lineIds.includes(row.lineId!))
      if (gone.length > 0) setTyped((known) => [...known, stepOf(gone.map((row) => ({ key: row.id, cells: { pieces: { kind: 'number', value: 0 } } })), rows)])
      goTo(lineIds[0] ?? null, 'pieces')
    },
    onLand: ({ lineId, box }) => {
      const { rows } = latest.current
      const row = rows.find((entry) => entry.lineId === lineId) ?? rows[0]
      if (row) goTo(row.lineId, box === 'price' && can.price ? 'price:factory' : 'pieces')
      else showTab('lines')
    },
    onNewLine: () => goTo(null, 'product'),
    onPlaced: () => setPlace(null),
    onFiles: () => showTab('files'),
    // ---- F-OL-07: Stay keeps every change; Leave and discard lets them go, then goes where the link pointed. ----
    onLeaveStay: () => setLeaving(null),
    onLeaveGo: () => {
      const href = leaving
      discard()
      setLeaving(null)
      if (href) go(href)
    },
  }

  return {
    model: {
      typed,
      count: typedCount(cells, rows),
      lost: lostOf(rows, cells),
      clashes,
      moved,
      styles,
      review,
      askFailed: askFailed !== null,
      askAgainBusy: askingAgain,
      options: optionsFor ? options(optionsFor, () => setOptionsFor(null)) : null,
      saving,
      leaving: leaving !== null,
      figures,
      sent: body ? { of: body.of, keepsALine: keepsALine(body, order!) } : null,
      place,
      reads,
    },
    actions,
    // gh-s1-lines (B11): a page's own move to another address (Make the invoice → the invoice) passes the same leave guard as a link.
    leaveTo: (href: string) => (latest.current.cells.size === 0 ? go(href) : setLeaving(href)),
  }
}

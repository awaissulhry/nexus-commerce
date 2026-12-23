'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { isApiError } from '../../../../../lib/api/errors'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../../lib/session/context'
import { WithMessages } from '../../../../../record-panels/i18n'
import { readProblem, writeProblem } from '../../../../warehouse/shipments/model'
import { printAgain, printSheet, printStartPreview, readPlacements, type Placement, type PrintPreview, type SheetCard } from './api'
import { againBodyOf, againCardsOf, againDoneOf, againFormOf, againFormOnlyOf, againHeldOf, againPagesOf, againPagesWith, mayPrintOf, measurementKey, pageKey, PRINT_NS, toggledIn, type AgainForm, type AgainPage } from './model'
import { savedOf } from './place/model'
import { PlaceScanCodeWindow } from './PlaceScanCodeWindow'
import { PrintSheet } from './sheet/PrintSheet'
import { drawKeyOf, useDrawnPages } from './use-drawn-pages'
import { PrintAgainView, type AgainPageView, type PrintAgainViewModel } from './view/PrintAgainView'

/**
 * SLOT — owner: S3 (owb-ss4); filled by ss4 step 4.3 (the window "Print again": the same codes, ticked pages and cards, a reason).
 * Placed by the base (owb-b5 w5.5) with its FINAL export name and props, so the owner edits only this file. Where: Production › Baskets
 * and Place the scan code open it (S2 of6 mounts it); not mounted by the base. Office only: the customer never reaches it.
 *
 * owb-ss4 (settle L7; server Shape owb-ss2): reads the order's pages (the preview, `GET …/print-start`) and its basket cards (the print
 * sheet of its first print, `GET …/print-sheet` — see the notes: the Shape names a printId only), ticks every page and every card (a
 * shipped basket's card is not offered), then ONE `POST /production/orders/:orderId/prints` (its own Idempotency-Key per choice) and opens
 * the print sheet of that print over the page. Nothing starts; the codes stay the same. Right: production.print.start.
 *
 * owb-ss-lm2b (look match; prototype reprint.js): also reads the saved places (`GET …/placements`), each design page's print number (the
 * current sheet's pages), "Printed again before" (the preview's `printedAgain`), draws each page small with its code, and opens Place the
 * scan code at a piece ("Move the code"). Opened from the order while the floor says a page is lost, the reason is "Lost" already.
 *
 * owr-s3-6 (COVERAGE O3; prototype reprint.js `pagesOf`): a piece's MEASUREMENT page is offered too (for a reader of measurements: the
 * preview sends it to them only), with its own key, its own print number and its own saved place; it prints with `kind: 'MEASUREMENTS'`;
 * "Move the code" opens Place the scan code on that page.
 */
export interface PrintAgainWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The company the page works in (the session's). */
  readonly companyId: string
  /** The order (SalesOrder id). */
  readonly orderId: string
  /**
   * owb-ss4b (optional; every mount before keeps working): "Print this page again…" from Place the scan code — only this page ticked, no
   * card. Absent: from the order, everything offered is ticked.
   */
  readonly pageOnly?: { readonly salesOrderLineId: string; readonly page: number; /* owr-s3-6: the measurement page */ readonly kind?: 'DESIGN' | 'MEASUREMENTS' } | null
}

/**
 * owb-ss4 (S5 ask via the S3 lead): the window is built — S5's Baskets board reads this through a namespace import and shows "Print its
 * card and pages again…" only when it is true.
 */
export const PRINT_AGAIN_READY = true

export function PrintAgainWindow(props: PrintAgainWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={PRINT_NS}>
      <Container {...props} />
    </WithMessages>
  )
}

const EMPTY: AgainForm = Object.freeze({ pages: new Set<string>(), cards: new Set<string>(), reason: null, note: '' })

function Container({ open, onClose, companyId, orderId, pageOnly = null }: PrintAgainWindowProps): ReactElement {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT('print-start')
  const locale = useLocale()
  const { toast } = useToast()
  const may = useMemo(() => mayPrintOf(session.permissions), [session.permissions])
  // owr-s3-fin2 (finish audit row 49; app.js:165): what the print again did, said when its sheet closes
  const [done, setDone] = useState<string | null>(null)
  const [pages, setPages] = useState<AgainPage[] | null>(null)
  const [cards, setCards] = useState<SheetCard[] | null>(null)
  const [cardsMissing, setCardsMissing] = useState(false)
  // owr-s2-30 (M-118): the preview says the order was never printed (no first print): the design's words, no pages, no cards, no act.
  const [notPrinted, setNotPrinted] = useState(false)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [form, setForm] = useState<AgainForm>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PrintAgainViewModel['writeProblem']>(null)
  const [printId, setPrintId] = useState<string | null>(null)
  const key = useRef<{ body: string; key: string } | null>(null)
  // owb-ss-lm2b: "Printed again before", each page's print number, the saved places, Place the scan code at a piece.
  const [before, setBefore] = useState<PrintPreview['printedAgain']>([])
  const [printNos, setPrintNos] = useState<ReadonlyMap<string, number>>(new Map())
  const [placements, setPlacements] = useState<readonly Placement[]>([])
  // owr-s3-6 (COVERAGE O3): the code's saved places on the measurement pages (their own rows).
  const [measurePlacements, setMeasurePlacements] = useState<readonly Placement[]>([])
  const [placing, setPlacing] = useState<{ readonly salesOrderLineId: string; readonly kind: 'DESIGN' | 'MEASUREMENTS' } | null>(null)

  useEffect(() => {
    let live = true
    printStartPreview(api, orderId)
      .then((preview) => {
        if (!live) return
        // owr-s2-30 (M-118): an order in production with no first print (made in production without "Print and start the work") has
        // nothing to print again: the print sheet's read answers 404 "Nothing was printed yet" — that is no failed read of the cards.
        if (preview.printedAt === null) setNotPrinted(true)
        setPages(againPagesWith(againPagesOf(preview.pages), preview.pages, pageOnly))
        setBefore(preview.printedAgain)
      })
      .catch((error: unknown) => live && setReadFailed(readProblem(error)))
    // The cards: the first print's sheet; a failed read leaves the pages (they still print) and says the cards are not known.
    printSheet(api, orderId, null)
      .then((sheet) => {
        if (!live) return
        setCards(againCardsOf(sheet.cards))
        // owr-s3-6: each page's print number by its own key (a measurement page counts on its own: the server's print numbers per kind).
        setPrintNos(new Map(sheet.pages.map((page) => [page.kind === 'MEASUREMENTS' ? measurementKey(page.salesOrderLineId) : pageKey(page.salesOrderLineId, page.page), page.printNo])))
      })
      .catch(() => {
        if (!live) return
        setCards([])
        setCardsMissing(true)
      })
    return () => {
      live = false
    }
    // The page asked for (pageOnly) comes with the window and does not change while it is open: read once per window.
  }, [api, orderId])

  const loadPlaces = useCallback(() => {
    readPlacements(api, orderId)
      .then((answer) => {
        setPlacements(answer.placements)
        setMeasurePlacements(answer.measurementPlacements)
      })
      .catch(() => undefined)
  }, [api, orderId])
  useEffect(() => loadPlaces(), [loadPlaces])

  // Each page drawn once, small, with its code at its place.
  const drawn = useDrawnPages(api, useMemo(() => (pages ?? []).map((page) => ({ fileId: page.fileId, contentType: page.contentType, page: page.page })), [pages]))
  const pageViews = useMemo<AgainPageView[]>(
    () =>
      (pages ?? []).map((page) => {
        const value = drawn.get(drawKeyOf(page))
        return { ...page, drawn: value && value !== 'failed' ? value : null, drawFailed: value === 'failed', saved: savedOf(page.kind === 'MEASUREMENTS' ? measurePlacements : placements, page.salesOrderLineId, page.fileId, page.page), printNo: printNos.get(page.key) ?? 1 }
      }),
    [pages, drawn, placements, measurePlacements, printNos],
  )

  // From the order: every page and every card offered is ticked, once both are read.
  const ticked = useRef(false)
  useEffect(() => {
    if (ticked.current || pages === null || cards === null) return
    ticked.current = true
    setForm(pageOnly ? againFormOnlyOf(pages, pageOnly) : againFormOf(pages, cards))
  }, [pages, cards, pageOnly])

  const held = againHeldOf({ may, form, busy })

  const print = async () => {
    if (held || !pages || !cards) return
    const body = againBodyOf(form, pages, cards)
    if (!body) return
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      const answer = await printAgain(api, orderId, body, key.current.key)
      setDone(againDoneOf(answer, t))
      setPrintId(answer.printId)
    } catch (error) {
      const said = writeProblem(error)
      // Words the server has in both languages win.
      const own = isApiError(error) ? error.issues.find((issue) => issue.words)?.words : undefined
      setProblem({ key: said.key, detail: own ? own[locale === 'it' ? 'it' : 'en'] : (said.detail ?? null) })
    } finally {
      setBusy(false)
    }
  }

  // Printed: the sheet of that print over the page; closing it closes the window (owr-s3-fin2, row 49: and says what it did).
  if (printId)
    return (
      <PrintSheet
        api={api}
        orderId={orderId}
        printId={printId}
        onClose={() => {
          if (done) toast(done, 'success')
          onClose()
        }}
      />
    )

  const model: PrintAgainViewModel = {
    open,
    state: readFailed ? 'failed' : notPrinted ? 'notPrinted' : pages === null || cards === null ? 'reading' : 'ready',
    readProblem: readFailed,
    pages: pageViews,
    cards: cards ?? [],
    cardsMissing: cardsMissing && !notPrinted,
    form,
    held,
    busy,
    writeProblem: problem,
    before,
    mayPlace: may,
  }
  return (
    <>
      <PrintAgainView
        model={model}
        actions={{
          onClose: () => {
            if (!busy) onClose()
          },
          onForm: (next) => {
            setForm(next)
            setProblem(null)
          },
          onTickPage: (pageKey) => setForm((current) => ({ ...current, pages: toggledIn(current.pages, pageKey) })),
          onTickCard: (bundleId) => setForm((current) => ({ ...current, cards: toggledIn(current.cards, bundleId) })),
          onAllCards: (all) => setForm((current) => ({ ...current, cards: new Set(all ? (cards ?? []).map((card) => card.bundleId) : []) })),
          onPrint: () => void print(),
          onPlace: (salesOrderLineId, kind) => setPlacing({ salesOrderLineId, kind }),
        }}
      />
      {placing ? (
        <PlaceScanCodeWindow open
          onClose={() => {
            setPlacing(null)
            loadPlaces()
          }}
          companyId={companyId}
          orderId={orderId}
          atPiece={placing.salesOrderLineId}
          atPage={placing.kind}
          back="again"
        />
      ) : null}
    </>
  )
}

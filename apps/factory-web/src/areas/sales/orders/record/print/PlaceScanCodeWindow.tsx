'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { isApiError } from '../../../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../../../lib/session/context'
import { WithMessages } from '../../../../../record-panels/i18n'
import { readProblem, writeProblem } from '../../../../warehouse/shipments/model'
import { fileBytes, readPlacements, saveMeasurementPlacement, savePlacement, type Placement, type Placements } from './api'
import { mayPrintOf, PRINT_NS } from './model'
import { imageDrawn, pdfPageDrawn, type DrawnPage } from './page-image'
import { fileOfKind, isPdfBytes, kindFor, kindsOf, placeBodyOf, placePiecesOf, savedOf, samePlace, startPlaceOf, withSaved, type Place, type PlacePageKind, type Said } from './place/model'
import { PlaceScanCodeView, type PlaceScanCodeViewModel } from './place/view/PlaceScanCodeView'
import { PrintAgainWindow } from './PrintAgainWindow'
import { PrintStartWindow } from './PrintStartWindow'
import { isPdf } from './sheet/model'

/**
 * SLOT — owner: S3 (owb-ss4); filled by ss4 step 4.4 (the window "Place the scan code": the page, the code dragged and sized, ≥ 20 mm).
 * Placed by the base (owb-b5 w5.5) with its FINAL export name and props, so the owner edits only this file. Where: Production › What we
 * make it to and the Design desk open it (S2 of6, of7 mount it); not mounted by the base. Office only: the customer never reaches it.
 *
 * owb-ss4b (design plan § 5f; settle L8; server owb-ss2b): reads the order's design pages and its saved places in ONE read
 * (`GET …/placements`; owb-ss-f1d fix list 13: the pages come with the places, so the Factory designer on the order — who never reads
 * the print-start preview — places the code from the Design desk too), draws one page of one piece at a time with its own size in mm (`page-image.ts`, the SAME rule as the print
 * sheet), and saves the place ONE time per press (`PUT …/placements/:salesOrderLineId` with the page's sides and the version of a saved
 * place). "Print this page again…" opens Print again with only that page ticked. Mounted only while open.
 *
 * owb-ss-lm2c (look match; prototype ui.js `qrModal`): the place is saved by itself when a move ends (a drag let go, a key, a quick
 * place, the slider at rest — once, a moment later), as the prototype does: no "Save" press. owr-s3-6 (COVERAGE O2; prototype ui.js qrModal):
 * a piece with a measurement page gets the switch "Design page · Measurement page"; the measurement page's place is its own row
 * (MeasurementPagePlacement, `PUT …/measurement-placements/:line`; the design table keeps a code off body data), its usual place bottom
 * right; only for a reader of measurements (the read sends the measurement pages to them only). At the foot: ‹ 1 of 3 › and ONE act —
 * opened from a print window, "Go to the print…" back to it (Print and start) or Close (Print again); else "Print this page again…"
 * once the order is printed, "Go to the print…" before (it opens Print and start), for the people who print.
 */
export interface PlaceScanCodeWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The company the page works in (the session's). */
  readonly companyId: string
  /** The order (SalesOrder id). */
  readonly orderId: string
  /** owb-ss-lm2a: open at this piece (an order line; a tap on its page in a print window); absent: the first piece. */
  readonly atPiece?: string
  /** owb-ss-lm2c: opened from a print window, which stays open under it ("Go to the print…" goes back to Print and start). */
  readonly back?: 'print' | 'again'
  /** owr-s3-6 (COVERAGE O2): open on this page of the piece (its measurement page: a tap on it in a print window); absent: its design page. */
  readonly atPage?: PlacePageKind
}

export function PlaceScanCodeWindow(props: PlaceScanCodeWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={PRINT_NS}>
      <Container {...props} />
    </WithMessages>
  )
}

/** A moment after a move ends, the place is saved (a key held or the slider dragged saves once, at rest). */
const SAVE_AFTER_MS = 350

function Container({ open, onClose, companyId, orderId, atPiece, back, atPage = 'DESIGN' }: PlaceScanCodeWindowProps): ReactElement {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const mayPrint = useMemo(() => mayPrintOf(session.permissions), [session.permissions])
  const [read, setRead] = useState<Pick<Placements, 'pages' | 'printed' | 'measurementPages'> | null>(null)
  const [placements, setPlacements] = useState<Placement[] | null>(null)
  // owr-s3-6: the measurement pages' places (their own rows) and the page asked (Design page · Measurement page).
  const [measurePlacements, setMeasurePlacements] = useState<Placement[]>([])
  const [askedKind, setAskedKind] = useState<PlacePageKind>(atPage)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [pieceIndex, setPieceIndex] = useState(0)
  const [drawn, setDrawn] = useState<DrawnPage | null>(null)
  const [drawFailed, setDrawFailed] = useState(false)
  const [place, setPlace] = useState<Place | null>(null)
  const [why, setWhy] = useState<Said | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PlaceScanCodeViewModel['writeProblem']>(null)
  const [savedNow, setSavedNow] = useState(false)
  const [again, setAgain] = useState(false)
  const [printing, setPrinting] = useState(false)
  const bytes = useRef(new Map<string, Promise<Uint8Array>>())

  const rows = useRef<Placement[]>([])
  const keep = (next: Placement[]) => {
    rows.current = next
    setPlacements(next)
  }
  const measureRows = useRef<Placement[]>([])
  const keepMeasure = (next: Placement[]) => {
    measureRows.current = next
    setMeasurePlacements(next)
  }
  const load = useCallback(() => {
    readPlacements(api, orderId)
      .then((answer) => {
        setRead({ pages: answer.pages, printed: answer.printed, measurementPages: answer.measurementPages })
        keep(answer.placements)
        keepMeasure(answer.measurementPlacements)
      })
      // Not one who prints, nor the designer on the order: told so in words.
      .catch((error: unknown) => setReadFailed(isApiError(error) && (error.kind === 'forbidden' || error.kind === 'not_found') ? 'place.notForYou' : readProblem(error)))
  }, [api, orderId])
  useEffect(() => load(), [load])

  // owr-s3-6: each piece with its design page and / or its measurement page (a made-to-measure line may have only the latter).
  const pieces = useMemo(() => placePiecesOf(read?.pages ?? [], read?.measurementPages ?? []), [read])
  // Opened from a page of a print window: that piece first (once, when the pages are read).
  const started = useRef(false)
  useEffect(() => {
    if (started.current || pieces.length === 0) return
    started.current = true
    const index = atPiece ? pieces.findIndex((entry) => entry.salesOrderLineId === atPiece) : -1
    if (index > 0) setPieceIndex(index)
  }, [pieces, atPiece])
  const piece = pieces[pieceIndex] ?? null
  // The page shown: the design page or the measurement page asked (page 1 of its file: what the print sheet prints).
  const kind: PlacePageKind = piece ? kindFor(piece, askedKind) : 'DESIGN'
  const file = piece ? fileOfKind(piece, kind) : null
  const saved = piece && file && placements ? savedOf(kind === 'MEASUREMENTS' ? measurePlacements : placements, piece.salesOrderLineId, file.fileId, 1) : null

  // The page drawn with its own size in mm; the square starts at its saved place, else at the usual place.
  const savedRef = useRef(saved)
  savedRef.current = saved
  useEffect(() => {
    if (!file) return
    let live = true
    setDrawn(null)
    setDrawFailed(false)
    setWhy(null)
    setSavedNow(false)
    const known = bytes.current.get(file.fileId) ?? fileBytes(api, file.fileId)
    bytes.current.set(file.fileId, known)
    known
      .then((data) => {
        if (isPdf(file.contentType) || isPdfBytes(data)) return pdfPageDrawn(data, 1, 1400)
        const copy = new Uint8Array(data.byteLength)
        copy.set(data)
        return imageDrawn(URL.createObjectURL(new Blob([copy])))
      })
      .then((value) => {
        if (!live) return
        setDrawn(value)
        setPlace(startPlaceOf(savedRef.current, value, kind))
      })
      .catch(() => {
        if (live) setDrawFailed(true)
      })
    return () => {
      live = false
    }
    // A new piece or page draws again; the saved place is read through its ref (a save does not redraw the page).
  }, [api, file?.fileId, piece?.salesOrderLineId, kind])

  // The save by itself: the latest place, once a move has ended; one at a time (a move during a save saves after it).
  const latest = useRef({ piece, file, drawn, place, kind })
  latest.current = { piece, file, drawn, place, kind }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const running = useRef(false)
  const pending = useRef(false)
  const saveNow = async (): Promise<void> => {
    const now = latest.current
    if (!now.piece || !now.file || !now.drawn || !now.place) return
    const measuring = now.kind === 'MEASUREMENTS'
    const was = savedOf(measuring ? measureRows.current : rows.current, now.piece.salesOrderLineId, now.file.fileId, 1)
    if (was && samePlace(now.place, was)) return
    if (running.current) {
      pending.current = true
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      // owr-s3-6: a measurement page's place is its own row (PUT …/measurement-placements/:line); a design page's as before.
      const body = placeBodyOf({ fileId: now.file.fileId, page: 1, place: now.place, pageMm: now.drawn, saved: was })
      const row = measuring ? await saveMeasurementPlacement(api, orderId, now.piece.salesOrderLineId, body) : await savePlacement(api, orderId, now.piece.salesOrderLineId, body)
      if (measuring) keepMeasure(withSaved(measureRows.current, row))
      else keep(withSaved(rows.current, row))
      setSavedNow(true)
    } catch (error) {
      const said = writeProblem(error)
      setProblem({ key: said.key, detail: said.detail ?? null })
      // A place someone moved meanwhile: read the places again (the version moved).
      if (said.reload)
        readPlacements(api, orderId)
          .then((answer) => {
            keep(answer.placements)
            keepMeasure(answer.measurementPlacements)
          })
          .catch(() => undefined)
    } finally {
      running.current = false
      setBusy(false)
      if (pending.current) {
        pending.current = false
        void saveNow()
      }
    }
  }
  const commit = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      void saveNow()
    }, SAVE_AFTER_MS)
  }
  /** A move still waiting for its moment: saved now (before the window closes or another opens). */
  const flush = () => {
    if (!timer.current) return
    clearTimeout(timer.current)
    timer.current = null
    void saveNow()
  }
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const printStarted = useRef(false)
  const close = () => {
    flush()
    onClose()
  }
  const act: PlaceScanCodeViewModel['act'] = back === 'print' ? 'goPrint' : back === 'again' || !mayPrint ? null : read?.printed ? 'printAgain' : 'goPrint'

  const model: PlaceScanCodeViewModel = {
    // One window at a time: the print stands in its place.
    open: open && !printing,
    state: readFailed ? 'failed' : read === null || placements === null ? 'reading' : pieces.length === 0 ? 'none' : 'ready',
    readProblem: readFailed,
    pieces: pieces.map((entry) => ({ salesOrderLineId: entry.salesOrderLineId, label: entry.label, kinds: kindsOf(entry), codeNumber: entry.codeNumber })),
    pieceIndex,
    pageKind: kind,
    drawn,
    drawFailed,
    place,
    saved,
    why,
    busy,
    savedNow,
    writeProblem: problem,
    act,
  }
  return (
    <>
      <PlaceScanCodeView
        model={model}
        actions={{
          onClose: close,
          onPiece: (index) => {
            flush()
            setPieceIndex(index)
            setProblem(null)
          },
          onPageKind: (next) => {
            flush()
            setAskedKind(next)
            setProblem(null)
          },
          onPlace: (next, stopped) => {
            setPlace(next)
            setWhy(stopped)
            setSavedNow(false)
            setProblem(null)
          },
          onCommit: commit,
          onAct: () => {
            flush()
            if (act === 'printAgain') setAgain(true)
            else if (back === 'print') onClose()
            else setPrinting(true)
          },
        }}
      />
      {again && piece && file ? <PrintAgainWindow open onClose={() => setAgain(false)} companyId={companyId} orderId={orderId} pageOnly={{ salesOrderLineId: piece.salesOrderLineId, page: 1, kind }} /> : null}
      {printing ? (
        <PrintStartWindow open
          onStarted={() => (printStarted.current = true)}
          onClose={() => {
            setPrinting(false)
            // Printed: the code stands on the pages, nothing is left to place. Not printed: back to where the person was.
            if (printStarted.current) onClose()
          }}
          companyId={companyId}
          orderId={orderId}
        />
      ) : null}
    </>
  )
}

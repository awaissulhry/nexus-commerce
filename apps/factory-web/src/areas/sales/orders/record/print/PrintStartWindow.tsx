'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { departmentByNo, type Department } from '../../../../../lib/department/model'
import { useDepartments } from '../../../../../lib/department/use-departments'
import { useOfficeApi, useOfficeSession } from '../../../../../lib/session/context'
import { WithMessages } from '../../../../../record-panels/i18n'
import { readLineRoutes } from '../../../../products/styles/routing/line/api'
import { readProblem, writeProblem } from '../../../../warehouse/shipments/model'
import { fileBytes, printAndStart, printStartPreview, readPlacements, type Placement, type PrintPreview } from './api'
import { PRINT_NS, mayPrintOf, startBodyOf, startHeldOf, startPiecesOf } from './model'
import { imageDrawn, pdfPageDrawn, type DrawnPage } from './page-image'
import { isPdfBytes, savedOf } from './place/model'
import { PlaceScanCodeWindow } from './PlaceScanCodeWindow'
import { isPdf } from './sheet/model'
import { PrintSheet } from './sheet/PrintSheet'
import { PrintStartView, type PrintStartViewModel, type StartPieceView } from './view/PrintStartView'

/**
 * SLOT — owner: S3 (owb-ss4); filled by ss4 step 4.1 (the window "Print and start the work": what prints, the problems in words, Print and start the work).
 * Placed by the base (owb-b5 w5.5) with its FINAL export name and props, so the owner edits only this file. Where: the order page's band
 * opens it as its next act on a confirmed order (S2 of5 mounts it); not mounted by the base. Office only: the customer never reaches it.
 *
 * owb-ss4 (settles L1, L6, L8; server Shape owb-ss2): reads the preview (`GET /production/orders/:orderId/print-start`), then ONE
 * `POST …/print-and-start` (its own Idempotency-Key per version and reason; MATERIAL goes on with the reason) and opens the print sheet of
 * the new print over the page. A refusal reads the preview again: its problems say why in words. Right: production.print.start.
 *
 * owb-ss-lm2a (look match; prototype office.js modal 'cards'): also reads the saved places of the scan code (`GET …/placements`: who
 * placed which page), the order's line routes (`GET /sales/orders/:orderId/line-routes`: the sample card's route) and the departments'
 * look, and draws each page small (a PDF's first page, or the picture) with the code at its place. A tap on a design page opens Place
 * the scan code at that piece; closing it reads the places again.
 */
export interface PrintStartWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The company the page works in (the session's). */
  readonly companyId: string
  /** The order (SalesOrder id). */
  readonly orderId: string
}

export function PrintStartWindow(props: PrintStartWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={PRINT_NS}>
      <Container {...props} />
    </WithMessages>
  )
}

function Container({ open, onClose, companyId, orderId }: PrintStartWindowProps): ReactElement {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const may = useMemo(() => mayPrintOf(session.permissions), [session.permissions])
  const [preview, setPreview] = useState<PrintPreview | null>(null)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PrintStartViewModel['writeProblem']>(null)
  const [printId, setPrintId] = useState<string | null>(null)
  const key = useRef<{ body: string; key: string } | null>(null)
  // owb-ss-lm2a: the saved places, the pages drawn, the first line's route, Place the scan code at a piece.
  const [placements, setPlacements] = useState<readonly Placement[]>([])
  const [drawn, setDrawn] = useState<ReadonlyMap<string, DrawnPage | 'failed'>>(new Map())
  const [routeNos, setRouteNos] = useState<readonly number[]>([])
  const [placing, setPlacing] = useState<string | null>(null)
  const { departments } = useDepartments(api)

  const load = useCallback(() => {
    printStartPreview(api, orderId)
      .then((value) => {
        setPreview(value)
        setReadFailed(null)
      })
      .catch((error: unknown) => setReadFailed(readProblem(error)))
  }, [api, orderId])
  useEffect(() => load(), [load])

  // The places of the code (a reader who may not read them sees the usual place: nothing is said).
  const loadPlaces = useCallback(() => {
    readPlacements(api, orderId)
      .then((answer) => setPlacements(answer.placements))
      .catch(() => undefined)
  }, [api, orderId])
  useEffect(() => loadPlaces(), [loadPlaces])

  const pieces = useMemo(() => (preview ? startPiecesOf(preview.pages) : []), [preview])

  // The sample card's route: the first piece's line route (as routeOfLine resolves it), its departments in order.
  const firstLine = pieces[0]?.salesOrderLineId ?? preview?.baskets.lines[0]?.salesOrderLineId ?? null
  useEffect(() => {
    if (!firstLine) return
    let live = true
    readLineRoutes(api, orderId)
      .then((answer) => {
        if (!live) return
        const line = answer.lines.find((entry) => entry.lineId === firstLine)
        setRouteNos(line ? line.steps.map((step) => step.number) : [])
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [api, orderId, firstLine])
  const sampleSteps = useMemo(() => [...new Set(routeNos)].flatMap((no): Department[] => {
    const dept = departmentByNo(departments, no)
    return dept ? [dept] : []
  }), [routeNos, departments])

  // Each page drawn once: a PDF's first page (small), or the picture as it is.
  const fileKeys = pieces.flatMap((piece) => piece.pages.map((page) => `${page.fileId}|${page.contentType ?? ''}`)).join(',')
  useEffect(() => {
    let live = true
    for (const piece of pieces) {
      for (const page of piece.pages) {
        if (drawn.has(page.fileId)) continue
        fileBytes(api, page.fileId)
          .then((data) => {
            if ((page.contentType ? isPdf(page.contentType) : false) || isPdfBytes(data)) return pdfPageDrawn(data, 1, 640)
            const copy = new Uint8Array(data.byteLength)
            copy.set(data)
            return imageDrawn(URL.createObjectURL(new Blob([copy])))
          })
          .then((value) => {
            if (live) setDrawn((current) => new Map(current).set(page.fileId, value))
          })
          .catch(() => {
            if (live) setDrawn((current) => new Map(current).set(page.fileId, 'failed'))
          })
      }
    }
    return () => {
      live = false
    }
    // A new set of files draws the new ones; the ones drawn stay.
  }, [api, fileKeys]) // eslint-disable-line react-hooks/exhaustive-deps

  const pieceViews = useMemo<StartPieceView[]>(
    () =>
      pieces.map((piece) => ({
        ...piece,
        pages: piece.pages.map((page) => {
          const value = drawn.get(page.fileId)
          return { ...page, drawn: value && value !== 'failed' ? value : null, drawFailed: value === 'failed', saved: savedOf(placements, page.salesOrderLineId, page.fileId, 1) }
        }),
      })),
    [pieces, drawn, placements],
  )

  const held = startHeldOf({ may, preview, reason, busy })

  const start = async () => {
    if (!preview || held) return
    const body = startBodyOf(preview, reason)
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      const started = await printAndStart(api, orderId, body, key.current.key)
      setPrintId(started.printId)
    } catch (error) {
      const said = writeProblem(error)
      setProblem({ key: said.key, detail: said.detail ?? null })
      // A refusal (problems, a version that moved, printed meanwhile): the preview says it again in words.
      load()
    } finally {
      setBusy(false)
    }
  }

  // Started: the print sheet of the new print over the page; closing it closes the window.
  if (printId) return <PrintSheet api={api} orderId={orderId} printId={printId} onClose={onClose} />

  const model: PrintStartViewModel = {
    open,
    state: readFailed ? 'failed' : preview ? 'ready' : 'reading',
    readProblem: readFailed,
    orderNumber: null,
    preview,
    reason,
    held,
    busy,
    writeProblem: problem,
    pieces: pieceViews,
    sampleSteps,
    mayPlace: may,
  }
  return (
    <>
      <PrintStartView
        model={model}
        actions={{
          onClose: () => {
            if (!busy) onClose()
          },
          onReason: (next) => {
            setReason(next)
            setProblem(null)
          },
          onStart: () => void start(),
          onPlace: (salesOrderLineId) => setPlacing(salesOrderLineId),
        }}
      />
      {placing ? (
        <PlaceScanCodeWindow
          open
          onClose={() => {
            setPlacing(null)
            loadPlaces()
          }}
          companyId={companyId}
          orderId={orderId}
          atPiece={placing}
        />
      ) : null}
    </>
  )
}

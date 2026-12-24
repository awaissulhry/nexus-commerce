'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { departmentByNo } from '../../../../../lib/department/model'
import { useDepartments } from '../../../../../lib/department/use-departments'
import { useOfficeApi, useOfficeSession } from '../../../../../lib/session/context'
import { companyPrefix } from '../../../../../lib/session/session'
import { useT } from '../../../../../lib/i18n/provider'
import { useUndo } from '../../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../../record-panels/i18n'
import { getOrderTeams, putOrderTeams } from '../../../../production/teams/api'
import { tellOrderTeamsChanged } from '../../../../production/teams/teams-changed'
import { ProtectionAct } from '../../../../../record-panels/protection/Protection'
import { StandardLabelAct } from '../../../../../record-panels/standard-label/StandardLabelAct'
import { readLineRoutes } from '../../../../products/styles/routing/line/api'
import { readProblem } from '../../../../warehouse/shipments/model'
import { refusedOf } from './refused'
import { keepDrawingPrinted, printAndStart, printStartPreview, readFirstPiece, readPlacements, readPrintMaterials, type FirstPiece, type MaterialsRead, type Placement, type PrintPreview } from './api'
import { answersAfter, NO_ANSWERS, startBodyOf, startHeldOf, type StartAnswers } from './asks'
import { PRINT_NS, mayPrintOf, startPiecesOf } from './model'
import { savedOf } from './place/model'
import { PlaceScanCodeWindow } from './PlaceScanCodeWindow'
import { sampleStepsOf } from './sheet/model'
import { PrintSheet } from './sheet/PrintSheet'
import { DrawingPagesWindow } from './DrawingPagesWindow'
import { DrawingShut, printableOf } from './print-drawing'
import { drawKeyOf, useDrawnPages } from './use-drawn-pages'
import { usePrintUndo } from './use-print-undo'
import { PrintStartView, type PrintStartViewModel, type StartPieceView } from './view/PrintStartView'
import { checkDoorsOf } from '../before-print/model'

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
 *
 * An order without a team goes to its site's only team at the press (the preview's `onlyTeam`; the window says so, one press leaves it
 * without). Closed, the page says to whom it went, with Undo for who gives orders to teams (production.teams.assign): the same take-off as
 * "Take every team out".
 */
export interface PrintStartWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The company the page works in (the session's). */
  readonly companyId: string
  /** The order (SalesOrder id). */
  readonly orderId: string
  /**
   * owr-s3-fin2 (audit row 48; app.js:166): the print is made and its sheet closed — the page says "The pages and the cards are printed.
   * The baskets start at …" (the first department of each line's route, once each; none known: an empty list) and may open Production.
   */
  readonly onStarted?: (said: { readonly departments: readonly string[]; readonly cards: boolean }) => void
  /** The start was taken back from its message (Undo): the page reads the order again. */
  readonly onChanged?: () => void
}

export function PrintStartWindow(props: PrintStartWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={PRINT_NS}>
      <Container {...props} />
    </WithMessages>
  )
}

function Container({ open, onClose, companyId, orderId, onStarted, onChanged }: PrintStartWindowProps): ReactElement {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const may = useMemo(() => mayPrintOf(session.permissions), [session.permissions])
  const t = useT('print-start')
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [leaveNoTeam, setLeaveNoTeam] = useState(false)
  const [preview, setPreview] = useState<PrintPreview | null>(null)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [answers, setAnswers] = useState<StartAnswers>(NO_ANSWERS)
  const [materials, setMaterials] = useState<MaterialsRead | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PrintStartViewModel['writeProblem']>(null)
  const [printId, setPrintId] = useState<string | null>(null)
  const key = useRef<{ body: string; key: string } | null>(null)
  // owb-ss-lm2a: the saved places, the pages drawn, the first line's route, Place the scan code at a piece.
  const [placements, setPlacements] = useState<readonly Placement[]>([])
  // owr-s3-6 (COVERAGE O2): the code's places on the measurement pages (their own rows); Place the scan code opens on the page tapped.
  const [measurePlacements, setMeasurePlacements] = useState<readonly Placement[]>([])
  // owr-s3-fin2 (audit row 48): every line's route (its departments' numbers), not only the first: where the baskets start
  const [routes, setRoutes] = useState<ReadonlyMap<string, readonly number[]>>(new Map())
  const [placing, setPlacing] = useState<{ readonly salesOrderLineId: string; readonly kind: 'DESIGN' | 'MEASUREMENTS' } | null>(null)
  const { departments } = useDepartments(api)
  // The paper speaks the factory's own words and the floor's second language, never the language of this page.
  const { departments: ownDepartments } = useDepartments(api, { locale: 'en' })
  const { departments: italianDepartments } = useDepartments(api, { locale: 'it' })
  const said = usePrintUndo(onChanged)
  /** Started: what is still to be said, "Printed … Undo". It is said once, also when somebody else closes this window with its own. */
  const owed = useRef(false)
  const words = useRef<() => void>(() => undefined)
  const sayIt = useCallback(() => {
    if (!owed.current) return
    owed.current = false
    words.current()
  }, [])
  useEffect(() => sayIt, [sayIt])

  const shown = useRef<PrintPreview | null>(null)
  const load = useCallback(() => {
    printStartPreview(api, orderId)
      .then((value) => {
        const before = shown.current
        shown.current = value
        setAnswers((now) => answersAfter(now, before, value))
        setPreview(value)
        setReadFailed(null)
      })
      .catch((error: unknown) => setReadFailed(readProblem(error)))
  }, [api, orderId])
  useEffect(() => load(), [load])

  // The names of what is missing come after the checks: the window never waits for them.
  const asksMaterials = preview?.state === 'READY'
  useEffect(() => {
    if (!asksMaterials) return
    const abort = new AbortController()
    readPrintMaterials(api, orderId, abort.signal).then(setMaterials, () => undefined)
    return () => abort.abort()
  }, [api, orderId, asksMaterials])

  // One piece is made first while the rest waits: said before the press (who does not read the work orders is told nothing).
  const [firstPiece, setFirstPiece] = useState<FirstPiece | null>(null)
  const readsWork = session.permissions.includes('workorders.view')
  useEffect(() => {
    if (!open || !readsWork) return
    const abort = new AbortController()
    readFirstPiece(api, orderId, abort.signal).then(setFirstPiece, () => undefined)
    return () => abort.abort()
  }, [api, orderId, open, readsWork])

  // The places of the code (a reader who may not read them sees the usual place: nothing is said).
  const loadPlaces = useCallback(() => {
    readPlacements(api, orderId)
      .then((answer) => {
        setPlacements(answer.placements)
        setMeasurePlacements(answer.measurementPlacements)
      })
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
        setRoutes(new Map(answer.lines.map((entry) => [entry.lineId, entry.steps.map((step) => step.number)] as const)))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [api, orderId, firstLine])
  const routeNos = useMemo(() => (firstLine ? (routes.get(firstLine) ?? []) : []), [routes, firstLine])
  const floorLanguages = preview?.card?.floorLanguages
  const sampleSteps = useMemo(() => sampleStepsOf(routeNos, ownDepartments, italianDepartments, floorLanguages ?? []), [routeNos, ownDepartments, italianDepartments, floorLanguages])
  // owr-s3-fin2 (audit row 48; app.js:166 `basketsOf(arg).map(b => STG(routeStages(b)[0]).en)`): the department each line's baskets start
  // at, once each, in the lines' order
  const startsAt = useMemo(() => {
    const lines = preview ? (preview.baskets.lines.length > 0 ? preview.baskets.lines.map((line) => line.salesOrderLineId) : preview.pages.map((page) => page.salesOrderLineId)) : []
    return [...new Set(lines.flatMap((lineId) => {
      const no = routes.get(lineId)?.[0]
      const dept = no === undefined ? null : departmentByNo(departments, no)
      return dept ? [dept.name] : []
    }))]
  }, [preview, routes, departments])

  // Each page drawn once, small (a PDF's first page, or the picture as it is); owr-s3-25 (26A): and each piece's garment picture.
  const drawn = useDrawnPages(
    api,
    useMemo(() => pieces.flatMap((piece) => [...piece.pages.map((page) => ({ fileId: page.fileId, contentType: page.contentType, page: 1 })), ...(piece.picture ? [{ fileId: piece.picture.fileId, contentType: piece.picture.contentType, page: 1 }] : [])]), [pieces]),
  )

  const pieceViews = useMemo<StartPieceView[]>(
    () =>
      pieces.map((piece) => ({
        ...piece,
        pictureDrawn: (() => {
          const value = piece.picture ? drawn.get(drawKeyOf({ fileId: piece.picture.fileId, page: 1 })) : undefined
          return value && value !== 'failed' ? value : null
        })(),
        pages: piece.pages.map((page) => {
          const value = drawn.get(drawKeyOf({ fileId: page.fileId, page: 1 }))
          return { ...page, drawn: value && value !== 'failed' ? value : null, drawFailed: value === 'failed', saved: savedOf(page.kind === 'MEASUREMENTS' ? measurePlacements : placements, page.salesOrderLineId, page.fileId, 1) }
        }),
      })),
    [pieces, drawn, placements, measurePlacements],
  )

  const held = startHeldOf({ may, preview, answers, busy })

  const start = async () => {
    if (!preview || held) return
    const body = startBodyOf(preview, answers, leaveNoTeam)
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      const started = await printAndStart(api, orderId, body, key.current.key)
      owed.current = true
      setPrintId(started.printId)
    } catch (error) {
      setProblem(refusedOf(error))
      // A refusal (problems, a version that moved, printed meanwhile): the preview says it again in words.
      load()
    } finally {
      setBusy(false)
    }
  }

  /** The approved drawing itself, all its pages: read first, then kept in the history, then printed. What cannot be read is not said to be printed. */
  const [drawingBusy, setDrawingBusy] = useState(false)
  const [pagesOpen, setPagesOpen] = useState(false)
  const printTheDrawing = async () => {
    const drawing = preview?.drawing
    if (!drawing || drawingBusy) return
    setDrawingBusy(true)
    setProblem(null)
    try {
      const print = await printableOf(api, drawing.files)
      await keepDrawingPrinted(api, orderId, drawing.files.map((file) => file.fileId), newIdempotencyKey())
      await print()
    } catch (error) {
      setProblem(error instanceof DrawingShut ? { own: { key: `start.drawing.shut.${error.why}`, params: { name: error.file.name } }, detail: null, file: error.file } : refusedOf(error))
    } finally {
      setDrawingBusy(false)
      load()
    }
  }

  /** The page says which team got the order, with its Undo (the order's own Team part offers the same to whoever comes later). */
  const sayTeam = () => {
    const team = preview?.onlyTeam
    if (!team || leaveNoTeam || !session.permissions.includes('production.teams.assign')) return
    doneWithUndo({
      message: t('start.onlyTeam.given', { team: team.name }),
      undone: t('start.onlyTeam.takenOff'),
      undo: async () => {
        const read = await getOrderTeams(api, orderId)
        // Given on to another team meanwhile: that stays.
        if (read.rows.some((row) => row.team.id !== team.id)) {
          toast(t('start.onlyTeam.other'), 'danger')
          return 'said'
        }
        if (read.rows.length > 0) await putOrderTeams(api, orderId, { version: read.version, rows: [] })
      },
      onAnswer: () => tellOrderTeamsChanged(orderId),
    })
  }

  // Started: the print sheet of the new print over the page; closing it closes the window (owr-s3-fin2, row 48: and says where it starts).
  words.current = () => {
    said({ orderId, printId: printId ?? undefined, departments: startsAt, cards: preview?.basketsAtPrint === true })
    sayTeam()
  }
  if (printId)
    return (
      <PrintSheet
        api={api}
        orderId={orderId}
        printId={printId}
        onClose={() => {
          onStarted?.({ departments: startsAt, cards: preview?.basketsAtPrint === true })
          onClose()
          // After the window is gone: an open window makes the message under it dead.
          sayIt()
        }}
      />
    )

  const model: PrintStartViewModel = {
    open,
    state: readFailed ? 'failed' : preview ? 'ready' : 'reading',
    readProblem: readFailed,
    orderNumber: null,
    preview,
    answers,
    materials,
    firstPiece,
    prefix: companyPrefix(session.company?.code ?? ''),
    doors: checkDoorsOf(session.permissions),
    drawingBusy,
    held,
    busy,
    writeProblem: problem,
    pieces: pieceViews,
    sampleSteps,
    mayPlace: may,
    leaveNoTeam,
  }
  return (
    <>
      <PrintStartView
        model={model}
        actions={{
          onClose: () => {
            if (!busy) onClose()
          },
          onTick: (ask, on) => {
            setAnswers((now) => ({ ...now, ticks: { ...now.ticks, [ask]: on } }))
            setProblem(null)
          },
          onWords: (words) => {
            setAnswers((now) => ({ ...now, words }))
            setProblem(null)
          },
          onStart: () => void start(),
          onDrawing: () => void printTheDrawing(),
          onOpenFile: () => {
            if (problem?.file) window.open(URL.createObjectURL(new Blob([problem.file.bytes as BlobPart], { type: 'application/pdf' })), '_blank', 'noopener')
          },
          onPages: () => setPagesOpen(true),
          onLeaveNoTeam: setLeaveNoTeam,
          onPlace: (salesOrderLineId, kind) => setPlacing({ salesOrderLineId, kind }),
          labelAct: (styleId) => <StandardLabelAct key={styleId} styleId={styleId} orderId={orderId} onMade={load} />,
          protectionAct: (styleId) => <ProtectionAct key={styleId} styleId={styleId} asked onSaid={load} />,
        }}
      />
      <DrawingPagesWindow open={pagesOpen} orderId={orderId}
        onClose={(saved) => {
          setPagesOpen(false)
          if (saved) load()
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
          back="print"
        />
      ) : null}
    </>
  )
}

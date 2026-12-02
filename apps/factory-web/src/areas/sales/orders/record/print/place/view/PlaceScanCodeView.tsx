'use client'

import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react'
import { ChevronLeft, ChevronRight, Hand, Lock, Printer, ScanLine } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, InfoTip, Pill, SegmentedControl } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../../lib/i18n/provider'
import { PartReading } from '../../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../../lib/window-shell/view/WindowShell'
import { boxHeightOf, dragged, keyed, maxSizeOf, MIN_CODE_MM, placeKeyOf, pxPerMmOf, QUICK_PLACES, quickPlaceOf, regionOf, resized, sized, type PageMm, type Place, type Said, type SavedPlace } from '../model'
import { SampleCode } from '../../card/SampleCode'
import { CodeBoxInside } from '../../view/CodeBox'
import '../../print.css'

/**
 * owb-ss4b step 4.4, owb-ss-lm2c (look match; design plan § 5f "Place the code"; prototype ui.js `qrModal`) — the window "Place the
 * scan code · Race suit 1", drawn with the ONE window frame as the prototype draws it (the design page only: the database keeps a
 * scan code off body data, so a measurement page keeps the usual place): the page big with the code you drag and whose corner you pull,
 * and under it "Drag the code to any free place. …" (the keys in ONE ⓘ); beside it, in a card, "Size" with "37 mm wide" and its slider, "Place" in one word ("Top right — the usual
 * place"), the six quick places, the rule "Each piece keeps the code on one printed page at least. …" and who placed it. The place saves
 * by itself when a move ends (no Save press). At the foot: ‹ 1 of 3 ›, Close (nothing to cancel: a move is saved) and ONE act (Go to
 * the print… / Print this page again…). owb-ss-lm2e: the head's printer tile (violet) and the printer on the act, as the prototype.
 * Never under 20 mm, never off the page: the drag, the corner, the slider and the keys stop there, and a line says why. Draws its model;
 * fetches nothing (it measures the page it draws to turn pixels into millimetres).
 *
 * owr-s3-6 (COVERAGE O2; prototype ui.js qrModal): a piece with a measurement page gets the switch "Design page · Measurement page"; the
 * measurement page's code is placed and saved the same way (its own row), its usual place bottom right.
 */

export interface PlacePiece {
  readonly salesOrderLineId: string
  readonly label: string
  /** owr-s3-6 (COVERAGE O2): the pages this piece offers, in the switch's order (its design page, its measurement page). */
  readonly kinds: readonly ('DESIGN' | 'MEASUREMENTS')[]
  /** owr-s3-25 (25A): the number under the code (the placements read's `codeNumber`); empty: none said. */
  readonly codeNumber?: string
}

export interface PlaceScanCodeViewModel {
  readonly open: boolean
  readonly state: 'reading' | 'failed' | 'none' | 'ready'
  /** Why it could not be read: a `shipments` word (problem.read.*), or `place.notForYou` (this reader may not open the pages). */
  readonly readProblem: string | null
  readonly pieces: readonly PlacePiece[]
  readonly pieceIndex: number
  /** owr-s3-6: the page shown — the design page, or the piece's measurement page (prototype ui.js qrModal's switch). */
  readonly pageKind: 'DESIGN' | 'MEASUREMENTS'
  /** The page drawn and its own size in mm; null while it draws. */
  readonly drawn: ({ readonly src: string } & PageMm) | null
  readonly drawFailed: boolean
  readonly place: Place | null
  readonly saved: SavedPlace | null
  /** Why the last move stopped (under 20 mm, the edge). */
  readonly why: Said | null
  /** A save runs. */
  readonly busy: boolean
  /** The place was just saved. */
  readonly savedNow: boolean
  /** A refused save, in the Warehouse's refusal words (`shipments`: problem.write.*), with the API's sentence. */
  readonly writeProblem: { readonly key: string; readonly detail: string | null } | null
  /** The foot's ONE act: "Go to the print…", "Print this page again…", or none (Close). */
  readonly act: 'goPrint' | 'printAgain' | null
}

export interface PlaceScanCodeViewActions {
  readonly onClose: () => void
  readonly onPiece?: (index: number) => void
  /** owr-s3-6: the switch Design page · Measurement page. */
  readonly onPageKind?: (kind: 'DESIGN' | 'MEASUREMENTS') => void
  /** A move as it happens (the drag, the corner, the slider, a key, a quick place). */
  readonly onPlace?: (place: Place, why: Said | null) => void
  /** A move has ended: save it (a moment later). */
  readonly onCommit?: () => void
  readonly onAct?: () => void
}

const NO_ACTIONS: PlaceScanCodeViewActions = Object.freeze({ onClose: () => undefined })

export function PlaceScanCodeView({ model, actions = NO_ACTIONS }: { model: PlaceScanCodeViewModel; actions?: PlaceScanCodeViewActions }): ReactElement {
  const t = useT('print-start')
  const s = useT('shipments')
  const piece = model.pieces[model.pieceIndex] ?? null
  const n = model.pieces.length
  const printAct = model.state === 'ready' && model.act ? { words: t(model.act === 'printAgain' ? 'place.printAgain' : 'place.goPrint'), icon: <Printer size={14} aria-hidden />, onAct: () => actions.onAct?.() } : null
  // owr-s2-24 (P/ui.js:262 the foot `btn({ act:'closeModal', label:'Close', kind: <a print act> ? '' : 'primary' })`): Close is plain beside
  // the print act; with none, Close is the primary, alone (owr-b-18's `leave={false}` + Close as the act).
  const act = printAct ?? { words: t('place.close'), onAct: actions.onClose }
  const stepper =
    model.state === 'ready' && n > 1 ? (
      <span className="fw-place-step">
        <Button size="sm" aria-label={t('place.piecePrev')} onClick={() => actions.onPiece?.((model.pieceIndex - 1 + n) % n)}>
          <ChevronLeft size={16} aria-hidden />
        </Button>
        <b className="fw-place-step-n">{t('place.pieceOf', { n: model.pieceIndex + 1, of: n })}</b>
        <Button size="sm" aria-label={t('place.pieceNext')} onClick={() => actions.onPiece?.((model.pieceIndex + 1) % n)}>
          <ChevronRight size={16} aria-hidden />
        </Button>
      </span>
    ) : undefined
  return (
    // owr-s3-26 (look W2-O2; prototype ui.js:254 qrModal `.mhead`: ic('scan') · the title · the `seg` switch · ×): the head's icon is the
    // design's scan mark (lucide ScanLine = the sprite's i-scan), and the switch Design page · Measurement page stands IN the head (the
    // frame's head slot since owr-b-18), no more above the page.
    <WindowShell open={model.open} onClose={actions.onClose} title={piece ? t('place.titleOf', { label: piece.label }) : t('place.title')} act={act} more={stepper} size="xl" width={1180 /* owr-s2-24: P/ui.js:254 qrModal `.modal.wide.mkmodal` */} icon={ScanLine} tone="slate" headChip={model.state === 'ready' ? <PageKinds model={model} actions={actions} /> : null} leave={printAct ? t('place.close') : false}>
      <div className="fw-pwin">
        {model.state === 'reading' ? <PartReading rows={4} height={48} /> : null}
        {model.state === 'failed' ? <Banner tone="danger" title={t('place.readFailed')}>{model.readProblem ? (model.readProblem.startsWith('place.') ? t(model.readProblem) : s(model.readProblem)) : null}</Banner> : null}
        {model.state === 'none' ? <p className="fw-print-mu">{t('place.none')}</p> : null}
        {model.state === 'ready' && piece ? <Ready model={model} actions={actions} /> : null}
        {model.writeProblem ? (
          <Banner tone="danger" title={s(model.writeProblem.key)}>
            {model.writeProblem.detail}
          </Banner>
        ) : null}
      </div>
    </WindowShell>
  )
}

/** owr-s3-6 (COVERAGE O2; prototype ui.js qrModal `seg`): a piece with a design page and a measurement page — which page the code is placed on. */
function PageKinds({ model, actions }: { model: PlaceScanCodeViewModel; actions: PlaceScanCodeViewActions }): ReactElement | null {
  const t = useT('print-start')
  const kinds = model.pieces[model.pieceIndex]?.kinds ?? []
  if (kinds.length < 2) return null
  return (
    <div className="fw-place-kinds">
      <SegmentedControl size="sm" ariaLabel={t('place.whichPage')} value={model.pageKind} onChange={(value) => actions.onPageKind?.(value === 'MEASUREMENTS' ? 'MEASUREMENTS' : 'DESIGN')} options={kinds.map((kind) => ({ value: kind, label: t(kind === 'MEASUREMENTS' ? 'start.page.measurements' : 'start.page.design') }))} />
    </div>
  )
}

function Ready({ model, actions }: { model: PlaceScanCodeViewModel; actions: PlaceScanCodeViewActions }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  const piece = model.pieces[model.pieceIndex] ?? null
  return (
    <>
      <div className="fw-place">
        <div className="fw-place-stage">
          {model.drawn && model.place ? <Stage drawn={model.drawn} place={model.place} seed={`${piece?.salesOrderLineId ?? ''}:${model.pageKind}`} number={piece?.codeNumber ?? ''} actions={actions} /> : model.drawFailed ? <p className="fw-print-mu">{t('place.drawFailed')}</p> : <PartReading rows={1} height={320} />}
          <p className="fw-place-hint">
            <Hand size={14} aria-hidden /> {t('place.drag')} <InfoTip tip={t('place.keys')} />
          </p>
        </div>
        <div className="fw-place-side">
          {model.drawn && model.place ? <Side drawn={model.drawn} place={model.place} saved={model.saved !== null} actions={actions} /> : null}
          {model.why ? <Banner tone="warning" title={t(model.why.key, model.why.params)} /> : null}
          <Banner tone="info" icon={<Lock size={18} aria-hidden />}>
            <b>{t('place.ruleTitle')}</b> {t('place.rule', { min: MIN_CODE_MM })}
          </Banner>
          <p className="fw-print-mu" role="status">
            {model.busy ? t('place.saving') : model.savedNow ? t('place.savedNow') : model.saved ? t('place.savedBy', { name: model.saved.placedBy.name, at: formatDateTime(model.saved.placedAt, { locale }) }) : t('place.notSaved')}
          </p>
        </div>
      </div>
    </>
  )
}

/** The page big, the code as a box: drag it, pull its corner, or move it with the keys. A move saves when it ends. */
function Stage({ drawn, place, seed, number, actions }: { drawn: { readonly src: string } & PageMm; place: Place; seed: string; number: string; actions: PlaceScanCodeViewActions }): ReactElement {
  const t = useT('print-start')
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ readonly kind: 'move' | 'size'; readonly x: number; readonly y: number; readonly start: Place } | null>(null)
  const begin = (kind: 'move' | 'size') => (event: PointerEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { kind, x: event.clientX, y: event.clientY, start: place }
  }
  const move = (event: PointerEvent<HTMLElement>) => {
    const now = drag.current
    if (!now || !box.current) return
    const pxPerMm = pxPerMmOf(drawn, box.current.clientWidth)
    const next = (now.kind === 'move' ? dragged : resized)(now.start, event.clientX - now.x, event.clientY - now.y, pxPerMm, drawn)
    actions.onPlace?.(next.place, next.why)
  }
  const end = () => {
    if (!drag.current) return
    drag.current = null
    actions.onCommit?.()
  }
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    const key = placeKeyOf(event)
    if (!key) return
    event.preventDefault()
    const next = keyed(place, key, drawn)
    actions.onPlace?.(next.place, next.why)
    actions.onCommit?.()
  }
  const ratio = drawn.widthMm / drawn.heightMm
  const square: CSSProperties = {
    left: `${(place.xMm / drawn.widthMm) * 100}%`,
    top: `${(place.yMm / drawn.heightMm) * 100}%`,
    width: `${(place.sizeMm / drawn.widthMm) * 100}%`,
    // owr-s3-25 (25A): the design's box — the code and its number under it, 1.17 × as high as wide.
    height: `${(boxHeightOf(place.sizeMm) / drawn.heightMm) * 100}%`,
  }
  return (
    <div ref={box} className="fw-place-page" style={{ aspectRatio: `${drawn.widthMm} / ${drawn.heightMm}`, width: `min(100%, ${(60 * ratio).toFixed(2)}vh)` }}>
      <img className="fw-place-img" src={drawn.src} alt={t('place.pageAlt')} draggable={false} />
      <div
        className="fw-place-code"
        style={square}
        role="group"
        tabIndex={0}
        aria-label={t('place.codeLabel', { where: t(`place.region.${regionOf(place, drawn)}`), mm: Math.round(place.sizeMm) })}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft + -"
        onPointerDown={begin('move')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={onKey}
      >
        {/* owr-s3-25 (prototype ui.js:220 qrLayer with `drag`): the drawn code and its number, as on the page tile and the paper. */}
        <CodeBoxInside number={number}>
          <SampleCode seed={seed} />
        </CodeBoxInside>
        {/* The corner: the pointer it catches still reaches the box's own move and end (they bubble), so it needs only its start. */}
        <span className="fw-place-corner" aria-hidden onPointerDown={begin('size')} />
      </div>
    </div>
  )
}

/** The size in mm and its slider, the place in one word, the six quick places. */
function Side({ drawn, place, saved, actions }: { drawn: PageMm; place: Place; saved: boolean; actions: PlaceScanCodeViewActions }): ReactElement {
  const t = useT('print-start')
  const where = t(`place.region.${regionOf(place, drawn)}`)
  const max = Math.floor(maxSizeOf(drawn))
  return (
    <>
      <label className="fw-place-size">
        <span className="fw-place-row">
          <b>{t('place.size')}</b>
          <Pill tone="neutral">{t('place.mm', { mm: Math.round(place.sizeMm) })}</Pill>
        </span>
        <input
          type="range"
          className="fw-place-range"
          min={MIN_CODE_MM}
          max={max}
          step={0.5}
          value={place.sizeMm}
          onChange={(event) => {
            const next = sized(place, Number(event.target.value), drawn)
            actions.onPlace?.(next.place, next.why)
            actions.onCommit?.()
          }}
          aria-valuetext={t('place.mm', { mm: Math.round(place.sizeMm) })}
        />
      </label>
      <div className="fw-place-where">
        <b>{t('place.whereTitle')}</b>
        <span className="fw-print-mu">{saved ? where : t('place.usual', { where })}</span>
      </div>
      <div className="fw-place-quick-t">{t('place.quick')}</div>
      <div className="fw-place-quick">
        {QUICK_PLACES.map((spot) => (
          <Button
            key={spot}
            size="sm"
            onClick={() => {
              actions.onPlace?.(quickPlaceOf(spot, place.sizeMm, drawn), null)
              actions.onCommit?.()
            }}
          >
            {t(`place.spot.${spot}`)}
          </Button>
        ))}
      </div>
    </>
  )
}

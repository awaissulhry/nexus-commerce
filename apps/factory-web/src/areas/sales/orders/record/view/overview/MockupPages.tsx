'use client'

import { useState, type ComponentProps, type ReactElement } from 'react'
import { ChevronLeft, ChevronRight, Download, Expand, FileText, Minus, Plus, ScanLine } from 'lucide-react'
import { Modal } from '../../../../../../lib/i18n/ds-parts' // the DS window with its words
import { Banner } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import type { ReadPictures } from '../../../../../../lib/record-picture/cache'
import type { PictureSource } from '../../../../../../lib/record-picture/model'
import { useFlowWords } from '../../flow-words'
import type { Placements } from '../../print/api'
import { A4_UPRIGHT, codeWordsOf } from '../../print/model'
import { savedOf } from '../../print/place/model'
import { PageThumb } from '../../print/view/PageThumb'
import { drawKeyOf } from '../../print/use-drawn-pages'
import { PlaceScanCodeWindow } from '../../print/PlaceScanCodeWindow'
import { MockupViewer } from './FlowParts'
import { FileTag, MockCap, MockStage, MockStrip, MockThumb } from '../../../../../../lib/mockup-view/MockupView' // owr-s2-where: the ONE face of a design page
import { SampleCode } from '../../print/card/SampleCode'
import { pageSizeWordsOf, type MockPage } from '../../overview/mockup'
import type { MockupPagesRead } from '../../overview/use-mockup-pages' // owr-s2-7: the page reads, the view draws
import '../../print/print.css' // the page tile's own look (PageThumb)

/**
 * owr-s2-4 step 1 (O7; prototype ui.js mockViewer) — the Overview's mockup viewer: each line's design page fitted ("Open big"), its file
 * name + "A4 page · front and back on one page", "i of n" (one page a line), the scan code on the print ("Scan code on the print: top
 * right" · "Placed by Dina" or "The usual place. It is on every printed page.") with Place the scan code…, and the page thumbs to walk the
 * lines. S3's print read (`GET …/placements`: the design pages and their saved code places; production.print.start, or the Factory
 * designer on the order) and the drawn pages come from the page (owr-s2-7: `overview/use-mockup-pages`, check-view-boundaries — a view
 * fetches nothing). A reader without that read — or an order with no design page yet — keeps the order's ONE picture (MockupViewer).
 */
export interface MockupPagesProps {
  readonly orderId: string
  readonly companyId: string
  readonly number: string
  /** The order's lines with the artwork files the reader may open (a design page's file name comes from there). */
  readonly lines: readonly { readonly id: string; readonly artwork?: readonly { readonly fileId: string; readonly name: string }[] | undefined }[]
  /** The picture read: the fallback (no print read, no design page). */
  readonly read: ReadPictures | null
  readonly source?: PictureSource
  /** Place the scan code…: who prints, or the designer on the order, while the order is confirmed or in production (as Production). */
  readonly mayPlace: boolean
  /** owr-s2-7: the page's read of the design pages (placements + drawn pages); null or absent: the order's picture. */
  readonly pagesRead?: MockupPagesRead | null
}

export function MockupPages(props: MockupPagesProps): ReactElement {
  const read = props.pagesRead ?? null
  const answer = read?.answer ?? null
  if (!read || read.pages.length === 0 || answer === null || answer === 'none') return <MockupViewer orderId={props.orderId} number={props.number} read={props.read} source={props.source} />
  return <Pages {...props} pages={read.pages} drawn={read.drawn} placements={answer.placements} onPlaced={read.again} download={read.download} />
}

function Pages({ orderId, companyId, pages, drawn, placements, mayPlace, onPlaced, download }: MockupPagesProps & { readonly pages: readonly MockPage[]; readonly drawn: MockupPagesRead['drawn']; readonly placements: Placements['placements']; readonly onPlaced: () => void; readonly download?: MockupPagesRead['download'] }): ReactElement {
  const f = useFlowWords()
  const [at, setAt] = useState(0)
  const [big, setBig] = useState(false)
  const [placing, setPlacing] = useState(false)
  const index = Math.min(at, pages.length - 1)
  const page = pages[index]!
  const drawnOf = (entry: MockPage) => {
    const value = drawn.get(drawKeyOf({ fileId: entry.fileId, page: 1 }))
    return value && value !== 'failed' ? value : null
  }
  const shown = drawnOf(page)
  const saved = savedOf(placements, page.salesOrderLineId, page.fileId, 1)
  const code = codeWordsOf(saved, shown ?? A4_UPRIGHT)
  const waiting = drawn.get(drawKeyOf({ fileId: page.fileId, page: 1 })) === 'failed' ? f('owr.mock.failed') : f('owr.mock.drawing')
  return (
    <div className="fw-mkv">
      {/* owr-s2-where (the Owner's picture; prototype ui.js:231-236 mockViewer): the shared face of a design page (lib/mockup-view) — the
          dotted stage whose whole face opens the page big, the file row with its type tile, the code row, the 112 px page strip. */}
      <MockStage open={() => setBig(true)} openLabel={f('owr.mock.openBig')} openShort={f('owr.mock.openBigShort')}>
        {/* owr-s3-24 (prototype ui.js:231 `mockPage(o, i)`): the Overview draws the page WITHOUT its code; the line under it says where it prints. */}
        <PageThumb drawn={shown} fallback={A4_UPRIGHT} code={null} waiting={waiting} />
      </MockStage>
      <MockCap tile={<FileTag name={page.name} contentType={page.contentType} />} name={page.name} sub={f('owr.mock.page', { size: pageSizeWordsOf(shown, f) })} end={pages.length > 1 ? <Pill tone="neutral">{f('owr.mock.of', { i: index + 1, n: pages.length })}</Pill> : null} />
      <MockCap
        tile={
          // owr-s2-where (prototype ui.js:237 `.qrmini` qrSVG): a small picture of a code in a white 30 px tile, as the design draws it.
          <span className="fw-mkv-qr" aria-hidden="true">
            <SampleCode seed={`${page.salesOrderLineId}:DESIGN`} />
          </span>
        }
        name={f('owr.mock.code', { place: f(`owr.mock.region.${code.region}`) })}
        wrap
        sub={code.by ? f('owr.mock.placedBy', { name: code.by }) : f('owr.mock.usual')}
        end={
          mayPlace ? (
            <Button size="sm" variant="secondary" onClick={() => setPlacing(true)}>
              <ScanLine size={14} aria-hidden /> {f('owr.mock.place')}
            </Button>
          ) : null
        }
      />
      {pages.length > 1 ? (
        <MockStrip label={f('owr.mock.strip')}>
          {pages.map((entry, k) => (
            <MockThumb key={entry.salesOrderLineId} pressed={k === index} label={f('owr.mock.thumb', { i: k + 1 })} title={entry.label} onPick={() => setAt(k)}>
              <PageThumb drawn={drawnOf(entry)} fallback={A4_UPRIGHT} code={null} waiting="" />
            </MockThumb>
          ))}
        </MockStrip>
      ) : null}
      {big ? <BigPage pages={pages} index={index} onIndex={setAt} shown={shown} waiting={waiting} download={download} onClose={() => setBig(false)} /> : null}
      {placing ? (
        <PlaceScanCodeWindow
          open
          onClose={() => {
            setPlacing(false)
            onPlaced()
          }}
          companyId={companyId}
          orderId={orderId}
          atPiece={page.salesOrderLineId}
        />
      ) : null}
    </div>
  )
}

/**
 * owr-s2-42 (item 5, look round 8 S2-14; prototype rec.js:467-468 "What we make it to" `.mkrow` of `.mk-th` buttons) — Production's row of
 * each line's design page (the scan code on it, where it prints), a press opens that page big (the SAME "Open big" window as the Overview's
 * viewer). The same page read as the Overview's (`pagesRead`, S3's placements + the drawn pages); null when there is no design page to
 * show (no read, none, still reading): the section then draws its lines' own pictures.
 */
export function MockupThumbs({ pagesRead }: { readonly pagesRead?: MockupPagesRead | null }): ReactElement | null {
  const f = useFlowWords()
  const [big, setBig] = useState<number | null>(null)
  const answer = pagesRead?.answer ?? null
  const pages = pagesRead?.pages ?? []
  if (!pagesRead || pages.length === 0 || answer === null || answer === 'none') return null
  const drawn = pagesRead.drawn
  const drawnOf = (entry: MockPage) => {
    const value = drawn.get(drawKeyOf({ fileId: entry.fileId, page: 1 }))
    return value && value !== 'failed' ? value : null
  }
  const codeOf = (entry: MockPage) => codeWordsOf(savedOf(answer.placements, entry.salesOrderLineId, entry.fileId, 1), drawnOf(entry) ?? A4_UPRIGHT).place
  const waitingOf = (entry: MockPage) => (drawn.get(drawKeyOf({ fileId: entry.fileId, page: 1 })) === 'failed' ? f('owr.mock.failed') : f('owr.mock.drawing'))
  const open = big === null ? null : Math.min(big, pages.length - 1)
  return (
    <div className="fw-mkv-row" role="group" aria-label={f('owr.mock.strip')}>
      {pages.map((entry, k) => (
        <button key={entry.salesOrderLineId} type="button" className="fw-mkv-mk" aria-label={f('owr.mock.thumb', { i: k + 1 })} title={entry.label} onClick={() => setBig(k)}>
          <span className="fw-mkv-mkb">
            {/* owr-s3-24 (prototype rec.js:468 `mockPage(o, i, { qr:true })`): here the design draws the code — the same picture as the print window's page. */}
            <PageThumb drawn={drawnOf(entry)} fallback={A4_UPRIGHT} code={codeOf(entry)} codeSeed={`${entry.salesOrderLineId}:DESIGN`} codeNumber={entry.codeNumber} waiting={waitingOf(entry)} />
          </span>
        </button>
      ))}
      {open !== null ? <BigPage pages={pages} index={open} onIndex={setBig} shown={drawnOf(pages[open]!)} waiting={waitingOf(pages[open]!)} download={pagesRead.download} onClose={() => setBig(null)} /> : null}
    </div>
  )
}

/**
 * owr-s2-16 (look round 2 S2-11; prototype ui.js mockModal) — "Open big": the line's design page in a wide window. Head: the file tile, its
 * name, "A4 page · front and back". Body: the whole page, at 100 % to 300 % (it scrolls when bigger). Foot: ‹ i of n › between the lines'
 * pages (several lines only), then − zoom + · Whole page · Download (the order files' route; a refusal said in the window).
 * owr-s2-24: the design's 1180 (`prototype/js/ui.js:247` `.modal.wide.mkmodal`, v2.css:733) through owr-b-18's `width` — on the DS size
 * xl, as window-width.css leaves an xxl (table) window in its own room; a phone keeps the bottom sheet.
 */
const ZOOMS = [1, 1.5, 2, 2.5, 3] as const
/**
 * owr-s2-fl1 (full list row 2, for S1's "Zoom…" in the ONE file viewer; the Owner's 1A): exported as it is — the same face and props.
 * A host feeds it from the SAME read as this page (overview/use-mockup-pages.ts useMockupPages: `pages`, `drawn` → `shown`, `download`)
 * and must hold the 'order-record-flow' words (useFlowWords). Nothing in it is the order page's own.
 */
export function BigPage({ pages, index, onIndex, shown, waiting, download, onClose }: { readonly pages: readonly MockPage[]; readonly index: number; readonly onIndex: (index: number) => void; /** The page drawn (the current one), null while it draws. */ readonly shown: ComponentProps<typeof PageThumb>['drawn']; readonly waiting: string; readonly download?: MockupPagesRead['download']; readonly onClose: () => void }): ReactElement {
  const f = useFlowWords()
  const [zoom, setZoom] = useState<number>(1)
  const [refused, setRefused] = useState(false)
  const page = pages[index]!
  const n = pages.length
  const step = (by: number) => {
    setRefused(false)
    onIndex((index + by + n) % n)
  }
  return (
    <Modal
      open
      onClose={onClose}
      icon={FileText}
      tone="red"
      title={page.name}
      subtitle={f('owr.mock.bigSub', { size: pageSizeWordsOf(shown, f) })}
      size="xl"
      width={1180}
      className="fw-mkv-big"
      footer={
        <div className="fw-mkv-bigfoot">
          {n > 1 ? (
            <span className="fw-mkv-bigstep">
              <Button size="sm" variant="secondary" className="icon" aria-label={f('owr.mock.before')} title={f('owr.mock.before')} onClick={() => step(-1)}>
                <ChevronLeft size={16} aria-hidden />
              </Button>
              <span className="fw-mkv-bigof">{f('owr.mock.of', { i: index + 1, n })}</span>
              <Button size="sm" variant="secondary" className="icon" aria-label={f('owr.mock.next')} title={f('owr.mock.next')} onClick={() => step(1)}>
                <ChevronRight size={16} aria-hidden />
              </Button>
            </span>
          ) : null}
          <span className="fw-mkv-bigzoom">
            <Button size="sm" variant="secondary" className="icon" aria-label={f('owr.mock.smaller')} title={f('owr.mock.smaller')} disabled={zoom <= ZOOMS[0]} onClick={() => setZoom((value) => Math.max(ZOOMS[0], value - 0.5))}>
              <Minus size={16} aria-hidden />
            </Button>
            <span className="fw-mkv-bigpct">{f('owr.mock.zoom', { pct: Math.round(zoom * 100) })}</span>
            <Button size="sm" variant="secondary" className="icon" aria-label={f('owr.mock.bigger')} title={f('owr.mock.bigger')} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => setZoom((value) => Math.min(ZOOMS[ZOOMS.length - 1], value + 0.5))}>
              <Plus size={16} aria-hidden />
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setZoom(1)}>
              <Expand size={14} aria-hidden /> {f('owr.mock.whole')}
            </Button>
            {download ? (
              <Button size="sm" variant="secondary" onClick={() => void download(page.fileId, page.name).then((done) => setRefused(!done))}>
                <Download size={14} aria-hidden /> {f('owr.mock.download')}
              </Button>
            ) : null}
          </span>
        </div>
      }
    >
      {refused ? <Banner tone="danger" title={f('owr.mock.downloadFailed')} /> : null}
      <div className="fw-mkv-bigscroll">
        <div className="fw-mkv-bigpage" style={{ width: `${Math.round(zoom * 100)}%` }}>
          {/* owr-s3-24 (prototype ui.js:248 mockModal `mockPage(o, i)`): "Open big" draws the page without its code. */}
          <PageThumb drawn={shown} fallback={A4_UPRIGHT} code={null} waiting={waiting} />
        </div>
      </div>
    </Modal>
  )
}

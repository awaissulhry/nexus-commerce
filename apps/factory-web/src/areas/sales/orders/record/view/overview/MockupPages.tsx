'use client'

import { useState, type ReactElement } from 'react'
import { Expand, FileText, QrCode, ScanLine } from 'lucide-react'
import { Modal } from '../../../../../../lib/i18n/ds-parts' // the DS window with its words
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
  return <Pages {...props} pages={read.pages} drawn={read.drawn} placements={answer.placements} onPlaced={read.again} />
}

function Pages({ orderId, companyId, number, pages, drawn, placements, mayPlace, onPlaced }: MockupPagesProps & { readonly pages: readonly MockPage[]; readonly drawn: MockupPagesRead['drawn']; readonly placements: Placements['placements']; readonly onPlaced: () => void }): ReactElement {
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
      <button type="button" className="fw-mkv-stage" onClick={() => setBig(true)} aria-label={f('owr.mock.openBig')} title={f('owr.mock.openBig')}>
        <PageThumb drawn={shown} fallback={A4_UPRIGHT} code={code.place} waiting={waiting} />
        <span className="fw-mkv-zoom">
          <Expand size={13} aria-hidden /> {f('owr.mock.openBigShort')}
        </span>
      </button>
      <div className="fw-mkv-cap">
        <span className="fw-mkv-tag" aria-hidden="true">
          <FileText size={14} />
        </span>
        <span className="fw-mkv-fn">
          <b className="fw-mkv-name">{page.name}</b>
          <small>{f('owr.mock.page', { size: pageSizeWordsOf(shown, f) })}</small>
        </span>
        {pages.length > 1 ? <Pill tone="neutral">{f('owr.mock.of', { i: index + 1, n: pages.length })}</Pill> : null}
      </div>
      <div className="fw-mkv-cap">
        <span className="fw-mkv-tag" aria-hidden="true">
          <QrCode size={14} />
        </span>
        <span className="fw-mkv-fn">
          <b>{f('owr.mock.code', { place: f(`owr.mock.region.${code.region}`) })}</b>
          <small>{code.by ? f('owr.mock.placedBy', { name: code.by }) : f('owr.mock.usual')}</small>
        </span>
        {mayPlace ? (
          <Button size="sm" variant="secondary" onClick={() => setPlacing(true)}>
            <ScanLine size={14} aria-hidden /> {f('owr.mock.place')}
          </Button>
        ) : null}
      </div>
      {pages.length > 1 ? (
        <div className="fw-mkv-strip" role="group" aria-label={f('owr.mock.strip')}>
          {pages.map((entry, k) => (
            <button key={entry.salesOrderLineId} type="button" className="fw-mkv-th" aria-pressed={k === index} aria-label={f('owr.mock.thumb', { i: k + 1 })} title={entry.label} onClick={() => setAt(k)}>
              <PageThumb drawn={drawnOf(entry)} fallback={A4_UPRIGHT} code={null} waiting="" />
            </button>
          ))}
        </div>
      ) : null}
      <Modal open={big} onClose={() => setBig(false)} title={page.name} subtitle={`${number} · ${page.label}`} size="lg" className="fw-mkv-big" footer={<Button size="sm" onClick={() => setBig(false)}>{f('owr.mock.close')}</Button>}>
        <PageThumb drawn={shown} fallback={A4_UPRIGHT} code={code.place} waiting={waiting} />
      </Modal>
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

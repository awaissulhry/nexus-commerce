'use client'

import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { Expand, FileText, QrCode, ScanLine } from 'lucide-react'
import { Modal } from '../../../../../../lib/i18n/ds-parts' // the DS window with its words
import { Button, Pill } from '@nexus/ui/primitives'
import { useOfficeApi } from '../../../../../../lib/session/context'
import type { ReadPictures } from '../../../../../../lib/record-picture/cache'
import type { PictureSource } from '../../../../../../lib/record-picture/model'
import { useFlowWords } from '../../flow-words'
import { readPlacements, type Placements } from '../../print/api'
import { A4_UPRIGHT, codeWordsOf } from '../../print/model'
import { savedOf } from '../../print/place/model'
import { PageThumb } from '../../print/view/PageThumb'
import { useDrawnPages, drawKeyOf } from '../../print/use-drawn-pages'
import { PlaceScanCodeWindow } from '../../print/PlaceScanCodeWindow'
import { MockupViewer } from './FlowParts'
import { mockPagesOf, pageSizeWordsOf, type MockPage } from '../../overview/mockup'
import '../../print/print.css' // the page tile's own look (PageThumb)

/**
 * owr-s2-4 step 1 (O7; prototype ui.js mockViewer) — the Overview's mockup viewer: each line's design page fitted ("Open big"), its file
 * name + "A4 page · front and back on one page", "i of n" (one page a line), the scan code on the print ("Scan code on the print: top
 * right" · "Placed by Dina" or "The usual place. It is on every printed page.") with Place the scan code…, and the page thumbs to walk the
 * lines. It reads S3's print read (`GET …/placements`: the design pages and their saved code places; production.print.start, or the
 * Factory designer on the order). A reader without that read — or an order with no design page yet — keeps the order's ONE picture
 * (MockupViewer), as before.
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
}

export function MockupPages(props: MockupPagesProps): ReactElement {
  const api = useOfficeApi()
  const [answer, setAnswer] = useState<Placements | 'none' | null>(null)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let live = true
    readPlacements(api, props.orderId)
      .then((value) => {
        if (live) setAnswer(value)
      })
      // Not one who prints, nor the designer on the order (403 / 404), or the read failed: the order's picture, as before.
      .catch(() => {
        if (live) setAnswer('none')
      })
    return () => {
      live = false
    }
  }, [api, props.orderId, again])
  const pages = useMemo(() => (answer && answer !== 'none' ? mockPagesOf(answer, props.lines) : []), [answer, props.lines])
  if (pages.length === 0 || answer === null || answer === 'none') return <MockupViewer orderId={props.orderId} number={props.number} read={props.read} source={props.source} />
  return <Pages {...props} pages={pages} placements={answer.placements} onPlaced={() => setAgain((n) => n + 1)} />
}

function Pages({ orderId, companyId, number, pages, placements, mayPlace, onPlaced }: MockupPagesProps & { readonly pages: readonly MockPage[]; readonly placements: Placements['placements']; readonly onPlaced: () => void }): ReactElement {
  const api = useOfficeApi()
  const f = useFlowWords()
  const [at, setAt] = useState(0)
  const [big, setBig] = useState(false)
  const [placing, setPlacing] = useState(false)
  const drawn = useDrawnPages(api, useMemo(() => pages.map((page) => ({ fileId: page.fileId, contentType: page.contentType, page: 1 })), [pages]))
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

'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useState } from 'react'
import { Hourglass, Image as ImageIcon, Maximize2, Shirt } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { BASKET_NS } from '../../parts'
import type { DesignPicture } from '../api'
import { designSheetOf, type DesignLoad, type DesignPages } from '../model'
import { sized } from '../../../../lib/size'
import '../design.css'

/**
 * The design window over the basket page (640 wide on a tablet or a PC, a sheet on a phone): what to make, before anything else.
 *
 *   the size           in big letters; made to one person's measures: "Made to measure" and where the measures are (on paper, never here: body data)
 *   new design         since when the floor has it, when it is not the one the basket was printed with
 *   the design         of the basket's own line, big: the first page of a PDF, how many pages it has, "Open it all" shows every page below it; a tap
 *                      on a page makes it bigger. The order's picture or the product's says that it is not the line's own
 *   Front · Back       the product's own two pictures, when it has them
 *   Measurements (cm)  of a size of the range; none approved: one line · Details: Product · Material · Size · Pieces
 *   reading / no network / failed (with Try again): one line in the window, its Close stays
 * View only: the container (../DesignWindow) reads and draws. No name of a file and no customer.
 */

export interface DesignWindowModel {
  readonly title: string
  readonly load: DesignLoad
  /** The floor's language (a point of measure's own words). */
  readonly locale: string
  /** The design's pages; undefined while the first is drawn, 'gone' when the file is not there, null when it does not open (or there is none). */
  readonly pages?: DesignPages | 'gone' | null | undefined
  /** Every page is shown, one below the other. */
  readonly whole?: boolean
  /** Since when the floor has this design, in words ("10:20"); null: the one the basket was printed with. */
  readonly since?: string | null
}

/** `broken`: a picture (no PDF) could not be drawn, also with a fresh address. */
export type DesignWindowAction = { readonly type: 'close' } | { readonly type: 'retry' } | { readonly type: 'whole' } | { readonly type: 'broken' }

export function DesignWindowView({ model, onAction }: { model: DesignWindowModel; onAction: (action: DesignWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  const close = (
    <FloorButton size="sm" variant="secondary" className="fw-bdesign-close" onClick={() => onAction({ type: 'close' })}>
      {tb('steps.close')}
    </FloorButton>
  )
  return (
    <Modal open onClose={() => onAction({ type: 'close' })} title={model.title} size="md" sheet className="fw-floor-dialog fw-fd-window" footer={close}>
      <DesignBody model={model} onAction={onAction} />
    </Modal>
  )
}

export function DesignBody({ model, onAction }: { model: DesignWindowModel; onAction: (action: DesignWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  const { load } = model
  if (load.state === 'reading')
    return (
      <p className="fw-bdesign-state" role="status">
        {tb('design.reading')}
      </p>
    )
  if (load.state === 'offline')
    return (
      <p className="fw-bdesign-state" role="status">
        {tb('design.offline')}
      </p>
    )
  if (load.state === 'failed')
    return (
      <div className="fw-bdesign-state" role="alert">
        <span>{load.words ?? tb('design.failed')}</span>
        <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'retry' })}>
          {tb('page.retry')}
        </FloorButton>
      </div>
    )
  const sheet = designSheetOf(load.design, model.locale)
  return (
    <div className="fw-bdesign" data-design-sheet="">
      {sheet.toMeasure ? (
        <div className="fw-bdesign-make">
          <strong>{tb('design.toMeasure')}</strong>
          <span>{tb(sheet.toMeasure.paper ? 'measure.paper' : 'measure.noPaper')}</span>
        </div>
      ) : sheet.size ? (
        <div className="fw-bdesign-make">
          <span>{tb('design.size')}</span>
          <strong>
            <bdi>{sized(sheet.size)}</bdi>
          </strong>
        </div>
      ) : null}
      {model.since ? (
        <p className="fw-bdesign-new" role="status">
          <ImageIcon aria-hidden="true" />
          {tb('design.newSince', { time: model.since })}
        </p>
      ) : null}
      {sheet.from === 'NONE' ? (
        <p className="fw-bdesign-open">
          <Hourglass aria-hidden="true" />
          {tb('design.none')}
        </p>
      ) : (
        <>
          {sheet.from === 'PRODUCT' && (sheet.front || sheet.back) ? <p className="fw-bdesign-note">{tb('design.ofProduct')}</p> : <Design model={model} from={sheet.from} onAction={onAction} />}
          {sheet.front || sheet.back ? (
            <div className="fw-bdesign-views">
              <SideView picture={sheet.front} word={tb('design.front')} />
              <SideView picture={sheet.back} word={tb('design.back')} />
            </div>
          ) : null}
        </>
      )}
      {/* Made to measure: the measures are on paper (said above), and a table of a size would be wrong. */}
      {sheet.toMeasure ? null : (
        <section className="fw-bdesign-sec">
          <h3 className="fw-bdesign-h">{tb('design.measures')}</h3>
          {sheet.measurements.length > 0 ? (
            <table className="fw-bdesign-table">
              <tbody>
                {sheet.measurements.map((row) => (
                  <tr key={row.key}>
                    <td>
                      <bdi>{row.name}</bdi>
                    </td>
                    <td>{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : sheet.sizeOnly ? (
            // owr-s5-f2 (FLOOR finish audit row 7; P ui.js:300): no measurement table for this size — its size, as P's sheet of a piece
            <table className="fw-bdesign-table">
              <tbody>
                <tr>
                  <td>{tb('design.size')}</td>
                  <td>
                    <bdi>{sheet.sizeOnly}</bdi>
                  </td>
                </tr>
              </tbody>
            </table>
          ) : (
            <p className="fw-bdesign-open">
              <Hourglass aria-hidden="true" />
              {tb('design.noMeasures')}
            </p>
          )}
        </section>
      )}
      <section className="fw-bdesign-sec">
        <h3 className="fw-bdesign-h">{tb('design.details')}</h3>
        <table className="fw-bdesign-table">
          <tbody>
            {sheet.details.map((row) => (
              <tr key={row.key}>
                <td>{tb(`design.${row.key}`)}</td>
                <td>
                  <bdi>{row.key === 'size' && sheet.toMeasure ? (row.value ? tb('design.toMeasureFrom', { size: row.value }) : tb('design.toMeasure')) : (row.value ?? tb('facts.notDecided'))}</bdi>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

/** The design to work from: its pages, how many there are, and whose picture it is when it is not the line's own. */
function Design({ model, from, onAction }: { readonly model: DesignWindowModel; readonly from: 'LINE' | 'ORDER' | 'PRODUCT'; readonly onAction: (action: DesignWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  const { pages, whole } = model
  if (pages === null || pages === 'gone')
    return (
      <div className="fw-bdesign-state" role="alert">
        <span>{tb(pages === 'gone' ? 'design.gone' : 'design.notHere')}</span>
        <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'retry' })}>
          {tb('page.retry')}
        </FloorButton>
      </div>
    )
  if (pages === undefined)
    return (
      <p className="fw-bdesign-state" role="status">
        {tb('design.reading')}
      </p>
    )
  const shown = whole ? pages.drawn : pages.drawn.slice(0, 1)
  return (
    <section className="fw-bdesign-design">
      {shown.map((src, index) => (
        <Page key={index} src={src} name={tb('design.page', { page: index + 1, count: pages.count })} onBroken={() => onAction({ type: 'broken' })} />
      ))}
      {from === 'LINE' ? null : <p className="fw-bdesign-note">{tb(from === 'ORDER' ? 'design.ofOrder' : 'design.ofProduct')}</p>}
      {pages.count > 1 ? (
        <div className="fw-bdesign-pages">
          <span>{tb('design.pages', { count: pages.count })}</span>
          <FloorButton size="md" variant="secondary" icon={<Maximize2 />} aria-expanded={whole === true} onClick={() => onAction({ type: 'whole' })}>
            {tb(whole ? 'design.firstOnly' : 'design.openAll')}
          </FloorButton>
        </div>
      ) : null}
    </section>
  )
}

/** One page; a tap makes it bigger than the window (it then moves with the finger), another tap makes it fit again. */
function Page({ src, name, onBroken }: { readonly src: string; readonly name: string; readonly onBroken: () => void }) {
  const tb = useT(BASKET_NS)
  const [big, setBig] = useState(false)
  return (
    <button type="button" className="fw-bdesign-page" data-big={big || undefined} aria-pressed={big} aria-label={`${name} · ${tb('design.bigger')}`} onClick={() => setBig(!big)}>
      <StoreImage src={src} alt={name} decoding="async" onError={onBroken} />
    </button>
  )
}

/** One side of the garment (P `.dsheet .view`): its picture, or the shirt mark, and its word under it. */
function SideView({ picture, word }: { picture: DesignPicture | null; word: string }) {
  return (
    <figure className="fw-bdesign-view">
      {picture ? <StoreImage src={picture.src} alt={word} decoding="async" /> : <Shirt className="fw-bdesign-none" aria-hidden="true" />}
      <figcaption>{word}</figcaption>
    </figure>
  )
}

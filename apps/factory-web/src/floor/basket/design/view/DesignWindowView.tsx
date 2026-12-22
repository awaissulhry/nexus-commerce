'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { Hourglass, Ruler, Shirt } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { BASKET_NS } from '../../parts'
import type { DesignPicture } from '../api'
import { designSheetOf, type DesignLoad } from '../model'
import '../design.css'

/**
 * owr-s5-20 step 7 (look W-82 (3) c; P/fplus.js:117 "See the design", P/floor.js:62 "Design page" → P/office.js:172 the floor's window:
 * "Design page · Race suit 1", the sheet, ONE plain foot button "Close"; P/ui.js:297 designSheetHTML, v2.css `.dsheet`, `.meas`,
 * `.openlist`) — the design window over the basket page: the floor's one window (640 on a tablet or a PC, a sheet on a phone), its body
 * the DESIGN SHEET:
 *
 *   Front · Back       two boxes side by side, each the picture (its short link) and its word under it; no picture: the shirt mark
 *   Measurements (cm)  a table: the point (in the floor's language) · its value in bold; none approved for this size: one line
 *   Details            a table: Product · Material · Size · Pieces; a value not decided: "Not decided yet" (the basket page's words)
 *   reading / no network / failed (with Try again): one line in the window, its Close stays
 * View only: the container (../DesignWindow) reads it.
 * owr-s5-24 step 5 (look W-82 (3d); P/office.js:172 the floor's foot `<button class="btn">Close</button>`, P v2.css:851 `.mfoot .btn`,
 * :860 a phone's `.mfoot .btn{width:100%}`): the foot is ONE plain "Close" — no icon, the floor's small height (48), at the end on a
 * tablet or a PC and the whole width on a phone (design.css).
 */

export interface DesignWindowModel {
  readonly title: string
  readonly load: DesignLoad
  /** The floor's language (a point of measure's own words). */
  readonly locale: string
}

export type DesignWindowAction = { readonly type: 'close' } | { readonly type: 'retry' }

export function DesignWindowView({ model, onAction }: { model: DesignWindowModel; onAction: (action: DesignWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  const close = (
    <FloorButton size="sm" variant="secondary" className="fw-fd-close" onClick={() => onAction({ type: 'close' })}>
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
      <p className="fw-fd-state" role="status">
        {tb('design.reading')}
      </p>
    )
  if (load.state === 'offline')
    return (
      <p className="fw-fd-state" role="status">
        {tb('design.offline')}
      </p>
    )
  if (load.state === 'failed')
    return (
      <div className="fw-fd-state" role="alert">
        <span>{load.words ?? tb('design.failed')}</span>
        <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'retry' })}>
          {tb('page.retry')}
        </FloorButton>
      </div>
    )
  const sheet = designSheetOf(load.design, model.locale)
  return (
    <div className="fw-fd" data-design-sheet="">
      <div className="fw-fd-views">
        <SideView picture={sheet.front} word={tb('design.front')} />
        <SideView picture={sheet.back} word={tb('design.back')} />
      </div>
      <section className="fw-fd-sec">
        <h3 className="fw-fd-h">{tb('design.measures')}</h3>
        {sheet.toMeasure ? (
          <p className="fw-fd-open">
            <Ruler aria-hidden="true" />
            {tb(sheet.toMeasure.paper ? 'measure.paper' : 'measure.noPaper')}
          </p>
        ) : sheet.measurements.length > 0 ? (
          <table className="fw-fd-table">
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
          <table className="fw-fd-table">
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
          <p className="fw-fd-open">
            <Hourglass aria-hidden="true" />
            {tb('design.noMeasures')}
          </p>
        )}
      </section>
      <section className="fw-fd-sec">
        <h3 className="fw-fd-h">{tb('design.details')}</h3>
        <table className="fw-fd-table">
          <tbody>
            {sheet.details.map((row) => (
              <tr key={row.key}>
                <td>{tb(`design.${row.key}`)}</td>
                <td>
                  <bdi>{row.value ?? tb('facts.notDecided')}</bdi>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

/** One side of the garment (P `.dsheet .view`): its picture, or the shirt mark, and its word under it. */
function SideView({ picture, word }: { picture: DesignPicture | null; word: string }) {
  return (
    <figure className="fw-fd-view">
      {picture ? <StoreImage src={picture.src} alt={word} decoding="async" /> : <Shirt className="fw-fd-none" aria-hidden="true" />}
      <figcaption>{word}</figcaption>
    </figure>
  )
}

'use client'

import { useMemo, useState } from 'react'
import { Check, Undo2 } from 'lucide-react'
import { Banner, ProgressBar } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../i18n/provider'
import type { Box, BoxAct, BoxDoor, Boxes } from '../api'
import { useKeptFocus } from '../keep-focus'
import { allButton, BOX_NS, boxWords, contentLines, failureWords, heldWords, LINES_SHOWN, receivedLine, rowAct, type BoxFailure } from '../model'
import '../box-receipt.css'

export interface BoxListProps {
  readonly boxes: Boxes
  readonly door: BoxDoor
  /** The press being saved (model.ts `actKey`). */
  readonly busy?: string | null
  readonly failure?: BoxFailure | null
  /** Why no press works now (offline, a preview): every button is held with it. */
  readonly held?: string | null
  readonly onAct?: (act: BoxAct) => void
}

/**
 * The boxes of one shipment (Design 2, the PC list): "Mark the other 2 received", a green bar with the count under it, and a row for
 * each box — its number (for the office the code printed on it too), what is in it, its pieces, and "Received", or who received it and when with "Undo". The portal order's Shipments
 * tab and the office's shipment record draw the same list. The page brings the words (`box-receipt`).
 */
export function BoxList({ boxes, door, busy = null, failure = null, held = null, onAct }: BoxListProps) {
  const words = useT(BOX_NS)
  const t = useMemo(() => boxWords(words, door), [words, door])
  const all = allButton(boxes, t)
  const why = heldWords(boxes, door, t)
  const total = boxes.boxes.length
  const waiting = busy !== null ? t('saving') : held
  const kept = useKeptFocus<HTMLDivElement>(busy)
  const press = (key: string, act: BoxAct) => {
    kept.pressed(key)
    onAct?.(act)
  }
  return (
    <div className="fw-box-list" ref={kept.root}>
      {all ? (
        <div className="fw-box-list-head">
          <Button size="sm" variant="secondary" heldReason={waiting} data-box-act="all" onClick={() => press('all', { kind: 'all' })}>
            {all}
          </Button>
        </div>
      ) : null}
      <ProgressBar className="fw-box-list-bar" height={8} tone="complete" value={total === 0 ? 0 : (boxes.received / total) * 100} ariaLabel={t('count', { count: total, received: boxes.received })} />
      <span className="fw-box-list-count" role="status" tabIndex={-1} data-box-result="">
        {t('count', { count: total, received: boxes.received })}
      </span>
      {boxes.state === 'AT_OUR_WAREHOUSE' && boxes.received === total ? <p className="fw-box-list-why">{t('arrivedAtWarehouse')}</p> : null}
      {failure ? <Banner tone="danger" title={failureWords(failure, door, t)} /> : null}
      <ul className="fw-box-rows">
        {boxes.boxes.map((box) => (
          <BoxRow key={box.parcelId} box={box} act={rowAct(boxes, box)} door={door} saving={busy !== null && busy.endsWith(`:${box.parcelId}`)} waiting={waiting} onAct={(act) => press(box.parcelId, act)} />
        ))}
      </ul>
      {why ? <p className="fw-box-list-why">{why}</p> : null}
    </div>
  )
}

function BoxRow({ box, act, door, saving, waiting, onAct }: { box: Box; act: BoxAct | null; door: BoxDoor; saving: boolean; waiting: string | null; onAct: (act: BoxAct) => void }) {
  const words = useT(BOX_NS)
  const t = useMemo(() => boxWords(words, door), [words, door])
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const lines = contentLines(box, t, locale)
  const folds = lines.length > LINES_SHOWN
  const shown = folds && !open ? lines.slice(0, LINES_SHOWN) : lines
  return (
    <li className="fw-box-row">
      <div className="fw-box-row-n">
        <b>{t('box', { seq: box.seq })}</b>
        {door === 'office' && box.code ? <span className="fw-box-row-code">{box.code}</span> : null}
      </div>
      <div className="fw-box-row-what">
        {shown.length === 0 ? <span className="fw-box-muted">{t('empty')}</span> : null}
        {shown.map((line, index) => (
          <span key={index}>{line}</span>
        ))}
        {folds ? (
          <Button variant="link" inline aria-expanded={open} onClick={() => setOpen(!open)} aria-label={t(open ? 'showLessOf' : 'showAllOf', { seq: box.seq })}>
            {open ? t('showLess') : t('showAll', { count: lines.length })}
          </Button>
        ) : null}
      </div>
      <span className="fw-box-row-pieces">{t('pieces', { count: box.pieces })}</span>
      <div className="fw-box-row-act">
        {box.received ? (
          <span className="fw-box-done">
            <Check size={14} aria-hidden />
            <span>
              <span className="fw-box-sr">{t('receivedWord')}</span> {receivedLine(box.received, door, locale, t)}
            </span>
          </span>
        ) : null}
        {act ? (
          <Button
            size="sm"
            variant={act.kind === 'undo' ? 'quiet' : 'primary'}
            heldReason={waiting}
            data-box-act={box.parcelId}
            onClick={() => onAct(act)}
            aria-label={t(act.kind === 'undo' ? 'undoOf' : 'receiveOf', { seq: box.seq })}
          >
            {act.kind === 'undo' ? <Undo2 size={13} aria-hidden /> : null} {saving ? t('saving') : t(act.kind === 'undo' ? 'undo' : 'receive')}
          </Button>
        ) : null}
      </div>
    </li>
  )
}

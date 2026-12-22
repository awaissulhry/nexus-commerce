'use client'

import { useState } from 'react'
import { CheckCheck, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { floorTime } from '../../format'
import { useFloorFormatLocale } from '../../use-floor-locale'
import type { ReleasedToday as Released } from '../api'
import { basketNameOf } from '../model'
import { BASKET_NS, useFloorWindowLabels } from '../parts'
import './check.css'

/**
 * "Released today: 4 · See them, or take one back" — the baskets this person released today, newest first. Undo stands on a basket while
 * the next step has not reported it; after that the office takes it back, and the row says so. View only: the floor app runs the Undo.
 */
export function ReleasedTodayPart({ released, online, rtl, onUndo }: { readonly released: readonly Released[]; readonly online: boolean; readonly rtl: boolean; readonly onUndo: (row: Released) => void }) {
  const tb = useT(BASKET_NS)
  const labels = useFloorWindowLabels()
  const locale = useFloorFormatLocale()
  const [open, setOpen] = useState(false)
  if (released.length === 0) return null
  return (
    <>
      <button type="button" className="fw-ck-released" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <CheckCheck aria-hidden="true" />
        <span>
          <b>{tb('check.releasedToday', { count: released.length })}</b>
          <span className="fw-ck-sub">{tb('check.releasedSee')}</span>
        </span>
        {rtl ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={tb('check.releasedTitle')} size="md" sheet className="fw-floor-dialog" labels={labels}>
        <ul className="fw-floor-dialog-body fw-ck-list">
          {released.map((row) => (
            <li key={row.releaseId} className="fw-ck-row">
              <span>
                <b>
                  <bdi>{basketNameOf(row.code)}</bdi>
                </b>
                <span className="fw-ck-sub">{[tb('check.sizeWords', { size: row.size }), tb('facts.pieces', { count: row.garments }), floorTime(row.releasedAt, { locale })].join(' · ')}</span>
                {row.undo ? null : <span className="fw-ck-sub">{tb('check.undoOffice')}</span>}
              </span>
              {row.undo ? (
                <FloorButton
                  size="md"
                  variant="secondary"
                  className="fw-bk-inl"
                  icon={<RotateCcw className="fw-bk-mirror" />}
                  aria-label={tb('check.undoFor', { code: basketNameOf(row.code) })}
                  heldReason={online ? null : tb('dock.needsNetwork')}
                  onClick={() => {
                    setOpen(false)
                    onUndo(row)
                  }}
                >
                  {tb('undo.undo')}
                </FloorButton>
              ) : null}
            </li>
          ))}
        </ul>
      </Modal>
    </>
  )
}

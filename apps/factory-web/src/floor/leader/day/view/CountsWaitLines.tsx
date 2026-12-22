'use client'

import { ClipboardCheck } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../basket/model'
import { COUNTS_SHOWN, type CountWaiting } from '../counts-wait'
import { DAY_NS } from '../model'
import './day.css'

/** One line for each new count that waits for a leader's yes; the press opens the basket's page, where the yes is. View only. */
export function CountsWaitLines({ rows, onOpen }: { readonly rows: readonly CountWaiting[]; readonly onOpen: (code: string) => void }) {
  const t = useT(DAY_NS)
  if (rows.length === 0) return null
  const more = rows.length - COUNTS_SHOWN
  return (
    <ul className="fw-dy-cards" aria-label={t('counts.label')}>
      {rows.slice(0, COUNTS_SHOWN).map((row) => (
        <li key={row.id} className={`fw-dy-item is-line ${departmentToneClass('orange')}`}>
          <span className="fw-dy-item-icon" aria-hidden="true">
            <ClipboardCheck />
          </span>
          <span className="fw-dy-item-text">
            <b>{t(row.own ? 'counts.other' : 'counts.yours')}</b>
            <span>
              <bdi>{basketNameOf(row.code)}</bdi>
              {row.pieces ? <> · {t('counts.pieces', { count: row.pieces.now, was: row.pieces.was })}</> : null}
            </span>
          </span>
          {row.own ? null : (
            <FloorButton size="md" variant="secondary" onClick={() => onOpen(row.code)}>
              {t('counts.open')}
            </FloorButton>
          )}
        </li>
      ))}
      {more > 0 ? <li className="fw-dy-quiet">{t('counts.more', { count: more })}</li> : null}
    </ul>
  )
}

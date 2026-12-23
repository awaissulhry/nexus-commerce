import { ShieldCheck } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import { DAY_NS } from '../model'
import { nameOfRow, TO_NAME_SHOWN, type ToName } from '../to-name'
import './day.css'

/** One line for each restricted order that nobody of Quality is named for; the press opens the list of who of Quality is here. View only. */
export function ToNameLines({ rows, onName }: { readonly rows: readonly ToName[]; readonly onName: (row: ToName) => void }) {
  const t = useT(DAY_NS)
  if (rows.length === 0) return null
  const more = rows.length - TO_NAME_SHOWN
  return (
    <ul className="fw-dy-cards" aria-label={t('toName.label')}>
      {rows.slice(0, TO_NAME_SHOWN).map((row) => (
        <li key={`${row.kind} ${row.bundleId}`} className={`fw-dy-item is-line ${departmentToneClass('purple')}`}>
          <span className="fw-dy-item-icon" aria-hidden="true">
            <ShieldCheck />
          </span>
          <span className="fw-dy-item-text">
            <b>{t(row.kind === 'IN_LINE' ? 'toName.title_line' : row.kind === 'PACK' ? 'toName.title_pack' : 'toName.title', { code: nameOfRow(row) })}</b>
            <span>{t(row.people.length === 0 ? 'toName.nobody' : row.kind === 'PACK' ? 'toName.why_pack' : row.away ? 'toName.why_away' : row.kind === 'IN_LINE' ? 'toName.why_line' : 'toName.why')}</span>
          </span>
          {row.people.length > 0 ? (
            <FloorButton size="md" variant="secondary" onClick={() => onName(row)}>
              {t('toName.pick')}
            </FloorButton>
          ) : null}
        </li>
      ))}
      {more > 0 ? <li className="fw-dy-quiet">{t('toName.more', { count: more })}</li> : null}
    </ul>
  )
}

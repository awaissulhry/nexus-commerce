'use client'

import type { ReactElement } from 'react'
import { CalendarClock, FilePlus2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { LEAVING_NS, numbers, type LeavingRow } from '../model'

/**
 * Goods packed on one day and fetched on another: the delivery note says the day it was made. The first choice makes a new one for today and
 * lets them leave with it; the other lets them leave with the old one. Who may not annul a note has the second only.
 */
export function OldNoteWindow({ rows, mayAnnul, busy, onClose, onGo }: { readonly rows: readonly LeavingRow[]; readonly mayAnnul: boolean; readonly busy: boolean; readonly onClose: () => void; readonly onGo: (fresh: boolean) => void }): ReactElement {
  const t = useT(LEAVING_NS)
  const locale = useLocale()
  const keep = t('note.keep', { count: rows.length })
  return (
    <WindowShell
      open
      onClose={onClose}
      icon={CalendarClock}
      title={t('note.title', { count: rows.length })}
      subtitle={numbers(rows)}
      act={mayAnnul ? { words: t('note.fresh', { count: rows.length }), onAct: () => onGo(true), busy, icon: <FilePlus2 size={14} aria-hidden /> } : { words: keep, onAct: () => onGo(false), busy }}
      beside={
        mayAnnul ? (
          <Button size="sm" heldReason={busy ? t('back.reading') : null} onClick={() => onGo(false)}>
            {keep}
          </Button>
        ) : null
      }
    >
      <div className="fw-leaving">
        <ul className="fw-leaving-notes">
          {rows.map((row) => (
            <li key={row.id}>{t('note.says', { number: row.number, day: formatDate(`${row.noteDay}T12:00:00Z`, { locale }) })}</li>
          ))}
        </ul>
        <p>{t(mayAnnul ? 'note.why' : 'note.whyOnly')}</p>
      </div>
    </WindowShell>
  )
}

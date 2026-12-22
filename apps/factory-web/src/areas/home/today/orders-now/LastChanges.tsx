'use client'

import { History } from 'lucide-react'
import { useChangeLogWords } from '../../../../lib/change-log/words'
import { whatWordKeyOf } from '../../../../lib/change-log/model' // owr-s2-29: the design's noun, not the action's words
import type { LatestChange } from '../../../../lib/change-log/model'
import { FromTo } from '../../../../lib/change-log/view/ChangeLog'
import type { Department } from '../../../../lib/department/model'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { lastChangeFaceOf, lastChangeOrderOf, lastChangePartOf, shortWhenOf } from './model'

export type LastChangesRead = { readonly status: 'loading' } | { readonly status: 'failed' } | { readonly status: 'ready'; readonly rows: readonly LatestChange[] }

/**
 * owr-s2-5 step 1 (O5 b; prototype office.js:51 officeToday › "Last changes", ui.js `.loglist .logi`) — the 7 newest log lines across the
 * orders the reader sees, as the prototype draws them: the letters face (PeoplePicture: a person's two letters in the name's tone; a
 * department its first letter, slate; "The factory", "Office", "Nexus" their words' letters) · what changed (owr-s2-29: the design's noun
 * — "Status", "Basket", "Promised date" — bold, `what.<KEY>`; was the action's words)
 * with the basket, line or shipment it is about (mono, quiet) · from → to as chips (the change log's ONE FromTo) · "who · order no ·
 * time" (the prototype's short "26/11 07:40"; the whole time is the hint); owr-s2-29: no from → to line (no "—") when the change has none.
 * Never a worker's name: the server sends a floor row as its department (the wall); the face draws what it got. Draws its read.
 */
export function LastChanges({ read, departments, noNumber }: { read: LastChangesRead; departments: readonly Department[]; noNumber: string }) {
  const t = useT('today')
  const words = useChangeLogWords()
  const locale = useLocale()
  if (read.status === 'loading') return <p className="fw-onow-quiet" role="status">{t('orders.reading')}</p>
  if (read.status === 'failed') return <p className="fw-onow-quiet" role="alert">{t('orders.changesFailed')}</p>
  if (read.rows.length === 0)
    return (
      <p className="fw-onow-quiet">
        <History size={16} aria-hidden /> {t('orders.changesNone')}
      </p>
    )
  return (
    <ul className="fw-onow-log" aria-label={t('orders.lastChanges')}>
      {read.rows.map((row) => {
        const face = lastChangeFaceOf(row, departments)
        const part = lastChangePartOf(row.subject, words.t('subject.LINE'))
        const who = face.kind === 'word' ? words.t(face.key) : face.kind === 'department' ? t('orders.whoDepartment', { name: face.name }) : face.name
        return (
          <li key={row.id} className="fw-onow-logi" data-row={row.id}>
            <PeoplePicture source={{ name: who, ...(face.kind === 'department' ? { letters: face.letter, colour: 'slate' } : {}) }} size="md" nameBeside />
            <div className="fw-onow-logi-body">
              <div className="fw-onow-logi-what">
                <span className="fw-onow-logi-b">{words.t(whatWordKeyOf(row.action))}</span>
                {part ? <span className="fw-onow-logi-sub">{part}</span> : null}
              </div>
              {/* owr-s2-29: the from → to line only when the change has one (the design draws no "—" line) */}
              {row.from || row.to ? <FromTo row={row} model={{ rows: [], status: 'ready', more: 'none', departments }} words={words} /> : null}
              <div className="fw-onow-logi-lt">
                {who} · {lastChangeOrderOf(row, noNumber)} · <time dateTime={row.at} title={words.when(row.at)}>
                  {shortWhenOf(row.at, locale)}
                </time>
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

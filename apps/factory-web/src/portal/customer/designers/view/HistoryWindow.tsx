'use client'

import { Button } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { DesignerShare } from '../api'
import { DESIGNERS_NS, HISTORY_ROWS, historyWords, whereWords } from '../model'
import '../../../shared/account/account.css'
import '../designers.css'

/** "History" of the card: what was shared, where, since when and by whom, and who stopped it — the newest first. */
export function HistoryWindow({ open, rows, onClose }: { readonly open: boolean; readonly rows: readonly DesignerShare[]; readonly onClose: () => void }) {
  const t = useT(DESIGNERS_NS)
  return (
    <Modal open={open} onClose={onClose} icon={null} title={t('history.title')} subtitle={t('history.subtitle')} size="md" sheet footer={<Button onClick={onClose}>{t('history.close')}</Button>}>
      <HistoryBody rows={rows} />
    </Modal>
  )
}

/** The window's content (its own part: the DS window draws nothing on the server, so the tests render this). */
export function HistoryBody({ rows }: { readonly rows: readonly DesignerShare[] }) {
  const t = useT(DESIGNERS_NS)
  const locale = useLocale()
  const day = (iso: string) => formatDate(iso, { locale })
  if (rows.length === 0) return <p className="fw-pacc-muted">{t('history.none')}</p>
  return (
    <>
      <ul className="fw-pacc-topics">
        {rows.map((row) => (
          <li key={row.id} className="fw-pacc-topic">
            <span className="fw-pacc-topic-name">
              <span className="fw-pacc-strong">
                {t(`card.what.${row.what}`)} · {whereWords(row.order, t)}
              </span>
              <span className="fw-pacc-muted">{historyWords(row, t, day)}</span>
            </span>
          </li>
        ))}
      </ul>
      {rows.length >= HISTORY_ROWS ? <p className="fw-pacc-muted">{t('history.newest', { count: rows.length })}</p> : null}
    </>
  )
}

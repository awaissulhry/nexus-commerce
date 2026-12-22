'use client'

import type { ReactElement } from 'react'
import { Banknote, Check } from 'lucide-react'
import { useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { byCustomer, LEAVING_NS, numbers, type LeavingRow } from '../model'

/** A payment that was due before the goods leave is still open: whose, and one press lets them leave all the same. Asked once for all of them. */
export function UnpaidWindow({ rows, busy, onClose, onGo }: { readonly rows: readonly LeavingRow[]; readonly busy: boolean; readonly onClose: () => void; readonly onGo: () => void }): ReactElement {
  const t = useT(LEAVING_NS)
  return (
    <WindowShell open onClose={onClose} icon={Banknote} tone="orange" title={t('unpaid.title')} subtitle={t('unpaid.sub', { count: rows.length })} act={{ words: t('unpaid.go', { count: rows.length }), onAct: onGo, busy, icon: <Check size={14} aria-hidden /> }}>
      <div className="fw-leaving">
        <ul className="fw-leaving-notes">
          {byCustomer(rows).map(({ customer, rows: theirs }) => (
            <li key={customer}>{customer ? t('unpaid.of', { customer, numbers: numbers(theirs) }) : numbers(theirs)}</li>
          ))}
        </ul>
        <p>{t('unpaid.what')}</p>
      </div>
    </WindowShell>
  )
}

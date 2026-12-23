'use client'

import type { ReactElement } from 'react'
import { RotateCcw } from 'lucide-react'
import { useT } from '../../../lib/i18n/provider'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { PACK_NS } from './model'

/** Asked once before a packed box is opened again: its note is annulled for good and a label the courier made is given back. */
export function PaperBackWindow({ number, note, label, busy, onClose, onGo }: { readonly number: string; readonly note: string | null; readonly label: boolean; readonly busy: boolean; readonly onClose: () => void; readonly onGo: () => void }): ReactElement {
  const t = useT(PACK_NS)
  return (
    <WindowShell open onClose={onClose} icon={RotateCcw} title={t('back.title', { number })} act={{ words: t('back.act'), onAct: onGo, busy, danger: note !== null || label }}>
      <ul className="fw-leaving-notes">
        {note !== null ? <li>{t('back.note', { note })}</li> : null}
        {label ? <li>{t('back.label')}</li> : null}
        <li>{t('back.open')}</li>
      </ul>
    </WindowShell>
  )
}

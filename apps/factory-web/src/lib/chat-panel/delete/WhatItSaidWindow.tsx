'use client'

import type { ReactElement } from 'react'
import { History } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import './delete.css'

/**
 * owr-s1-5 step 5.4 (D1 a; the S1 lead's settle) — "What it said": the OWNER reads a deleted message's old text (the office read's
 * `deletedText`, owner only) in a small centred window: "Deleted by {name} · {time}", the old text read only, Close. Nobody else has the row.
 */
export function WhatItSaidWindow({ open, byName, time, text, onClose }: { open: boolean; byName: string | null; time: string; text: string; onClose: () => void }): ReactElement | null {
  if (!open) return null
  return (
    <WithMessages namespaces={['record-thread-card']}>
      <Window byName={byName} time={time} text={text} onClose={onClose} />
    </WithMessages>
  )
}

function Window({ byName, time, text, onClose }: { byName: string | null; time: string; text: string; onClose: () => void }) {
  const t = useT('record-thread-card')
  return (
    <Modal open size="sm" icon={History} title={t('whatItSaid.title')} onClose={onClose} footer={<Button onClick={onClose}>{t('whatItSaid.close')}</Button>}>
      <p className="fw-cp-delline">{t('deletedBy', { name: byName ?? '—', time })}</p>
      <p className="fw-cp-oldtext">{text}</p>
    </Modal>
  )
}

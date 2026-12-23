'use client'

import { useState } from 'react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'

/** "Take it back": what it does to the papers, why, and one press. A month that is closed softly asks why it goes there anyway. Fetches nothing. */
export function TakeBackWindow({ kind, title, what, lock, busy, problem, onGo, onClose }: { readonly kind: 'customer' | 'supplier'; readonly title: string; readonly what: readonly string[]; readonly lock: boolean; readonly busy: boolean; readonly problem: string | null; readonly onGo?: (reason: string, lockReason: string) => void; readonly onClose?: () => void }) {
  const t = useT('finance-money')
  const f = useT('finance')
  const [reason, setReason] = useState('')
  const [lockReason, setLockReason] = useState('')
  const wait = busy ? t('pay.busy') : reason.trim().length < 3 ? t('back.need') : lock && lockReason.trim().length < 3 ? t('in.lock.need') : null
  return (
    <Modal
      open
      onClose={() => onClose?.()}
      title={title}
      size="sm"
      footer={
        <>
          <span className="grow" />
          <Button onClick={() => onClose?.()}>{f('common.cancel')}</Button>
          <Button variant="primary" heldReason={wait} aria-busy={busy || undefined} onClick={() => onGo?.(reason.trim(), lock ? lockReason.trim() : '')}>
            {t('back.go')}
          </Button>
        </>
      }
    >
      <form
        className="fw-fin-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          if (!wait) onGo?.(reason.trim(), lock ? lockReason.trim() : '')
        }}
      >
        {problem && <Banner tone="danger" title={problem} />}
        <ul className="fw-fin-list">
          {what.map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ul>
        <Field label={t('back.why')} hint={t(kind === 'customer' ? 'back.whyHint' : 'back.whyHintSupplier')}>
          <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} autoComplete="off" />
        </Field>
        {lock && (
          <Field label={t('in.lock.label')} hint={t('in.lock.hint')}>
            <Input value={lockReason} onChange={(event) => setLockReason(event.target.value)} maxLength={500} autoComplete="off" />
          </Field>
        )}
      </form>
    </Modal>
  )
}

'use client'

import { useState, type ReactNode } from 'react'
import { Landmark } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import type { BankDetails } from '../../../../finance/_shared/api'
import { bankDraftOf, type BankDraft } from '../model'
import '../looks.css'

/** The company's bank account, in one window: on the page of its papers and wherever it is said to be missing (Settings, a new company). */
export function BankDialog({ details, companyName, title, busy, problem, onClose, onSave }: { readonly details: BankDetails | null; readonly companyName: string; readonly title?: ReactNode; readonly busy: boolean; readonly problem: string | null; readonly onClose: () => void; readonly onSave: (draft: BankDraft) => void }) {
  const t = useT('admin-looks')
  const ta = useT('admin')
  const [draft, setDraft] = useState<BankDraft>(() => (details ? bankDraftOf(details, companyName) : { accountHolder: companyName, iban: '', bic: '', bankName: '' }))
  const set = (patch: Partial<BankDraft>) => setDraft((current) => ({ ...current, ...patch }))
  return (
    <Modal
      open
      icon={Landmark}
      title={title ?? t('bank.title')}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" form="fw-lk-bank" disabled={busy}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form
        id="fw-lk-bank"
        className="fw-lk-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) onSave(draft)
        }}
      >
        <Field label="IBAN" hint={draft.iban.trim() === '' && details?.bank ? t('bank.takesOff') : undefined}>
          <Input value={draft.iban} maxLength={60} spellCheck={false} autoComplete="off" onChange={(event) => set({ iban: event.target.value })} />
        </Field>
        <Field label={t('bank.name')}>
          <Input value={draft.bankName} maxLength={200} onChange={(event) => set({ bankName: event.target.value })} />
        </Field>
        <Field label={t('bank.holder')}>
          <Input value={draft.accountHolder} maxLength={200} onChange={(event) => set({ accountHolder: event.target.value })} />
        </Field>
        <Field label="BIC" hint={t('bank.bicHint')}>
          <Input value={draft.bic} maxLength={20} spellCheck={false} autoComplete="off" onChange={(event) => set({ bic: event.target.value })} />
        </Field>
        <p className="fw-adm-hint">{t('bank.where')}</p>
        {problem && (
          <p className="fw-lk-error" role="alert">
            {problem === 'problem.invalid' ? t('bank.invalid') : ta(problem)}
          </p>
        )}
      </form>
    </Modal>
  )
}

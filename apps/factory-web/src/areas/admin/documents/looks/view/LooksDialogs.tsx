'use client'

import { useState } from 'react'
import { Check, Landmark, Layers, UserRound } from 'lucide-react'
import type { LookWithDesign } from '@nexus/factory-domain/documents/look/contracts'
import { Field, SummaryTable } from '@nexus/ui/components'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { Combobox, Modal } from '../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { ListState } from '../../../shared/view/parts'
import { bankDraftOf, LAW_ROWS, type BankDraft, type LooksDialog, type LooksModel } from '../model'
import { paperOnScreen, pictureSrcOf } from '../paper/on-screen'
import { PaperView } from '../paper/view/PaperView'
import type { LooksActions } from './LooksView'

/** The page's windows: a customer for a look of their own, the bank account, the versions with what the law wants. */
export function LooksDialogs({ model, actions }: { model: LooksModel; actions?: LooksActions }) {
  const { dialog } = model
  if (!dialog) return null
  switch (dialog.kind) {
    case 'customer':
      return <CustomerDialog dialog={dialog} busy={model.busy !== null} actions={actions} />
    case 'bank':
      return <BankDialog model={model} problem={dialog.problem} actions={actions} />
    case 'versions':
      return <VersionsDialog dialog={dialog} model={model} actions={actions} />
  }
}

function CustomerDialog({ dialog, busy, actions }: { dialog: Extract<LooksDialog, { kind: 'customer' }>; busy: boolean; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const ta = useT('admin')
  const close = () => actions?.onClose?.()
  return (
    <Modal open icon={UserRound} title={t('customer.title')} size="sm" onClose={close} footer={<Button onClick={close}>{t('cancel')}</Button>}>
      <div className="fw-lk-form">
        <span className="fw-lk-label" id="fw-lk-customer">
          {t('customer.who')}
        </span>
        <Combobox labelledBy="fw-lk-customer" placeholder={dialog.customers === null && !dialog.problem ? t('customer.loading') : t('customer.search')} options={(dialog.customers ?? []).map((row) => ({ value: row.id, label: row.name }))} onChange={(partyId) => partyId && !busy && actions?.onChange?.({ partyId })} />
        <p className="fw-adm-hint">{dialog.customers?.length === 0 ? t('customer.none') : t('customer.next')}</p>
        {dialog.problem && (
          <p className="fw-lk-error" role="alert">
            {ta(dialog.problem)}
          </p>
        )}
      </div>
    </Modal>
  )
}

function BankDialog({ model, problem, actions }: { model: LooksModel; problem: string | null; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const ta = useT('admin')
  const details = model.bank.status === 'ready' ? model.bank.details : null
  const companyName = model.read.status === 'ready' ? model.read.page.basics.companyName : ''
  const [draft, setDraft] = useState<BankDraft>(() => (details ? bankDraftOf(details, companyName) : { accountHolder: companyName, iban: '', bic: '', bankName: '' }))
  const close = () => actions?.onClose?.()
  const set = (patch: Partial<BankDraft>) => setDraft((current) => ({ ...current, ...patch }))
  return (
    <Modal
      open
      icon={Landmark}
      title={t('bank.title')}
      size="sm"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" form="fw-lk-bank" disabled={model.busy !== null}>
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
          if (model.busy === null) actions?.onBank?.(draft)
        }}
      >
        <Field label="IBAN" hint={draft.iban.trim() === '' && draft.accountNumber ? t('bank.byNumber', { number: draft.accountNumber }) : draft.iban.trim() === '' && details?.bank ? t('bank.takesOff') : undefined}>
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

function VersionsDialog({ dialog, model, actions }: { dialog: Extract<LooksDialog, { kind: 'versions' }>; model: LooksModel; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const page = model.read.status === 'ready' ? model.read.page : null
  const close = () => actions?.onClose?.()
  const looks = dialog.looks?.filter((look) => look.usedAt !== null) ?? null
  return (
    <Modal open icon={Layers} title={dialog.party ? t('versions.of', { name: dialog.party }) : t('versions.title')} size="xl" onClose={close} footer={<Button onClick={close}>{t('close')}</Button>}>
      <div className="fw-lk-versions">
        {looks === null || !page ? (
          <ListState loading={!dialog.problem} problem={dialog.problem} rows={3} />
        ) : looks.length === 0 ? (
          <p className="fw-adm-hint">{t('versions.none')}</p>
        ) : (
          <ul>
            {looks.map((look) => (
              <Version key={look.id} look={look} model={model} may={page.may.manage} actions={actions} />
            ))}
          </ul>
        )}
        <h3>{t('law.title')}</h3>
        <SummaryTable
          label={t('law.title')}
          density="roomy"
          stackOnPhone
          align={[undefined, undefined, 'left']}
          widths={['26%', '46%', '28%']}
          columns={[t('law.paper'), t('law.must'), t('law.office')]}
          rows={LAW_ROWS.map((row) => ({ id: row, cells: [<b key="paper">{t(`law.row.${row}.paper`)}</b>, t(`law.row.${row}.must`), t(`law.row.${row}.file`)] }))}
        />
      </div>
    </Modal>
  )
}

function Version({ look, model, may, actions }: { look: LookWithDesign; model: LooksModel; may: boolean; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const locale = useLocale()
  if (model.read.status !== 'ready') return null
  const { basics } = model.read.page
  const { arranged } = paperOnScreen({ basics, design: look.design, paper: 'INVOICE', language: model.shown.language, document: model.shown.document, today: model.today })
  const day = (at: string): string => formatDate(at, { locale })
  const name = t('versions.one', { revision: look.revision })
  const when = look.endedAt ? t('versions.fromTo', { from: day(look.usedAt!), to: day(look.endedAt) }) : t('versions.since', { from: day(look.usedAt!) })
  return (
    <li>
      <div className="fw-lk-thumb">
        <PaperView paper={arranged} pictureSrc={pictureSrcOf(basics, model.fresh)} label={t('card.picture', { look: name })} />
      </div>
      <div>
        <b>{name}</b>
        <span>{[when, look.usedBy?.name, look.invoices > 0 ? t('versions.made', { count: look.invoices }) : null].filter(Boolean).join(' · ')}</span>
      </div>
      {look.dresses.length > 0 ? (
        <Pill tone="success">
          <Check size={12} aria-hidden /> {t('inUse')}
        </Pill>
      ) : (
        may && (
          <Button size="sm" disabled={model.busy !== null} onClick={() => actions?.onUseAgain?.(look)}>
            {t('versions.again')}
          </Button>
        )
      )}
    </li>
  )
}

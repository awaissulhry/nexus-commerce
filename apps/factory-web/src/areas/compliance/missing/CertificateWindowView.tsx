'use client'

import Link from 'next/link'
import { BadgeCheck } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select } from '@nexus/ui/primitives'
import { FileDropzone, Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { draftProblems, grantedClass, STANDARD_SUGGESTIONS, type CertificateDraft, type DraftField } from '../certificates/model'
import { FiveYears, useProblemWords } from '../certificates/view/parts'
import { windowHeld, type CertificateWindow } from './certificate'
import { NS, type MissingModel, type OnMissing } from './model'

/** "Add it…" for a certificate: what stands on the paper, once, and it is in the register. View only. */
export function CertificateWindowView({ window: open, model, onAction }: { readonly window: CertificateWindow; readonly model: MissingModel; readonly onAction: OnMissing }) {
  const t = useT(NS)
  const words = useProblemWords()
  const { draft, product } = open
  const change = (patch: Partial<CertificateWindow>) => onAction({ type: 'certificate', window: { ...open, ...patch } })
  const set = (patch: Partial<CertificateDraft>) => change({ draft: { ...draft, ...patch } })
  const problems = draftProblems(draft)
  // A field that is left empty says nothing (the button says what is missing): a red line under it would push the button away from the press that left it.
  const left = (field: DraftField) => () => (open.touched.includes(field) || draft[field].trim() === '' ? undefined : change({ touched: [...open.touched, field] }))
  const error = (field: DraftField) => (problems[field] && open.touched.includes(field) ? words(problems[field]!) : undefined)
  const held = windowHeld(open)
  const why = model.dialogBusy ? t('busy') : held === 'file' ? t('certificate.heldFile') : held ? words(held) : undefined
  const granted = grantedClass(draft.standard)
  const send = () => {
    if (!why) onAction({ type: 'register' })
  }
  return (
    <Modal
      open
      onClose={() => onAction({ type: 'close' })}
      icon={BadgeCheck}
      title={t('certificate.title', { style: product.style.name })}
      subtitle={t('certificate.sub')}
      size="md"
      footer={
        <>
          <Button onClick={() => onAction({ type: 'close' })}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={why} onClick={send}>
            {t('certificate.send')}
          </Button>
        </>
      }
    >
      <form
        className="fw-missing-papers"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        {model.dialogProblem ? <Banner tone="danger" title={t(model.dialogProblem)} /> : null}
        <Field label={t('certificate.file')} required>
          {open.file ? (
            <span className="fw-missing-papers-title">
              {open.file.name}
              <Button size="sm" onClick={() => change({ file: null })}>
                {t('signed.remove')}
              </Button>
            </span>
          ) : (
            <FileDropzone accept=".pdf" onFiles={(files) => change({ file: files[0] ?? null })} />
          )}
        </Field>
        <Field label={t('certificate.number')} required error={error('number')}>
          <Input value={draft.number} maxLength={80} data-autofocus onChange={(event) => set({ number: event.target.value })} onBlur={left('number')} />
        </Field>
        <div className="fw-missing-papers-fields">
          <Field label={t('certificate.from')} required error={error('validFrom')}>
            {/* Typed as it stands on the paper: its first day can be years ago. */}
            <Input type="date" value={draft.validFrom} onChange={(event) => change({ draft: { ...draft, validFrom: event.target.value }, touched: [...new Set([...open.touched, 'validFrom' as const])] })} />
          </Field>
          <div>
            <Field label={t('certificate.to')} required error={error('validTo')}>
              <Input type="date" value={draft.validTo} min={draft.validFrom || undefined} onChange={(event) => change({ draft: { ...draft, validTo: event.target.value }, touched: [...new Set([...open.touched, 'validTo' as const])] })} />
            </Field>
            <FiveYears from={draft.validFrom} to={draft.validTo} onPick={(value) => change({ draft: { ...draft, validTo: value }, touched: [...new Set([...open.touched, 'validTo' as const])] })} />
          </div>
        </div>
        <div className="fw-missing-papers-fields">
          <Field label={t('certificate.standard')} required hint={granted ? t('certificate.class', { class: granted }) : undefined}>
            <Select value={draft.standard} onChange={(event) => set({ standard: event.target.value, ppeClass: '' })}>
              {draft.standard === '' ? <option value="">{t('certificate.bodyPick')}</option> : null}
              {STANDARD_SUGGESTIONS.filter((standard) => grantedClass(standard) !== null).map((standard) => (
                <option key={standard} value={standard}>
                  {standard}
                </option>
              ))}
            </Select>
          </Field>
          {open.bodies.length > 0 ? (
            <Field label={t('certificate.body')} required error={error('notifiedBodyName') ?? error('notifiedBodyNumber')}>
              <Select
                value={open.bodyId ?? ''}
                onBlur={left('notifiedBodyName')}
                onChange={(event) => {
                  const body = open.bodies.find((one) => one.id === event.target.value) ?? null
                  change({ bodyId: body?.id ?? null, draft: { ...draft, notifiedBodyName: body?.name ?? '', notifiedBodyNumber: body?.number ?? '' } })
                }}
              >
                <option value="">{t('certificate.bodyPick')}</option>
                {open.bodies.map((body) => (
                  <option key={body.id} value={body.id}>
                    {`${body.number} · ${body.name}`}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>
        {open.bodies.length === 0 ? (
          <div className="fw-missing-papers-fields">
            <Field label={t('certificate.bodyName')} required error={error('notifiedBodyName')}>
              <Input value={draft.notifiedBodyName} maxLength={200} onChange={(event) => set({ notifiedBodyName: event.target.value })} onBlur={left('notifiedBodyName')} />
            </Field>
            <Field label={t('certificate.bodyNumber')} required hint={t('certificate.bodyNumberHint')} error={error('notifiedBodyNumber')}>
              <Input value={draft.notifiedBodyNumber} inputMode="numeric" maxLength={4} onChange={(event) => set({ notifiedBodyNumber: event.target.value.replace(/\D/g, '') })} onBlur={left('notifiedBodyNumber')} />
            </Field>
          </div>
        ) : null}
        <p className="fw-missing-papers-hint">
          {t('certificate.covers', { style: product.style.name })} <Link href={`${model.prefix}/compliance/certificates?new=1`}>{t('certificate.onlySome')}</Link>
        </p>
        {open.mtmOffered ? <Checkbox checked={open.mtm} onChange={(event) => change({ mtm: event.target.checked })} label={t('certificate.mtm')} /> : null}
      </form>
    </Modal>
  )
}

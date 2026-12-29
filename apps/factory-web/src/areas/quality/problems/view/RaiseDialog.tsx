'use client'

import { MessageSquareWarning } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select } from '@nexus/ui/primitives'
import { FileDropzone, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { NS, raiseHeld, type NewProblem, type OnProblems, type ProblemsModel } from '../model'

/** "New problem…": what is wrong, on what, a photo, and "stop it". Only the first line is asked. */
export function RaiseDialog({ draft, model, onAction }: { readonly draft: NewProblem; readonly model: ProblemsModel; readonly onAction: OnProblems }) {
  const t = useT(NS)
  const change = (over: Partial<NewProblem>) => onAction({ type: 'raise', draft: { ...draft, ...over } })
  const held = raiseHeld(draft, model.raisePlants.length)
  const send = () => {
    if (!held && !model.raiseBusy) onAction({ type: 'raiseSend' })
  }
  const codeWrong = model.raiseProblem === 'problem.code'
  return (
    <Modal
      open
      onClose={() => onAction({ type: 'raise', draft: null })}
      icon={MessageSquareWarning}
      title={t('raise.title')}
      size="md"
      footer={
        <>
          <Button onClick={() => onAction({ type: 'raise', draft: null })}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={model.raiseBusy ? t('held.busy') : held ? t(held) : undefined} onClick={send}>
            {t(draft.stop ? 'raise.sendStop' : 'raise.send')}
          </Button>
        </>
      }
    >
      <form
        className="fw-problem-form"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        {model.raiseProblem && !codeWrong ? <Banner tone="danger" title={t(model.raiseProblem)} /> : null}
        {model.raisePlants.length > 1 ? (
          <Field label={t('raise.plant')} required={draft.code.trim() === ''} hint={draft.code.trim() === '' ? undefined : t('raise.plantOfCode')}>
            <Select value={draft.siteId ?? ''} data-autofocus onChange={(event) => change({ siteId: event.target.value || null })}>
              <option value="">{t('raise.plantPick')}</option>
              {model.raisePlants.map((plant) => (
                <option key={plant.id} value={plant.id}>
                  {plant.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label={t('raise.what')} required>
          <Input value={draft.title} maxLength={200} data-autofocus={model.raisePlants.length > 1 ? undefined : true} onChange={(event) => change({ title: event.target.value })} />
        </Field>
        <div className="fw-problem-fields">
          <Field label={t('raise.code')} hint={codeWrong ? undefined : t('raise.codeHint')} error={codeWrong ? t('problem.code') : undefined}>
            <Input value={draft.code} maxLength={60} autoCapitalize="characters" onChange={(event) => change({ code: event.target.value })} />
          </Field>
          <Field label={t('raise.quantity')} hint={t('raise.quantityHint')}>
            <Input value={draft.quantity} inputMode="numeric" maxLength={5} onChange={(event) => change({ quantity: event.target.value })} />
          </Field>
        </div>
        <Field label={t('raise.words')}>
          <Textarea honourRows rows={2} maxLength={2000} value={draft.words} onChange={(event) => change({ words: event.target.value })} />
        </Field>
        <Field label={t('raise.photo')}>
          {draft.photo ? (
            <span className="fw-problem-acts">
              {draft.photo.name}
              <Button size="sm" onClick={() => change({ photo: null })}>
                {t('raise.photoOther')}
              </Button>
            </span>
          ) : (
            <FileDropzone accept=".jpg,.jpeg,.png,.webp" onFiles={(files) => change({ photo: files[0] ?? null })} />
          )}
        </Field>
        {model.mayStop ? <Checkbox checked={draft.stop} onChange={(event) => change({ stop: event.target.checked })} label={t('raise.stop')} /> : null}
        <Checkbox checked={draft.critical} onChange={(event) => change({ critical: event.target.checked })} label={t('raise.critical')} />
      </form>
    </Modal>
  )
}

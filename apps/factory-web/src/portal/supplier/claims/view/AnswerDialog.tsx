'use client'

import { Banner, Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { DateField, FileDropzone, FileRow, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { FILE_ACCEPT, FILE_MAX, FILES_MAX, WORDS_MAX, type Draft } from '../model'
import { useClaimWords } from '../words'

/** The small window of the two answers that need more than a press: new goods (by which day), and no (why). A photo or a paper may go with it. */
export interface PickedFile {
  readonly key: string
  readonly name: string
  readonly size: number
  /** Why it cannot go (a key of the words), or null. */
  readonly problem: string | null
}

export interface AnswerDialogModel {
  readonly draft: Draft
  readonly picked: readonly PickedFile[]
  /** The files go up now. */
  readonly busy: boolean
  readonly missing: { readonly field: 'by' | 'words'; readonly key: string } | null
  readonly problem: string | null
  readonly today: string
  /** Why nothing can go now, in words, or null. */
  readonly held: string | null
  /** The person may add files. */
  readonly mayAdd: boolean
}

export interface AnswerDialogActions {
  readonly onDraft?: (draft: Draft) => void
  readonly onFiles?: (files: File[]) => void
  readonly onRemove?: (key: string) => void
  readonly onSend?: () => void
  readonly onClose?: () => void
}

export function AnswerDialog({ model, actions }: { readonly model: AnswerDialogModel; readonly actions?: AnswerDialogActions }) {
  const { t } = useClaimWords()
  const { draft, missing } = model
  const no = draft.answer === 'NO'
  const errorOf = (field: 'by' | 'words') => (missing?.field === field ? t(missing.key) : undefined)
  return (
    <Modal
      open
      onClose={() => actions?.onClose?.()}
      size="md"
      title={t(`window.title.${draft.answer}`)}
      subtitle={t(`window.lead.${draft.answer}`)}
      footer={
        <>
          <Button onClick={() => actions?.onClose?.()}>{t('window.back')}</Button>
          <Button variant="primary" heldReason={model.busy ? t('window.sending') : model.held} onClick={() => actions?.onSend?.()}>
            {model.busy ? t('window.sending') : t(`window.send.${draft.answer}`)}
          </Button>
        </>
      }
    >
      <div className="fw-psc-window">
        {model.problem ? <Banner tone="danger" title={t(model.problem)} /> : null}
        {no ? null : (
          <Field label={t('window.by')} required error={errorOf('by')}>
            <DateField value={draft.by} min={model.today} disabled={model.busy} onChange={(by) => actions?.onDraft?.({ ...draft, by })} />
          </Field>
        )}
        <Field label={t(no ? 'window.why' : 'window.words')} required={no} error={errorOf('words')}>
          <Textarea data-autofocus={no ? true : undefined} value={draft.words} rows={3} maxLength={WORDS_MAX} disabled={model.busy} onChange={(event) => actions?.onDraft?.({ ...draft, words: event.target.value })} />
        </Field>
        {model.mayAdd ? (
          <div className="fw-psc-window-files" role="group" aria-label={t('window.files')}>
            <span className="fw-psc-label">{t('window.files')}</span>
            <FileDropzone multiple accept={FILE_ACCEPT} maxBytes={FILE_MAX} disabled={model.busy || model.picked.length >= FILES_MAX} hint={t('window.filesHint', { count: FILES_MAX })} onFiles={(files) => actions?.onFiles?.(files)} />
            {model.picked.length > 0 ? (
              <ul className="fw-psc-plain" aria-label={t('window.picked')}>
                {model.picked.map((file) => (
                  <li key={file.key}>
                    <FileRow name={file.name} size={file.size} tone={file.problem ? 'danger' : 'neutral'} status={file.problem ? t(file.problem) : null} disabled={model.busy} onRemove={() => actions?.onRemove?.(file.key)} />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  )
}

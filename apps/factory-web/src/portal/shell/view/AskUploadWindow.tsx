'use client'

import { Paperclip, Upload } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { ASK_UPLOAD_NOTE_MAX, type AskUploadState } from '../ask-upload'

/**
 * PR-16 (video look CUS-02) — "Upload" on a document we asked for by hand (../ask-upload.ts): the portal's file window (the order's
 * "Add a file": WindowShell at the design's 520, the file, one more field) with the request's own sentence under its name — The file ·
 * A note for us (optional) · where it goes · Cancel · ✓ Upload. Held while it sends or before a file is picked (with the reason);
 * the problem in words above the fields. Draws what it is given; sends nothing itself.
 */
export interface AskUploadWindowModel extends AskUploadState {
  /** The request's own sentence ("Upload the document we asked for on Your order 40"), in the reader's language. */
  readonly what: string
  /** Why nothing may be sent (an office preview), in words; null: it may. */
  readonly held: string | null
}

export interface AskUploadWindowActions {
  onClose?: () => void
  onPick?: (file: File | null) => void
  onNote?: (note: string) => void
  onSend?: () => void
}

export function AskUploadWindow({ model, actions }: { model: AskUploadWindowModel | null; actions?: AskUploadWindowActions }) {
  const t = useT('portal')
  if (!model) return null
  const held = model.held ?? (model.busy ? t('tasks.upload.sending') : !model.sent && !model.file ? t('tasks.upload.needFile') : null)
  const problem = model.problem ? ('words' in model.problem ? model.problem.words : t(model.problem.key)) : null
  return (
    <WindowShell
      open
      onClose={() => actions?.onClose?.()}
      icon={Paperclip}
      tone="blue"
      title={t('tasks.upload.title')}
      subtitle={model.what}
      act={{ words: t(model.sent ? 'tasks.upload.markDone' : 'tasks.upload.act'), icon: <Upload size={15} aria-hidden />, onAct: () => actions?.onSend?.(), busy: model.busy, held }}
      closeHeld={model.busy ? t('tasks.upload.sending') : null}
      size="md"
      width={520}
    >
      {problem ? <Banner tone="danger" title={problem} /> : null}
      {model.sent ? null : (
        <>
          <Field label={t('tasks.upload.file')}>
            <Input type="file" disabled={model.busy} onChange={(event) => actions?.onPick?.(event.target.files?.[0] ?? null)} />
          </Field>
          <Field label={t('tasks.upload.note')}>
            <Textarea value={model.note} maxLength={ASK_UPLOAD_NOTE_MAX} rows={3} honourRows placeholder={t('tasks.upload.notePh')} disabled={model.busy} onChange={(event) => actions?.onNote?.(event.target.value)} />
          </Field>
        </>
      )}
      <p className="fw-pdialog-text">{t('tasks.upload.where')}</p>
    </WindowShell>
  )
}

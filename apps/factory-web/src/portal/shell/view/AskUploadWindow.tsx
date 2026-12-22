'use client'

import { ClipboardList, MessageSquareReply, Paperclip, Ruler, Send, Upload, type LucideIcon } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { ASK_UPLOAD_NOTE_MAX, ASK_WORDS, ASK_WORDS_MAX, askFileOf, askMissing, askNeedsWords, type AskAct, type AskUploadState } from '../ask-upload'

/**
 * PR-16 (video look CUS-02) — "Upload" on a document we asked for by hand (../ask-upload.ts): the portal's file window (the order's
 * "Add a file": WindowShell at the design's 520, the file, one more field) with the request's own sentence under its name — The file ·
 * A note for us (optional) · where it goes · Cancel · ✓ Upload. Held while it sends or before a file is picked (with the reason);
 * the problem in words above the fields. Draws what it is given; sends nothing itself.
 * PR-20: the same window for each request asked for by hand, by its act — Send measurements (the measurement sheet · a note), Answer (your
 * answer), Report progress (how far it is · a photo, if you want and may add files). Its words are `tasks.<act's group>.*`.
 */
export interface AskUploadWindowModel extends AskUploadState {
  /** The request's own sentence ("Upload the document we asked for on Your order 40"), in the reader's language. */
  readonly what: string
  /** Why nothing may be sent (an office preview), in words; null: it may. */
  readonly held: string | null
  /** PR-20: the person may add files (portal.upload) — a progress report then takes a photo too. Absent: yes. */
  readonly mayFile?: boolean
}

export interface AskUploadWindowActions {
  onClose?: () => void
  onPick?: (file: File | null) => void
  onNote?: (note: string) => void
  onSend?: () => void
}

const ICON: Readonly<Record<AskAct, { readonly head: LucideIcon; readonly act: LucideIcon }>> = {
  UPLOAD: { head: Paperclip, act: Upload },
  MEASUREMENTS: { head: Ruler, act: Send },
  ANSWER: { head: MessageSquareReply, act: Send },
  PROGRESS: { head: ClipboardList, act: Send },
}

export function AskUploadWindow({ model, actions }: { model: AskUploadWindowModel | null; actions?: AskUploadWindowActions }) {
  const t = useT('portal')
  if (!model) return null
  const act = model.act
  const w = (key: string) => t(`tasks.${ASK_WORDS[act]}.${key}`)
  const missing = askMissing(model)
  const held = model.held ?? (model.busy ? w('sending') : missing ? w(missing) : null)
  const problem = model.problem ? ('words' in model.problem ? model.problem.words : t(model.problem.key)) : null
  const file = askFileOf(act)
  const words = askNeedsWords(act)
  const ActIcon = ICON[act].act
  return (
    <WindowShell
      open
      onClose={() => actions?.onClose?.()}
      icon={ICON[act].head}
      tone="blue"
      title={w('title')}
      subtitle={model.what}
      act={{ words: model.sent ? w('markDone') : w('act'), icon: <ActIcon size={15} aria-hidden />, onAct: () => actions?.onSend?.(), busy: model.busy, held }}
      closeHeld={model.busy ? w('sending') : null}
      size="md"
      width={520}
    >
      {problem ? <Banner tone="danger" title={problem} /> : null}
      {model.sent ? null : (
        <>
          {words ? (
            <Field label={w('words')}>
              <Textarea value={model.note} maxLength={ASK_WORDS_MAX} rows={4} honourRows placeholder={w('wordsPh')} disabled={model.busy} onChange={(event) => actions?.onNote?.(event.target.value)} />
            </Field>
          ) : null}
          {file === 'needed' || (file === 'photo' && model.mayFile !== false) ? (
            <Field label={w(file === 'photo' ? 'photo' : 'file')}>
              <Input type="file" accept={file === 'photo' ? 'image/*' : undefined} disabled={model.busy} onChange={(event) => actions?.onPick?.(event.target.files?.[0] ?? null)} />
            </Field>
          ) : null}
          {words ? null : (
            <Field label={w('note')}>
              <Textarea value={model.note} maxLength={ASK_UPLOAD_NOTE_MAX} rows={3} honourRows placeholder={w('notePh')} disabled={model.busy} onChange={(event) => actions?.onNote?.(event.target.value)} />
            </Field>
          )}
        </>
      )}
      <p className="fw-pdialog-text">{w('where')}</p>
    </WindowShell>
  )
}

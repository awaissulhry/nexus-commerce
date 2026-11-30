'use client'

import { Image as ImageIcon, Mail } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { FileDropzone, FileRow } from '../../i18n/ds-parts'
import { fileHeldKey, fileKindOf } from '../model'
import type { DraftFile, DraftFilePart } from '../schema'
import { useDraftWords } from '../words'

/**
 * The draft's files, in the mail's Attachments box and in a row's files window (od-w1.2, R2 — moved out of the draft's three files
 * cards, F-CP-151): each file with what it is, held for the virus scan where one runs, × takes it out (its version); the files going
 * up now, or that did not go; the drop area — or, while uploads from outside are closed, the e-mail way naming the draft. Files go up
 * only where the API says they may. In the mail a file may be marked "Logo" (the logo mark the artwork carry reads).
 */

/** A file going up now, or one that did not go (its words). `lineId`: the row it goes onto (null: the mail's Attachments). */
export interface UploadRow {
  key: string
  part: DraftFilePart
  lineId?: string | null
  name: string
  state: 'uploading' | 'failed'
  failure?: string
}

/** What a part takes (the API checks again: a picture up to 15 MB, any other file up to 25 MB; never a page or a script). */
export const ACCEPT: Readonly<Record<DraftFilePart, string>> = {
  LOGO: '.ai,.eps,.ps,.pdf,.png,.jpg,.jpeg,.webp,.heic,.psd,.zip',
  REFERENCE: '.ai,.eps,.ps,.pdf,.png,.jpg,.jpeg,.webp,.heic,.psd,.zip',
  SHEET: '.pdf,.png,.jpg,.jpeg,.webp,.heic,.xlsx,.xls,.csv',
}

export interface FilesBoxModel {
  files: readonly DraftFile[]
  /** The mail: which of them are logos (filed as artwork). */
  logos?: readonly string[]
  uploading: readonly UploadRow[]
  /** Files go up here now (else the e-mail way). */
  open: boolean
  /** Why a file cannot be added now (words: a preview, offline, the cap), or null. */
  addHeld: string | null
  /** Why a file cannot be taken out (or marked) now (words), or null. */
  removeHeld: string | null
  /** How the e-mail way names the draft (their PO, else its title). */
  draftName: string
  /** The drop area's words (a key of the part). */
  dropKey: string
  accept: string
  /** owr-s2-11 (walk 108): the order's picture file (null: the design of the first line); absent: not said on the rows. */
  pictureId?: string | null
}

export interface FilesBoxActions {
  onFiles?: (files: File[]) => void
  onRemove?: (file: DraftFile) => void
  /** The mail only: mark a file a logo (absent: no Logo toggle). */
  onLogo?: (file: DraftFile, on: boolean) => void
  /** owr-s2-11 (walk 108; P/portal.js composeWin file card): "Use <name> as the picture of the order" — saved at once (absent: no button). */
  onUsePicture?: (file: DraftFile) => void
}

/** owr-s2-11 (walk 108): a file that may be the order's picture — an image or a PDF (its first page), never a size sheet. */
const picturable = (file: Pick<DraftFile, 'contentType' | 'kind'>): boolean => file.kind !== 'SHEET' && (file.contentType.startsWith('image/') || file.contentType === 'application/pdf')

export function FilesBox({ model, actions, logo = false, drop = true }: { model: FilesBoxModel; actions?: FilesBoxActions; logo?: boolean; /** owr-s2-17 (look S2-5; P/portal.js composeWin "Drop a file on this window, or attach one."): false — no drop box (the host's whole window takes the drop). */ drop?: boolean }) {
  const { t } = useDraftWords()
  return (
    <div className="fw-od-files">
      {model.files.length > 0 || model.uploading.length > 0 ? (
        <ul className="fw-od-filelist">
          {model.files.map((file) => {
            const held = fileHeldKey(file)
            const isLogo = model.logos?.includes(file.id) ?? false
            // owr-s2-11 (walk 108; the design's file card): a file attached as "A mockup" says "mockup"; the order's picture says so.
            const kind = logo && isLogo ? t('draftPage.files.kind.mockup') : t(`draftPage.files.kind.${fileKindOf(file)}`)
            const isPicture = model.pictureId !== undefined && model.pictureId === file.id
            const words = [kind, isPicture ? t('mail.isPicture') : null, held ? t(held) : null].filter(Boolean).join(' · ')
            const usePicture =
              logo && actions?.onUsePicture && !isPicture && !held && picturable(file) ? (
                <Button size="sm" variant="quiet" aria-label={t('mail.usePicture', { name: file.originalName ?? '—' })} title={t('mail.usePicture', { name: file.originalName ?? '—' })} heldReason={model.removeHeld} onClick={() => actions.onUsePicture?.(file)}>
                  <ImageIcon size={14} aria-hidden />
                </Button>
              ) : null
            return (
              <li key={file.id}>
                <FileRow
                  name={file.originalName ?? '—'}
                  size={file.sizeBytes}
                  status={words}
                  disabled={model.removeHeld !== null}
                  actions={
                    // R2: the Logo mark — a pressed toggle where the host can change it, else the mark as a tag on a logo.
                    logo && actions?.onLogo ? (
                      <>
                        {usePicture}
                        <Button size="sm" variant={isLogo ? 'secondary' : 'quiet'} aria-pressed={isLogo} aria-label={t('mail.logoAria', { name: file.originalName ?? '—' })} heldReason={model.removeHeld} onClick={() => actions.onLogo?.(file, !isLogo)}>
                          {t('mail.logo')}
                        </Button>
                      </>
                    ) : logo && isLogo ? (
                      <>
                        {usePicture}
                        <Tag tone="info">{t('mail.logo')}</Tag>
                      </>
                    ) : (
                      usePicture ?? undefined
                    )
                  }
                  {...(model.removeHeld === null ? { onRemove: () => actions?.onRemove?.(file) } : {})}
                />
              </li>
            )
          })}
          {model.uploading.map((row) => (
            <li key={row.key}>
              <FileRow name={row.name} status={row.state === 'uploading' ? t('draftPage.files.uploading') : t('draftPage.files.failed', { reason: row.failure ?? t('refusal.other') })} tone={row.state === 'failed' ? 'danger' : 'neutral'} disabled />
            </li>
          ))}
        </ul>
      ) : null}
      {model.open ? (
        model.addHeld ? (
          <p className="fw-od-held">{model.addHeld}</p>
        ) : !drop ? null : (
          // od-fx8 W-27: ONE prompt — the part's own words in the drop area (the design system's prompt and its file-type hint give way).
          <FileDropzone multiple accept={model.accept} labels={{ prompt: t(model.dropKey) }} hint="" onFiles={(files) => actions?.onFiles?.(files)} />
        )
      ) : (
        // D14: on live, until the virus scanner runs — the e-mail way, naming the draft.
        <p className="fw-od-mailway" role="note">
          <Mail size={16} aria-hidden /> <span>{t('draftPage.files.closed', { draft: model.draftName })}</span>
        </p>
      )}
    </div>
  )
}

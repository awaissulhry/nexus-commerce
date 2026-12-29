'use client'

import { Check, FileText, Image as ImageIcon, Paperclip, Pencil, Shirt, Undo2 } from 'lucide-react'
import { Banner, type BannerProps } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { WindowShell } from '../../window-shell/view/WindowShell'
import type { ReadPictures } from '../cache'
import type { PictureSource } from '../model'
import { PICTURE_ACCEPT, type OrderPictureView, type Phrase, type PictureRow } from '../order-picture'
import { usePictureWords } from '../words'
import { RecordPicture } from './RecordPicture'
import { orderTitleWith } from '../../order-cells/order-title' // owr-s2-39a step 1: the ONE "<number> · <subject>" rule
import '../record-picture.css'
import '../order-picture.css'

/** The window's view model: the order in words, its picture as every list draws it, the files (order-picture.ts). */
export interface OrderPictureWindowModel {
  readonly open: boolean
  /** The order's number in words ("Your order 12", "SO-2026-0142"). */
  readonly number: string
  readonly subject: string | null
  /** The record's picture as its lists draw it (the batch read answers the saved picture first, else the design). */
  readonly record: { readonly source: PictureSource; readonly recordId: string; readonly read?: ReadPictures | null; readonly demo?: string }
  readonly view: OrderPictureView
  /** N9 (picture 20): "Changed by <name>" and the day with its time; null: nobody chose one, or not said. */
  readonly changed?: { readonly name: string; readonly when: string; readonly factory?: true } | null
  /** The host gave an upload port: "A picture from your computer or phone" shows. */
  readonly canUpload: boolean
  /** No file can come from outside now: said in the place of the upload. */
  readonly closed?: boolean
}

export interface OrderPictureWindowActions {
  readonly onClose: () => void
  /** "Use as the picture" (a file id) or "Back to the design of the first line" (null): saved at once. */
  readonly onUse: (fileId: string | null) => void
  readonly onFiles: (files: File[]) => void
}

const say = (t: (key: string, params?: Phrase['params']) => string, phrase: Phrase): string => t(phrase.key, phrase.params)

/**
 * owb-b4 w4.3 + owr-s2-11 (M-115, walks 108 / 109 / 113 / 114; prototype oplus.js `coverModal` — moved on purpose: it was radios + Cancel ·
 * Save, 560×377) — the window "The picture of the order", the design's face on both doors: its pink picture tile, the order's words · what
 * the picture is now (big) and who sees and decides it, "Back to the design of the first line" once a file is the picture · "A picture
 * from your computer or phone: Choose an image or a PDF… (PNG, JPG, WebP or PDF. A file with a price is never a picture.)" · "Or a file
 * of this order": a row per file — its picture, its name, its kind, "Use as the picture" or "The picture now" · the foot: Close. Each act
 * saves at once. A centred window, a bottom sheet on a phone. It draws its model only.
 */
export function OrderPictureWindowView({ model, actions }: { model: OrderPictureWindowModel; actions: OrderPictureWindowActions }) {
  const t = usePictureWords()
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={t('window.title')}
      // owr-s2-39a step 1 (look round 7 M-115 + S2-3 "No-subject"; P/rec.js:80): "SEED-SO-0001 · New order" / "Your order · New order", the
      // ONE rule of every window's subtitle, on both doors — never the number alone.
      subtitle={orderTitleWith(model.number, model.subject)}
      icon={ImageIcon}
      tone="pink"
      size="md"
      closeHeld={model.view.closeHeld ? say(t, model.view.closeHeld) : null}
    >
      <OrderPictureWindowBody model={model} actions={actions} />
    </WindowShell>
  )
}

/** The window's body (exported for the design index and the tests: a window draws nothing on the server). */
export function OrderPictureWindowBody({ model, actions }: { model: OrderPictureWindowModel; actions: Pick<OrderPictureWindowActions, 'onUse' | 'onFiles'> }) {
  const t = usePictureWords()
  const { view } = model
  const held = view.useHeld ? say(t, view.useHeld) : null
  const refusal: BannerProps['tone'] = view.refusal?.key === 'window.refused.stale' ? 'warning' : 'danger'
  return (
    <div className="fw-opic">
      <section className="fw-opic-now" aria-label={t('window.nowLabel')}>
        {/* gh-s1-walk2-order (E17): read again once the saved picture changes (the save forgot the record's kept answer). */}
        <RecordPicture key={view.pictureKey} source={model.record.source} recordId={model.record.recordId} number={model.number} size="lineLarge" read={model.record.read} demo={model.record.demo} />
        <div className="fw-opic-now-words">
          <strong>{say(t, view.now)}</strong>
          {/* N9 (owner round 2026-12-17, Session 3 PR 2; picture 20): who chose it, and when */}
          {model.changed ? (
            <span className="fw-opic-changed">
              <Pencil size={14} aria-hidden />
              <span>
                {model.changed.factory ? (
                  t('window.changedByFactory')
                ) : (
                  <>
                    {t('window.changedBy')} <b>{model.changed.name}</b>
                  </>
                )}
                <small>{model.changed.when}</small>
              </span>
            </span>
          ) : null}
          <p>{t('window.who')}</p>
          {view.back ? (
            <span>
              <Button size="sm" variant="secondary" heldReason={held} onClick={() => actions.onUse(null)}>
                <Undo2 size={14} aria-hidden /> {t('window.back')}
              </Button>
            </span>
          ) : null}
        </div>
      </section>

      {view.refusal ? <Banner tone={refusal}>{say(t, view.refusal)}</Banner> : null}

      {model.canUpload ? (
        <section className="fw-opic-up" aria-label={t('window.upload')} aria-busy={view.busy === 'uploading' || undefined}>
          <h3 className="fw-opic-head">{t('window.upload')}</h3>
          <label className={`fw-opic-pick${held ? ' is-held' : ''}`}>
            <input
              type="file"
              className="fw-opic-file"
              accept={PICTURE_ACCEPT}
              disabled={held !== null}
              aria-label={t('window.pick')}
              onChange={(event) => {
                const list = Array.from(event.target.files ?? [])
                event.target.value = ''
                if (list.length > 0) actions.onFiles(list)
              }}
            />
            <Paperclip size={16} aria-hidden />
            <span className="fw-opic-pick-words">
              <strong>{t('window.pick')}</strong>
              <small>{t('window.uploadHint')}</small>
            </span>
          </label>
          {view.busy === 'uploading' ? (
            <p role="status" className="fw-opic-status">
              {t('window.uploading')}
            </p>
          ) : null}
        </section>
      ) : model.closed ? (
        <p className="fw-opic-status">{t('window.closed')}</p>
      ) : null}

      <section className="fw-opic-files" aria-label={t('window.choose')}>
        <h3 className="fw-opic-head">{t('window.choose')}</h3>
        {view.rows.map((row) => (
          <FileRowOf key={row.choice.fileId} row={row} held={held} onUse={actions.onUse} />
        ))}
        {view.noFiles ? <p className="fw-opic-status">{t('window.noFiles')}</p> : null}
      </section>
    </div>
  )
}

/** One file: its picture, its name, its kind, then "The picture now" or "Use as the picture" (saved at once). */
function FileRowOf({ row, held, onUse }: { row: PictureRow; held: string | null; onUse: (fileId: string | null) => void }) {
  const t = usePictureWords()
  return (
    <div className="fw-opic-row">
      <FileMark row={row} />
      <span className="fw-opic-row-words">
        <strong>{row.choice.name}</strong>
        <small>{say(t, row.hint)}</small>
      </span>
      {row.isNow ? (
        <Pill tone="success" icon={<Check size={12} aria-hidden />}>
          {t('window.isNow')}
        </Pill>
      ) : (
        <Button size="sm" variant="secondary" heldReason={held} aria-busy={row.saving || undefined} aria-label={`${row.saving ? t('window.saving') : t('window.use')} · ${row.choice.name}`} onClick={() => onUse(row.choice.fileId)}>
          <ImageIcon size={14} aria-hidden /> {row.saving ? t('window.saving') : t('window.use')}
        </Button>
      )}
    </div>
  )
}

/** A file's small picture: its preview, else the mark of its kind (a mockup: the garment). */
function FileMark({ row }: { row: PictureRow }) {
  const choice = row.choice
  if (choice.small) {
    return (
      <span className="fw-rpic fw-rpic-line-large" aria-hidden>
        <img src={choice.small.url} alt="" loading="lazy" />
      </span>
    )
  }
  const Mark = choice.kind === 'pdf' ? FileText : choice.kind === 'mockup' ? Shirt : ImageIcon
  return (
    <span className="fw-rpic fw-rpic-line-large fw-rpic-none" aria-hidden>
      <Mark size={24} aria-hidden />
    </span>
  )
}

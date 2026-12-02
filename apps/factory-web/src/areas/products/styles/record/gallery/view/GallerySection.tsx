'use client'

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, ImageOff, Lock, MoreHorizontal, Plus, Star, WifiOff } from 'lucide-react'
import { Banner, Card, EmptyState, Field, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Input, Pill, SegmentedControl, Select, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { calloutIn, PICTURE_KINDS, PICTURE_VIEWS, type PictureKind, type PictureSide } from '@nexus/factory-domain/product/images/rules'
import { FileDropzone, Modal } from '../../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../../record-panels/i18n'
import type { PictureView, StylePicturesView } from '../api'
import {
  activeColourways,
  CAPTION_MAX,
  captionToSend,
  detailsToSend,
  draftRevisions,
  fileProblem,
  galleryHeld,
  NO_GALLERY,
  ordered,
  PICTURE_MAX_BYTES,
  pictureOf,
  pictureSrc,
  pictureWhere,
  sideKey,
  sideTakenFrom,
  type GalleryActions,
  type GalleryModel,
  type PictureTarget,
} from '../gallery-model'
// owr-s4-7 (round 38): Callouts… opens the ONE pins editor; the viewer draws the picture with its pins the same way.
import { PinsWindow } from './PinsWindow'
import { PinStage } from './PinStage'
import '../gallery.css'

const NS = 'products-gallery'

/**
 * SCR-304 — Style › Overview & variants › Sketches and pictures (B-W2b-236; PRD-016; design products.styles rec:Style
 * style.ov.gallery): the style's flats, photos per colourway and image pages with numbered callouts, in the gallery's
 * order, the main picture marked (the list's thumbnail, the gallery's card and the public DoC page's picture). Add
 * pictures (send files from this device or pick the style's picture files), ⋯ per picture (Make main, Move earlier /
 * later, Callouts…, Details…, Remove…), a picture opens full size with its callouts (← → step through them). A picture
 * of a released revision keeps what it shows: only its place and the main mark move (said on it). owr-s4-32 (21A, the
 * Owner's "A" of 2026-12-02): Details… sets the side it shows (Front, Back, Detail) — on a released picture too, only
 * the side then; the card and the viewer tag it. Composed of the DS
 * Card, Menu, Modal, FileDropzone and SegmentedControl: the DS MediaGallery, ImageUpload and Lightbox speak English only.
 * It draws the view model and fetches nothing (use-gallery.ts loads it).
 */
export function GallerySection({ model, actions }: { model?: GalleryModel; actions?: GalleryActions }) {
  return (
    <WithMessages namespaces={[NS]}>
      <Section model={model ?? NO_GALLERY} actions={actions} />
    </WithMessages>
  )
}

function Section({ model, actions }: { model: GalleryModel; actions?: GalleryActions }) {
  const t = useT(NS)
  const part = model.part
  if (part.status === 'ready') return <Ready view={part.value} model={model} actions={actions} />
  if (part.status === 'error') {
    return (
      <Card header={t('gallery.title')} headingLevel={2}>
        <Banner
          tone="danger"
          title={t('gallery.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry?.()}>
              {t('gallery.retry')}
            </Button>
          }
        >
          {t(part.problem)}
        </Banner>
      </Card>
    )
  }
  return (
    <Card header={t('gallery.title')} headingLevel={2} aria-busy="true">
      <p className="fw-gal-hint" role="status">
        <Spinner size={14} /> {t('gallery.loading')}
      </p>
      <div className="fw-gal-grid">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} height={180} />
        ))}
      </div>
    </Card>
  )
}

function Ready({ view, model, actions }: { view: StylePicturesView; model: GalleryModel; actions?: GalleryActions }) {
  const t = useT(NS)
  const pictures = ordered(view)
  const uploadHeld = galleryHeld(model, view, 'upload')
  const arrangeHeld = galleryHeld(model, view, 'arrange')
  const full = pictures.length >= view.limits.pictures
  const addHeld = uploadHeld && !(uploadHeld === 'gallery.held.noUpload' && view.unused.length > 0) ? uploadHeld : full ? 'gallery.held.full' : null
  const addButton = (
    <Button size="sm" variant="primary" heldReason={addHeld ? t(addHeld, { max: view.limits.pictures }) : model.busy ? t('gallery.held.busy') : null} onClick={() => actions?.onDialog?.({ kind: 'add' })}>
      <Plus size={14} aria-hidden /> {t('gallery.add.button')}
    </Button>
  )
  return (
    <Card header={t('gallery.title')} headingLevel={2} description={t('gallery.intro')} headerAction={<span className="fw-gal-head">{addButton}</span>}>
      <div className="fw-gal-stack">
        {arrangeHeld && arrangeHeld !== 'gallery.held.offline' && <Banner tone="info" title={t(arrangeHeld.replace('gallery.held.', 'gallery.banner.'))} />}
        {model.offline && (
          <Banner
            tone="warning"
            title={
              <span className="fw-gal-inline">
                <WifiOff size={14} aria-hidden /> {t('gallery.held.offline')}
              </span>
            }
          />
        )}
        {model.notice && (
          <Banner
            tone={model.notice.tone}
            title={t(model.notice.key, model.notice.params)}
            action={
              <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
                {t('gallery.dismiss')}
              </Button>
            }
          />
        )}
        {pictures.length === 0 ? (
          <EmptyState icon={<ImageOff size={24} aria-hidden />} title={t('gallery.empty.title')} description={t('gallery.empty.body')} action={addHeld ? undefined : addButton} />
        ) : (
          <>
            <p className="fw-gal-hint">{t('gallery.count', { count: pictures.length, printable: pictures.filter((picture) => picture.printable).length })}</p>
            <ol className="fw-gal-grid" aria-label={t('gallery.listLabel')}>
              {pictures.map((picture, index) => (
                <PictureCard key={picture.id} picture={picture} index={index} total={pictures.length} held={arrangeHeld} busy={model.busy} actions={actions} />
              ))}
            </ol>
          </>
        )}
      </div>
      <GalleryDialogs view={view} model={model} actions={actions} uploadHeld={uploadHeld} />
    </Card>
  )
}

function PictureCard({ picture, index, total, held, busy, actions }: { picture: PictureView; index: number; total: number; held: string | null; busy: boolean; actions?: GalleryActions }) {
  const t = useT(NS)
  const src = pictureSrc(picture)
  // A picture the store does not give now (an address run out, a file not there): said in words, never a broken image.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const where = pictureWhere(picture)
  const label = picture.caption ?? picture.file.name
  const why = held ? t(held) : busy ? t('gallery.held.busy') : undefined
  const frozenWhy = picture.frozen ? t('gallery.frozen', { revision: picture.revision?.revision ?? 0 }) : undefined
  const items: MenuItemDef[] = [
    { id: 'view', label: t('gallery.menu.view'), onSelect: () => actions?.onDialog?.({ kind: 'view', pictureId: picture.id }) },
    { id: 'main', label: t('gallery.menu.main'), disabled: !!why || picture.isMain, description: picture.isMain ? t('gallery.menu.isMain') : why, onSelect: () => actions?.onMain?.(picture.id) },
    { id: 'earlier', label: t('gallery.menu.earlier'), disabled: !!why || index === 0, description: index === 0 ? t('gallery.menu.first') : why, onSelect: () => actions?.onMove?.(picture.id, index - 1) },
    { id: 'later', label: t('gallery.menu.later'), disabled: !!why || index === total - 1, description: index === total - 1 ? t('gallery.menu.last') : why, onSelect: () => actions?.onMove?.(picture.id, index + 1) },
    // owr-s4-7 (round 38, R72 a; BASE wave 2): the pins change at any time, on a released revision's picture too.
    { id: 'callouts', label: t('gallery.menu.callouts'), disabled: !!why, description: why, onSelect: () => actions?.onDialog?.({ kind: 'callouts', pictureId: picture.id }) },
    // owr-s4-32 (21A): the side is a mark like the main mark — Details… opens on a released picture too, only its side live.
    { id: 'edit', label: t('gallery.menu.edit'), disabled: !!why, description: why ?? (picture.frozen ? t('gallery.menu.editFrozen', { revision: picture.revision?.revision ?? 0 }) : undefined), onSelect: () => actions?.onDialog?.({ kind: 'edit', pictureId: picture.id }) },
    { id: 'remove', label: t('gallery.menu.remove'), tone: 'danger', disabled: !!why || !!frozenWhy, description: frozenWhy ?? why, onSelect: () => actions?.onDialog?.({ kind: 'remove', pictureId: picture.id }) },
  ]
  return (
    <li className={picture.isMain ? 'fw-gal-card is-main' : 'fw-gal-card'}>
      <button type="button" className="fw-gal-frame" onClick={() => actions?.onDialog?.({ kind: 'view', pictureId: picture.id })} aria-label={t('gallery.open', { name: label })}>
        {src && failedSrc !== src ? (
          // The picture through the API (kept by the browser), shown whole and never cropped.
          <img className="fw-gal-img" src={src} alt={label} loading="lazy" decoding="async" onError={() => setFailedSrc(src)} />
        ) : (
          <span className="fw-gal-none">
            <ImageOff size={22} aria-hidden /> {t(picture.file.status === 'AVAILABLE' ? 'gallery.noLook' : 'gallery.notAvailable')}
          </span>
        )}
        {picture.callouts.filter(calloutIn).length > 0 && <span className="fw-gal-badge">{t('gallery.calloutCount', { count: picture.callouts.filter(calloutIn).length })}</span>}
      </button>
      <div className="fw-gal-meta">
        <div className="fw-gal-row">
          <span className="fw-gal-caption" title={label}>
            {label}
          </span>
          <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" items={items} triggerProps={{ 'aria-label': t('gallery.menu.label', { name: label }) }} />
        </div>
        <div className="fw-gal-tags">
          {picture.isMain && (
            <Pill tone="success">
              <Star size={12} aria-hidden /> {t('gallery.main')}
            </Pill>
          )}
          <Tag tone="neutral">{t(where.kind)}</Tag>
          {sideKey(picture) && <Tag tone="info">{t(sideKey(picture)!)}</Tag>}
          {where.colourway && <Tag tone="info">{where.colourway}</Tag>}
          {where.revision !== null && (
            <Tag tone={picture.frozen ? 'neutral' : 'info'}>
              {picture.frozen && <Lock size={11} aria-hidden />} {t('gallery.revision', { revision: where.revision })}
            </Tag>
          )}
        </div>
        {!picture.printable && picture.file.status === 'AVAILABLE' && <span className="fw-gal-hint">{t('gallery.notInPdf')}</span>}
      </div>
    </li>
  )
}

// ---- the dialogs ---------------------------------------------------------------------------------------------------------

function GalleryDialogs({ view, model, actions, uploadHeld }: { view: StylePicturesView; model: GalleryModel; actions?: GalleryActions; uploadHeld: string | null }) {
  const dialog = model.dialog
  if (!dialog) return null
  const close = () => actions?.onDialog?.(null)
  if (dialog.kind === 'add') return <AddDialog view={view} model={model} actions={actions} uploadHeld={uploadHeld} onClose={close} />
  const picture = pictureOf(view, dialog.pictureId)
  if (!picture) return null
  if (dialog.kind === 'view') return <Viewer view={view} picture={picture} actions={actions} onClose={close} />
  if (dialog.kind === 'callouts') return <GalleryPins view={view} picture={picture} model={model} actions={actions} onClose={close} />
  if (dialog.kind === 'edit') return <EditDialog view={view} picture={picture} busy={model.busy} actions={actions} onClose={close} />
  return <RemoveDialog view={view} picture={picture} busy={model.busy} actions={actions} onClose={close} />
}

function KindChoice({ value, onChange, disabled }: { value: PictureKind; onChange: (kind: PictureKind) => void; disabled?: boolean }) {
  const t = useT(NS)
  return (
    <Field label={t('gallery.field.kind')} hint={t(`gallery.kindHint.${value}`)}>
      <SegmentedControl ariaLabel={t('gallery.field.kind')} size="sm" wrap disabled={disabled} value={value} onChange={(next) => onChange(next as PictureKind)} options={PICTURE_KINDS.map((kind) => ({ value: kind, label: t(`gallery.kind.${kind}`) }))} />
    </Field>
  )
}

/**
 * owr-s4-32 (21A) — the side a picture shows: none, Front, Back or Detail, with who shows it (the hint), and the picture that loses the
 * mark when another holds the same side for the same colour version and revision (said before saving, as the API moves it).
 */
const NO_SIDE = 'NONE'
function SideChoice({ value, onChange, taken }: { value: PictureSide | null; onChange: (side: PictureSide | null) => void; taken: PictureView | null }) {
  const t = useT(NS)
  return (
    <div className="fw-gal-stack">
      <Field label={t('gallery.field.side')} hint={t(`gallery.sideHint.${value ?? NO_SIDE}`)}>
        <SegmentedControl
          ariaLabel={t('gallery.field.side')}
          size="sm"
          wrap
          value={value ?? NO_SIDE}
          onChange={(next) => onChange(next === NO_SIDE ? null : (next as PictureSide))}
          options={[{ value: NO_SIDE, label: t('gallery.side.NONE') }, ...PICTURE_VIEWS.map((side) => ({ value: side, label: t(`gallery.side.${side}`) }))]}
        />
      </Field>
      {taken && value && (
        <p className="fw-gal-hint" role="status">
          {t('gallery.sideMoves', { side: t(`gallery.side.${value}`), name: taken.caption ?? taken.file.name })}
        </p>
      )}
    </div>
  )
}

function WhereFields({ view, revisionId, colourwayId, onRevision, onColourway, disabled }: { view: StylePicturesView; revisionId: string | null; colourwayId: string | null; onRevision: (id: string | null) => void; onColourway: (id: string | null) => void; disabled?: boolean }) {
  const t = useT(NS)
  const drafts = draftRevisions(view)
  const shown = revisionId && !drafts.some((revision) => revision.id === revisionId) ? view.revisions.find((revision) => revision.id === revisionId) : undefined
  return (
    <div className="fw-gal-two">
      <Field label={t('gallery.field.colourway')}>
        <Select size="sm" value={colourwayId ?? ''} disabled={disabled} onChange={(event) => onColourway(event.target.value || null)}>
          <option value="">{t('gallery.field.noColourway')}</option>
          {activeColourways(view).map((colourway) => (
            <option key={colourway.id} value={colourway.id}>
              {colourway.code} · {colourway.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('gallery.field.revision')} hint={t('gallery.field.revisionHint')}>
        <Select size="sm" value={revisionId ?? ''} disabled={disabled} onChange={(event) => onRevision(event.target.value || null)}>
          <option value="">{t('gallery.field.noRevision')}</option>
          {shown && <option value={shown.id}>{t('gallery.revision', { revision: shown.revision })}</option>}
          {drafts.map((revision) => (
            <option key={revision.id} value={revision.id}>
              {t('gallery.field.draftRevision', { revision: revision.revision })}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  )
}

function AddDialog({ view, model, actions, uploadHeld, onClose }: { view: StylePicturesView; model: GalleryModel; actions?: GalleryActions; uploadHeld: string | null; onClose: () => void }) {
  const t = useT(NS)
  const locale = useLocale()
  const [target, setTarget] = useState<PictureTarget>({ kind: 'PHOTO', revisionId: null, colourwayId: null, caption: null })
  const [caption, setCaption] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [refused, setRefused] = useState<string | null>(null)
  const sending = model.upload.state === 'sending'
  const typed = captionToSend(caption)
  const send = () => {
    if (typed.problem || files.length === 0) return
    actions?.onUpload?.(files, { ...target, caption: typed.caption })
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('gallery.add.title')}
      subtitle={t('gallery.add.subtitle', { code: view.style.code })}
      footer={
        <>
          <Button size="sm" variant="quiet" onClick={onClose}>
            {t('gallery.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={uploadHeld ? t(uploadHeld) : files.length === 0 ? t('gallery.add.pickFirst') : typed.problem ? t(typed.problem, { max: CAPTION_MAX }) : sending ? t('gallery.held.busy') : null} onClick={send}>
            {t('gallery.add.send', { count: files.length })}
          </Button>
        </>
      }
    >
      <div className="fw-gal-stack">
        <KindChoice value={target.kind} onChange={(kind) => setTarget({ ...target, kind })} />
        <WhereFields view={view} revisionId={target.revisionId} colourwayId={target.colourwayId} onRevision={(revisionId) => setTarget({ ...target, revisionId })} onColourway={(colourwayId) => setTarget({ ...target, colourwayId })} />
        {uploadHeld === null && (
          <FileDropzone
            multiple
            accept=".jpg,.jpeg,.png,.webp"
            maxBytes={PICTURE_MAX_BYTES}
            disabled={sending}
            hint={t('gallery.add.hint')}
            onFiles={(picked) => {
              const problem = picked.map((file) => fileProblem(file, PICTURE_MAX_BYTES)).find(Boolean) ?? null
              setRefused(problem)
              setFiles(picked.filter((file) => fileProblem(file, PICTURE_MAX_BYTES) === null))
            }}
          />
        )}
        {refused && <Banner tone="warning" title={t(refused)} />}
        {files.length > 0 && (
          <ul className="fw-gal-files">
            {files.map((file) => (
              <li key={`${file.name}-${file.size}`}>{file.name}</li>
            ))}
          </ul>
        )}
        {files.length <= 1 && (
          <Field label={t('gallery.field.caption')} hint={t('gallery.field.captionHint', { max: CAPTION_MAX })} error={typed.problem ? t(typed.problem, { max: CAPTION_MAX }) : undefined}>
            <Input size="sm" value={caption} maxLength={CAPTION_MAX + 1} onChange={(event) => setCaption(event.target.value)} />
          </Field>
        )}
        {model.upload.state !== 'idle' && (
          <p className="fw-gal-hint" role="status">
            {sending && <Spinner size={12} />} {t(model.upload.state === 'failed' ? (model.upload.problem ?? 'gallery.add.failed') : 'gallery.add.sending', { done: model.upload.done, of: model.upload.of })}
          </p>
        )}
        {view.unused.length > 0 && (
          <section className="fw-gal-stack" aria-labelledby="fw-gal-unused">
            <h3 id="fw-gal-unused" className="fw-gal-h3">
              {t('gallery.add.unused', { count: view.unused.length })}
            </h3>
            <ul className="fw-gal-unused">
              {view.unused.map((file) => (
                <li key={file.fileId} className="fw-gal-row">
                  <span className="fw-gal-caption">
                    {file.name} <span className="fw-gal-hint">{formatDate(file.createdAt, { locale })}</span>
                  </span>
                  <Button size="sm" heldReason={galleryHeld(model, view, 'arrange') ? t(galleryHeld(model, view, 'arrange')!) : model.busy ? t('gallery.held.busy') : null} onClick={() => actions?.onAddExisting?.(file.fileId, { ...target, caption: null })}>
                    {t('gallery.add.useFile')}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  )
}

function Viewer({ view, picture, actions, onClose }: { view: StylePicturesView; picture: PictureView; actions?: GalleryActions; onClose: () => void }) {
  const t = useT(NS)
  const list = ordered(view)
  const at = list.findIndex((entry) => entry.id === picture.id)
  const bodyRef = useRef<HTMLDivElement>(null)
  const go = (delta: -1 | 1) => {
    const next = list[at + delta]
    if (next) actions?.onDialog?.({ kind: 'view', pictureId: next.id })
  }
  const latest = useRef(go)
  latest.current = go
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
      const dialog = bodyRef.current?.closest('[role="dialog"]')
      const active = document.activeElement
      if (!dialog || !active || !dialog.contains(active) || active.closest('input, textarea, select')) return
      event.preventDefault()
      latest.current(event.key === 'ArrowLeft' ? -1 : 1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const where = pictureWhere(picture)
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={picture.caption ?? picture.file.name}
      subtitle={t('gallery.viewer.position', { at: at + 1, of: list.length })}
      footer={
        <>
          <Button size="sm" heldReason={at <= 0 ? t('gallery.viewer.first') : null} onClick={() => go(-1)} aria-keyshortcuts="ArrowLeft">
            <ChevronLeft size={14} aria-hidden /> {t('gallery.viewer.previous')}
          </Button>
          <Button size="sm" heldReason={at >= list.length - 1 ? t('gallery.viewer.last') : null} onClick={() => go(1)} aria-keyshortcuts="ArrowRight">
            {t('gallery.viewer.next')} <ChevronRight size={14} aria-hidden />
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="fw-gal-stack">
        <div className="fw-gal-tags">
          {picture.isMain && <Pill tone="success">{t('gallery.main')}</Pill>}
          <Tag tone="neutral">{t(where.kind)}</Tag>
          {sideKey(picture) && <Tag tone="info">{t(sideKey(picture)!)}</Tag>}
          {where.colourway && <Tag tone="info">{where.colourway}</Tag>}
          {where.revision !== null && <Tag tone="info">{t('gallery.revision', { revision: where.revision })}</Tag>}
        </div>
        <PinStage
          className="fw-gal-viewstage"
          src={pictureSrc(picture)}
          alt={picture.caption ?? picture.file.name}
          pins={picture.callouts.filter(calloutIn).map((callout) => ({ key: `pin-${callout.n}`, n: callout.n, x: Number(callout.x) * 100, y: Number(callout.y) * 100, text: callout.text }))}
          empty={
            <span className="fw-gal-none">
              <ImageOff size={24} aria-hidden /> {t(picture.file.status === 'AVAILABLE' ? 'gallery.noLook' : 'gallery.notAvailable')}
            </span>
          }
        />
        {picture.callouts.some(calloutIn) && (
          <ol className="fw-gal-callouts" aria-label={t('gallery.callouts.list')}>
            {picture.callouts
              .filter(calloutIn)
              .sort((a, b) => a.n - b.n)
              .map((callout) => (
                <li key={callout.n}>
                  <span className="fw-pins-no" aria-hidden>
                    {callout.n}
                  </span>
                  <span>{t('gallery.callouts.item', { n: callout.n, text: callout.text })}</span>
                </li>
              ))}
          </ol>
        )}
        {picture.frozen && <Banner tone="info" title={t('gallery.frozen', { revision: picture.revision?.revision ?? 0 })} />}
        <p className="fw-gal-hint">{t('gallery.viewer.keys')}</p>
      </div>
    </Modal>
  )
}

/**
 * owr-s4-7 — Callouts… opens the ONE pins editor (brief § 7.4): the front and the back when the picture is one of them (this picture on
 * its side), else this picture alone; the gallery's held words say why nothing changes.
 */
function GalleryPins({ view, picture, model, actions, onClose }: { view: StylePicturesView; picture: PictureView; model: GalleryModel; actions?: GalleryActions; onClose: () => void }) {
  const t = useT(NS)
  const [pictureId, setPictureId] = useState(picture.id)
  const side = (wanted: 'FRONT' | 'BACK') => (picture.view === wanted ? picture : ordered(view).find((entry) => entry.view === wanted))
  const pictures = picture.view === 'FRONT' || picture.view === 'BACK' ? [side('FRONT'), side('BACK')].filter((entry): entry is PictureView => !!entry) : [picture]
  const held = galleryHeld(model, view, 'arrange')
  return (
    <PinsWindow
      model={{ pictures: pictures.map((entry) => pictureOf(view, entry.id) ?? entry), pictureId, code: view.style.code, name: view.style.name, held: held ? t(held) : null, busy: model.busy }}
      actions={{ onPicture: setPictureId, onSend: (id, callouts) => actions?.onPins?.(id, callouts), onClose }}
    />
  )
}

function EditDialog({ view, picture, busy, actions, onClose }: { view: StylePicturesView; picture: PictureView; busy: boolean; actions?: GalleryActions; onClose: () => void }) {
  const t = useT(NS)
  const [kind, setKind] = useState<PictureKind>(picture.kind)
  const [caption, setCaption] = useState(picture.caption ?? '')
  const [revisionId, setRevisionId] = useState<string | null>(picture.revision?.id ?? null)
  const [colourwayId, setColourwayId] = useState<string | null>(picture.colourway?.id ?? null)
  const [side, setSide] = useState<PictureSide | null>(picture.view ?? null)
  // owr-s4-32: a released picture keeps what it shows: only its side changes here (a mark like the main mark).
  const frozen = picture.frozen !== null
  const typed = captionToSend(caption)
  const taken = sideTakenFrom(view, picture, { view: side, colourwayId, revisionId })
  const held = !frozen && typed.problem ? t(typed.problem, { max: CAPTION_MAX }) : busy ? t('gallery.held.busy') : null
  const save = () => actions?.onSave?.(picture.id, detailsToSend(picture, { kind, caption: typed.caption, revisionId, colourwayId, view: side }))
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !held) save()
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={t('gallery.edit.title')}
      subtitle={picture.file.name}
      footer={
        <>
          <Button size="sm" variant="quiet" onClick={onClose}>
            {t('gallery.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={held} onClick={save}>
            {t('gallery.edit.save')}
          </Button>
        </>
      }
    >
      <div className="fw-gal-stack" onKeyDown={onKeyDown}>
        {frozen && <Banner tone="info" title={t('gallery.edit.frozen', { revision: picture.revision?.revision ?? 0 })} />}
        <KindChoice value={kind} onChange={setKind} disabled={frozen} />
        <SideChoice value={side} onChange={setSide} taken={taken} />
        <Field label={t('gallery.field.caption')} hint={t('gallery.field.captionHint', { max: CAPTION_MAX })} error={!frozen && typed.problem ? t(typed.problem, { max: CAPTION_MAX }) : undefined}>
          <Input size="sm" value={caption} disabled={frozen} maxLength={CAPTION_MAX + 1} onChange={(event) => setCaption(event.target.value)} />
        </Field>
        <WhereFields view={view} revisionId={revisionId} colourwayId={colourwayId} onRevision={setRevisionId} onColourway={setColourwayId} disabled={frozen} />
      </div>
    </Modal>
  )
}

function RemoveDialog({ view, picture, busy, actions, onClose }: { view: StylePicturesView; picture: PictureView; busy: boolean; actions?: GalleryActions; onClose: () => void }) {
  const t = useT(NS)
  const heir = picture.isMain ? ordered(view).find((entry) => entry.id !== picture.id) : null
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={t('gallery.remove.title')}
      footer={
        <>
          <Button size="sm" variant="quiet" onClick={onClose}>
            {t('gallery.cancel')}
          </Button>
          <Button size="sm" variant="danger" heldReason={busy ? t('gallery.held.busy') : null} onClick={() => actions?.onRemove?.(picture.id)}>
            {t('gallery.remove.confirm')}
          </Button>
        </>
      }
    >
      <div className="fw-gal-stack">
        <p>{t('gallery.remove.body', { name: picture.caption ?? picture.file.name })}</p>
        {picture.isMain && <p>{heir ? t('gallery.remove.heir', { name: heir.caption ?? heir.file.name }) : t('gallery.remove.noHeir')}</p>}
      </div>
    </Modal>
  )
}

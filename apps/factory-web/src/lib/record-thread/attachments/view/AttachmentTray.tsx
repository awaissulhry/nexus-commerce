'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Camera, ImageIcon, Layers, Lock, Plus, RotateCw, Ruler, Upload, X } from 'lucide-react'
import { Menu, ProgressBar, type MenuItemDef } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../i18n/ds-parts'
import { INTL_LOCALE } from '../../../i18n/locales'
import { useLocale, useT } from '../../../i18n/provider'
import { sizeWords } from '../../card/model'
import { useThumbnailRead } from '../../card/use-thumbnails'
import { kindKey, officeInReply, pickerGroups, type DraftFile, type RecordFile, type TrayMode } from '../model'
import { pickerPricedLocked } from '../model' // F-CP-144
import '../attachments.css'

/**
 * What goes with the message, standing in the box until Send: pictures by their look (as many as there are, one row that scrolls), other files by name and
 * size. Each with its progress, Retry on a failed upload, × to take it off; a refused file names why. Who sees them is the box's own reader; only an e-mail's
 * files say it themselves (they are shared before it goes). Draws its model.
 */
export function AttachmentTray({ files, partyName, mode = 'note', onRemove, onRetry }: { files: readonly DraftFile[]; partyName: string; mode?: TrayMode; onRemove: (key: string) => void; onRetry: (key: string) => void }) {
  const t = useT('record-thread-attach')
  const locale = useLocale()
  if (files.length === 0) return null
  // A picture shows itself; one that was refused, or a measurement sheet, needs its words. An e-mail's files say who may see them.
  const looks = mode === 'reply' ? [] : files.filter((file) => file.contentType.startsWith('image/') && file.phase !== 'refused' && !file.sheet)
  const rows = files.filter((file) => !looks.includes(file))
  return (
    <div className="fw-rt-trays">
      {looks.length > 0 ? (
        <ul className="fw-rt-looks" aria-label={t('tray.pictures', { count: looks.length })}>
          {looks.map((file) => (
            <PictureInBox key={file.key} file={file} onRemove={() => onRemove(file.key)} onRetry={() => onRetry(file.key)} />
          ))}
        </ul>
      ) : null}
      {rows.length > 0 ? (
        <ul className="fw-rt-tray" aria-label={t('tray.label')}>
          {rows.map((file) => (
            <li key={file.key} className={`fw-rt-upfile${file.phase === 'refused' ? ' is-refused' : ''}${mode === 'reply' && file.phase === 'done' && file.audience === 'OFFICE' ? ' is-office' : ''}`}>
              <span className="fw-rt-upfile-icon" aria-hidden="true">
                {file.contentType.startsWith('image/') ? <ImageIcon size={16} /> : <FileText size={16} />}
              </span>
              <span className="fw-rt-upfile-name" title={file.name}>
                {file.name}
              </span>
              <span className="fw-rt-upfile-meta">
                {file.phase === 'refused' ? (
                  <span className="fw-rt-upfile-problem">{t('tray.refused', { reason: t(file.problem?.key ?? 'refused.type', file.problem?.params) })}</span>
                ) : (
                  <>
                    <span>
                      {t(kindKey(file.contentType))} · {sizeWords(file.sizeBytes, INTL_LOCALE[locale])}
                    </span>
                    {file.phase === 'uploading' && (
                      <span className="fw-rt-upfile-progress">
                        <ProgressBar className="fw-rt-bar" ariaLabel={t('tray.uploadingOf', { name: file.name })} value={file.progress ?? null} indeterminate={file.progress === undefined} height={4} />
                        {file.progress !== undefined ? t('tray.uploadingShare', { share: file.progress }) : t('tray.uploading')}
                      </span>
                    )}
                    {file.phase === 'failed' && <span className="fw-rt-upfile-problem">{t('tray.failed', { reason: t(file.problem?.key ?? 'failed.failed') })}</span>}
                    {file.sheet && (
                      <span className="fw-rt-upfile-aud is-sheet">
                        <Ruler size={11} aria-hidden /> {t('sheet.mark')}
                      </span>
                    )}
                    {mode === 'reply' && (
                      <span className={`fw-rt-upfile-aud ${file.audience === 'OFFICE' ? 'is-office' : 'is-shared'}`}>
                        {file.audience === 'OFFICE' ? (
                          <>
                            <Lock size={11} aria-hidden /> {t('audience.office')}
                          </>
                        ) : (
                          t('audience.shared', { party: partyName })
                        )}
                      </span>
                    )}
                  </>
                )}
              </span>
              <span className="fw-rt-upfile-act">
                {file.phase === 'failed' && (
                  <Button size="sm" onClick={() => onRetry(file.key)}>
                    <RotateCw size={12} aria-hidden /> {t('tray.retry')}
                  </Button>
                )}
                <Button size="sm" variant="quiet" aria-label={t('tray.remove', { name: file.name })} onClick={() => onRemove(file.key)}>
                  <X size={13} aria-hidden />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** One picture in the box: its look (the device's own file, or the record's small preview), its upload, × to take it off. */
function PictureInBox({ file, onRemove, onRetry }: { file: DraftFile; onRemove: () => void; onRetry: () => void }) {
  const t = useT('record-thread-attach')
  const small = useThumbnailRead(file.preview ? null : (file.fileId ?? null))
  const [broken, setBroken] = useState(false)
  const src = broken ? null : (file.preview ?? small.url)
  // Its name takes the place only when there is nothing to show: while the small picture is read, the place keeps a picture's size and nothing jumps. A name
  // that stood there while the file went up stays until there is a picture.
  const stoodNamed = useRef(false)
  const named = !src && (stoodNamed.current || !small.reading)
  useEffect(() => {
    stoodNamed.current = named
  }, [named])
  const failed = file.phase === 'failed'
  return (
    <li className={`fw-rt-look${named ? ' is-named' : ''}${failed ? ' is-failed' : ''}`} title={failed ? t('tray.failed', { reason: t(file.problem?.key ?? 'failed.failed') }) : file.name}>
      {src ? <img src={src} alt={file.name} onError={() => setBroken(true)} /> : <span className="fw-rt-look-none"><ImageIcon size={22} aria-hidden /><span className={named ? undefined : 'nds-vh'}>{file.name}</span></span>}
      {file.phase === 'uploading' ? <ProgressBar className="fw-rt-look-bar" ariaLabel={t('tray.uploadingOf', { name: file.name })} value={file.progress ?? null} indeterminate={file.progress === undefined} height={4} /> : null}
      {failed ? (
        <Button size="sm" className="icon fw-rt-look-again" onClick={onRetry} aria-label={`${t('tray.retry')} · ${file.name}`} title={t('tray.retry')}>
          <RotateCw size={15} aria-hidden />
        </Button>
      ) : null}
      <button type="button" className="fw-rt-look-x" aria-label={t('tray.remove', { name: file.name })} title={t('tray.remove', { name: file.name })} onClick={onRemove}>
        <X size={13} aria-hidden />
      </button>
    </li>
  )
}

/**
 * The camera of the writing box — "Take a photo", 40 px: an image picker (the phone's camera with `capture="environment"`); only photos go
 * through it. Absent where the reader may not add files.
 */
export function CameraButton({ canUpload, onFiles, label }: { canUpload: boolean; onFiles: (files: File[]) => void; label: string }) {
  const input = useRef<HTMLInputElement>(null)
  if (!canUpload) return null
  return (
    <>
      <Button size="sm" variant="quiet" className="icon fw-rt-camera" aria-label={label} title={label} onClick={() => input.current?.click()}>
        <Camera size={18} aria-hidden />
      </Button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = photosOnly([...(event.currentTarget.files ?? [])])
          event.currentTarget.value = ''
          if (files.length > 0) onFiles(files)
        }}
      />
    </>
  )
}

/** owr-s1-5: the camera takes photos only (a picker may still hand another kind: it is left out). */
export const photosOnly = (files: readonly File[]): File[] => files.filter((file) => file.type.startsWith('image/'))

/**
 * The "+" of the box: a file · photos · (a measurement sheet) · from this record, then the box's own rows (`more`: a saved reply, somebody's
 * name, an amount, the customer's two ways). A row without its right says why; without any, the "+" itself is held with the reason.
 */
export function ClipMenu({ canUpload: uploads, stay = false, ownOnly = false, canPick, onFiles, onPick, onSheets, more = [] }: { canUpload: boolean; /** Own files cannot go to the reader the box has now. */ stay?: boolean; /** Only own new files go there: a body's measures never. */ ownOnly?: boolean; canPick: boolean; onFiles: (files: File[]) => void; onPick: () => void; onSheets?: (files: File[]) => void; more?: readonly MenuItemDef[] }) {
  const t = useT('record-thread-attach')
  const device = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  // B-TH-283: "Measurement sheet…" — the files chosen go up as measurement sheets (a PDF or a photo).
  const sheets = useRef<HTMLInputElement>(null)
  const canUpload = uploads && !stay
  const why = stay && uploads ? t('clip.stay') : t('clip.noUpload')
  if (!canUpload && !canPick && more.length === 0) {
    return (
      <Button size="sm" variant="quiet" className="icon fw-rt-clip" heldReason={t('clip.noRight')} aria-label={t('clip.label')}>
        <Plus size={18} aria-hidden />
      </Button>
    )
  }
  const take = (input: HTMLInputElement | null, as: (files: File[]) => void = onFiles) => {
    const files = [...(input?.files ?? [])]
    if (input) input.value = ''
    if (files.length > 0) as(files)
  }
  return (
    <span className="fw-rt-clip">
      <Menu
        className="fw-rt-clip-menu"
        label={<Plus size={18} aria-hidden />}
        triggerProps={{ 'aria-label': t('clip.label'), title: t('clip.label'), className: 'nds-btn quiet sm icon' }}
        items={[
          { id: 'device', label: t('clip.device'), icon: <Upload size={14} aria-hidden />, disabled: !canUpload, ...(canUpload ? {} : { description: why }), onSelect: () => device.current?.click() },
          { id: 'photo', label: t('clip.photo'), icon: <Camera size={14} aria-hidden />, disabled: !canUpload, ...(canUpload ? {} : { description: why }), onSelect: () => camera.current?.click() },
          ...(onSheets ? [{ id: 'sheet', label: t('clip.sheet'), icon: <Ruler size={14} aria-hidden />, disabled: !canUpload || ownOnly, ...(canUpload && !ownOnly ? {} : { description: canUpload ? t('clip.stay') : why }), onSelect: () => sheets.current?.click() }] : []),
          { id: 'record', label: t('clip.record'), icon: <Layers size={14} aria-hidden />, disabled: !canPick, ...(canPick ? {} : { description: t('clip.noRead') }), onSelect: onPick },
          ...(more.length > 0 ? [{ id: 'more-sep', separator: true }, ...more] : []),
        ]}
      />
      {onSheets && <input ref={sheets} type="file" multiple accept="application/pdf,image/*" hidden tabIndex={-1} aria-hidden="true" onChange={(event) => take(event.currentTarget, onSheets)} />}
      <input ref={device} type="file" multiple hidden tabIndex={-1} aria-hidden="true" onChange={(event) => take(event.currentTarget)} />
      <input ref={camera} type="file" accept="image/*" multiple hidden tabIndex={-1} aria-hidden="true" onChange={(event) => take(event.currentTarget)} />
    </span>
  )
}

/** The lines under the box (T6-F04, F06): an office-only file in a reply (Share with the customer, or Remove it) and the mail limit. */
export function AttachmentLines({ files, mode, partyName, canShare, overMailLimit, onShare, onRemove }: { files: readonly DraftFile[]; mode: TrayMode; partyName: string; canShare: boolean; overMailLimit: boolean; onShare: (key: string) => void; onRemove: (key: string) => void }) {
  const t = useT('record-thread-attach')
  const office = officeInReply(files, mode)
  if (office.length === 0 && !overMailLimit) return null
  return (
    <div className="fw-rt-attach-lines">
      {office.map((file) => (
        <p key={file.key} className="fw-rt-attach-warn" role="note">
          <Lock size={13} aria-hidden />
          <span>{t('office.line', { name: file.name })}</span>
          {canShare ? (
            <Button size="sm" onClick={() => onShare(file.key)}>
              {t('office.share', { party: partyName })}
            </Button>
          ) : (
            <span className="fw-rt-attach-muted">{t('office.noShare')}</span>
          )}
          <Button size="sm" variant="link" onClick={() => onRemove(file.key)}>
            {t('office.remove')}
          </Button>
        </p>
      ))}
      {overMailLimit && (mode === 'reply' || mode === 'mail') && (
        <p className="fw-rt-attach-warn" role="note">
          {t('mailLimit')}
        </p>
      )}
    </div>
  )
}

/**
 * "From this record" (T6-F03; picture 4 state "From this record"): the record's files as cards with their kind and audience —
 * in a reply the ones the customer may already see first, then the office's (picking one asks to share it) — a search past 12
 * files, then "Add N files".
 */
export function FromRecordPicker({ open, files, mode, partyName, record, onClose, onAdd }: { open: boolean; files: readonly RecordFile[]; mode: TrayMode; partyName: string; record: string; onClose: () => void; onAdd: (ids: string[]) => void }) {
  const t = useT('record-thread-attach')
  const locale = useLocale()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<readonly string[]>([])
  const groups = useMemo(() => pickerGroups(files, query), [files, query])
  const pricedWords = useT('record-files') // F-CP-144
  const pricedLocked = pickerPricedLocked(files) // F-CP-144
  const toggle = (id: string) => setChosen((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]))
  const close = () => {
    setChosen([])
    setQuery('')
    onClose()
  }
  const card = (file: RecordFile) => (
    <button key={file.id} type="button" className="fw-rt-pickcard" aria-pressed={chosen.includes(file.id)} onClick={() => toggle(file.id)}>
      <span className="fw-rt-pickcard-thumb" aria-hidden="true">
        {file.contentType.startsWith('image/') ? <ImageIcon size={20} /> : <FileText size={20} />}
      </span>
      <b title={file.name}>{file.name}</b>
      <small>
        {t(kindKey(file.contentType))} · {sizeWords(file.sizeBytes, INTL_LOCALE[locale])}
      </small>
      <small className={file.shared ? 'is-shared' : 'is-office'}>{file.shared ? t('audience.shared', { party: partyName }) : t('audience.office')}</small>
    </button>
  )
  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title={t('picker.title')}
      footer={
        <>
          <Button size="sm" onClick={close}>
            {t('picker.cancel')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            heldReason={chosen.length === 0 ? t('picker.pick') : null}
            onClick={() => {
              onAdd([...chosen])
              close()
            }}
          >
            {chosen.length === 0 ? t('picker.pick') : t('picker.add', { count: chosen.length })}
          </Button>
        </>
      }
    >
      <div className="fw-rt-picker">
        <p className="fw-rt-attach-muted">{mode !== 'note' ? t('picker.bodyReply', { party: partyName }) : t('picker.bodyNote', { record })}</p>
        {files.length > 12 && <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('picker.search')} aria-label={t('picker.search')} />}
        {/* F-CP-144: the priced documents this reader may not open — counted, never offered. */}
        {pricedLocked > 0 && <p className="fw-rt-attach-muted">{pricedWords('priced.lockedCount', { count: pricedLocked })}</p>}
        {groups.shared.length + groups.office.length === 0 ? (
          <p className="fw-rt-attach-muted">{t(files.length === 0 || files.every((file) => file.locked) /* F-CP-144 */ ? 'picker.none' : 'picker.noMatch')}</p>
        ) : (
          <>
            {groups.shared.length > 0 && (
              <>
                <p className="fw-rt-pickgrp">{t('picker.shared', { party: partyName, count: groups.shared.length })}</p>
                <div className="fw-rt-pick">{groups.shared.map(card)}</div>
              </>
            )}
            {groups.office.length > 0 && (
              <>
                <p className="fw-rt-pickgrp">{t('picker.office', { count: groups.office.length })}</p>
                <div className="fw-rt-pick">{groups.office.map(card)}</div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

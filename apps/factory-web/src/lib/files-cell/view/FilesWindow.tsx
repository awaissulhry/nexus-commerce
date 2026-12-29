'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactElement, type ReactNode } from 'react'
import { Download, Eye, Pencil, RefreshCcw, RotateCcw, Trash2 } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components'
import { PdfViewer } from '@nexus/ui/components/PdfViewer/index'
import { pdfViewerLabels } from '../../pdf/labels'
import { FileDropzone, FileRow, Lightbox, Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { FILES_ACCEPT, FILES_CELL_NS, FILES_PER_ORDER, fileActsOf, fileRefusalOf, fileSignOf, liveFiles, madeByWindow, removedFiles, renamedOf, type CellFile, type FileAct } from '../model'
import { signIconOf } from './FilesCell'

/** A file going up now, or one that did not go (its words). */
export interface FileUpload {
  readonly key: string
  readonly name: string
  readonly state: 'uploading' | 'failed'
  readonly failure?: string
}

/** What the host can do with the row's files; an absent act is never offered. */
export interface FilesDoor {
  readonly onFiles?: (files: File[]) => void
  /**
   * The host's own view and download (each open is logged there); absent: the file's `url`. View answers nothing when the host draws the file
   * itself, or its address in this browser (then the window draws it). A read that fails is said in the window.
   */
  readonly onView?: (file: CellFile) => void | Promise<string>
  readonly onDownload?: (file: CellFile) => void | Promise<void>
  readonly onRename?: (file: CellFile, name: string) => void
  readonly onReplace?: (file: CellFile, next: File) => void
  readonly onRemove?: (file: CellFile) => void
  readonly onPutBack?: (file: CellFile) => void
  /** One download of all of them (a zip); absent: each file's own download, one after the other. */
  readonly onDownloadAll?: () => void
}

/** A host that takes other files than an order's (a return's photos): what the picker offers, the words about it, and why a file is refused. */
export interface FilesRules {
  readonly accept: string
  readonly hint: string
  /** Said when there is none yet; absent: an order line's words. */
  readonly none?: string
  /** In words; `held`: how many files there are already. */
  readonly refusalOf: (file: File, held: number) => string | null
}

/**
 * Session 2 PR 2 (N7; design 1, 2 "Files") — a row's files window: drop, paste (⌘V) or choose files; each file with its size and
 * state, View (a picture big in the Lightbox, a PDF in the PDF viewer), Download, and Rename · Replace · Remove only where the
 * server's flag says yes (Put back under "Removed"); Download all. Honest words: what may go up, how big, how many per order —
 * checked before a file is sent (the server checks again).
 */
export function FilesWindow({ title, files, uploads, door, onMeasures, addHeld, filesInOrder, note, rules, lead, start = null, onClose }: { readonly title: string; readonly files: readonly CellFile[]; readonly uploads: readonly FileUpload[]; readonly door: FilesDoor; /** A made-to-measure line: the measurements have their own place beside the design's. */ readonly onMeasures?: (files: File[]) => void; readonly addHeld: string | null; readonly filesInOrder: number; /** The host's line above the drop (a measurement sheet is personal data). */ readonly note?: ReactNode; /** Absent: an order's files. */ readonly rules?: FilesRules; /** The host's own part above the list (the photos in their order). */ readonly lead?: ReactNode; /** The file that is shown big at once. */ readonly start?: string | null; readonly onClose: () => void }): ReactElement {
  const shell = useT('shell')
  const t = useT(FILES_CELL_NS)
  const live = liveFiles(files)
  const removed = removedFiles(files)
  const [refused, setRefused] = useState<readonly { readonly name: string; readonly words: string }[]>([])
  const [renaming, setRenaming] = useState<{ readonly id: string; readonly typed: string } | null>(null)
  const [big, setBig] = useState<CellFile | null>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const replacing = useRef<CellFile | null>(null)
  const pictures = useMemo(() => live.filter((file) => fileSignOf(file) === 'picture' && file.url && file.status === 'AVAILABLE'), [live])
  const doorActs = { view: !!door.onView, download: !!door.onDownload, rename: !!door.onRename, replace: !!door.onReplace, remove: !!door.onRemove, putBack: !!door.onPutBack }

  const refusalOf = (file: File, held: number): string | null => {
    if (rules) return rules.refusalOf(file, held)
    const refusal = fileRefusalOf(file, held)
    return refusal && t(refusal.key, refusal.params)
  }
  const take = (picked: readonly File[], add = door.onFiles) => {
    if (!add || addHeld) return
    const ok: File[] = []
    const bad: { name: string; words: string }[] = []
    let now = filesInOrder
    for (const file of picked) {
      const refusal = refusalOf(file, now)
      if (refusal !== null) bad.push({ name: file.name, words: refusal })
      else {
        ok.push(file)
        now += 1
      }
    }
    setRefused(bad)
    if (ok.length > 0) add(ok)
  }
  const pasteTo = (add: FilesDoor['onFiles']) => (event: ClipboardEvent<HTMLDivElement>) => {
    const pasted = [...event.clipboardData.files]
    if (pasted.length === 0) return
    event.preventDefault()
    take(pasted, add)
  }
  const [unread, setUnread] = useState<string | null>(null)
  /** The file could not be read: said here, the window stays. */
  const failed = (file: CellFile) => () => setUnread(t('file.openFailed', { name: file.name ?? '' }))
  /** The addresses this window made (a read through `onView`): only these are let go of; a host's own stay as they are. */
  const made = useRef(new Set<string>())
  const open = useRef(true)
  useEffect(() => {
    open.current = true // again after React's second mount (strict mode)
    return () => {
      open.current = false
      for (const url of made.current) URL.revokeObjectURL(url)
      made.current.clear()
    }
  }, [])
  const view = (file: CellFile) => {
    setUnread(null)
    if (!door.onView) return setBig(file)
    Promise.resolve(door.onView(file))
      .then((url) => {
        if (!url) return
        if (!open.current) return URL.revokeObjectURL(url) // the window closed while it was read
        made.current.add(url)
        setBig({ ...file, url })
      })
      .catch(failed(file))
  }
  // Opened at one file: it is big at once; one that cannot be drawn stays in the list with its download.
  const started = useRef(false)
  useEffect(() => {
    const first = start && !started.current ? live.find((file) => file.id === start) : undefined
    if (!first) return
    started.current = true
    if (fileActsOf(first, doorActs).includes('view')) view(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the window opens
  }, [start])
  const closeBig = () => {
    if (madeByWindow(made.current, big?.url)) {
      made.current.delete(big!.url!)
      URL.revokeObjectURL(big!.url!)
    }
    setBig(null)
  }
  const download = (file: CellFile) => {
    setUnread(null)
    if (door.onDownload) return void Promise.resolve(door.onDownload(file)).catch(failed(file))
    if (!file.url) return
    const link = document.createElement('a')
    link.href = file.url
    link.download = file.name ?? ''
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  }
  const downloadable = live.filter((file) => (file.url || door.onDownload) && file.status === 'AVAILABLE')
  const act = (file: CellFile, which: FileAct) => {
    if (which === 'view') view(file)
    else if (which === 'download') download(file)
    else if (which === 'rename') setRenaming({ id: file.id, typed: file.name ?? '' })
    else if (which === 'replace') {
      replacing.current = file
      replaceInput.current?.click()
    } else if (which === 'remove') door.onRemove?.(file)
    else if (which === 'putBack') door.onPutBack?.(file)
  }
  const ACT_ICON = { view: Eye, download: Download, rename: Pencil, replace: RefreshCcw, remove: Trash2, putBack: RotateCcw } as const
  const row = (file: CellFile) => {
    const acts = fileActsOf(file, doorActs)
    if (renaming?.id === file.id) {
      const next = renamedOf(file.name ?? '', renaming.typed)
      return (
        <li key={file.id} className="fw-fw-rename">
          <Input size="sm" autoFocus value={renaming.typed} maxLength={200} aria-label={t('file.renameField', { name: file.name ?? '' })} onChange={(event) => setRenaming({ id: file.id, typed: event.target.value })} onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setRenaming(null)
            }
            if (event.key === 'Enter' && next) {
              door.onRename?.(file, next)
              setRenaming(null)
            }
          }} />
          <Button size="sm" variant="primary" heldReason={next ? undefined : t('file.renameSame')} onClick={() => {
            if (!next) return
            door.onRename?.(file, next)
            setRenaming(null)
          }}>
            {t('file.renameSave')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
            {t('file.cancel')}
          </Button>
        </li>
      )
    }
    return (
      <li key={file.id} className={rules ? 'fw-fw-pictured' : undefined}>
        {rules ? <StoreThumbnail src={file.thumbUrl ?? null} alt="" icon={signIconOf(file)} /> : null}
        <FileRow
          name={file.name ?? ''}
          size={file.sizeBytes}
          status={file.status === 'AVAILABLE' ? (file.say ?? (file.personal ? t('window.measures') : undefined)) : t('file.scanning')}
          actions={acts.map((which) => {
            const Icon = ACT_ICON[which]
            return (
              <Button key={which} size="sm" variant="ghost" onClick={() => act(file, which)} aria-label={t(`file.${which}Named`, { name: file.name ?? '' })}>
                <Icon size={14} aria-hidden />
                {t(`file.${which}`)}
              </Button>
            )
          })}
        />
      </li>
    )
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="lg"
      footer={
        <>
          {downloadable.length > 1 ? (
            <Button variant="secondary" onClick={() => (door.onDownloadAll ? door.onDownloadAll() : downloadable.forEach(download))}>
              <Download size={14} aria-hidden />
              {t('window.downloadAll', { count: downloadable.length })}
            </Button>
          ) : null}
          <Button variant="primary" onClick={onClose}>
            {t('window.done')}
          </Button>
        </>
      }
    >
      <div className="fw-fw" {...(onMeasures ? {} : { onPaste: pasteTo(door.onFiles) })}>
        {note ? <p className="fw-fw-quiet">{note}</p> : null}
        {onMeasures && !addHeld ? (
          // A made-to-measure line has two places: what the piece looks like, and the body's measures. The person says which; a photo is never guessed.
          <div className="fw-fw-places">
            {door.onFiles ? (
              <div role="group" aria-label={t('window.design')} onPaste={pasteTo(door.onFiles)}>
                <strong>{t('window.design')}</strong>
                <span className="fw-fw-quiet">{t('window.designHint')}</span>
                <FileDropzone accept={FILES_ACCEPT} multiple onFiles={(picked: File[]) => take(picked)} hint="" />
              </div>
            ) : null}
            <div role="group" aria-label={t('window.measures')} onPaste={pasteTo(onMeasures)}>
              <strong>{t('window.measures')}</strong>
              <span className="fw-fw-quiet">{t('window.sheets')}</span>
              <FileDropzone accept={FILES_ACCEPT} multiple onFiles={(picked: File[]) => take(picked, onMeasures)} hint="" />
            </div>
            <p className="fw-fw-rules">{t('window.rules', { count: FILES_PER_ORDER })}</p>
          </div>
        ) : door.onFiles ? (
          addHeld ? (
            <p className="fw-fw-quiet">{addHeld}</p>
          ) : (
            <FileDropzone accept={rules?.accept ?? FILES_ACCEPT} multiple onFiles={(picked: File[]) => take(picked)} hint={rules?.hint ?? t('window.rules', { count: FILES_PER_ORDER })} />
          )
        ) : null}
        {door.onFiles && !addHeld && !onMeasures ? <p className="fw-fw-rules">{t('window.paste')}</p> : null}
        {refused.length > 0 ? (
          <ul className="fw-fw-list" aria-label={t('window.refused')}>
            {refused.map((entry, index) => (
              <li key={`${entry.name}:${index}`}>
                <FileRow name={entry.name} tone="danger" status={entry.words} />
              </li>
            ))}
          </ul>
        ) : null}
        {uploads.length > 0 ? (
          <ul className="fw-fw-list" aria-label={t('window.going')}>
            {uploads.map((upload) => (
              <li key={upload.key}>
                <FileRow name={upload.name} tone={upload.state === 'failed' ? 'danger' : 'neutral'} status={upload.state === 'failed' ? (upload.failure ?? t('file.failed')) : t('file.uploading')} />
              </li>
            ))}
          </ul>
        ) : null}
        {unread ? <Banner tone="danger" title={unread} /> : null}
        {live.length === 0 && uploads.length === 0 ? <p className="fw-fw-quiet">{rules?.none ?? t('window.none')}</p> : null}
        {lead}
        {live.length > 0 ? (
          <ul className="fw-fw-list" aria-label={t('window.list', { count: live.length })}>
            {live.map(row)}
          </ul>
        ) : null}
        {removed.length > 0 ? (
          <>
            <div className="fw-fw-head">
              <strong>{t('window.removed', { count: removed.length })}</strong>
              <span className="fw-fw-quiet">{t('window.removedHint')}</span>
            </div>
            <ul className="fw-fw-list">{removed.map(row)}</ul>
          </>
        ) : null}
        <input
          ref={replaceInput}
          className="fw-fw-file"
          type="file"
          accept={rules?.accept ?? FILES_ACCEPT}
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const next = event.target.files?.[0]
            const target = replacing.current
            event.target.value = ''
            replacing.current = null
            if (!next || !target) return
            const refusal = refusalOf(next, 0)
            if (refusal !== null) setRefused([{ name: next.name, words: refusal }])
            else door.onReplace?.(target, next)
          }}
        />
      </div>
      {big && fileSignOf(big) === 'picture' ? (
        <Lightbox open onClose={closeBig} items={(pictures.some((file) => file.id === big.id) ? pictures : [big]).map((file) => ({ url: file.url!, alt: file.name ?? '' }))} index={Math.max(0, pictures.findIndex((file) => file.id === big.id))} onIndex={(index) => setBig((now) => pictures[index] ?? now)} />
      ) : null}
      {big && fileSignOf(big) === 'pdf' && big.url ? (
        <Modal open onClose={closeBig} title={big.name ?? ''} size="xl">
          <PdfViewer labels={pdfViewerLabels(shell)} src={big.url} title={big.name ?? ''} fileName={big.name ?? undefined} />
        </Modal>
      ) : null}
    </Modal>
  )
}

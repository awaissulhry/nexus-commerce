'use client'

import { StoreImage } from '../../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ChevronLeft, ChevronRight, Download, FileText, Lock, MessageSquare, type LucideIcon } from 'lucide-react'
import { PdfViewer } from '@nexus/ui/components/PdfViewer/index'
import { Button, Spinner } from '@nexus/ui/primitives'
import { Lightbox, Modal } from '../../../i18n/ds-parts'
import { formatNumber } from '../../../i18n/format'
import { useLocale, useT } from '../../../i18n/provider'
import { pdfViewerLabels } from '../../../pdf/labels'
import { WithMessages } from '../../../../record-panels/i18n'
import { cardWordKey, heldWordKey, photoRun, viewerList, viewerShow, viewerTagOf, walk, type ViewerFile, type ViewerShow } from '../model'
import '../popups.css'

export const POPUPS_NS = 'record-thread-popups'

/**
 * owr-s2-41 (S1's yes, LF2/shared-asks.md 2026-12-01 09:44; prototype dl.js:80 `fileViewer` mfoot) — a host's act on the file shown,
 * drawn in the window's foot as the design draws its own: a plain button with its icon and words (the host's, already in the page's
 * language). The design's order: "Zoom and scan code…" / "Versions and details…" BEFORE "Show in the chat", "Open Money" AFTER it
 * (`afterChat`); Download, the ONE filled button, stays at the right.
 */
export interface FileViewerAction {
  readonly key: string
  readonly label: string
  readonly icon?: LucideIcon
  readonly onPress: () => void
  /** Drawn after "Show in the chat" (the design's "Open Money"); else before it. */
  readonly afterChat?: boolean
}

export interface FileViewerProps {
  /** Every file of the place it was opened from; the viewer walks those the reader may open. */
  files: readonly ViewerFile[]
  /** The file shown: its place in `viewerList(files).items`. */
  index: number
  onIndex: (index: number) => void
  onClose: () => void
  /** "Show in the chat" (the file came with a message of the thread; prototype dl.js:80 `chatFind`). */
  onGoToMessage?: (messageId: string) => void
  /** Where the focus goes on close (the picture that opened it); default what had it when it opened. */
  returnFocusTo?: HTMLElement | null
  // ---- F-OP-127 (order page N7: one viewer walk) ----
  /** `all`: ← / → walk EVERY file in display order — photos are drawn in this Modal too (the DS Lightbox walks photos only; it is not changed). */
  walk?: 'all'
  /** A body-data file not opened yet: "Open — this opening is recorded" asks it (its opening is recorded where it is opened). */
  onOpenLocked?: (fileId: string) => void
  /** Download asked at the click (the order's own route, mode download) instead of a link fetched before. */
  onDownload?: (fileId: string) => void
  /** F-OF-104 (F7-B1): "Try again" on a file whose open failed (asked once more, by the person). */
  onRetry?: (fileId: string) => void
  /**
   * owr-s2-41 (S1's yes): the host's acts on the file SHOWN (the viewer walks files: asked again for each one), drawn in the window's
   * foot (see FileViewerAction). Optional and additive: absent, or none for a file = the viewer as before.
   */
  actions?: (file: ViewerFile) => readonly FileViewerAction[]
}

/**
 * The thread's ONE file viewer (B-TH-211, T-POP-F01): centred, ← / → walk the files, photos through the DS Lightbox, PDF
 * pages through the DS PdfViewer, a card with a real Download link for a file it cannot draw (HEIC, an Office file, a voice
 * note), a held file with its lock and reason and no download, "Show in the chat" (owr-s1-21: the design's word). Files the reader may not open are counted,
 * never listed. A factory wrapper over the DS Lightbox until the Owner's word on the Lightbox change (DS gate 2): the
 * Lightbox walks the photos; a PDF or a card opens in the DS Modal with the same keys. Esc closes; focus returns. F-OP-127: `walk="all"`
 * draws photos in the Modal as well, so ← / → walk every file ("3 of 7"); a body-data file shows a lock card and loads only when asked;
 * Download may be asked at the click.
 */
export function FileViewer(props: FileViewerProps) {
  return (
    <WithMessages namespaces={[POPUPS_NS, 'shell']}>
      <Viewer {...props} />
    </WithMessages>
  )
}

function Viewer({ files, index, onIndex, onClose, onGoToMessage, returnFocusTo, walk: walkAll, onOpenLocked, onDownload, onRetry, actions }: FileViewerProps) {
  const t = useT(POPUPS_NS)
  const shellT = useT('shell')
  const locale = useLocale()
  const { items, cannotOpen } = viewerList(files)
  const current = items[Math.max(0, Math.min(items.length - 1, index))]
  const at = current ? items.indexOf(current) : 0
  const bodyRef = useRef<HTMLDivElement>(null)
  const latest = useRef({ at, count: items.length, onIndex })
  useEffect(() => {
    latest.current = { at, count: items.length, onIndex }
  })
  const show = current ? viewerShow(current) : 'card'
  const failed = !!current?.failed // F-OF-104
  const photoReady = show === 'photo' && typeof current?.src === 'string'
  // owr-s1-33 (the lead's look find, 2026-12-02: the portal's "Open big" on a JPG design file said "An inline preview is unavailable for
  // this image"): a picture whose bytes THIS browser fetched (a `blob:` address — the portal's Open big, the order's files) is drawn whole in
  // this window: the DS Lightbox's MediaPreview takes only http(s) and data-image addresses (packages/ui mediaUrl) and refused it.
  const ownBytes = photoReady && /^blob:/i.test(current?.src as string)
  // F-OP-127: in a walk of every file the photos stay in this Modal (the Lightbox walks photos only); body data waits for its Open.
  const inLightbox = photoReady && walkAll !== 'all' && !ownBytes && !current?.locked
  const locked = !!current?.locked

  // A photo that this browser cannot draw: its card says so, and Download opens it.
  const [notDrawn, setNotDrawn] = useState<string | null>(null)
  // ← / → walk every file while the focus is in this window (the Lightbox has its own keys for its photos).
  useEffect(() => {
    if (!current || inLightbox) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      const dialog = bodyRef.current?.closest('[role="dialog"]')
      const active = document.activeElement
      if (!dialog || !active || !dialog.contains(active) || active.closest('input, textarea, select, canvas, audio, video')) return
      const next = walk(latest.current.at, latest.current.count, event.key === 'ArrowLeft' ? -1 : 1)
      event.preventDefault()
      if (next !== null) latest.current.onIndex(next)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [current, inLightbox])

  if (!current) return null
  const counter = t('viewer.counter', { n: at + 1, count: items.length })
  const size = sizeWords(current.sizeBytes, locale)
  const kind = t(`kind.${current.kind}`)
  const goToMessage = current.messageId && onGoToMessage ? () => onGoToMessage(current.messageId!) : null
  // owr-s1-21: in the window's foot Download is the design's ONE filled button (dl.js:80 `kind:'primary'`); the Lightbox keeps its small one.
  const downloadOf = (primary: boolean) =>
    onDownload ? (
      // F-OP-127: asked at the click (mode download), never fetched before.
      <Button {...downloadLook(primary)} onClick={() => onDownload(current.id)}>
        <Download size={primary ? 16 : 14} aria-hidden /> {t('viewer.download')}
      </Button>
    ) : (
      <DownloadLink file={current} t={t} primary={primary} />
    )
  // owr-s1-21 (prototype dl.js:77 `.empty`): the icon and the words — the head says the file's name.
  const cardOf = (key: string) => (
    <div className="fw-rtp-card">
      <span className="fw-rtp-card-icon" aria-hidden>
        <FileText size={26} />
      </span>
      <p className="fw-rtp-muted">{t(notDrawn === current.id ? 'viewer.card.other' : key)}</p>
    </div>
  )
  const notOpen = cannotOpen > 0 ? <span className="fw-rtp-muted">{t('viewer.cannotOpen', { count: cannotOpen })}</span> : null
  // owr-s2-41 (S1's yes; dl.js:80): the host's acts on THIS file — before "Show in the chat", or after it (`afterChat`).
  const hostActs = actions ? actions(current) : []
  const actsOf = (after: boolean, small: boolean) =>
    hostActs
      .filter((act) => !!act.afterChat === after)
      .map((act) => {
        const Icon = act.icon
        // The same face as "Show in the chat" beside it: the window foot's plain button, the Lightbox caption's small quiet one.
        return small ? (
          <Button key={act.key} size="sm" variant="quiet" onClick={act.onPress}>
            {Icon ? <Icon size={14} aria-hidden /> : null} {act.label}
          </Button>
        ) : (
          <Button key={act.key} onClick={act.onPress}>
            {Icon ? <Icon size={16} aria-hidden /> : null} {act.label}
          </Button>
        )
      })

  if (inLightbox) {
    const { photos, at: photoAt } = photoRun(items, at)
    return (
      <Lightbox
        open
        onClose={onClose}
        // A photo that this browser cannot draw (a phone's own kind under another name): it is there, and Download opens it.
        items={photos.map((photo) => ({ url: typeof photo.src === 'string' ? photo.src : '', alt: photo.name, fallback: t('viewer.card.other') }))}
        index={photoAt}
        onIndex={(n) => {
          const photo = photos[n]
          if (photo) onIndex(items.indexOf(photo))
        }}
        title={current.name}
        meta={`${counter} · ${kind}${current.versionNo && current.versionNo > 1 ? ` · v${current.versionNo}` : ''} · ${size}`}
        returnFocusTo={returnFocusTo ?? undefined}
        caption={
          <span className="fw-rtp-actions">
            {downloadOf(false)}
            {actsOf(false, true)}
            {goToMessage && (
              <Button size="sm" variant="quiet" onClick={goToMessage}>
                <MessageSquare size={14} aria-hidden /> {t('viewer.goToMessage')}
              </Button>
            )}
            {actsOf(true, true)}
            {notOpen}
          </span>
        }
      />
    )
  }

  // owr-s1-21 (S2's ask 2026-12-01 08:55, look M-61 r7; prototype dl.js:73-81 `fileViewer`, css v2.css:945-946, q-order.css:15-22): the
  // design's ONE large viewer — a window 760 wide whose HEAD is the file's picture (58 × 42: a photo, else its kind tag), its name and
  // "File 2 of 7 · …", then ‹ › (always there, held at either end) and ×; its BODY the file on the sunken ground (a PDF in a frame
  // 68 % of the screen high, as the design's `iframe.pdfframe`); its FOOT "Show in the chat" left and the ONE filled button, Download,
  // right. The DS PdfViewer's own name and Download are left out by popups.css (the head says the name, the foot downloads).
  const before = at > 0 ? items[at - 1] : null
  const after = at < items.length - 1 ? items[at + 1] : null
  const step = (file: ViewerFile | null, label: string, held: string, keys: string, to: number, Icon: LucideIcon) => (
    <Button size="sm" variant="quiet" className="fw-rtp-step" aria-label={file ? `${label}: ${file.name}` : label} aria-keyshortcuts={keys} heldReason={file ? null : held} onClick={() => onIndex(to)}>
      <Icon size={16} aria-hidden />
    </Button>
  )
  // A foot only with something in it (a held or locked file with nothing to show in the chat has none: no empty grey band).
  const downloadShown = show !== 'held' && !locked
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      width={760} /* owr-s1-14 (owr-b-18; prototype dl.js:78 `.modal.wide.sendmodal`): the design's 760 px */
      className="fw-rtp-viewer-win"
      title={
        <>
          <ViewerThumb file={current} show={show} />
          {current.name}
        </>
      }
      subtitle={`${counter} · ${kind}${current.versionNo && current.versionNo > 1 ? ` · v${current.versionNo}` : ''} · ${size}`}
      headerActions={
        <>
          {step(before, t('viewer.previous'), t('viewer.first'), 'ArrowLeft', at - 1, ChevronLeft)}
          {step(after, t('viewer.next'), t('viewer.last'), 'ArrowRight', at + 1, ChevronRight)}
        </>
      }
      returnFocusTo={returnFocusTo ?? undefined}
      footer={
        notOpen || goToMessage || downloadShown || hostActs.length > 0 ? (
          <>
            {notOpen}
            {actsOf(false, false)}
            {goToMessage && (
              <Button onClick={goToMessage}>
                <MessageSquare size={16} aria-hidden /> {t('viewer.goToMessage')}
              </Button>
            )}
            {actsOf(true, false)}
            <span className="grow fw-rtp-grow" />
            {downloadShown && downloadOf(true)}
          </>
        ) : undefined
      }
    >
      <div ref={bodyRef} className="fw-rtp-viewer">
        {failed && !locked ? (
          // F-OF-104 (F7-B1): a failed open says so, with Try again — never a spinner forever, never a loop of asks.
          <div className="fw-rtp-card" role="alert">
            <span className="fw-rtp-card-icon is-held" aria-hidden>
              <AlertTriangle size={26} />
            </span>
            <p className="fw-rtp-card-title">{t('viewer.failed')}</p>
            {onRetry && (
              <Button size="sm" onClick={() => onRetry(current.id)}>
                {t('viewer.retry')}
              </Button>
            )}
          </div>
        ) : locked ? (
          // F-OP-127: body data never loads by itself — the person asks it, and that opening is recorded.
          <div className="fw-rtp-card">
            <span className="fw-rtp-card-icon is-held" aria-hidden>
              <Lock size={26} />
            </span>
            <p className="fw-rtp-card-title">{current.name}</p>
            <p className="fw-rtp-muted">{t('viewer.locked')}</p>
            <Button size="sm" variant="primary" onClick={() => onOpenLocked?.(current.id)}>
              {t('viewer.openRecorded')}
            </Button>
          </div>
        ) : show === 'held' ? (
          <div className="fw-rtp-card" role="status">
            <span className="fw-rtp-card-icon is-held" aria-hidden>
              <Lock size={26} />
            </span>
            <p className="fw-rtp-card-title">{t('viewer.held.title')}</p>
            <p className="fw-rtp-muted">{t(heldWordKey(current.quarantineReason))}</p>
          </div>
        ) : show === 'card' || notDrawn === current.id ? (
          cardOf(cardWordKey(current))
        ) : (walkAll === 'all' || ownBytes) && show === 'photo' && typeof current.src === 'string' ? (
          // F-OP-127: a photo of the walk, drawn whole in this window; owr-s1-33: and a picture whose bytes this browser fetched.
          <StoreImage key={current.id} className="fw-rtp-photo" src={current.src} alt={current.name} onError={() => setNotDrawn(current.id)} />
        ) : current.src === null || show !== 'pdf' ? (
          <p className="fw-rtp-loading" role="status">
            <Spinner size={14} /> {t('viewer.opening')}
          </p>
        ) : (
          <PdfViewer src={current.src} title={current.name} fileName={current.name} labels={pdfViewerLabels(shellT)} {...(onDownload ? { onDownload: () => onDownload(current.id) } : {})} />
        )}
      </div>
    </Modal>
  )
}

/** Download's look: the window's foot the design's filled button, the Lightbox's caption a small plain one. */
function downloadLook(primary: boolean): { readonly size: 'md' | 'sm'; readonly variant: 'primary' | 'secondary' } {
  return primary ? { size: 'md', variant: 'primary' } : { size: 'sm', variant: 'secondary' }
}

/** A real link to the file (no blob, no script): ⌘-click and "Save link as" work. Held while the address is fetched. */
function DownloadLink({ file, t, primary }: { file: ViewerFile; t: (key: string, params?: Record<string, string | number>) => string; primary: boolean }) {
  const icon = <Download size={primary ? 16 : 14} aria-hidden />
  if (!file.downloadHref) {
    return (
      <Button {...downloadLook(primary)} heldReason={t('viewer.preparing')}>
        {icon} {t('viewer.download')}
      </Button>
    )
  }
  return (
    <Button {...downloadLook(primary)} asChild>
      <a href={file.downloadHref} download={file.name} rel="noopener noreferrer">
        {icon} {t('viewer.download')}
      </a>
    </Button>
  )
}

/**
 * owr-s1-21 (prototype dl.js:78 `<span class="fthumb">${e.pic}</span>` — the file row's own picture; q-order.css:15-17 + :22 `.fthumb`
 * 58 × 42, v2.css:689 `.fic`, ui.js:244 `fileTagOf`): the head's picture of the file, left of its name — a photo itself (40 px), every
 * other file its kind tag (30 × 36, the extension in white letters: PDF red, a sheet green, a picture blue, else grey). Decoration
 * (aria-hidden): the name beside it says what it is.
 */
function ViewerThumb({ file, show }: { file: ViewerFile; show: ViewerShow }) {
  const photo = show === 'photo' && !file.locked && typeof file.src === 'string' ? file.src : null
  if (photo) {
    return (
      <span className="fw-rtp-vthumb" aria-hidden="true">
        <StoreImage src={photo} alt="" />
      </span>
    )
  }
  const tag = viewerTagOf(file)
  return (
    <span className="fw-rtp-vthumb" aria-hidden="true">
      <span className={`fw-rtp-vtag is-${tag.tone}`}>{tag.letters}</span>
    </span>
  )
}

/** "2.4 MB", "640 KB", in the page's language. */
export function sizeWords(bytes: number, locale: 'it' | 'en'): string {
  if (bytes >= 1_048_576) return `${formatNumber(Math.round((bytes / 1_048_576) * 10) / 10, locale)} MB`
  return `${formatNumber(Math.max(1, Math.round(bytes / 1024)), locale)} KB`
}

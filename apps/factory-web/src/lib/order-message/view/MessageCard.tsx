'use client'

import { StoreImage } from '../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useEffect, useState, type ReactNode } from 'react'
import { FileSpreadsheet, FileText, Image as ImageIcon, Mail, MailOpen, Paperclip, Reply } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { useLocale } from '../../i18n/provider'
import { initialsOf } from '../../initials/initials'
import { FileViewer, sizeWords } from '../../record-thread/popups/view/FileViewer'
import { tileKindOf, tileWordOf } from '../../record-thread/files-view/tiles'
import type { CardPreview, OrderFile } from '../../record-thread/files-view/model'
import { whenWords } from '../../i18n/when'
import { MESSAGE_TILES, fromLineOf, paragraphsOf, titleKeyOf, toNameOf, type MessageCardActions, type MessageCardModel } from '../model'
import { useMessageWords } from '../words'
import { sized } from '../../size'
import '../../record-thread/files-view/view/files-tiles.css'
import '../order-message.css'

/** What the host's own card (the office's Overview card, the portal's section) draws round the message. */
export interface MessageFrameParts {
  readonly title: string
  readonly icon: ReactNode
  /** "NEW" beside the title, or null. */
  readonly tag: ReactNode
  /** The card's ONE ⓘ: what it means. */
  readonly info: string
  readonly children: ReactNode
}

/**
 * N32 (owner round 2026-12-17, Session 3; the Owner: "i want to see the full message… the files big… reply"; pictures 01, 03–06) — the
 * message card, ONE part for both doors: who wrote it, to whom and when; its subject, the whole text, the lines in the customer's own
 * words; its files as tiles that open the ONE big viewer; Reply (the order's chat) and "Mark as not read". Each door draws it in its own
 * card (`frame`), so its head is its neighbours' head. It draws its model only; null: no card.
 */
export function MessageCard({ model, actions, frame }: { readonly model: MessageCardModel | null; readonly actions: MessageCardActions; readonly frame: (parts: MessageFrameParts) => ReactNode }): ReactNode {
  const t = useMessageWords()
  const locale = useLocale()
  if (!model) return null
  const { message, door } = model
  const from = fromLineOf(model, { you: t('you'), factory: t('factory') })
  const to = toNameOf(model)
  const paragraphs = paragraphsOf(message.text)
  const unread = model.unread ?? false
  const body = (
    <div className="fw-omc">
      {from && message.sentBy ? (
        <div className="fw-omc-who">
          <span className={`fw-omc-face${message.sentBy.side === 'CUSTOMER' ? ' is-customer' : ''}`} aria-hidden="true">
            {initialsOf(message.sentBy.name)}
          </span>
          <span className="fw-omc-names">
            <strong>{from}</strong>
            {to ? <span className="fw-omc-to">{to.name ? t('to', { name: to.name }) : t(`toThe.${to.side}`)}</span> : null}
          </span>
          {message.sentAt ? (
            <time className="fw-omc-when" dateTime={message.sentAt}>
              {whenWords(message.sentAt, locale)}
            </time>
          ) : null}
        </div>
      ) : null}
      <div className="fw-omc-letter">
        {message.subject ? <p className="fw-omc-subject">{message.subject}</p> : null}
        {paragraphs.map((part, index) => (
          <p key={index} className="fw-omc-text">
            {part}
          </p>
        ))}
        {paragraphs.length === 0 && message.lines.length === 0 ? <p className="fw-omc-quiet">{t('noText')}</p> : null}
        {message.lines.length > 0 ? (
          <ul className="fw-omc-lines" aria-label={t('lines')}>
            {message.lines.map((line) => (
              <li key={line.seq}>
                <span className="fw-omc-quiet">{t('line', { seq: line.seq })}</span> {line.words}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {model.files.length > 0 ? <MessageTiles model={model} actions={actions} /> : null}
      {model.problem ? <Banner tone="danger">{t('fileFailed')}</Banner> : null}
      {actions.onReply || actions.onMark ? (
        <div className="fw-omc-foot">
          {actions.onReply ? (
            <Button variant="secondary" className="fw-omc-reply" onClick={actions.onReply}>
              <Reply size={16} aria-hidden /> {t(`reply.${door}`)}
            </Button>
          ) : null}
          {actions.onMark ? (
            <Button variant="quiet" onClick={() => actions.onMark?.(!unread)}>
              {unread ? <MailOpen size={16} aria-hidden /> : <Mail size={16} aria-hidden />} {t(unread ? 'mark.read' : 'mark.unread')}
            </Button>
          ) : null}
          {actions.onReply ? <span className="fw-omc-quiet fw-omc-hint">{t(`replyHint.${door}`)}</span> : null}
        </div>
      ) : null}
      {model.viewer ? (
        <FileViewer
          files={model.viewer.files}
          index={model.viewer.index}
          walk="all"
          returnFocusTo={model.viewer.returnTo}
          onIndex={(index) => actions.onViewerIndex?.(index)}
          onClose={() => actions.onViewerClose?.()}
          onRetry={(fileId) => actions.onViewerRetry?.(fileId)}
          onDownload={(fileId) => actions.onDownload?.(fileId)}
        />
      ) : null}
    </div>
  )
  const tag = unread ? <Pill tone="info">{t('notRead')}</Pill> : model.isNew ? <Pill tone="info">{t('new')}</Pill> : null
  return frame({ title: t(titleKeyOf(model)), icon: <Mail size={16} aria-hidden />, tag, info: t(`info.${door}`), children: body })
}

/** The message's files: tiles (PR 1's look), 2 across on a phone; each opens the ONE big viewer; "Show all N files" past eight. */
function MessageTiles({ model, actions }: { readonly model: MessageCardModel; readonly actions: MessageCardActions }) {
  const t = useMessageWords()
  const locale = useLocale()
  const [all, setAll] = useState(false)
  const shown = all ? model.files : model.files.slice(0, MESSAGE_TILES)
  const asked = shown.map((file) => file.id).join(' ')
  const onVisible = actions.onVisible
  useEffect(() => {
    if (asked !== '') onVisible?.(asked.split(' '))
  }, [asked, onVisible])
  return (
    <div className="fw-omc-files">
      <p className="fw-omc-count">
        <Paperclip size={14} aria-hidden /> {t('files', { count: model.files.length })}
      </p>
      <div className="fw-ft">
        <ul className="fw-ft-tiles is-all fw-omc-tiles" aria-label={t('filesOf')}>
          {shown.map((file) => (
            <Tile key={file.id} file={file} preview={model.previews[file.id]} size={sizeWords(file.sizeBytes, locale)} open={t('open', { name: file.name })} large={t('largePdf')} actions={actions} />
          ))}
        </ul>
      </div>
      {shown.length < model.files.length ? (
        <Button size="sm" variant="quiet" onClick={() => setAll(true)}>
          {t('showAll', { count: model.files.length })}
        </Button>
      ) : null}
    </div>
  )
}

const iconOf = (file: OrderFile): ReactNode => {
  const word = tileWordOf(file)
  return file.contentType.startsWith('image/') ? <ImageIcon size={22} aria-hidden /> : word === 'Excel' ? <FileSpreadsheet size={22} aria-hidden /> : <FileText size={22} aria-hidden />
}

function Tile({ file, preview, size, open, large, actions }: { readonly file: OrderFile; readonly preview?: CardPreview | undefined; readonly size: string; readonly open: string; readonly large: string; readonly actions: MessageCardActions }) {
  const kind = tileKindOf(file)
  const word = tileWordOf(file)
  const drawn = preview?.kind === 'picture' || preview?.kind === 'page' ? preview : null
  return (
    <li className="fw-ft-tile">
      <div className="fw-ft-top">
        <button type="button" className={`fw-ft-pv${drawn ? (drawn.kind === 'page' ? ' is-page' : ' is-picture') : ''}`} aria-label={open} onClick={(event) => actions.onOpen?.(file.id, event.currentTarget)}>
          {drawn ? (
            <StoreImage src={drawn.src} alt="" loading="lazy" decoding="async" onError={drawn.kind === 'picture' ? () => actions.onPreviewFailed?.(file.id) : undefined} />
          ) : (
            <span className="fw-ft-ph">
              <span className="fw-ft-ic">{iconOf(file)}</span>
              {preview?.kind === 'largePdf' ? <span>{large}</span> : word !== kind ? <span>{word}</span> : null}
            </span>
          )}
        </button>
        {kind ? (
          <span className="fw-ft-kind" aria-hidden>
            {kind}
          </span>
        ) : null}
      </div>
      <div className="fw-ft-fd">
        <div className="fw-ft-fx">
          <span className="fw-ft-name" title={file.name}>
            {file.name}
          </span>
          <span className="fw-ft-meta">{[word, sized(size)].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
    </li>
  )
}

'use client'

import { StoreImage } from '../../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useRef, type KeyboardEvent } from 'react'
import { Image as ImageIcon, Lock, Mic } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../i18n/provider'
import type { ChatInfoAnswer } from '../../index'
import { dayOf, dayWord, timeOf } from '../../../record-thread/parts/time'
import { CHAT_PROFILE_NS, doorKey, faceName, fileTagOf, lockedKey, mediaCount, mediaFileOf, mediaTabKey, MEDIA_KINDS, type ChatDoor, type MediaItem, type MediaKind } from '../model'
import { voiceLengthOf } from '../../search/model' // owr-s1-c4
import '../profile.css'

/**
 * owr-s1-6 step 6.2 — the chat info's PHOTOS, FILES AND VOICE (chat.js:163-164, v2.css:709-710): flat tabs Photos · Files · Voice with
 * the info's counts; Photos = a grid (min 88, square, radius 10; the small previews of `POST …/chat/thumbnails`, a locked or unreadable one
 * a neutral tile) — a press opens the chat at that message; Files / Voice = rows like the search's hit rows (tag or mic · who · when ·
 * the file's name / "Voice message"), newest first, paged; "Nothing here yet." A locked file (priced, a measurement sheet) is named by
 * its lock words, never by its name. Tabs: ← → move between them.
 */

export interface MediaTabsModel {
  readonly door: ChatDoor
  readonly tab: MediaKind
  readonly counts: ChatInfoAnswer['counts']
  readonly state: 'loading' | 'error' | 'ready'
  readonly items: readonly MediaItem[]
  readonly more: boolean
  readonly loadingMore: boolean
  /** fileId → its small preview (null: locked, not a picture, not yours); absent: not read yet. */
  readonly thumbs: Readonly<Record<string, string | null>>
  /** The business day today (`YYYY-MM-DD`): "09:12" today, "Yesterday", else the date. */
  readonly today: string
}

export interface MediaTabsActions {
  readonly onTab?: (kind: MediaKind) => void
  readonly onOpen?: (messageId: string) => void
  readonly onMore?: () => void
  readonly onMediaRetry?: () => void
}

const tagTone = (tag: string): string => (tag === 'PDF' ? ' is-pdf' : ['XLS', 'XLSX', 'CSV', 'ODS'].includes(tag) ? ' is-sheet' : ['DOC', 'DOCX', 'ODT', 'TXT'].includes(tag) ? ' is-doc' : '')

export function MediaTabs({ model, actions = {} }: { readonly model: MediaTabsModel; readonly actions?: MediaTabsActions }) {
  const t = useT(CHAT_PROFILE_NS)
  const locale = useLocale()
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const factory = t('faces.factory')
  const when = (at: string): string => {
    const word = dayWord(dayOf(at), model.today, locale)
    return word.kind === 'today' ? timeOf(at, locale) : word.kind === 'yesterday' ? t('info.yesterday') : word.text
  }
  const who = (item: MediaItem): string => (item.author.you ? t(doorKey(model.door, 'info', 'me')) : faceName(item.author, factory))
  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const step = event.key === 'ArrowRight' ? 1 : -1
    const next = (index + step + MEDIA_KINDS.length) % MEDIA_KINDS.length
    tabs.current[next]?.focus()
    actions.onTab?.(MEDIA_KINDS[next]!)
  }

  return (
    <section className="fw-cpp-sec" aria-labelledby="fw-cpp-media-h">
      <div className="fw-cpp-sec-h">
        <span id="fw-cpp-media-h">
          <ImageIcon size={15} aria-hidden />
          {t('info.media')}
        </span>
      </div>
      <div className="fw-cpp-tabs" role="tablist" aria-labelledby="fw-cpp-media-h">
        {MEDIA_KINDS.map((kind, index) => (
          <button
            key={kind}
            ref={(element) => {
              tabs.current[index] = element
            }}
            type="button"
            role="tab"
            className="fw-cpp-tab"
            id={`fw-cpp-tab-${kind}`}
            aria-selected={model.tab === kind}
            aria-controls="fw-cpp-media-panel"
            tabIndex={model.tab === kind ? 0 : -1}
            onKeyDown={(event) => onKey(event, index)}
            onClick={() => actions.onTab?.(kind)}
          >
            {t(mediaTabKey(kind))}
            <span className="fw-cpp-n">{mediaCount(model.counts, kind)}</span>
          </button>
        ))}
      </div>
      <div id="fw-cpp-media-panel" role="tabpanel" aria-labelledby={`fw-cpp-tab-${model.tab}`}>
        {model.state === 'loading' ? (
          <p className="fw-cpp-quiet" role="status">
            {t('info.readingMedia')}
          </p>
        ) : model.state === 'error' ? (
          <p className="fw-cpp-quiet" role="alert">
            {t('info.mediaFailed')}{' '}
            <button type="button" className="fw-cpp-link" onClick={() => actions.onMediaRetry?.()}>
              {t(doorKey(model.door, 'info', 'retry'))}
            </button>
          </p>
        ) : model.items.length === 0 ? (
          <p className="fw-cpp-quiet">{t('info.none')}</p>
        ) : model.tab === 'PHOTO' ? (
          <div className="fw-cpp-grid">
            {model.items.map((item) => {
              const file = mediaFileOf(item.file)
              const url = model.thumbs[file.id]
              return (
                <button
                  key={`${item.messageId}:${file.id}`}
                  type="button"
                  className={`fw-cpp-ph${url ? '' : ' is-none'}`}
                  onClick={() => actions.onOpen?.(item.messageId)}
                  aria-label={t('info.photoOf', { name: who(item), time: when(item.at) })}
                >
                  {url ? <StoreImage src={url} alt="" loading="lazy" /> : file.locked ? <Lock size={18} aria-hidden /> : <ImageIcon size={18} aria-hidden />}
                </button>
              )
            })}
          </div>
        ) : (
          <div>
            {model.items.map((item) => {
              const file = mediaFileOf(item.file)
              const locked = lockedKey(file)
              const tag = fileTagOf(file)
              return (
                <button key={`${item.messageId}:${file.id}`} type="button" className="fw-cpp-hit" onClick={() => actions.onOpen?.(item.messageId)}>
                  {model.tab === 'VOICE' ? (
                    <span className="fw-cpp-hit-pic is-voice" aria-hidden="true">
                      <Mic size={18} aria-hidden />
                    </span>
                  ) : (
                    <span className={`fw-cpp-tag${tagTone(tag)}`} aria-hidden="true">
                      {locked ? <Lock size={14} aria-hidden /> : tag}
                    </span>
                  )}
                  <span className="fw-cpp-hit-text">
                    <span className="fw-cpp-hit-r1">
                      <b>{who(item)}</b>
                      <span className="fw-cpp-hit-time">{when(item.at)}</span>
                    </span>
                    <span className="fw-cpp-hit-r2">
                      {model.tab === 'VOICE' ? (
                        <>
                          <Mic size={13} aria-hidden />
                          {t('info.voiceMessage')}
                          {voiceLengthOf(item.file) ? ` · ${voiceLengthOf(item.file)}` : null /* owr-s1-c4 (row 8): "Voice message · 0:11" */}
                        </>
                      ) : locked ? (
                        t(doorKey(model.door, 'info', locked))
                      ) : (
                        file.originalName
                      )}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
        {model.state === 'ready' && model.more ? (
          <div className="fw-cpp-more">
            <Button size="sm" heldReason={model.loadingMore ? t('info.busy') : null} onClick={() => actions.onMore?.()}>
              {t(doorKey(model.door, 'info', 'more'))}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  )
}

'use client'

import { StoreImage } from '../../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { Camera, Image as ImageIcon, Lock, Mic } from 'lucide-react'
import { useLocale, useT } from '../../../i18n/provider'
import { dayOf, dayWord, timeOf } from '../../../record-thread/parts/time'
import { CHAT_PANEL_NS, type ChatDoor } from '../../door'
import { titleOf, type ChatTitle, type ConversationRow } from '../../model'
import { FaceTile } from '../../profile/view/FaceTile'
import { ChatPicture } from '../../view/ChatPicture'
import { CHAT_SEARCH_NS, doorKey, firstOf, hitFileOf, markOf, tagOf, thumbOf, voiceLengthOf, whoOf, type SearchHit } from '../model'
import '../search.css'

/**
 * owr-s1-7 step 7.1 — ONE hit row (prototype chat.js:87-91 `hitRow`): the thumb 40 (a photo's small preview · a file's tag · the voice
 * mark on success-soft · else the chat's picture in the list, the author's face in one chat) · the title (the chat's in the list; the
 * author in one chat) · the time (hh:mm today, else the day word) · the second line ("<First>: " in the list) with the words marked
 * (22 characters before them, "…" when cut); a voice note says "Voice message"; a locked file has no name ("A locked file"). A button.
 */

/** A chat's kind from its key (the hit carries no kind): General, a group, else an order. */
const kindOfKey = (recordType: string): ConversationRow['kind'] => (recordType === 'Party' ? 'GENERAL' : recordType === 'ChatGroup' ? 'GROUP' : 'ORDER')

/** A chat's title in the panel's words, from a hit's facts. */
export function hitTitle(hit: { readonly key: { readonly recordType: string }; readonly title: ChatTitle }, door: ChatDoor, t: (key: string, params?: Readonly<Record<string, string | number>>) => string): string {
  return titleOf({ kind: kindOfKey(hit.key.recordType), title: hit.title, party: null }, door, t)
}

const tagTone = (tag: string): string => (tag === 'PDF' ? ' is-pdf' : ['XLS', 'XLSX', 'CSV', 'ODS'].includes(tag) ? ' is-sheet' : ['JPG', 'JPEG', 'PNG', 'WEBP', 'HEIC'].includes(tag) ? ' is-image' : '')

export function Marked({ text, q }: { readonly text: string; readonly q: string }) {
  const marked = markOf(text, q)
  if (!marked.match) return <>{text}</>
  return (
    <>
      {marked.cut ? '…' : null}
      {marked.before}
      <mark>{marked.match}</mark>
      {marked.after}
    </>
  )
}

export interface HitRowModel {
  readonly door: ChatDoor
  readonly inChat: boolean
  readonly hit: SearchHit
  /** The words typed (the mark). */
  readonly q: string
  /** A photo's small preview (null: locked or none; absent: not read yet). */
  readonly thumb?: string | null
  /** The business day today (`YYYY-MM-DD`). */
  readonly today: string
}

export function HitRow({ model, onOpen }: { readonly model: HitRowModel; readonly onOpen?: (hit: SearchHit) => void }) {
  const t = useT(CHAT_SEARCH_NS)
  const panelT = useT(CHAT_PANEL_NS)
  const locale = useLocale()
  const { hit, door, inChat, q } = model
  const message = hit.message
  const who = whoOf(message.author, { you: t(doorKey(door, 'you')), factory: t('search.factory') })
  const file = hitFileOf(hit)
  const thumb = thumbOf(hit, inChat)
  const word = dayWord(dayOf(message.at), model.today, locale)
  const when = word.kind === 'today' ? timeOf(message.at, locale) : word.kind === 'yesterday' ? t('search.yesterday') : word.text
  const chatTitle = hitTitle(hit, door, panelT)
  const tag = tagOf(file?.name ?? null)

  return (
    <button type="button" className="fw-cps-hit" onClick={() => onOpen?.(hit)}>
      {thumb === 'photo' ? (
        <span className="fw-cps-thumb is-photo" aria-hidden="true">
          {model.thumb ? <StoreImage src={model.thumb} alt="" loading="lazy" /> : file?.locked ? <Lock size={16} aria-hidden /> : <ImageIcon size={16} aria-hidden />}
        </span>
      ) : thumb === 'file' ? (
        <span className="fw-cps-thumb is-file" aria-hidden="true">
          <span className={`fw-cps-tag${tagTone(tag)}`}>{file?.locked ? <Lock size={14} aria-hidden /> : tag}</span>
        </span>
      ) : thumb === 'voice' ? (
        <span className="fw-cps-thumb is-voice" aria-hidden="true">
          <Mic size={18} aria-hidden />
        </span>
      ) : thumb === 'author' ? (
        <FaceTile face={message.author} px={40} />
      ) : (
        <ChatPicture picture={hit.picture} door={door} title={chatTitle} />
      )}
      <span className="fw-cps-text">
        <span className="fw-cps-r1">
          <b>{inChat ? who : chatTitle}</b>
          <span className="fw-cps-time">{when}</span>
        </span>
        <span className="fw-cps-r2">
          <span>
            {inChat ? null : <span className="fw-cps-who">{message.author.you || message.author.hidden || !message.author.name ? who : firstOf(who)}: </span>}
            {message.kind === 'VOICE' ? (
              <>
                <Mic size={13} aria-hidden />
                {t('search.voiceMessage')}
                {voiceLengthOf(message.file) ? ` · ${voiceLengthOf(message.file)}` : null /* owr-s1-c4 (row 8): "Voice message · 0:11" */}
              </>
            ) : message.kind === 'PHOTO' ? (
              <>
                <Camera size={13} aria-hidden />
                {message.excerpt ? <Marked text={message.excerpt} q={q} /> : t('search.photo')}
              </>
            ) : message.kind === 'FILE' ? (
              file?.locked ? t('search.locked') : <Marked text={file?.name ?? message.excerpt} q={q} />
            ) : (
              <Marked text={message.excerpt} q={q} />
            )}
          </span>
        </span>
      </span>
    </button>
  )
}

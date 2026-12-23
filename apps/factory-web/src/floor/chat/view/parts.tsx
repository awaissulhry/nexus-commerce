'use client'

import { SpeedButton } from '../../../lib/record-thread/voice/view/SpeedButton'
import { StoreImage } from '../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { DEAD_MARGIN_MS } from '../../../lib/store-address/address' // FR-10 (R3 #4): the one margin of a signed address
import { useEffect, useRef, useState } from 'react'
import { Camera, FileText, Image as ImageIcon, MessageSquare, Mic, Pause, Play } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Marked } from '../../../lib/chat-panel/search/view/HitRow'
// owr-s5-25 step 2: S1's bars part (the recording strip's and the office bubble's `.fw-rt-bars`) and how far a note has played.
import { progressOf } from '../../../lib/record-thread/voice/model'
import '../../../lib/record-thread/voice/voice.css'
import { ChatPicture } from '../../../lib/chat-panel/view/ChatPicture'
import { departmentToneClass } from '../../../lib/department/model'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import type { Translate } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { ASK_TO_TONE } from '../../basket/help/model'
import { DashTag } from '../../../lib/record-thread/parts/FloorMarks' // session 5 N23 N24
import { BasketPic } from '../../basket/parts'
import type { FloorChatFile, Mention, MessageKind } from '../api'
import { voiceLengthOf, type FloorListRow } from '../model'
import { floorChat } from '../store'
import '../../../lib/department/department.css'
import '../../basket/help/help2.css'
import '../chat.css'

/**
 * owr-s5-3 — the floor chat's small parts (prototype chat.js `floorInfo` pictures, `chatBubble` voice / photo / @ flag, floor.js:70 the
 * basket's 4th tile, floor.js:120 the tab's `.nb`):
 *
 *   ChatFace      a chat's picture: "Floor · everybody" = S1's factory tile (ChatPicture `floor`), a basket = its picture, round
 *                 (owr-s5-20 step 2: the floor's picture part, 48 px, the shirt mark when it has none — never a package mark)
 *   ChatCount     the Chat tab's number (the device's unread) in the floor tabs' ONE red number (owr-s5-4 `.fw-fnb`, phone.css), its words
 *                 for a screen reader
 *   ChatTile      the basket page's 4th tile "Chat" (only while the site's gate is ON): opens the basket's chat
 *   MentionFlag   "@ Designer" / "@ Team leader" on a bubble, in the ask's colour (designer violet, team leader purple)
 *   PhotoBlock    a photo in a bubble (its short link), or the held tile while the file is checked
 *   VoiceBubble   a voice message: ONE round 56 px play button, the bars, its length (the sound's own once it loads, else the length
 *                 the store kept: owr-s5-9); a stale link is read again, then it plays. owr-s5-25 step 2 (look S5-3 (7); P v2.css:536
 *                 `.bars`, :559 `.fl .bars{height:32px}`): the bars are S1's part — thin 2 px bars 3 px apart, faded at both ends, a
 *                 32 px strip — and the played part fills blue from the LEFT as the sound runs (how far it is of its length)
 *   PaperBlock    session 5 N24: a paper in a bubble — its short type, never its name; a tap opens it; "Waits for the office" (N23: my paper in
 *                 a chat with the brand, or the brand's own, of which the floor reads nothing: PaperWaits)
 *   HitThumb      owr-s5-8: a found photo's own picture, or the voice mark (prototype chat.js:89 hitRow)
 *   HitWords      owr-s5-8: a found message's words with its kind's mark (prototype chat.js:90 hitRow); owr-s5-9: a voice hit's length
 */

/**
 * owr-s5-20 step 2 (look S5-2 (2), S5-3 (2); P/chat.js:186 floorInfo `basketPic(b, 48, { cls:'lg' })`, v2.css:642 `.fl .cd-row .pic`,
 * `.fl .cd-head .pic` round): a basket's chat in the list and in its head wears the basket's picture — the floor's picture part (BasketPic,
 * as ForYouList and the rows draw it), 48 px, round; the part's shirt mark when the basket has none. Its words stay the row's (hidden).
 */
export function ChatFace({ row }: { row: Pick<FloorListRow, 'title' | 'basket'> & Partial<Pick<FloorListRow, 'kind'>> }) {
  // Session 5 (design floor-chats): a chat with the brand wears the violet factory tile, the team's room the pink people tile.
  if (row.kind === 'BRIDGE') return <ChatPicture picture={{ kind: 'GROUP', tone: 'violet', icon: 'factory', photoFileId: null }} door="floor" title={row.title} />
  if (row.kind === 'TEAM') return <ChatPicture picture={{ kind: 'GROUP', tone: 'pink', icon: 'users', photoFileId: null }} door="floor" title={row.title} />
  if (!row.basket) return <ChatPicture picture={null} door="floor" title={row.title} floor />
  return (
    <span className="fw-fchat-bpic" aria-hidden="true">
      <BasketPic id={row.basket.id} code={row.basket.code} picture={row.basket.picture} size="phone" now={Date.now()} />
    </span>
  )
}

export function ChatCount({ count }: { count: number | null | undefined }) {
  const t = useT('floor-chat')
  if (!count || count <= 0) return null
  return (
    <>
      <span className={`fw-fnb ${departmentToneClass('red')}`} aria-hidden="true">
        {count > 99 ? '99+' : count}
      </span>
      <span className="nds-vh">{t('tab.new', { count })}</span>
    </>
  )
}

export function ChatTile({ basketId }: { basketId: string }) {
  // owr-s5-40 step 2 (P/floor.js:70 tile `FW('chat')`): the tile's word on two lines on an Urdu floor
  const fw = useFloorWords('floor-chat')
  return (
    <FloorButton className="fw-h2-tile" variant="secondary" icon={<MessageSquare />} onClick={() => floorChat.open(basketId)}>
      {fw('tile.chat')}
    </FloorButton>
  )
}

export function MentionFlag({ mention, t }: { mention: Mention; t: Translate }) {
  return (
    <p className="fw-fchat-flagrow">
      <span className={`fw-fchat-flag ${departmentToneClass(ASK_TO_TONE[mention])}`}>{`@ ${t(`role.${mention}`)}`}</span>
    </p>
  )
}

export function PhotoBlock({ file, t }: { file: FloorChatFile; t: Translate }) {
  return (
    <div className="fw-fchat-photo">
      {file.src ? (
        <StoreImage src={file.src} alt={t('feed.photo')} decoding="async" />
      ) : (
        <span className="fw-fchat-held">
          <ImageIcon aria-hidden />
          <span>{t('feed.photoHeld')}</span>
        </span>
      )}
    </div>
  )
}

/**
 * A voice note's or a paper's link that ran out: read again before it is used. FR-10 (fix round 2026-12-21, R3 #4): 5 s before its end
 * (DEAD_MARGIN_MS, the store-address rule of every picture, sound and film) — the request of the sound takes a moment too; before, a tap
 * in the last seconds handed the element an address that died on the way (no sound, no word).
 */
export const linkStale = (file: Pick<FloorChatFile, 'expiresAt'>, now: number): boolean => file.expiresAt !== null && Date.parse(file.expiresAt) - DEAD_MARGIN_MS <= now

/**
 * Session 5 N24 — a paper in a bubble: its short type ("PDF", never its name: it could name a person or a customer) and what still waits. A
 * tap opens it in its own tab; a link that ran out is read again first, then it opens.
 */
export function PaperBlock({ file, t, onStale }: { file: FloorChatFile; t: Translate; onStale: () => void }) {
  const openNext = useRef(false)
  useEffect(() => {
    if (!openNext.current || !file.src) return
    openNext.current = false
    window.open(file.src, '_blank', 'noopener')
  }, [file.src])
  const type = t(file.type ? `fileType.${file.type}` : 'feed.file')
  const waits = file.waitsForOffice ? <DashTag>{t('feed.waitsOffice')}</DashTag> : null
  if (!file.src) {
    return (
      <div className="fw-fchat-paper">
        <FileText aria-hidden />
        <span>{waits ? type : t('feed.fileHeld')}</span>
        {waits}
      </div>
    )
  }
  return (
    <div className="fw-fchat-paper">
      <a
        className="fw-fchat-paper-open"
        href={file.src}
        target="_blank"
        rel="noreferrer"
        aria-label={t('feed.openFile', { type })}
        onClick={(event) => {
          if (!linkStale(file, Date.now())) return
          event.preventDefault()
          openNext.current = true
          onStale()
        }}
      >
        <FileText aria-hidden />
        <b>{type}</b>
      </a>
      {waits}
    </div>
  )
}

/** Session 5 N23 — a paper of the customer that waits for the office: the floor reads that there is one, nothing of it. */
export function PaperWaits({ t }: { t: Translate }) {
  return (
    <div className="fw-fchat-paper">
      <FileText aria-hidden />
      <span>{t('feed.file')}</span>
      <DashTag>{t('feed.waitsOffice')}</DashTag>
    </div>
  )
}

export function VoiceBubble({ file, t, onStale }: { file: FloorChatFile; t: Translate; onStale: () => void }) {
  const audio = useRef<HTMLAudioElement>(null)
  const playNext = useRef(false)
  const [playing, setPlaying] = useState(false)
  // The sound's own length once its metadata loads (kept as before); until then — or when the sound gives none, as a recorder's WebM
  // often does — the length the store kept at the upload (owr-s5-9, prototype chat.js:56 `0:${pad2(m.secs)}`); neither: the word.
  const [measured, setMeasured] = useState<number | null>(null)
  const seconds = measured ?? file.seconds
  // owr-s5-25 step 2: where the sound is now (the bars fill to it; back to the start when it ends).
  const [at, setAt] = useState(0)

  // A link read again after a tap on a stale one: it plays at once (one tap, as the person meant it).
  useEffect(() => {
    if (!playNext.current || !file.src) return
    playNext.current = false
    void audio.current?.play().catch(() => undefined)
  }, [file.src])

  if (!file.src) {
    return (
      <div className="fw-fchat-voice is-held">
        <span className="fw-fchat-play" aria-hidden="true">
          <Mic />
        </span>
        <span>{t('feed.voiceHeld')}</span>
      </div>
    )
  }
  const toggle = () => {
    const element = audio.current
    if (!element) return
    if (playing) return element.pause()
    if (linkStale(file, Date.now())) {
      playNext.current = true
      return onStale()
    }
    void element.play().catch(() => undefined)
  }
  return (
    <div className={playing ? 'fw-fchat-voice is-playing' : 'fw-fchat-voice'}>
      <button type="button" className="fw-fchat-play" aria-label={t(playing ? 'feed.stop' : 'feed.play')} onClick={toggle}>
        {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
      </button>
      <span className="fw-rt-bars" aria-hidden="true">
        <i style={{ inlineSize: `${Math.round(progressOf(at, seconds) * 100)}%` }} />
      </span>
      <span className="fw-fchat-sec">{seconds !== null ? voiceLengthOf(seconds) : t('feed.voice')}</span>
      <SpeedButton audio={audio} words={{ t, key: 'feed.speed' }} />
      <audio
        ref={audio}
        src={file.src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
        onEnded={() => {
          setPlaying(false)
          setAt(0)
        }}
        onLoadedMetadata={(event) => {
          const length = event.currentTarget.duration
          if (Number.isFinite(length) && length > 0) setMeasured(Math.round(length))
        }}
      />
    </div>
  )
}

/**
 * owr-s5-8 — a found photo or voice message's picture (prototype chat.js:89 hitRow `pic(…, 40)` / `.cav.vo`; on the floor 52, round:
 * v2.css:642 `.fl .cd-row .pic`, `.fl .cav`): a photo its own picture from the short link the search gives (the camera mark while there
 * is none — still checked, or a server before owr-s5-8 — or when the link no longer loads); a voice message the mic on success-soft.
 */
export function HitThumb({ kind, file }: { kind: 'PHOTO' | 'VOICE' | 'FILE'; file: FloorChatFile | null }) {
  const [broken, setBroken] = useState<string | null>(null)
  // Session 5 N24: a paper (never drawn, never named)
  if (kind === 'FILE') {
    return (
      <span className="fw-cp-pic fw-fchat-pic" aria-hidden="true">
        <FileText />
      </span>
    )
  }
  if (kind === 'VOICE') {
    return (
      <span className="fw-cp-pic fw-fchat-pic is-voice" aria-hidden="true">
        <Mic />
      </span>
    )
  }
  const src = file?.src && file.src !== broken ? file.src : null
  return (
    <span className="fw-cp-pic fw-fchat-pic" aria-hidden="true">
      {src ? <StoreImage src={src} alt="" decoding="async" onError={() => setBroken(src)} /> : <Camera />}
    </span>
  )
}

/**
 * owr-s5-8 — a found message's words (prototype chat.js:90 hitRow, the floor door's words): a voice message the mic and "Voice" — owr-s5-9:
 * with its length as the prototype, "Voice · 0:06" (`seconds`, the length the store kept; none kept: the word alone, nothing made up); a
 * photo the camera and its words marked ("Photo" when it has none); words marked.
 */
export function HitWords({ kind, text, q, seconds, t }: { kind: MessageKind; text: string; q: string; seconds: number | null; t: Translate }) {
  if (kind === 'VOICE') {
    return (
      <>
        <Mic size={14} aria-hidden />
        {seconds !== null ? t('find.voiceLength', { length: voiceLengthOf(seconds) }) : t('find.voice')}
      </>
    )
  }
  if (kind === 'FILE') {
    return (
      <>
        <FileText size={14} aria-hidden />
        {text.trim() ? <Marked text={text} q={q} /> : t('row.file')}
      </>
    )
  }
  if (kind === 'PHOTO') {
    return (
      <>
        <Camera size={14} aria-hidden />
        {text.trim() ? <Marked text={text} q={q} /> : t('row.photo')}
      </>
    )
  }
  return <Marked text={text} q={q} />
}

'use client'

import { StoreImage } from '../../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { Fragment, useId, useRef, useState, type AnimationEvent, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { Ban, Check, CheckCheck, CornerDownRight, EyeOff, FileText, ImageIcon, Lock, Pin, Reply, Trash2 } from 'lucide-react'
import { INTL_LOCALE } from '../../../i18n/locales'
import { useLocale, useT } from '../../../i18n/provider'
import { FLASH_MS } from '../../feed/model'
import type { RunPlace } from '../../feed/runs'
import { Avatar } from '../../parts/Avatar'
import { timeOf } from '../../parts/time'
import type { SenderTone } from '../../parts/tones'
import { fileExtTagOf, longFold, sizeWords, type CardAction, type CardFile, type CardFiles, type CardLink } from '../model'
import { Bubble, BubbleFoot } from './Bubble'
import { MessageMenu, opensOnRightClick } from './MessageMenu' // tw- W2.2
import { MessageSheet } from './MessageSheet'
import { holdsHere, useHold } from '../use-hold'
import { QuoteBlock } from './QuoteBlock'
// owr-s1-5 (5.2, 5.3, 5.4, C3): real photos (the thread's media port), voice notes, file tags, the deleted line, Reply + bin, grey ticks.
import { fileTagOf, type FileTag } from '../model'
import { useThumbnail } from '../use-thumbnails'
import { OkPills, type MessageOks } from './OkPills'
import { VoiceBubble } from '../../voice/view/VoiceBubble'
import { firstNameOf } from '../../helpers/model' // owr-s1-31: the panel's first-name @ word
import '../card.css'

/**
 * pt-w1 W1.1 (lane pt-, S2; ONE SHARED THREAD): the NARROW message row — what ONE message of a thread draws in BOTH doors. The office
 * card (MessageCard) fills it from its message; the portal's partner face from its own read (pt-w2). It has NO audience, note, author
 * id, amount, email, mail or office field (the wall, held by its type and a source scan): the office card's kind reaches it as its CSS
 * class only (`kindClass`), and the office's own lines — the amount, an ask, a change, a bounce, Not sent, Undo, the delivery mark, who
 * reads it — are the card's, drawn into the row's slots.
 */
export interface RowModel {
  readonly id: string
  /** ISO instant (UTC): the time in the foot. */
  readonly at: string
  /** The host's kind as a class (`is-theirs`, `is-ours`, …): its CSS look only, never read here. */
  readonly kindClass: string
  /** The row's name for a screen reader, in the host's own words (who, for whom, when). */
  readonly ariaLabel: string
  /** Who wrote it, in words: the name line and the menu arrow's name. */
  readonly who: string
  /** The tile's person (null: the "?" tile, a writer the site's gate keeps back). */
  readonly face: string | null
  /** Their company on the name line, when it is not the reader's own (null: none). */
  readonly org: string | null
  /** The sender's ONE colour in this list. */
  readonly tone: SenderTone
  /** Its words (the repeated part of a mail behind "…"), erased after a privacy request, or none (files only). */
  readonly words: RowWords
  /** The @names coloured in the words. */
  readonly names?: readonly string[]
  /**
   * owr-s1-7b (prototype chat.js:15): the reader's own name when the words name them — that "@name" is highlighted and the bubble gets its
   * start bar; absent: the words do not name the reader.
   */
  readonly atMe?: string | null
  /** On its way, or not sent: the row's look (the host says it in the foot or a line). */
  readonly pending?: boolean
  readonly failed?: boolean
  /** In its ten seconds: nothing went yet, so no tick. */
  readonly waits?: boolean
  /** What it corrects and what it answers — its OWN links, as the server sent them for this reader (R1). */
  readonly corrects?: CardLink | null
  readonly replyTo?: CardLink | null
  /** The newest message that corrects it ("Corrected"). */
  readonly correctedBy?: { readonly id: string } | null
  /** Its files as this reader sees them (`cardFiles`): pictures, rows, held ones; what the reader may not open counted, never named. */
  readonly files: CardFiles
  readonly pinned?: boolean
  /**
   * owr-s1-5 (5.4; D1 a): deleted for everyone — the bubble says "This message was deleted" (Ban, italic), no words, no files, no quote, no
   * Reply, no bin; the host's menu keeps only "What it said" for the owner.
   */
  readonly deleted?: boolean
  /** A quiet or system line, or a mail (its own delivery mark speaks): no ticks. */
  readonly system?: boolean
  /** The reader's own message was opened by the other side, in the host's words ("Seen by Seed Racing"); absent: sent. */
  readonly seen?: string | null
  /** What people said under it with one tap; `offerOk`: the newest one of the other side, not answered yet. */
  readonly oks?: MessageOks | null
  readonly offerOk?: boolean
}

/** A row's words: the text and the repeated part of a mail (behind "…"); `erased`: removed after a privacy request; null: none. */
export type RowWords = { readonly text: string; readonly quoted: string | null } | 'erased' | null

/** What a host does from a row (absent: drawn, nothing to click): the quote's and the correction's jump, a file, the album's "+N". */
export interface RowActions {
  onJump?: ((messageId: string) => void) | undefined
  onOpenFile?: ((fileId: string) => void) | undefined
  /** "+14": the message's other files (the office's Files view); without it the row shows them all in place. */
  onMoreFiles?: ((messageId: string) => void) | undefined
  /**
   * owr-s1-4 (prototype chat.js chatBubble :58-59): in the chat panel the face and the coloured name of a run's first bubble open the
   * writer's profile ("Open the profile of <name>"). The host maps the message to its writer (the row keeps no author id: the wall);
   * absent: the face and the name are no buttons.
   */
  onFace?: ((messageId: string) => void) | undefined
  /** "OK" or "Later" with one tap; null takes it back. Absent: the pills are only read. */
  onOk?: ((messageId: string, word: 'OK' | 'LATER' | null) => void) | undefined
  /** Session 5 N23: the host's own small button at the end of a file row ("Show to the floor"); null or absent: the plain row. */
  fileEnd?: ((file: CardFile) => ReactNode) | undefined
}

/** The row's ONE menu: its rows in ONE order (the host's), the pick, and Answer…'s own address (null: a plain row). */
export interface RowMenu {
  readonly rows: readonly CardAction[]
  readonly onPick: (action: CardAction) => void
  readonly answerHref?: string | null
  /** Session 5 N24 (the floor's reply): only the quick Reply button beside the bubble — no arrow menu, no right-click menu; absent: both. */
  readonly quickOnly?: boolean
  /** The host's own acts of this message, in its words ("Pass to Dina"), first in the arrow menu and in the sheet of a phone. */
  readonly more?: readonly RowMore[]
}
export interface RowMore {
  readonly id: string
  readonly label: string
  readonly onPick: () => void
}

/** tw- W1.3: the row lights up after a jump (FLASH_MS), then says it ended. */
export interface RowFlash {
  readonly seq: number
  readonly onEnd: () => void
}

/** The attributes of a lit row (none when it is not lit). */
export interface RowLit {
  readonly 'data-flash'?: string
  readonly style?: CSSProperties
  readonly onAnimationEnd?: (event: AnimationEvent<HTMLElement>) => void
}

/** A line under the words: drawn by the row, the foot placed in the LAST of them (the time sits at the end of the last line). */
export interface TailLine {
  readonly key: string
  readonly draw: (foot: ReactNode) => ReactNode
}

/** An album shows at most this many tiles; past it the 4th tile says "+N" (W-041). */
const ALBUM_TILES = 4

/** tw- W1.3: the jump's flash on the whole row — the one named constant, cleared when its animation ends (no timer). */
export function rowFlash(flash: RowFlash | null): RowLit {
  return flash
    ? {
        'data-flash': '',
        style: { '--fw-rt-flash-ms': `${FLASH_MS}ms` } as CSSProperties,
        onAnimationEnd: (event: AnimationEvent<HTMLElement>) => {
          if (event.target === event.currentTarget && event.animationName.startsWith('fw-rt-flash')) flash.onEnd()
        },
      }
    : {}
}

/**
 * One message row as a chat bubble (tw- W1.2; THE THREAD REBUILD, 10-design §2 – §5), the same in both doors: the row is the whole list
 * width (`.fw-rt-msg`, the row a jump lights up); mine on the right with no tile and no name, everyone else on the left with the 28 px
 * tile of the PERSON on a run's first bubble and their name in their own colour (with their company when it is not the reader's own).
 * Inside, top to bottom: "Correction of 09:12", the quote (both from the message's OWN links, R1), the host's top slot; the album of
 * tiles (2 × 2, "+N") or the file rows; the words (links open, @names coloured, quoted text and the signature behind "…", a long text
 * after 12 lines behind "Show all"); the host's lines; what the reader may not open, counted; the foot at the end of the last line —
 * the pin, the host's start, "Corrected", the host's marks, the time (or the host's), the host's end. The ONE menu: the arrow on hover
 * and keyboard focus, or a right-click. An article named by the host's words for screen readers.
 */
export function MessageRow({
  message,
  context,
  actions,
  run,
  flash = null,
  readOnly = false,
  menu = null,
  top,
  lines,
  foot: footSlots,
}: {
  message: RowModel
  /** The list's colours by sender key: the quote's bar takes the quoted person's (tw- fx2, G-7). */
  context: { readonly tones?: ReadonlyMap<string, SenderTone> | undefined }
  actions?: RowActions | undefined
  /** Its place in the run (the feed's). */
  run: RunPlace
  flash?: RowFlash | null
  /** F-SA-261: read only (All of <Customer>) — "Corrected" is a word, not a door. */
  readOnly?: boolean
  menu?: RowMenu | null
  /** Under the quote, before the files (the office's "Show on the page"). */
  top?: ReactNode
  /** The host's own lines: after the words, and at the end. */
  lines?: { readonly words?: readonly TailLine[]; readonly end?: readonly TailLine[] }
  /** The host's own parts of the foot: after the pin, who reads it (its marks), in the time's place, after the time. */
  foot?: { readonly start?: ReactNode; readonly marks?: ReactNode; readonly time?: ReactNode; readonly end?: ReactNode }
}): ReactNode {
  const t = useT('record-thread-card')
  const pricedWords = useT('record-files') // B-CP-014: a priced document's lock (record-files.json priced.*; THREAD_NAMESPACES loads it)
  const locale = useLocale()
  const intl = INTL_LOCALE[locale]
  const quotedId = useId()
  const [quotedOpen, setQuotedOpen] = useState(false)
  const [allShown, setAllShown] = useState(false)
  const [allFiles, setAllFiles] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false) // tw- W2.2: the arrow or a right-click opens it
  const [sheetOpen, setSheetOpen] = useState(false) // a finger held on it opens the sheet

  const time = timeOf(message.at, locale)
  const place = run
  // B-TH-255 (T3-F14): an erased message says why its words are gone; a message that only carries files draws no empty body.
  const body = message.deleted ? 'deleted' : message.words === 'erased' ? 'erased' : message.words ? 'text' : 'none'
  const { text, quoted } = message.words && message.words !== 'erased' ? message.words : { text: '', quoted: null }
  const fold = longFold(text)
  const folded = fold.folds && !allShown
  const files = message.deleted ? EMPTY_FILES : message.files
  const tone = message.tone
  // One tap under it: never on a quiet line, a deleted one, or one that has not gone.
  const tappable = !message.system && !message.pending && !message.waits && !message.failed && body !== 'deleted' && body !== 'erased'
  const say = tappable && !readOnly && actions?.onOk ? (word: 'OK' | 'LATER' | null) => actions.onOk?.(message.id, word) : undefined
  const oksShown = tappable && ((message.oks?.ok ?? 0) + (message.oks?.later ?? 0) > 0 || (message.offerOk === true && say !== undefined))
  const cls = ['fw-rt-msg', message.kindClass, body === 'erased' ? 'is-erased' : '', body === 'deleted' ? 'is-deleted' : '', message.pending ? 'is-pending' : '', message.failed ? 'is-failed' : '', oksShown ? 'has-oks' : '', `is-${place.side}`, place.first ? 'is-start' : ''].filter(Boolean).join(' ')
  const lit = rowFlash(flash)

  // ── the name line: the person, and their company when it is not the reader's own (P3) ────────────────────────────────
  const name = place.showName ? { text: message.who, org: message.org } : null
  const onFace = place.side !== 'others' ? undefined : actions?.onFace // owr-s1-4
  const names = message.names ?? []

  // ── the album of tiles (Z1: icon + name this round; real pictures later change the cell only) ───────────────────────
  const photos = files.photos
  const album = photos.length === 0 ? [] : allFiles || photos.length <= ALBUM_TILES ? photos : photos.slice(0, ALBUM_TILES - 1)
  const moreCount = allFiles || photos.length <= ALBUM_TILES ? 0 : photos.length - (ALBUM_TILES - 1)
  const openFile = (fileId: string) => actions?.onOpenFile?.(fileId)

  // ── the lines under the words ──────────────────────────────────────────────────────────────────────────────────────
  const tail: TailLine[] = []
  if (body === 'deleted') {
    // owr-s1-5 (5.4; prototype chat.js :50): the line every reader but the owner reads; the time and the ticks stay.
    tail.push({
      key: 'deleted',
      draw: (foot) => (
        <p className="fw-rt-deleted">
          <Ban size={13} aria-hidden />
          <span>{t('deleted')}</span>
          {foot}
        </p>
      ),
    })
  } else if (body === 'erased') {
    tail.push({
      key: 'erased',
      draw: (foot) => (
        <p className="fw-rt-erased">
          <EyeOff size={13} aria-hidden />
          <span>{t('erased.line')}</span>
          {foot}
        </p>
      ),
    })
  } else if (body === 'text') {
    tail.push({
      key: 'body',
      draw: (foot) => (
        <>
          <p className={`fw-rt-body${folded ? ' is-folded' : ''}`}>
            {wordsOf(text, names, message.atMe ?? null)}
            {quoted !== null && (
              <button type="button" className="fw-rt-quoted" aria-expanded={quotedOpen} aria-controls={quotedId} aria-label={t(quotedOpen ? 'body.hideQuoted' : 'body.showQuoted')} onClick={() => setQuotedOpen((open) => !open)}>
                …
              </button>
            )}
            {foot}
          </p>
          {quoted !== null && (
            <p id={quotedId} className="fw-rt-quoted-text" hidden={!quotedOpen}>
              {quoted}
            </p>
          )}
        </>
      ),
    })
    if (folded) {
      tail.push({
        key: 'showAll',
        draw: (foot) => (
          <p className="fw-rt-bline">
            <button type="button" className="fw-rt-showall" onClick={() => setAllShown(true)}>
              {t('body.showAll', { count: fold.lines })}
            </button>
            {foot}
          </p>
        ),
      })
    }
  }
  // The host's lines after the words (the office: the amount, the customer's ask, a change's line).
  if (body !== 'deleted') tail.push(...(lines?.words ?? []))
  // B-TH-231 / B-CP-014: what the reader may not open is counted in its own words, never named.
  const quiet = (key: string, words: string, icon: ReactNode = <Lock size={13} aria-hidden />) =>
    tail.push({
      key,
      draw: (foot) => (
        <p className="fw-rt-bline is-quiet fw-rt-held-file">
          {icon}
          <span>{words}</span>
          {foot}
        </p>
      ),
    })
  if (files.sheets > 0) quiet('sheets', t('files.sheetLocked', { count: files.sheets }))
  if ((files.priced ?? 0) > 0) quiet('priced', pricedWords('priced.lockedCount', { count: files.priced ?? 0 }))
  if (files.hidden > 0) quiet('hidden', t('files.cannotOpen', { count: files.hidden }))
  // The host's lines at the end (the office: files a mail did not keep, a bounce, Not sent · Retry).
  if (body !== 'deleted') tail.push(...(lines?.end ?? []))
  if (tail.length === 0) tail.push({ key: 'foot', draw: (foot) => <p className="fw-rt-bline is-foot">{foot}</p> })

  // ── the foot: the pin, the host's start, "Corrected", who reads it (the host's marks), the time (or the host's), the host's end ──
  const timeWords = <time dateTime={message.at}>{time}</time>
  const onJump = actions?.onJump
  const correctedBy = message.correctedBy ?? null
  const foot = (
    <BubbleFoot>
      {message.pinned && <FootIcon className="fw-rt-pinned" word={t('foot.pinned')} icon={<Pin size={13} aria-hidden />} />}
      {footSlots?.start}
      {correctedBy &&
        (onJump && !readOnly ? (
          <button type="button" className="fw-rt-corrected" onClick={() => onJump(correctedBy.id)}>
            {t('foot.corrected')}
          </button>
        ) : (
          <span className="fw-rt-corrected">{t('foot.corrected')}</span>
        ))}
      {footSlots?.marks}
      {footSlots?.time ?? timeWords}
      {footSlots?.end}
      {/* One tick: sent. Two: somebody of the other side opened the chat since (the company, never who). */}
      {place.side === 'mine' && !message.system && !message.pending && !message.waits && !message.failed && body !== 'deleted' ? <FootIcon className={message.seen ? 'fw-rt-tk is-seen' : 'fw-rt-tk'} word={message.seen ?? t('foot.sent')} icon={message.seen ? <CheckCheck size={14} aria-hidden /> : <Check size={14} aria-hidden />} /> : null}
    </BubbleFoot>
  )

  const rows = menu?.rows ?? []
  const more = menu?.more ?? []
  const offers = rows.length > 0 || more.length > 0
  // owr-s1-5 (5.4; prototype chat.js :64, css v2.css :675-677): Reply and the bin as two round 24 buttons at the bubble's top corner (on
  // hover and keyboard focus; 60 % on touch) beside the arrow menu, which keeps the other actions (S1 lead: both).
  // Never more than two beside the arrow: four of them stand outside the narrow chat. While OK is offered, the bin waits in the arrow's menu.
  const offersOk = Boolean(say) && place.side === 'others' && !message.oks?.mine && message.offerOk !== true
  const quick =
    menu && !message.deleted ? (
      <>
        {say && offersOk ? (
          <button type="button" className="fw-rt-quick" aria-label={t('oks.say')} title={t('oks.say')} onClick={() => say('OK')}>
            <Check size={13} aria-hidden />
          </button>
        ) : null}
        {rows.includes('reply') ? (
          <button type="button" className="fw-rt-quick" aria-label={t('act.reply')} title={t('act.reply')} onClick={() => menu.onPick('reply')}>
            <Reply size={13} aria-hidden />
          </button>
        ) : null}
        {rows.includes('delete') && (!offersOk || menu.quickOnly) ? (
          <button type="button" className="fw-rt-quick is-bin" aria-label={t('act.delete')} title={t('act.delete')} onClick={() => menu.onPick('delete')}>
            <Trash2 size={13} aria-hidden />
          </button>
        ) : null}
      </>
    ) : null
  const tools =
    menu && offers ? (
      <>
        {quick}
        {menu.quickOnly ? null : <MessageMenu rows={rows} more={more} label={t('menu.label', { author: message.who, time })} open={menuOpen} onOpenChange={setMenuOpen} onPick={menu.onPick} answerHref={menu.answerHref ?? null} />}
      </>
    ) : null
  const plain = message.words && message.words !== 'erased' ? message.words.text.trim() : ''
  // A finger held on the message opens everything it offers from below (MessageSheet); a phone's own long press asks for the same (contextmenu).
  const maySay = say && place.side === 'others' && !message.oks?.mine ? say : null
  const hold = useHold(menu && !message.deleted && !message.pending && (offers || maySay) ? () => setSheetOpen(true) : null)
  const byTouch = useRef(false)
  const onPointerDownCapture = (event: PointerEvent<HTMLElement>) => void (byTouch.current = event.pointerType === 'touch')
  // tw- W2.2 (W-060): a right-click on the message opens the arrow's menu (a link or selected text keeps the browser's own).
  const onContextMenu =
    offers
      ? (event: MouseEvent<HTMLElement>) => {
          if (byTouch.current && hold) {
            if (!holdsHere(event.target as HTMLElement)) return
            event.preventDefault()
            return setSheetOpen(true)
          }
          if (menu?.quickOnly) return
          if (!opensOnRightClick(event, typeof window === 'undefined' ? '' : (window.getSelection()?.toString() ?? ''))) return
          event.preventDefault()
          setMenuOpen(true)
        }
      : undefined

  // Beside the message, not in it: a press in the sheet is no press on the message.
  return (
    <>
      <article className={cls} id={`message-${message.id}`} data-message-id={message.id} data-feed-item={message.id} tabIndex={-1} aria-label={message.ariaLabel} onContextMenu={onContextMenu} onPointerDownCapture={onPointerDownCapture} {...(hold ?? {})} {...lit}>
        {place.side === 'others' && place.first && (onFace ? (
          <button type="button" className="fw-rt-avb" aria-label={t('face.open', { name: message.who })} title={message.who} onClick={() => onFace(message.id)}>
            <Avatar name={message.face} size="run" tone={tone} />
          </button>
        ) : <Avatar name={message.face} size="run" tone={tone} />) /* owr-s1-4: in the chat panel the face opens the profile */}
        <Bubble model={{ side: place.side, run: { first: place.first, last: place.last }, name, senderTone: tone, ...(message.atMe && body === 'text' ? { atMe: true } : {}) }} tools={tools} {...(onFace && name ? { onName: () => onFace(message.id), nameLabel: t('face.open', { name: message.who }) } : {})}>
          {/* TOP: the correction, the quote — both from this message's OWN links (R1) — and the host's top slot. */}
          {!message.deleted && message.corrects && <CorrectionLink link={message.corrects} onJump={onJump} />}
          {!message.deleted && message.replyTo && <QuoteBlock link={message.replyTo} onJump={onJump} tones={context.tones} />}
          {!message.deleted && top}
          {(album.length > 0 || files.others.length > 0 || files.held.length > 0) && (
            <div className="fw-rt-attach">
              {album.length > 0 && (
                <ul className={`fw-rt-album${album.length + (moreCount > 0 ? 1 : 0) === 1 ? ' is-one' : ''}`} aria-label={t('files.label')}>
                  {album.map((file) => (
                    <li key={file.id}>
                      <PhotoTile file={file} label={t('files.open', { name: file.name })} onOpen={() => openFile(file.id)} />
                    </li>
                  ))}
                  {moreCount > 0 && (
                    <li>
                      <button type="button" className="fw-rt-tile is-more" aria-label={t('files.moreLabel', { count: moreCount })} onClick={() => (actions?.onMoreFiles ? actions.onMoreFiles(message.id) : setAllFiles(true))}>
                        +{moreCount}
                      </button>
                    </li>
                  )}
                </ul>
              )}
              {files.others.map((file) =>
                file.contentType.startsWith('audio/') ? (
                  // owr-s1-5 (5.2): a voice note plays in its bubble; owr-s1-23: its kept length first, else the file's own.
                  <VoiceBubble key={file.id} fileId={file.id} seconds={file.seconds} />
                ) : (
                  <WithEnd key={file.id} end={actions?.fileEnd?.(file) ?? null}>
                    <button type="button" className="fw-rt-file" aria-label={t('files.open', { name: file.name })} onClick={() => openFile(file.id)}>
                      <FileTagIcon tag={fileTagOf(file)} />
                      <span className="fw-rt-file-name">
                        <b>{file.name}</b>
                        <small>{`${tagWord(fileExtTagOf(file), t)} · ${sizeWords(file.sizeBytes, intl)}`}</small>
                      </span>
                    </button>
                  </WithEnd>
                ),
              )}
              {files.held.map((file) => (
                <p key={file.id} className="fw-rt-held-file">
                  {file.status === 'DELETED' || file.status === 'REMOVED' /* s3-files */ ? <Trash2 size={13} aria-hidden /> : <Lock size={13} aria-hidden />}
                  <span>
                    <b>{file.name}</b> · {t(file.status === 'DELETED' || file.status === 'REMOVED' ? 'files.removed' : file.status === 'QUARANTINED' ? 'files.quarantined' : 'files.pending')}
                  </span>
                </p>
              ))}
            </div>
          )}
          {tail.map((line, index) => (
            <Fragment key={line.key}>{line.draw(index === tail.length - 1 ? foot : null)}</Fragment>
          ))}
          {oksShown ? <OkPills oks={message.oks ?? null} offer={message.offerOk === true} onSay={say} /> : null}
        </Bubble>
      </article>
      {sheetOpen && menu ? <MessageSheet open more={more} who={t('sheet.of', { author: message.who, time })} excerpt={plain ? plain.slice(0, 120) : null} rows={rows} say={maySay} copy={plain && !rows.includes('copyText') ? plain : null} onPick={menu.onPick} onClose={() => setSheetOpen(false)} /> : null}
    </>
  )
}

/** Session 5 N23: a file row with the host's small button at its end, in one frame; no button: the row alone (as before, node for node). */
function WithEnd({ end, children }: { end: ReactNode; children: ReactNode }): ReactNode {
  return end === null ? (
    <>{children}</>
  ) : (
    <span className="fw-rt-filerow">
      {children}
      {end}
    </span>
  )
}

/** One small icon of the foot with its honest word as the tooltip and for screen readers (R17). */
export function FootIcon({ icon, word, className }: { icon: ReactNode; word: string; className?: string | undefined }): ReactNode {
  return (
    <span className={`fw-rt-mi${className ? ` ${className}` : ''}`} title={word}>
      {icon}
      <span className="fw-rt-sr">{word}</span>
    </span>
  )
}

/** "Correction of 09:12" at the top of a correction: it goes to the message it corrects (from its own link, R1). */
function CorrectionLink({ link, onJump }: { link: CardLink; onJump?: ((messageId: string) => void) | undefined }) {
  const t = useT('record-thread-card')
  const locale = useLocale()
  const words = t('link.correction', { time: timeOf(link.at, locale) })
  if (!onJump) {
    return (
      <p className="fw-rt-corr">
        <CornerDownRight size={13} aria-hidden />
        {words}
      </p>
    )
  }
  return (
    <button type="button" className="fw-rt-corr" onClick={() => onJump(link.id)}>
      <CornerDownRight size={13} aria-hidden />
      {words}
    </button>
  )
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+/g
const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The words with their links (W-026: they open in a new tab; nothing is fetched to preview them, R16) and their @names coloured
 * (W-025: the people a note mentioned, by the names the read gave; the "Mentioned:" line went). owr-s1-7b: the reader's own "@name"
 * (`me`) highlighted on warning-soft.
 */
function wordsOf(text: string, mentioned: readonly string[], me: string | null): ReactNode[] {
  const parts: ReactNode[] = []
  // owr-s1-31 (the full list's row 3; prototype chat.js:14 `mentionText`): the panel's @ writes a first name ("@Bianca") when it is unique
  // in the chat — so each named person is coloured by the whole name and by the first name, unless two named people share that first name.
  const whole = [...new Set(me ? [...mentioned, me] : mentioned)]
  const firstCount = new Map<string, number>()
  for (const name of whole) {
    const first = firstNameOf(name).toLocaleLowerCase()
    if (first) firstCount.set(first, (firstCount.get(first) ?? 0) + 1)
  }
  const firstOf = (name: string) => {
    const first = firstNameOf(name)
    return first && first !== name.trim() && firstCount.get(first.toLocaleLowerCase()) === 1 ? first : null
  }
  const names = [...new Set(whole.flatMap((name) => [name, firstOf(name) ?? name]))].sort((a, b) => b.length - a.length)
  const mineFirst = me ? firstOf(me) : null
  const mine = me ? `@${me}`.toLocaleLowerCase() : null
  const isMine = (found: string) => found.toLocaleLowerCase() === mine || (mineFirst !== null && found.toLocaleLowerCase() === `@${mineFirst}`.toLocaleLowerCase())
  const mention = names.length > 0 ? new RegExp(`@(?:${names.map(escapePattern).join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null
  const plain = (segment: string, at: number) => {
    if (!mention) {
      parts.push(segment)
      return
    }
    let last = 0
    for (const found of segment.matchAll(mention)) {
      const index = found.index ?? 0
      if (index > last) parts.push(segment.slice(last, index))
      parts.push(
        <span key={`m${at + index}`} className={isMine(found[0]) ? 'fw-rt-mention is-me' : 'fw-rt-mention'}>
          {found[0]}
        </span>,
      )
      last = index + found[0].length
    }
    if (last < segment.length) parts.push(segment.slice(last))
  }
  let last = 0
  for (const found of text.matchAll(URL_PATTERN)) {
    const index = found.index ?? 0
    const href = found[0].replace(/[.,;:!?)\]]+$/, '')
    if (index > last) plain(text.slice(last, index), last)
    parts.push(
      <a key={`u${index}`} className="fw-rt-link" href={href} target="_blank" rel="noopener noreferrer">
        {href}
      </a>,
    )
    last = index + href.length
  }
  if (last < text.length) plain(text.slice(last), last)
  return parts
}

/** owr-s1-5: a deleted message carries no files (none shown, none counted). */
const EMPTY_FILES: CardFiles = { photos: [], others: [], held: [], more: 0, hidden: 0, sheets: 0 }

/**
 * owr-s1-5 (5.3; prototype chat.js :55, css v2.css `.wphoto`): a photo inline — its small preview (150 px, radius 8) from the thread's media
 * port; until it is read, locked or not a picture: today's tile. A tap opens the ONE viewer.
 */
function PhotoTile({ file, label, onOpen }: { file: { readonly id: string; readonly name: string }; label: string; onOpen: () => void }) {
  const url = useThumbnail(file.id)
  return (
    <button type="button" className={url ? 'fw-rt-tile is-photo' : 'fw-rt-tile'} aria-label={label} onClick={onOpen}>
      {url ? (
        <StoreImage src={url} alt="" loading="lazy" />
      ) : (
        <>
          <ImageIcon size={18} aria-hidden />
          <span>{file.name}</span>
        </>
      )}
    </button>
  )
}

/** owr-s1-5 (5.3; prototype chat.js :57, css v2.css :689-690): a file's tag — its kind in letters, in a DS tone (never raw colour). */
function FileTagIcon({ tag }: { tag: FileTag | null }) {
  if (!tag) return <FileText size={18} aria-hidden />
  return (
    <span className={`fw-rt-ftag is-${tag.tone}`} aria-hidden="true">
      {tag.letters}
    </span>
  )
}

/** owr-s1-c3 (walk W4): the tag's word — the extension as it is, else the kind word in the reader's language. */
const tagWord = (tag: ReturnType<typeof fileExtTagOf>, t: (key: string) => string): string => ('ext' in tag ? tag.ext : t(tag.key))

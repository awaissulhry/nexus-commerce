'use client'

import { NotSentLine, UndoFoot } from './WaitFoot'
import { type ReactNode } from 'react'
import { Bell, Check, CheckCheck, CircleAlert, Clock, Factory, FileX, Globe, Layers, Lock, Mail, RotateCw, Tablet, Undo2 } from 'lucide-react'
import { Button, Pill } from '@nexus/ui/primitives'
import { formatDate } from '../../../i18n/format'
import { INTL_LOCALE } from '../../../i18n/locales'
import { useLocale, useT } from '../../../i18n/provider'
import type { RunPlace } from '../../feed/runs'
import { timeOf } from '../../parts/time'
import { senderTone } from '../../parts/tones'
import {
  // B-TH-236: the amount, Undo.
  amountWords,
  showsUndo,
  type CardAction,
  audienceKey,
  authorWords,
  cardActions,
  cardFiles,
  copyTextOf, // tw- W2.5
  READ_ONLY_MENU, // tw- W2.5
  deliveryMark,
  footMarks,
  splitQuoted,
  type CardContext,
  type CardMessage,
} from '../model'
import { bodyKind, skippedLine } from '../model' // B-TH-255
import { askChip, changeChip, type CardAsk, type CardChange } from '../model' // F-SA-244
import { FootIcon, MessageRow, rowFlash, type RowActions, type RowMore, type TailLine } from './MessageRow' // pt-w1 W1.1: the row both doors draw
import { officeQuietLineOf } from '../../partner/quiet' // owb-f1d
import { History, Users } from 'lucide-react' // owr-s1-14 (look r10): the quiet pill's icon in the chat panel
import { usePanelPlace } from '../../head/panel-place' // owr-s1-14
import { KindTag } from '../../parts/FloorMarks' // session 5 N23 N24
import { FLOOR_KIND_WORDS } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { isFloorFaceKey, PAPER_WAITS_WORDS } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { basketRefOf } from '../../../production/basket-name' // owr-s5-f4 (row 8): the floor tag's basket
import '../card.css'

export interface CardActions {
  onReply?: (messageId: string) => void
  /** One tap under a message: "OK", "Later", or taken back (null). */
  onOk?: ((messageId: string, word: 'OK' | 'LATER' | null) => void) | undefined
  /** tw- W1.1 (W-037): an office note that quotes the customer's message. */
  onReplyPrivately?: (messageId: string) => void
  onTask?: (messageId: string) => void
  onCopyLink?: (messageId: string) => void
  /** Send again a message that did not go (the same Idempotency-Key: one message). */
  onRetry?: (messageId: string) => void
  onOpenFile?: (fileId: string) => void
  /** "+14": the message's other files (the Files view, TH-1c); without it the card shows them all in place. */
  onMoreFiles?: (messageId: string) => void
  /** owr-s1-4: in the chat panel, the face and the coloured name open the writer's profile (RowActions.onFace). */
  onFace?: (messageId: string) => void
  /** B-TH-231: "Use on another record…" with the message's files. */
  onUseOn?: (messageId: string) => void
  /** owr-s1-5 (5.4): the bin / "Delete…" — the host opens "Delete this message?" (cp/delete). Absent: no bin. */
  onDelete?: (messageId: string) => void
  /** owr-s1-5 (5.4; D1 a): the owner's "What it said" on a deleted message — the host opens the small window. */
  onWhatItSaid?: (messageId: string) => void
  // ---- B-TH-236 (B-TH-048, B-TH-050)
  /** "Correct": the box takes a correction of this message, the way it went. */
  onCorrect?: (messageId: string) => void
  /** "Undo" in a mail's 10 seconds: take it back; its text comes back into the box. */
  onUndo?: (messageId: string) => void
  // ---- end B-TH-236
  // ---- B-TH-286 (B-TH-091): "Pin for everyone" / "Unpin".
  onPin?: (messageId: string) => void
  onUnpin?: (messageId: string) => void
  // ---- end B-TH-286
  // ---- F-SA-265: "Show on the page" — a message about a part of its record jumps back to that row (the record page's own door).
  onShowOnPage?: (messageId: string) => void
  // ---- F-SA-244: the conversation side of a change — the record page's doors (absent: not offered).
  /** Answer… on the customer's ask: the ONE review window opens on its request (the record frame's answer door). */
  onAnswer?: (requestId: string) => void
  /** Answer…'s own address (a real link: ⌘-click opens it in a new tab); null: the page has none. */
  answerHref?: (requestId: string) => string | null
  /** Who was told… on a change's line. */
  onWhoWasTold?: (messageId: string) => void
  /** "Still to do: N" on a change's line: the page's Still to do. */
  onStillToDo?: (messageId: string) => void
  // ---- end F-SA-244
  // ---- tw- W1.2 (Z10): a quote, "Correction of 09:12" and "Corrected" go to the message they name (the host's ONE door: the View
  // back to All when it hides it, older pages read, the row lit). Absent: the quote is drawn, nothing to click.
  onJump?: (messageId: string) => void
  // ---- tw- W2.2 (10-design §9): the menu's rows the host carries — Copy text (the host says it was copied), Remind me (the reader's
  // own reminder, its one dialog) and Email details (the one window). Absent: the row is not drawn.
  onCopyText?: (messageId: string) => void
  onRemind?: (messageId: string) => void
  onEmailDetails?: (messageId: string) => void
  /** tw- W2.5: a read-only card (All of <Customer>): "Answer in its thread" — the dock switches to the message's own thread. */
  onAnswerThere?: (messageId: string) => void
  /** Session 5 N23: "Show to the brand" · "Show to the floor" on a waiting paper of a chat with the floor the reader may show (`mayShow`). Absent: no button. */
  onShowFile?: (fileId: string, to: 'brand' | 'floor') => void
  /** Next round PR-11 (D2 = A): "Hide from the brand" · "Hide from the floor" on a paper Show let through, for the same people (`mayHide`). Absent: no button. */
  onHideFile?: (fileId: string, from: 'brand' | 'floor') => void
  /** The designer's wall: the host's own acts of a message ("Pass to Dina": first in its menu and its sheet), and its line under the words (the same act on
   *  what the customer waits for an answer to; "passed on by Sam"). */
  moreOf?: (message: CardMessage) => readonly RowMore[]
  noteOf?: (message: CardMessage) => ReactNode
}

/** tw- W2.2: a row whose door the host does not give is not drawn. */
const DOOR_OF: Partial<Record<CardAction, keyof CardActions>> = { answer: 'onAnswer', remind: 'onRemind', emailDetails: 'onEmailDetails', copyText: 'onCopyText', delete: 'onDelete', whatItSaid: 'onWhatItSaid' }
/** tw- W2.5: a read-only card's rows, each by its door. */
const READ_ONLY_DOOR: Partial<Record<CardAction, keyof CardActions>> = { answerThere: 'onAnswerThere', copyText: 'onCopyText', link: 'onCopyLink' }

const MARK_ICON = { lock: Lock, mail: Mail, globe: Globe, tablet: Tablet } as const
const DELIVERY_ICON = { clock: Clock, check: Check, checks: CheckCheck, alert: CircleAlert, back: Undo2 } as const

// F-SA-261 (sales page plan R4, P9; "All of <Customer>"): `readOnly` draws the card as the merged customer feed shows it — the same
// card, its audience, words and files, with no menu, no Undo and no Retry: nothing is done on it there.
/**
 * One message of a record's thread (B-TH-298, T3), as a chat bubble (tw- W1.2; THE THREAD REBUILD, 10-design §2 – §5): the row is
 * the whole list width (`.fw-rt-msg`, the row a jump lights up); mine on the right with no tile and no name, everyone else on the
 * left with the 28 px tile of the PERSON on a run's first bubble and their name in their own colour (with their company when it is
 * not the reader's own). Inside, top to bottom: "Correction of 09:12", the quote and the About chip; the album of tiles (2 × 2, "+N")
 * or the file rows; the words (links open, @names coloured, quoted text and the signature behind "…", a long text after 12 lines
 * behind "Show all"); the amount on its own line with the lock; the lines for a bounce, a file the reader cannot open, a file an
 * email did not keep, the customer's ask, a change's line, "Not sent · Retry"; the foot at the end of the last line — the pin,
 * "Corrected", who reads it (the lock of an office note, the mail, the globe, the tablet), the time or "Sending · Undo (7)", and our
 * email's delivery mark (grey ticks, never "read"). An office note is the one yellow on either side, said in words too (R17). The
 * system's own office line is a centred pill (no menu). An article named by writer, audience and time for screen readers.
 * pt-w1 W1.1 (lane pt-, S2): the row itself — the article, the tile, the bubble, the quote, the files, the words, what is counted, the
 * foot, the menu — is `MessageRow`, the same in both doors; the card keeps every office line and fills the row's slots with them.
 */
export function MessageCard({
  message,
  context,
  actions,
  readOnly = false,
  run,
  flash = null,
}: {
  message: CardMessage
  context: CardContext
  actions?: CardActions
  readOnly?: boolean
  /** tw- W1.2: its place in the run (the feed's); alone: a run of its own. */
  run?: RunPlace
  /** tw- W1.3: the row lights up after a jump (FLASH_MS), then says it ended. */
  flash?: { readonly seq: number; readonly onEnd: () => void } | null
}) {
  const t = useT('record-thread-card')
  const frameWords = useT('record-frame') // F-SA-265: the record frame's door words (loaded by the frame around a record page)
  const locale = useLocale()
  const intl = INTL_LOCALE[locale]

  const party = context.partyName || t('side.theParty')
  const who = authorWords(message)
  // Session 5 N23 (picture office-bridge): in a chat with the floor the office reads the floor person's real name, and what the customer sees.
  const panelPlace = usePanelPlace()
  const bridge = panelPlace?.bridge ?? null
  const real = (message.authorFaceKey ? bridge?.names.get(message.authorFaceKey) : undefined) ?? null
  const author = real ? real.name : 'text' in who ? who.text : t(who.key)
  const time = timeOf(message.at, locale)
  const labelled = run?.showReader !== false // who reads it, in words, once per change of reader
  const place: RunPlace = run ?? { side: message.mine ? 'mine' : 'others', first: true, last: true, showName: !message.mine }
  // owb-f1d: a quiet line (a known event key) is the system's line too — "Bea Esempio added a line", from its key, never its stored body.
  const quiet = officeQuietLineOf(message.event, t, message.mine === true, locale) // owr-s1-4: "You added a line: …" (look r10); owr-s1-c6: its days
  const inPanel = panelPlace !== null // owr-s1-14
  const system = (message.kind === 'note' && message.authorKind === 'SYSTEM') || quiet !== null
  // B-TH-255 (T3-F14): an erased message says why its words are gone; a message that only carries files draws no empty body.
  const body = bodyKind(message)
  const { text, quoted } = body === 'text' ? splitQuoted(message.body, message.kind) : { text: '', quoted: null }
  const skipped = skippedLine(message.skipped)
  const files = cardFiles(message.files, context.canReadFiles, true, { hidden: message.hiddenFiles ?? 0, sheets: message.lockedSheets ?? 0, priced: message.lockedPriced ?? 0 /* B-CP-014 */ })
  // F-SA-261: none read-only. tw- W2.2: ONE order; a row whose door the host does not give is not drawn.
  // tw- W2.5: read only (All of <Customer>), the card's own small menu: Answer in its thread · Copy text · Copy link, each by its door.
  const menu = readOnly
    ? message.outbox
      ? []
      : READ_ONLY_MENU.filter((action) => Boolean(actions?.[READ_ONLY_DOOR[action]!]) && (action !== 'copyText' || copyTextOf(message) !== null))
    : cardActions(message, context).filter((action) => !DOOR_OF[action] || Boolean(actions?.[DOOR_OF[action]!]))
  const failed = message.outbox?.state === 'failed'
  const sending = message.outbox?.state === 'sending'
  const waiting = !readOnly && message.outbox?.state === 'waiting'
  const label = t('label', { author, audience: t(audienceKey(message), { party }), time })
  const tone = (message.senderKey ? context.tones?.get(message.senderKey) : undefined) ?? senderTone((real ? message.authorFaceKey : null) ?? message.senderKey) // tw- fx2 (G-7); session 5 N23: a floor person by their face key
  const cls = ['fw-rt-msg', `is-${message.kind}`, body === 'erased' ? 'is-erased' : '', sending ? 'is-pending' : '', failed ? 'is-failed' : '', system ? 'is-system' : `is-${place.side}`, place.first ? 'is-start' : ''].filter(Boolean).join(' ')
  // tw- W1.3: the jump's flash on the whole row — the one named constant, cleared when its animation ends (pt-w1: MessageRow's rowFlash).
  const lit = rowFlash(flash)

  // ── the system's own office line: one centred pill, no menu (10-design §9 "A system note: a pill") ──────────────────
  if (system) {
    const sideLines = !readOnly && message.change && changeShown(message.change, actions)
    return (
      <article className={cls} id={`message-${message.id}`} data-message-id={message.id} data-feed-item={message.id} tabIndex={-1} aria-label={label} {...lit}>
        <div className="fw-rt-sys">
          <p className="fw-rt-sys-line">
            {/* owb-f1d: a quiet line is shared with the customer — no lock (the lock says "office only"). */}
            {quiet === null ? <Lock size={13} className="fw-rt-lock" aria-hidden /> : null}
            {/* owr-s1-14 (look r10; prototype chat.js:69 `ic(m.evs ? 'history' : 'users')`, v2.css:687 icon 12): in the chat panel a quiet line
                starts with its icon — a person added or taken out: people; a change of the order: history. */}
            {quiet !== null && inPanel ? message.event?.key === 'quiet.personAdded' || message.event?.key === 'quiet.personTakenOut' ? <Users size={12} className="fw-rt-sys-ic" aria-hidden /> : <History size={12} className="fw-rt-sys-ic" aria-hidden /> : null}
            <span className="fw-rt-sys-text">{quiet ?? message.body}</span>
            <time dateTime={message.at}>{time}</time>
          </p>
          {sideLines && message.change ? <ChangeLine messageId={message.id} change={message.change} actions={actions} /> : null}
        </div>
      </article>
    )
  }

  // ── the name line: the person, and their company when it is not the reader's own (P3) ────────────────────────────────
  const hidden = message.authorHidden && !real // session 5 N23: the chat with the floor gives its floor person's real name to the office that keeps it
  const org = hidden
    ? null
    : message.authorKind === 'PARTY'
      ? bridge
        ? t('org.customer')
        : context.partyName === message.author
          ? null // a designer reads the customer's name in place of the person's: once is enough
          : context.partyName
      : message.authorKind === 'WORKER' && !message.room
        ? real
          ? t('org.shownAs', { name: real.shownName })
          : t('org.floor')
        : null
  const names = message.mentions.filter((one): one is string => one !== null)

  // ── the office's own lines under the words (pt-w1 W1.1: the row draws the words, what is counted, and the foot in the last line) ──
  const tail: TailLine[] = []
  if (message.amount) {
    const amount = message.amount
    tail.push({
      key: 'amount',
      draw: (foot) => (
        <p className="fw-rt-bline fw-rt-amount">
          <Lock size={13} className="fw-rt-lock" aria-hidden />
          <span>{t('amount.line', { amount: amountWords(amount, intl) })}</span>
          {foot}
        </p>
      ),
    })
  }
  // F-SA-244: their ask's live chip and Answer…; a change's line: its Still to do, when the floor and the workshop were told.
  if (!readOnly && message.ask) {
    const ask = message.ask
    tail.push({ key: 'ask', draw: (foot) => <AskLine ask={ask} foot={foot} /> })
  }
  if (!readOnly && message.change && changeShown(message.change, actions)) {
    const change = message.change
    tail.push({ key: 'change', draw: (foot) => <ChangeLine messageId={message.id} change={change} actions={actions} foot={foot} /> })
  }
  // ── the office's own lines at the end (after what the reader may not open, which the row counts) ──
  const end: TailLine[] = []
  // A mail of theirs that one of us put in by hand: their words, and for good who brought them.
  if (message.broughtBy && !message.deleted) {
    const by = message.broughtBy.name
    end.push({
      key: 'brought',
      draw: (foot) => (
        <p className="fw-rt-bline is-quiet" role="note">
          <Mail size={13} aria-hidden />
          <span>{message.broughtByMe ? t('brought.you') : by ? t('brought.by', { name: by }) : t('brought.nobody')}</span>
          {foot}
        </p>
      ),
    })
  }
  // B-TH-255 (T3-F15): what an inbound mail brought that was not kept, by name and why (office only; never a signature logo).
  if (skipped) {
    end.push({
      key: 'skipped',
      draw: (foot) => (
        <p className="fw-rt-bline is-quiet fw-rt-skipped" role="note">
          <FileX size={13} aria-hidden />
          <span>{t('skipped.line', { count: skipped.count, files: skipped.items.map((item) => t('skipped.item', { name: item.name, reason: t(item.reasonKey) })).join(', ') })}</span>
          {foot}
        </p>
      ),
    })
  }
  // Session 5 N23 (B2 § 9): a floor paper the customer is not given yet, said in words under it.
  if (!readOnly && message.files.some((file) => file.waits === 'brand')) {
    end.push({
      key: 'waits',
      draw: (foot) => (
        <p className="fw-rt-bline is-quiet is-waits" role="note">
          <Clock size={13} aria-hidden />
          <span>{PAPER_WAITS_WORDS.office[locale === 'it' ? 'it' : 'en']}</span>
          {foot}
        </p>
      ),
    })
  }
  const wall = readOnly ? null : (actions?.noteOf?.(message) ?? null)
  if (wall !== null) {
    end.push({
      key: 'wall',
      draw: (foot) => (
        <p className="fw-rt-bline is-quiet">
          {wall}
          {foot}
        </p>
      ),
    })
  }
  const mail = message.email // tw- W2.2: its To · Cc · Subject live in the menu's Email details
  if (mail?.status === 'BOUNCED' || mail?.status === 'COMPLAINED' || mail?.status === 'FAILED') {
    end.push({
      key: 'bounce',
      draw: (foot) => (
        <p className="fw-rt-bline is-bad fw-rt-bounce" role="note">
          <CircleAlert size={13} aria-hidden />
          <span>{mail.status === 'BOUNCED' ? t('bounce.text', { to: mail.to.join(', ') }) : t(mail.status === 'COMPLAINED' ? 'bounce.complained' : 'bounce.failed')}</span>
          {mail.status === 'BOUNCED' && message.bounceTask && (
            <a className="fw-rt-bounce-link" href={message.bounceTask.href}>
              {t('bounce.task')}
            </a>
          )}
          {foot}
        </p>
      ),
    })
  }
  if (!readOnly /* F-SA-261 */ && message.outbox?.state === 'failed') {
    const reason = message.outbox.reason
    end.push({
      key: 'failed',
      draw: (foot) =>
        message.outbox?.state === 'failed' && message.outbox.back ? (
          <NotSentLine reason={reason} onBack={() => actions?.onUndo?.(message.id)} foot={foot} />
        ) : (
          <p className="fw-rt-bline is-bad fw-rt-failline" role="alert">
            <span>{t('outbox.failed', { reason: t(reason) })}</span>
            <Button size="sm" onClick={() => actions?.onRetry?.(message.id)}>
              <RotateCw size={13} aria-hidden /> {t('outbox.retry')}
            </Button>
            {foot}
          </p>
        ),
    })
  }

  // ── the office's own parts of the foot: the follow-up bell, who reads it, Sending · Undo, our email's delivery mark ─────────────
  const delivery = message.kind === 'ours' && mail && !message.outbox && !message.seen ? deliveryMark(mail.status) : null
  const DeliveryIcon = delivery ? DELIVERY_ICON[delivery.icon] : null
  const timeWords = <time dateTime={message.at}>{time}</time>
  const pick = (action: CardAction) => {
    if (action === 'answerThere') actions?.onAnswerThere?.(message.id) // tw- W2.5
    else if (action === 'reply') actions?.onReply?.(message.id)
    else if (action === 'replyPrivately') actions?.onReplyPrivately?.(message.id) // tw- W1.1
    else if (action === 'copyText') actions?.onCopyText?.(message.id)
    else if (action === 'link') actions?.onCopyLink?.(message.id)
    else if (action === 'pin') actions?.onPin?.(message.id) // B-TH-286
    else if (action === 'unpin') actions?.onUnpin?.(message.id) // B-TH-286
    else if (action === 'remind') actions?.onRemind?.(message.id)
    else if (action === 'task') actions?.onTask?.(message.id)
    else if (action === 'answer' && message.ask) actions?.onAnswer?.(message.ask.requestId) // F-SA-244
    else if (action === 'correct') actions?.onCorrect?.(message.id)
    else if (action === 'emailDetails') actions?.onEmailDetails?.(message.id)
    else if (action === 'useOn') actions?.onUseOn?.(message.id)
    else if (action === 'delete') actions?.onDelete?.(message.id) // owr-s1-5
    else if (action === 'whatItSaid') actions?.onWhatItSaid?.(message.id) // owr-s1-5
  }

  // Session 5 N23: a waiting paper's button at the end of its row; a floor person has no profile (the server answers 404), so no face button.
  const noProfile = message.authorKind === 'WORKER' && (message.room === true || isFloorFaceKey(message.authorFaceKey ?? ''))
  const fileDoor = !readOnly && actions?.onShowFile && message.files.some((file) => file.waits && file.mayShow) ? actions.onShowFile : null
  // Next round PR-11 (D2 = A): the way back — a paper Show let through, for the same people (the server's `mayHide` on each file).
  const hideDoor = !readOnly && actions?.onHideFile && message.files.some((file) => file.mayHide) ? actions.onHideFile : null
  const rowActions: RowActions | undefined =
    noProfile || fileDoor || hideDoor
      ? {
          ...actions,
          ...(noProfile ? { onFace: undefined } : {}),
          ...(fileDoor || hideDoor
            ? {
                fileEnd: (file) =>
                  fileDoor && file.waits && file.mayShow ? (
                    <Button size="sm" className="fw-rt-filedoor" onClick={() => fileDoor(file.id, file.waits!)}>
                      {t(`show.${file.waits}`)}
                    </Button>
                  ) : hideDoor && file.mayHide ? (
                    <Button size="sm" className="fw-rt-filedoor" onClick={() => hideDoor(file.id, file.mayHide!)}>
                      {t(`hide.${file.mayHide}`)}
                    </Button>
                  ) : null,
              }
            : {}),
        }
      : actions

  // pt-w1 W1.1: the row both doors draw — the message's OWN links (R1), its files as this reader sees them, the office's lines in its slots.
  return (
    <MessageRow
      message={{
        id: message.id,
        at: message.at,
        kindClass: message.room ? 'is-room' : `is-${message.kind}${message.floor ? ' is-floor' : ''}${real ? ' is-bridged' : ''}`,
        ariaLabel: label,
        who: author,
        face: hidden ? null : real ? real.name : message.author,
        org,
        tone,
        words: body === 'erased' ? 'erased' : body === 'text' ? { text, quoted } : null,
        names,
        atMe: message.atMe ?? null, // owr-s1-7b
        pending: sending,
        waits: waiting,
        failed,
        corrects: message.corrects,
        replyTo: message.replyTo,
        correctedBy: message.correctedBy,
        files,
        pinned: message.pinned,
        // owr-s1-5 (5.4, C3): deleted for everyone; no grey ticks on a quiet line or where our mail's own delivery mark speaks.
        deleted: Boolean(message.deleted),
        // A mail's own mark speaks until the customer opens the chat.
        system: system || (delivery !== null && !message.seen),
        seen: message.seen ? t('foot.seen', { party }) : null,
        oks: message.oks ?? null,
        offerOk: message.offerOk === true,
      }}
      context={context}
      actions={rowActions}
      run={place}
      flash={flash}
      readOnly={readOnly}
      menu={{ rows: menu, onPick: pick, answerHref: message.ask ? (actions?.answerHref?.(message.ask.requestId) ?? null) : null, more: readOnly ? [] : (actions?.moreOf?.(message) ?? []) }}
      // F-SA-265: a message about a part of its record (a line, a shipment…) jumps back to its row on the page.
      top={
        <>
          {/* owr-s1-5 (5.5; prototype chat.js :60-63): a floor note of the order's work order — the orange bubble's tag. */}
          {message.floor && labelled ? (
            <span className="fw-rt-waud is-orange">
              <Factory size={11} aria-hidden />
              {/* owr-s5-f4 (row 8): the server sends the basket's card code; the words write "B-" and its running part ("B-0405"), never "B-BN-…" */}
              {message.floor.basketCode ? t('floor.tagBasket', { code: basketRefOf(message.floor.basketCode) }) : t('floor.tag')}
            </span>
          ) : null}
          {/* owr-s1-c3 (finish audit CHAT row 6; prototype chat.js:62 `waud`): an office note's yellow tag "Office note" with its lock. */}
          {message.kind === 'note' && !message.floor && !message.forFloor && !message.room && labelled ? (
            <span className="fw-rt-waud is-yellow">
              <Lock size={11} aria-hidden />
              {t('mark.noteTag')}
            </span>
          ) : null}
          {/* Session 5 N24: what a floor post is — "Update" · "Question", over its words. */}
          {message.floorKind ? <KindTag kind={message.floorKind} label={FLOOR_KIND_WORDS[message.floorKind][locale === 'it' ? 'it' : 'en']} /> : null}
          {!readOnly && message.about && actions?.onShowOnPage && (
            <button type="button" className="fw-rt-about" onClick={() => actions.onShowOnPage?.(message.id)}>
              <Layers size={12} aria-hidden />
              {frameWords('discuss.showOnPage')}
            </button>
          )}
        </>
      }
      lines={{ words: tail, end }}
      foot={{
        /* tw- W2.2 (10-design §2 "Foot"): the reader's own follow-up on their message — a bell, for its sender only. */
        start: message.followUp && message.mine && <FootIcon className="fw-rt-followup" word={t('foot.followUp', { date: formatDate(message.followUp.at, { locale }) })} icon={<Bell size={13} aria-hidden />} />,
        marks: footMarks(message, { inPanel, labelled: labelled && message.kind === 'note' && !message.room && (Boolean(message.floor) || !message.forFloor) }).map((mark) => { // owr-s1-c3 (row 7): the chat panel's foot = time + lock + ticks
          const Icon = MARK_ICON[mark.icon]
          return <FootIcon key={mark.key} className={mark.icon === 'lock' ? 'fw-rt-lock' : undefined} word={t(mark.key)} icon={<Icon size={13} aria-hidden />} />
        }),
        time:
          !readOnly /* F-SA-261 */ && mail && showsUndo(message, context.now ?? Date.now()) ? (
            <UndoFoot until={Date.parse(mail.undoUntil!)} start={context.now} onUndo={actions?.onUndo ? () => actions.onUndo?.(message.id) : undefined} done={timeWords} />
          ) : waiting && message.outbox?.state === 'waiting' ? (
            <UndoFoot until={message.outbox.until} start={context.now} onUndo={actions?.onUndo ? () => actions.onUndo?.(message.id) : undefined} done={<span>{t('outbox.sending')}</span>} />
          ) : sending ? (
            <span>{t('outbox.sending')}</span>
          ) : (
            timeWords
          ),
        end: delivery && DeliveryIcon && mail && <FootIcon className={delivery.tone === 'bad' ? 'is-bad' : 'is-ok'} word={t(`delivery.${mail.status}`)} icon={<DeliveryIcon size={13} aria-hidden />} />,
      }}
    />
  )
}

// ── F-SA-244 ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A change's line draws when it has something to say (a chip, a told time, or the page's Who was told door). */
const changeShown = (change: CardChange, actions: CardActions | undefined): boolean => Boolean(changeChip(change) || change.floorAt || change.workshopAt || actions?.onWhoWasTold)

/** "Request · waiting on us · Answer…" under the customer's ask (the chip lives: it reads the request as the page reads it now). */
function AskLine({ ask, foot }: { ask: CardAsk; foot?: ReactNode }) {
  const t = useT('record-thread-card')
  const chip = askChip(ask)
  // tw- W2.2 (10-design §12 home 38): the chip in the bubble; Answer… is a row of the message's menu.
  return (
    <p className="fw-rt-details fw-rt-change">
      <Pill tone={chip.tone}>{t(chip.key, chip.params)}</Pill>
      {foot}
    </p>
  )
}

/** "Still to do: 2 · Told the floor at 10:42 · Told the workshop at 10:44 · Who was told…" under a change's line (never who read it). */
function ChangeLine({ messageId, change, actions, foot }: { messageId: string; change: CardChange; actions?: CardActions | undefined; foot?: ReactNode }) {
  const t = useT('record-thread-card')
  const locale = useLocale()
  const chip = changeChip(change)
  const onStill = actions?.onStillToDo
  const onTold = actions?.onWhoWasTold
  if (!changeShown(change, actions)) return null
  return (
    <p className="fw-rt-details fw-rt-change">
      {chip && chip.door && onStill ? (
        <Button size="xs" variant="warning" onClick={() => onStill(messageId)}>
          {t(chip.key, chip.params)}
        </Button>
      ) : chip ? (
        <Pill tone={chip.tone}>{t(chip.key, chip.params)}</Pill>
      ) : null}
      {change.floorAt && <span>{t('change.floor', { time: timeOf(change.floorAt, locale) })}</span>}
      {change.workshopAt && <span>{t('change.workshop', { time: timeOf(change.workshopAt, locale) })}</span>}
      {onTold && (
        <Button size="xs" variant="link" onClick={() => onTold(messageId)}>
          {t('change.whoWasTold')}
        </Button>
      )}
      {foot}
    </p>
  )
}

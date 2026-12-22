'use client'

import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Ban, Euro, Eye, Factory, Globe, Link2, Lock, Mail, Paperclip, PencilLine, Plus, Ruler, UserPlus, X } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { MentionInput, type MentionInputHandle } from '../../helpers/view/MentionInput'
// owr-s1-7b (7.2): in the chat panel a message the customer reads names the people of the chat (the host's ChatMentions).
import { chatMentionsFor, chatMentionsIn, useChatMentions } from '../../helpers/view/MentionInput'
import { withoutMention } from '../../helpers/model'
import { usePanelPlace } from '../../head/panel-place'
import { useLocale, useT } from '../../../i18n/provider'
import { shortDateOf, dayOf, timeOf } from '../../parts/time'
// B-TH-236: the amount field (B-TH-049) beside the box, price readers only.
import { amountOffered, AMOUNT_CURRENCIES } from '../../helpers/amount'
import { AmountField } from '../../helpers/view/AmountField'
import {
  floorLocked,
  toCustomer,
  audienceName,
  boxState,
  composerModes,
  enterSends,
  floorTooLong,
  FLOOR_TEXT,
  heldReason,
  sendKey,
  switchMode,
  type ComposerContext,
  type ComposerDraft,
  type ComposerMode,
  type SwitchNote,
} from '../model'
// F-SA-282a (B-SA-073): the portal's hold of a text that names another customer, and the writer's tick.
import { draftAfter, namesOtherAsked, withoutLink } from '../model'
// F-SA-265 (Discuss): the chip "About: …" in the box's audience words, removable.
import { aboutWords, withAsk, withoutAbout } from '../model'
// F-CP-147 (B-CP-020): the API held words that look like a price — the box warns (no amount repeated) and Send becomes "Send anyway".
import { namesPriceAsked } from '../model'
import { NAMES_PRICE_SEND, namesPriceWords } from '../../send-check/model'
// pt-w1 W1.2 (lane pt-, S3): the ONE row both doors draw — the bar, the chips, the box slot, Send, the counter; the keys; the box's growth.
import { ComposerHeld, ComposerRow, composerKeys, LinkBar, ReplyLine, useBoxGrow } from './ComposerRow'
// owr-s1-5 (5.2, 5.3, 5.5): the voice note (the app's ONE recorder), the camera, the three audience chips and the hint line.
import { audienceOf, audiencesOf, AUDIENCE_TONE, draftForAudience, hintKey, voiceAudienceOf, type Audience } from '../model'
import { isFloorReadRoom } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { roomDraft } from '../model'
import { showsMic } from '../../voice/model'
import { useComposerVoice } from '../../voice/view/VoiceBar'
import type { VoiceTake } from '../../../voice'
import { CameraButton } from '../../attachments/view/AttachmentTray'
// owr-s1-13 (look r8): Saved replies leave the box (the design has no icon in it) — the paperclip's row and "/" open them.
import { RepliesInBoxContext } from '../../helpers/view/SavedReplies'
import '../../parts/parts.css'
import '../composer.css'

export interface ComposerProps {
  context: ComposerContext
  draft: ComposerDraft
  /** Notes from the last switch ("Mentions stay in office notes: …"). */
  notes?: readonly SwitchNote[]
  /** The tray's or the recipients' reason Send waits, in words ("Waiting for 2 files"), or null. */
  extraHeld?: string | null
  /** The draft carries files (a message of files alone may go). */
  hasFiles?: boolean
  sending?: boolean
  /** Reply mode: To, Cc and Subject (B-TH-207). */
  recipients?: ReactNode
  /** The files of the message (B-TH-206). */
  tray?: ReactNode
  /** Lines under the box: an office-only file in a reply, the e-mail limit (B-TH-206). */
  lines?: ReactNode
  /** The paper clip (B-TH-206); without it the box takes no files. tw- W2.3: a design case's own "+"; the thread passes `plus`. */
  clip?: ReactNode
  /** tw- W2.3 (10-design §10): the "+" with the files' rows (ClipMenu) and the composer's own rows after them. */
  plus?: (more: readonly MenuItemDef[]) => ReactNode
  /** tw- W2.3: the Follow up chip (B-TH-289) — in the chips row, on a message to the customer. */
  followUp?: ReactNode
  /** "Now" for the closed line's date (ISO). */
  now?: string
  onDraft: (draft: ComposerDraft, notes: readonly SwitchNote[]) => void
  onSend: () => void
  onReopen?: () => void
  onMakeCustomer?: () => void
  /** Esc in the box: the focus goes back to the feed, the text stays. */
  onEscape?: () => void
  /** Files dropped or pasted on the box. */
  onFiles?: (files: File[]) => void
  /** owr-s1-c1: the camera's photo — sent at once in a chat (RecordThread's onFilesNow); absent: onFiles. */
  onFilesNow?: (files: File[]) => void
  /** A line in the foot: "Draft kept on this device · saved 10:42" (TH-1c's DraftLine). */
  hint?: ReactNode
  /** B-TH-300: Saved replies (TH-1c's B-TH-208) — tw- W2.3: an icon inside the box; "/" in an empty box and "+ › Saved replies" open it. */
  helpers?: ReactNode
  /** B-TH-283 (B-TH-083): files dropped on the box's "measurement sheet" side go up ticked as measurement sheets. */
  onSheets?: (files: File[]) => void
  /**
   * owr-s1-5 (5.2): a voice note recorded in the composer (the chat's 120 s) — the host uploads it for the chip's audience (an office note:
   * OFFICE; the portal: PARTNER) and sends it. Absent: no mic.
   */
  onVoice?: (take: VoiceTake, audience: 'OFFICE' | 'PARTNER') => void
  /**
   * owr-s1-5: the @ slot of the writing row. owr-s1-7b: absent, the chat panel's own @ button stands there while the box writes a message
   * the customer reads (the host's ChatMentions).
   */
  mention?: ReactNode
  /** owr-s1-5 (5.5): "Which work order?" — the floor note waits for one of the order's work orders (the ONE bar). */
  floorPick?: { readonly options: readonly { readonly id: string; readonly label: string }[]; readonly onPick: (workOrderId: string) => void; readonly onCancel: () => void } | null
}

/** owr-s1-5 (5.5): each audience chip's icon — Eye (Customer sees it), Lock (Office note), Factory (For the floor). */
const AUDIENCE_ICON = { customer: Eye, office: Lock, floor: Factory } as const

/** The icon of each audience: the lock for an Office note, the mail for a reply, the globe for the portal (B-TH-237). */
const MODE_ICON = { note: Lock, reply: Mail, portal: Globe } as const

/**
 * The composer (B-TH-205, T5; tw- W2.3 THE THREAD REBUILD, 10-design §10, S9; P0-B2, D5, Z3): at rest ONE row — "+" (Document · Photos
 * · From this record · Saved replies · Amount · For the floor) · the audience chip (a menu of radio rows: Office note · Reply to X by
 * email · In X's portal) · the box (one line, growing to about 8 lines, never 0 px tall) · the Send arrow (its name says who reads it:
 * `send.*`). The chips (Follow up, Amount, For the floor, About) take a row of their own above; the email's To · Cc · Subject one
 * line above them. ONE bar above at a time: a hold, the reply or the correction, a switch note. Enter sends and Shift+Enter makes a
 * new line — never in Reply to N (⌘/Ctrl+Enter there: no Undo for N records), never while the @ list is open; Esc leaves the box
 * with the text kept. Closed and read-only are one line. Key hints only in the head's key list (its ⓘ; in the panel its ⋮ row). Draws its model; the container keeps the draft.
 */
export function Composer(props: ComposerProps) {
  const { context, notes = [], sending = false } = props
  const room = isFloorReadRoom(context.recordType) // session 5 N24: "Floor · everybody", a team's room
  const draft = roomDraft(context, props.draft)
  const bridge = usePanelPlace()?.bridge ?? null // session 5 N23: a chat with the floor
  const t = useT('record-thread-composer')
  const sendWords = useT('record-thread-send') // F-CP-147
  const cardWords = useT('record-thread-card') // tw- W2.3: the reply bar's "You"
  const attachWords = useT('record-thread-attach') // tw- W2.3: the "+"'s name
  const helperWords = useT('record-thread-helpers') // tw- W2.3: "+ › Saved replies"
  const locale = useLocale()
  const heldId = useId()
  const boxRef = useRef<HTMLDivElement>(null)
  const mention = useRef<MentionInputHandle>(null)
  const [dragging, setDragging] = useState(false)
  // B-TH-283: which side of the box a drag is over (the right side files them as measurement sheets).
  const [dropSide, setDropSide] = useState<'files' | 'sheets'>('files')
  const [announce, setAnnounce] = useState('')
  const lastMode = useRef(draft.mode)
  // owr-s1-5 (5.2): the chat's recording (the app's ONE recorder; 120 s); the note goes to the chip's audience.
  // The designer's wall: a voice note for the customer cannot wait for the office's look, so there is no mic there.
  const passOn = context.passOn === true && draft.mode === 'portal'
  const wall = useT('designer-contact')
  const voiceTo = passOn ? null : voiceAudienceOf(draft)
  const voice = useComposerVoice(props.onVoice && voiceTo ? (take) => props.onVoice?.(take, voiceTo) : undefined)

  const state = boxState(context)
  const modes = composerModes(context)
  const party = audienceName(context)
  const prospect = !context.party && context.prospect ? context.prospect : null
  // owr-s1-7b (7.2): in the chat panel, for THIS chat, a message the customer reads names the chat's people (office notes keep theirs).
  const inPanel = usePanelPlace() !== null
  const hostChat = useChatMentions()
  const chat = inPanel && draft.mode === 'portal' ? chatMentionsFor(hostChat, { type: context.recordType, id: context.recordId }) : null
  // owr-s1-13 (look r8, r9): the chat's round @ button stands on an Office note too (it opens today's office list there, never the chat's).
  const panelChat = inPanel ? chatMentionsFor(hostChat, { type: context.recordType, id: context.recordId }) : null
  const [listOpen, setListOpen] = useState(false)
  const named = chat ? chatMentionsIn(draft.body, chat) : []
  const mentionMode = draft.mode === 'note' ? 'note' : chat ? 'chat' : 'reply'
  const held = heldReason(draft, context, { sending, hasFiles: props.hasFiles })
  const heldText = held ? t(held.key, held.params) : (props.extraHeld ?? null)
  const length = [...draft.body].length

  // tw- W2.3 (P0-B2): the box grows with the text from one line to about 8 lines, then scrolls inside; its floor is ONE line
  // (composer.css owns the height rule: never 0 px — a measured 0 is never written back). pt-w1 W1.2: ComposerRow's useBoxGrow.
  useBoxGrow(boxRef, draft)

  // The new audience is read out in the hint line's words (owr-s1-5: "The customer reads this.").
  const audience: Audience = audienceOf(draft)
  const lastAudience = useRef(audience)
  useEffect(() => {
    if (lastMode.current === draft.mode && lastAudience.current === audience) return
    lastMode.current = draft.mode
    lastAudience.current = audience
    setAnnounce(passOn ? wall('composer.hint', { customer: party }) : t(hintKey(audience)))
  }, [draft.mode, audience, t])

  if (state === 'closed') {
    const closed = context.closed ?? null
    return (
      <ComposerHeld icon={<Lock size={16} aria-hidden />}>
        <span>
          {closed?.by && closed.at
            ? t('box.closed', { who: closed.by, date: shortDateOf(closed.at, locale, dayOf(props.now ?? new Date().toISOString())) })
            : t(bridge ? 'box.closedChat' : 'box.closedPlain')}
        </span>
        {context.can.manage && props.onReopen && !bridge && <span aria-hidden="true">·</span>}
        {/* Session 5 N23: a chat with the floor is opened again by the person who opened it too (the head's words). */}
        {(context.can.manage || bridge?.mine) && props.onReopen && (
          <Button size="sm" onClick={props.onReopen}>
            {t(bridge ? 'box.openAgain' : 'box.reopen')}
          </Button>
        )}
      </ComposerHeld>
    )
  }
  if (state === 'noRight') {
    return (
      <ComposerHeld icon={<Ban size={16} aria-hidden />}>
        <span>{t('box.noRight')}</span>
      </ComposerHeld>
    )
  }

  // F-SA-282a: a change of the words lets the portal's hold and the tick go (the API checks the new words again).
  const change = (next: Partial<ComposerDraft>) => props.onDraft(draftAfter(draft, next), notes)
  const setMode = (mode: ComposerMode) => {
    const switched = switchMode(draft, mode, context.people)
    props.onDraft(switched.draft, switched.notes)
    mention.current?.focus()
  }

  const send = () => {
    if (heldText) {
      setAnnounce(heldText)
      return
    }
    props.onSend()
  }

  // tw- W2.3 (D5, Z3): Enter sends, Shift+Enter a new line; in Reply to N (context.many) only ⌘/Ctrl+Enter sends (N records, no Undo).
  // The @ list takes its own Enter first (MentionInput). "/" in an empty box opens Saved replies. pt-w1 W1.2: ONE rule (composerKeys).
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) =>
    composerKeys(
      event,
      { enterSends: enterSends(context), body: draft.body },
      {
        send,
        escape: () => {
          // tw- fx2 (walk G-12): Esc drops the reply (or correction) bar and the focus stays in the box; with no bar it leaves the box.
          if (link) dropLink()
          else props.onEscape?.()
        },
        slash: openReplies,
      },
    )
  /** Opens Saved replies (its own menu inside the box); false when there is none. */
  const openReplies = (): boolean => {
    const trigger = boxRef.current?.querySelector<HTMLButtonElement>('.fw-rt-cx-helpers .nds-menu-wrap > button')
    trigger?.click()
    return Boolean(trigger)
  }

  const takesFiles = Boolean(props.onFiles)
  const sheetSide = (event: DragEvent<HTMLDivElement>): 'files' | 'sheets' => {
    if (!props.onSheets) return 'files'
    const box = event.currentTarget.getBoundingClientRect()
    return box.width > 0 && event.clientX > box.left + box.width * 0.6 ? 'sheets' : 'files'
  }
  const onDrag = (event: DragEvent<HTMLDivElement>, on: boolean) => {
    if (!takesFiles || !event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    setDragging(on)
    setDropSide(sheetSide(event))
  }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!takesFiles) return
    event.preventDefault()
    setDragging(false)
    const files = [...(event.dataTransfer?.files ?? [])]
    if (files.length === 0) return
    if (sheetSide(event) === 'sheets' && props.onSheets) props.onSheets(files)
    else props.onFiles?.(files)
  }
  // B-TH-236: what the message answers or corrects, said above the box with × to let it go.
  const link = draft.link ?? null
  // tw- fx2 (walk G-24): × on a reply bar puts the audience back to what it was before Reply (the safe default); a correction's × as before.
  const dropLink = () => {
    const next = withoutLink(draft, modes, context.people)
    props.onDraft(next.draft, next.notes ?? notes)
  }
  const amount = !room && amountOffered(draft.mode, context.can.price)
  const lockedFloor = floorLocked(draft)

  const modeWords = (mode: ComposerMode) => (mode === 'note' ? t('mode.note') : mode === 'portal' ? t('mode.portal', { party }) : t(prospect ? 'mode.replyProspect' : 'mode.reply', { party }))
  const sendLabel = passOn ? wall('composer.send') : namesPriceAsked(draft) ? sendWords(NAMES_PRICE_SEND) /* F-CP-147 */ : t(sendKey(draft.mode), { party })
  // ── the "+" rows after the files' (10-design §10): Saved replies · Amount (price grain) · For the floor (work orders) ──
  const more: MenuItemDef[] = [
    ...(props.helpers ? [{ id: 'replies', label: helperWords('replies.label'), onSelect: () => void openReplies() }] : []),
    ...(amount && draft.amount === undefined ? [{ id: 'amount', label: t('amount.add'), icon: <Euro size={14} aria-hidden />, onSelect: () => change({ amount: '', currency: draft.currency ?? AMOUNT_CURRENCIES[0] }) }] : []),
    // owr-s1-5 (5.5): "For the floor" left this menu for its audience chip.
  ]
  const plus = props.plus ? props.plus(more) : props.clip ? props.clip : more.length > 0 ? <Menu className="fw-rt-clip-menu" label={<Plus size={16} aria-hidden />} items={more} triggerProps={{ 'aria-label': attachWords('clip.label'), className: 'nds-btn quiet sm icon' }} /> : null

  // ── ONE bar above the box (10-design §10): a hold first (it must be answered to send), then the reply or the correction, then a
  // switch note; the counter near the limit and the floor's length rule ride on it. ──
  const quote = link?.kind === 'reply' ? link.quote : undefined
  const floorPick = props.floorPick ?? null
  const bar = floorPick ? (
    // owr-s1-5 (5.5): the order has several open work orders — the floor note goes to the one picked.
    <div className="fw-rt-cx-bar is-held fw-rt-cx-floorpick" role="group" aria-label={t('floor.pick')}>
      <p className="fw-rt-cx-line">{t('floor.pick')}</p>
      <span className="fw-rt-cx-picks">
        {floorPick.options.map((option) => (
          <Button key={option.id} size="sm" onClick={() => floorPick.onPick(option.id)}>
            <Factory size={13} aria-hidden /> {option.label}
          </Button>
        ))}
        <Button size="sm" variant="quiet" className="icon" aria-label={t('floor.pickCancel')} onClick={floorPick.onCancel}>
          <X size={13} aria-hidden />
        </Button>
      </span>
    </div>
  ) : namesOtherAsked(draft) ? (
    // F-SA-282a (B-SA-073): the API held the text — it names another customer of ours (never whom): the tick, and what it means.
    <div className="fw-rt-cx-bar is-held fw-rt-cx-tick">
      {heldText && <p className="fw-rt-cx-line">{heldText}</p>}
      <Checkbox label={t('namesOther.tick')} checked={draft.namesNoOtherCustomer === true} onChange={(event) => change({ namesNoOtherCustomer: event.target.checked })} />
      <p className="fw-rt-cx-line">{t('namesOther.hint')}</p>
    </div>
  ) : namesPriceAsked(draft) ? (
    // F-CP-147 (the money wall L3; Owner O5): these words look like a price — warned once, never blocked; the text stays.
    <p className="fw-rt-cx-bar is-held fw-rt-cx-warn" role="status">
      <Euro size={14} aria-hidden />
      <span>{sendWords(namesPriceWords(draft.mode).key)}</span>
    </p>
  ) : draft.ask ? (
    // The worker's question these words answer: its basket, never "Which work order?".
    <LinkBar label={t('ask.label')} drop={{ label: t('ask.drop'), onDrop: () => props.onDraft(withAsk(draft, null), []) }}>
      <ReplyLine who={t('ask.who')} line={[draft.ask.basket, draft.ask.what].filter(Boolean).join(' · ')} />
    </LinkBar>
  ) : link ? (
    <LinkBar
      tone={quote?.tone}
      label={link.kind === 'reply' ? t('link.replying', { who: link.who ?? t('link.someone'), when: shortDateOf(link.at, locale, dayOf(props.now ?? new Date().toISOString())) }) : undefined}
      drop={{ label: t(link.kind === 'reply' ? 'link.dropReply' : 'link.dropCorrect'), onDrop: dropLink }}
    >
      {link.kind === 'reply' ? (
        <ReplyLine who={quote ? (quote.you ? cardWords('quote.you') : (quote.name ?? t('link.someone'))) : (link.who ?? t('link.someone'))} line={quote?.line} />
      ) : (
        <span className="fw-rt-cx-quote is-correct">
          <PencilLine size={13} aria-hidden />
          <span>{t(`link.correcting.${link.way ?? draft.mode}`, { time: timeOf(link.at, locale), party })}</span>
        </span>
      )}
    </LinkBar>
  ) : notes.length > 0 ? (
    <div className="fw-rt-cx-bar fw-rt-cx-notes" role="status">
      {notes.map((note) => (
        <p key={note.key} className="fw-rt-cx-line">
          {t(note.key, note.params)}
        </p>
      ))}
    </div>
  ) : heldText && held?.key !== 'held.empty' ? (
    <p className="fw-rt-cx-bar is-held" id={heldId}>
      {heldText}
    </p>
  ) : null

  // ── the chips row (Follow up, Amount, For the floor, About): only when one is on (P6: at rest the composer is one row) ──
  const about = aboutWords(draft)
  // ── owr-s1-5 (5.5; prototype chat.js :131, AUD ui.js:98, css v2.css :572-574): the three audience chips above the writing row —
  // Customer sees it (emerald; its two ways, e-mail · portal, as a small menu when both are offered) · Office note (yellow) · For the floor
  // (orange, an order chat only). R / N still switch (keyMode). A floor note that corrects a floor note keeps the floor chip (locked). ──
  const audiences = audiencesOf(context, modes)
  const pick = (next: Audience) => {
    if (lockedFloor && next !== 'floor') return
    const made = draftForAudience(draft, next, modes, context.people, context.recordType === 'SalesOrder')
    props.onDraft(made.draft, made.notes)
    mention.current?.focus()
  }
  const customerWays = modes.filter((mode) => mode === 'reply' || mode === 'portal')
  const audienceChip = (one: Audience) => {
    const Icon = AUDIENCE_ICON[one]
    const pressed = audience === one
    const cls = `fw-rt-cx-audp is-${AUDIENCE_TONE[one]}`
    const title = one === 'floor' ? `${t('floor.on', { record: context.recordLabel, limit: FLOOR_TEXT })}${lockedFloor ? ` ${t('floor.locked')}` : ''}` : undefined
    // owr-s1-13 (look r8; chat.js :131): a plain chip as the design draws it (no ⌄, so the three chips stay on one line at 390 px).
    // Kept, why: the customer's two ways (by e-mail · in the portal) are a working function — only when both are offered, the PRESSED
    // chip opens them as a small menu; a press on the chip while another audience is on picks "Customer sees it" at once (the portal).
    if (one === 'customer' && customerWays.length > 1) {
      return (
        <Menu
          key={one}
          className="fw-rt-cx-audmenu"
          label={
            <>
              <Icon size={12} aria-hidden />
              <span>{t('aud.customer')}</span>
            </>
          }
          items={customerWays.map((mode) => {
            const ModeRowIcon = MODE_ICON[mode]
            return { id: `mode-${mode}`, label: t(mode === 'portal' ? 'modeMenu.portal' : 'modeMenu.reply', { party }), icon: <ModeRowIcon size={14} aria-hidden />, checked: mode === draft.mode, onSelect: () => setMode(mode) }
          })}
          triggerProps={{
            className: cls,
            'aria-pressed': pressed,
            'aria-label': `${t('modeLabel')}: ${t('aud.customer')}${pressed ? ` · ${modeWords(draft.mode)}` : ''}`,
            disabled: lockedFloor,
            onClick: (event) => {
              if (pressed) return
              event.preventDefault()
              pick('customer')
            },
          }}
        />
      )
    }
    return (
      <button key={one} type="button" className={cls} aria-pressed={pressed} title={title} disabled={lockedFloor && one !== 'floor'} onClick={() => pick(one)}>
        <Icon size={12} aria-hidden />
        <span>{one === 'customer' && context.passOn ? wall('composer.aud', { customer: party }) : t(`aud.${one}`)}</span>
        {/* The floor's rule for a screen reader too (a title alone is hover-only). */}
        {title ? <span className="nds-vh">{` ${title}`}</span> : null}
      </button>
    )
  }
  const audienceRow = audiences.length > 1 ? <div className="fw-rt-cx-auds" role="group" aria-label={t('modeLabel')}>{audiences.map(audienceChip)}</div> : null
  const HintIcon = AUDIENCE_ICON[audience]
  const hint = audiences.length > 0 ? (
    <p className={`fw-rt-cx-hint is-${AUDIENCE_TONE[audience]}`}>
      <HintIcon size={12} aria-hidden />
      {passOn ? wall('composer.hint', { customer: party }) : draft.ask ? t('ask.hint') : t(bridge && audience === 'customer' ? 'hint.bridge' : hintKey(audience))}
    </p>
  ) : null

  // The chips row (Follow up, Amount, About): above the writing row, under the audience chips — only when one is on (P6).
  // owr-s1-17 (look r8 r10 r13 F27; lead 2f: prototype chat.js:131-141 draws no "Follow up" under the chips): in the chat PANEL no Follow up
  // chip — the same follow-up stays one press away there: the message menu's Remind on your own message to the customer (the server's
  // ONE rule, th/follow-ups.ts isFollowUp: an AT_TIME reminder on the reader's own message to the customer). The docked thread keeps it.
  const followUp = inPanel ? null : (props.followUp ?? null)
  const chipsOn = (toCustomer(draft.mode) && Boolean(followUp)) || (amount && draft.amount !== undefined) || Boolean(about)
  const chips =
    audienceRow || chipsOn ? (
      <>
        {audienceRow}
        {chipsOn ? (
      <div className="fw-rt-cx-chips">
        {toCustomer(draft.mode) && followUp}
        {amount && draft.amount !== undefined && (
          <AmountField
            value={draft.amount}
            currency={draft.currency ?? AMOUNT_CURRENCIES[0]}
            forFloor={draft.forFloor}
            onChange={(next) => change({ amount: next.amount, currency: next.currency })}
            onRemove={() => {
              const { amount: _amount, currency: _currency, ...rest } = draft
              void _amount
              void _currency
              props.onDraft(rest, notes)
            }}
          />
        )}
        {/* F-SA-265: what the message is about ("About: SO-2026-0142 · line 2"; to the customer its own words), with × to let it go. */}
        {about && (
          <span className="fw-rt-cx-chip fw-rt-cx-about">
            <Link2 size={13} aria-hidden />
            <span>{t('about.chip', { thing: about })}</span>
            <button type="button" className="fw-rt-cx-chip-x" aria-label={t('about.drop')} onClick={() => props.onDraft(withoutAbout(draft), notes)}>
              <X size={12} aria-hidden />
            </button>
          </span>
        )}
      </div>
        ) : null}
      </>
    ) : null
  // owr-s1-5 (5.2): the mic stands where Send stands while the box is empty (an office note or the portal; never a mail, never the floor).
  const mic = props.onVoice && voiceTo && showsMic({ body: draft.body, hasFiles: props.hasFiles, voice: true }) ? { label: t('voice.office.record'), onRecord: voice.start } : null

  return (
    <ComposerRow
      data={{ 'data-mode': draft.mode }}
      bar={bar}
      fields={draft.mode === 'reply' && props.recipients}
      chips={chips}
      plus={plus}
      camera={props.onFiles ? <CameraButton canUpload onFiles={props.onFilesNow ?? props.onFiles} label={t('photo.office')} /> : null}
      mention={
        props.mention ??
        // owr-s1-13 (look r8, r9; chat.js :141 `rbtn atb`): the writing row's round @ in the office composer too — on a message the
        // customer reads (the chat's people) and on an Office note (today's office mentions). None on an e-mail (a mail carries no
        // mention, T5-F05) and none on "For the floor" (a floor note carries words and files only: S1-contract § 4 floor-notes).
        (panelChat && (draft.mode === 'portal' || (draft.mode === 'note' && !draft.forFloor))
          ? panelChat.button({ pressed: listOpen || named.length > 0, onPress: () => (listOpen ? mention.current?.closeMention() : mention.current?.startMention()) })
          : null)
      }
      mic={mic}
      recording={voice.bar}
      box={{
        input: (
          <MentionInput
            ref={mention}
            className="fw-rt-cx-text"
            value={draft.body}
            onChange={(body) => change({ body })}
            people={context.people}
            mode={mentionMode}
            chat={chat}
            onListOpen={setListOpen}
            label={modeWords(draft.mode)}
            rows={1}
            placeholder={t(bridge?.roomy && toCustomer(draft.mode) ? 'placeholderBridge' : room ? 'placeholderFloor' : 'placeholder')}
            aria-describedby={heldText && held?.key !== 'held.empty' && !link && notes.length === 0 ? heldId : undefined}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              if (!takesFiles) return
              const files = [...event.clipboardData.files]
              if (files.length === 0) return
              event.preventDefault()
              props.onFiles?.(files)
            }}
          />
        ),
        ref: boxRef,
        dragging,
        drag: {
          onDragEnter: (event) => onDrag(event, true),
          onDragOver: (event) => onDrag(event, true),
          onDragLeave: (event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
            setDragging(false)
          },
          onDrop,
        },
        // owr-s1-13 (look r8, r9): Saved replies are a working function the design has no icon for — their trigger leaves the box (it
        // stays as the menu's anchor, out of sight and out of the Tab order); the paperclip's "Saved replies" row and "/" open them. A
        // focus coming back to the hidden trigger goes to the box.
        helpers: props.helpers ? <RepliesInBoxContext.Provider value={{ onTriggerFocus: () => mention.current?.focus() }}>{props.helpers}</RepliesInBoxContext.Provider> : undefined,
        tray: props.tray,
        drop: (
          <>
            {dragging && !props.onSheets && (
              <div className="fw-rt-cx-drop" aria-hidden="true">
                <Paperclip size={18} aria-hidden />
                {t(`drop.${draft.mode}`, { party })}
              </div>
            )}
            {dragging && props.onSheets && (
              <div className="fw-rt-cx-drop is-split" aria-hidden="true">
                <span className={dropSide === 'files' ? 'is-on' : ''}>
                  <Paperclip size={18} aria-hidden />
                  {t(`drop.${draft.mode}`, { party })}
                </span>
                <span className={dropSide === 'sheets' ? 'is-on' : ''}>
                  <Ruler size={18} aria-hidden />
                  {t('drop.sheets')}
                </span>
              </div>
            )}
          </>
        ),
      }}
      send={{ label: room || (draft.forFloor && context.recordType === 'SalesOrder') ? t('send.floor') : sendLabel, held: heldText, onSend: send }}
      length={length}
      lines={
        <>
          {!room && draft.forFloor && floorTooLong(draft) && <p className="fw-rt-cx-line">{t('floor.long', { limit: FLOOR_TEXT })}</p>}
          {toCustomer(draft.mode) && prospect && (
            <p className="fw-rt-cx-warn">
              <span>{t('prospect.line', { party: prospect.name })}</span>
              {props.onMakeCustomer && (
                <Button size="sm" onClick={props.onMakeCustomer}>
                  <UserPlus size={13} aria-hidden /> {t('prospect.make')}
                </Button>
              )}
            </p>
          )}
          {hint}
          {/* owr-s1-7b: "You mention:" — a chip per person the text names, × takes the @name out of the text. */}
          {chat && named.length > 0 ? chat.chips({ people: named, onDrop: (person) => change({ body: withoutMention(draft.body, person) }) }) : null}
          {voice.failed && <p className="fw-rt-cx-line">{t('voice.office.failed')}</p>}
          {props.lines}
          {props.hint}
        </>
      }
      announce={announce}
    />
  )
}

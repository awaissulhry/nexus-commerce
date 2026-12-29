'use client'

import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { AtSign, Ban, ChevronDown, CircleAlert, Euro, Eye, Factory, Globe, Link2, Lock, Mail, MessageSquareText, Paperclip, PencilLine, Plus, Ruler, UserPlus, WifiOff, X } from 'lucide-react'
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
  filesStay,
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
import { AskBar, ComposerHeld, ComposerRow, composerKeys, LinkBar, ReaderTabs, ReplyLine, useBoxGrow } from './ComposerRow'
// Who reads it: the tabs on the box and its colour; the voice message (the app's ONE recorder) and the camera.
import { audienceOf, audiencesOf, AUDIENCE_TONE, draftForAudience, hintKey, voiceAudienceOf, type Audience, type VoiceAudience } from '../model'
import { answersFloor, crossedAsked, floorAsks, floorToOf, floorToWords, withoutCrossed, type FloorTo } from '../model'
import { isFloorReadRoom } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { hintName, roomDraft, sameFileAsked, sameFileSaid } from '../model'
import { showsMic } from '../../voice/model'
import { useComposerVoice } from '../../voice/view/VoiceBar'
import type { VoiceTake } from '../../../voice'
import { CameraButton } from '../../attachments/view/AttachmentTray'
// owr-s1-13 (look r8): Saved replies leave the box (the design has no icon in it) — the paperclip's row and "/" open them.
import { RepliesInBoxContext } from '../../helpers/view/SavedReplies'
import '../../parts/parts.css'
import '../composer.css'
import { MailNowLine, type MailOf } from '../../../mail-now/view/MailNowLine'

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
  /** Reply mode, a customer that all companies share: in whose name this mail goes. */
  mail?: MailOf | null | undefined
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
  onVoice?: (take: VoiceTake, audience: VoiceAudience) => void
  /** "They wrote a mail…": a row of the "+", for a mail of the customer that a person puts in. Absent: not offered. */
  onTheirMail?: () => void
}

/** Each reader's icon: the eye (the customer), the lock (the office alone), the factory (the floor). */
const AUDIENCE_ICON = { customer: Eye, office: Lock, floor: Factory } as const

/** The icon of each audience: the lock for an Office note, the mail for a reply, the globe for the portal (B-TH-237). */
const MODE_ICON = { note: Lock, reply: Mail, portal: Globe } as const

/**
 * The office's writing box: the reader stands ON it as a tab and is its colour (the customer by name · Office only · Floor), so nobody
 * writes without seeing who reads it. In it four controls: "+" (a file, this record's files, a saved reply, somebody's name, an amount,
 * by e-mail or in the portal) · the words · the camera · the voice (Send while something stands in it). What must be answered before the
 * words go stands above the tabs, each with the button that solves it: a price for the floor → to the office; words written for the
 * office that now stand in the customer's box → asked once; several works on the floor → whom. The reply, the correction or a note after a
 * change of reader is ONE bar inside the box. Enter sends and Shift+Enter makes a new line — never in Reply to N (⌘/Ctrl+Enter there),
 * never while the @ list is open; Esc leaves the box with the text kept. Closed and read-only are one line. Draws its model; the
 * container keeps the draft.
 */
export function Composer(props: ComposerProps) {
  const { context, notes = [], sending = false } = props
  const room = isFloorReadRoom(context.recordType) // session 5 N24: "Floor · everybody", a team's room
  const draft = roomDraft(context, props.draft)
  const bridge = usePanelPlace()?.bridge ?? null // session 5 N23: a chat with the floor
  const t = useT('record-thread-composer')
  const sendWords = useT('record-thread-send') // F-CP-147
  const mailWords = useT('record-thread-mail')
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
  const voiceTo = passOn || (draft.forFloor && context.floorHeld) ? null : voiceAudienceOf(draft)
  const voice = useComposerVoice(props.onVoice && voiceTo ? (take) => props.onVoice?.(take, voiceTo) : undefined)

  const state = boxState(context)
  const modes = composerModes(context)
  const party = audienceName(context)
  const prospect = !context.party && context.prospect ? context.prospect : null
  // owr-s1-7b (7.2): in the chat panel, for THIS chat, a message the customer reads names the chat's people (office notes keep theirs).
  const inPanel = usePanelPlace() !== null
  const hostChat = useChatMentions()
  const chat = inPanel && draft.mode === 'portal' ? chatMentionsFor(hostChat, { type: context.recordType, id: context.recordId }) : null
  const panelChat = inPanel ? chatMentionsFor(hostChat, { type: context.recordType, id: context.recordId }) : null
  const named = chat ? chatMentionsIn(draft.body, chat) : []
  const mentionMode = draft.mode === 'note' ? 'note' : chat ? 'chat' : 'reply'
  const held = heldReason(draft, context, { sending, hasFiles: props.hasFiles })
  const heldText = held ? t(held.key, held.params) : (props.extraHeld ?? null)
  const length = [...draft.body].length

  // The box grows with the text from one line to about 8, then scrolls inside (ComposerRow useBoxGrow; composer.css owns the height rule).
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

  // ── who reads it: the tabs on the box ──────────────────────────────────────────────────────────────────────────────
  const audiences = audiencesOf(context, modes)
  const pick = (next: Audience) => {
    if (next === audience) return mention.current?.focus()
    if (lockedFloor) return setAnnounce(t('floor.locked'))
    if (next === 'floor' && context.floorHeld) return setAnnounce(t(`floor.${context.floorHeld}`))
    const made = draftForAudience(draft, next, modes, context.people, context.recordType === 'SalesOrder', context.byMailFirst)
    props.onDraft(made.draft, made.notes)
    mention.current?.focus()
  }
  const customerWays = modes.filter(toCustomer)
  const byMail = draft.mode === 'reply'
  const tabWords = (one: Audience): string => {
    if (one !== 'customer') return t(`aud.${one}`)
    if (context.passOn) return wall('composer.aud', { customer: party })
    if (bridge) return t('aud.bridge', { party })
    return byMail && customerWays.length > 1 ? t('aud.customerMail', { party }) : party
  }
  const tabs = (
    <ReaderTabs
      label={t('modeLabel')}
      tabs={audiences.map((one) => {
        const Icon = one === 'customer' && byMail ? Mail : AUDIENCE_ICON[one]
        const held = one === 'floor' && context.floorHeld ? t(`floor.${context.floorHeld}`) : lockedFloor && one !== 'floor' ? t('floor.locked') : null
        return {
          id: one,
          tone: AUDIENCE_TONE[one],
          icon: <Icon size={14} aria-hidden />,
          label: tabWords(one),
          // Through the office the whole sentence gets shorter: the line over the box says it too.
          ...(one === 'customer' ? { name: context.passOn ? tabWords(one) : party } : {}),
          pressed: audience === one,
          held,
          ...(one === 'floor' && !room ? { about: context.recordType === 'SalesOrder' ? t('floor.onOrder', { limit: FLOOR_TEXT }) : t('floor.on', { record: context.recordLabel, limit: FLOOR_TEXT }) } : {}),
          onPick: () => pick(one),
        }
      })}
    />
  )

  // ── the "+" after the files' rows: a saved reply · a person's name · an amount (the office, for who sees prices) · the customer's two ways ──
  const mentions = panelChat !== null && (draft.mode === 'portal' ? !passOn : draft.mode === 'note' && !draft.forFloor)
  const more: MenuItemDef[] = [
    ...(props.helpers ? [{ id: 'replies', label: helperWords('replies.label'), icon: <MessageSquareText size={14} aria-hidden />, onSelect: () => void openReplies() }] : []),
    ...(props.onTheirMail ? [{ id: 'their-mail', label: mailWords('door'), icon: <Mail size={14} aria-hidden />, onSelect: props.onTheirMail }] : []),
    ...(mentions ? [{ id: 'mention', label: t('plus.mention'), icon: <AtSign size={14} aria-hidden />, onSelect: () => requestAnimationFrame(() => mention.current?.startMention()) }] : []),
    ...(amount && draft.amount === undefined ? [{ id: 'amount', label: t('amount.add'), icon: <Euro size={14} aria-hidden />, onSelect: () => change({ amount: '', currency: draft.currency ?? AMOUNT_CURRENCIES[0] }) }] : []),
    ...(audience === 'customer' && customerWays.length > 1 && !lockedFloor
      ? [
          { id: 'way-sep', separator: true },
          ...customerWays.map((mode) => {
            const WayIcon = MODE_ICON[mode]
            return { id: `mode-${mode}`, label: t(mode === 'portal' ? 'modeMenu.portal' : 'modeMenu.reply', { party }), icon: <WayIcon size={14} aria-hidden />, checked: mode === draft.mode, onSelect: () => setMode(mode) }
          }),
        ]
      : []),
  ]
  const plus = props.plus ? props.plus(more) : props.clip ? props.clip : more.length > 0 ? <Menu className="fw-rt-clip-menu" label={<Plus size={18} aria-hidden />} items={more} triggerProps={{ 'aria-label': attachWords('clip.label'), title: attachWords('clip.label'), className: 'nds-btn quiet sm icon' }} /> : null

  // ── what must be answered before the words go, with the button that solves it: one at a time, above the tabs ────────────────────────
  const yes = () => {
    // Yes sends: the question was the last thing in the way. Another reason (a file still going up) shows next.
    const next = withoutCrossed(draft)
    if (heldReason(next, context, { sending, hasFiles: props.hasFiles }) || props.extraHeld) props.onDraft(next, notes)
    else props.onSend()
  }
  const crossed = held?.key.startsWith('held.crossed.') ? crossedAsked(draft) : null
  const ask = !heldText ? (
    namesPriceAsked(draft) ? (
      // The words to somebody who may read a price look like one: warned once, never blocked; the text stays.
      <AskBar tone="warning" icon={<Euro size={16} aria-hidden />} acts={<Button size="sm" onClick={send}>{sendWords(NAMES_PRICE_SEND)}</Button>}>
        {sendWords(namesPriceWords(draft.mode).key)}
      </AskBar>
    ) : sameFileSaid(draft, context) ? (
      <SameFileAsk ticked words={null} party={party} onTick={() => change({ sameFileOk: undefined })} />
    ) : namesOtherAsked(draft) ? (
      <NamesOther ticked words={null} onTick={(ticked) => change({ namesNoOtherCustomer: ticked })} />
    ) : null
  ) : held?.key === 'held.empty' ? null : crossed ? (
    <AskBar
      id={heldId}
      tone="warning"
      icon={<Eye size={16} aria-hidden />}
      acts={
        <>
          <Button size="sm" variant="primary" onClick={yes}>
            {t('crossed.yes')}
          </Button>
          <Button size="sm" onClick={() => pick(crossed)}>
            {t('crossed.no')}
          </Button>
        </>
      }
    >
      {heldText}
    </AskBar>
  ) : held?.key === 'held.floorPrice' ? (
    <AskBar id={heldId} tone="danger" icon={<CircleAlert size={16} aria-hidden />} acts={!room && !lockedFloor && audiences.includes('office') ? <Button size="sm" onClick={() => pick('office')}>{t('floor.toOffice')}</Button> : null}>
      {heldText}
    </AskBar>
  ) : held?.key === 'held.sameFile' ? (
    <SameFileAsk ticked={false} id={heldId} words={heldText} party={party} onTick={() => change({ sameFileOk: sameFileAsked(draft, context)?.key })} />
  ) : held?.key === 'held.namesOther' ? (
    <NamesOther ticked={false} id={heldId} words={heldText} onTick={(ticked) => change({ namesNoOtherCustomer: ticked })} />
  ) : floorAsks(draft, context) && held?.key === 'held.floorPick' ? (
    <AskBar id={heldId} tone="warning" icon={<Factory size={16} aria-hidden />} acts={<FloorChoices context={context} onPick={(floorTo) => props.onDraft({ ...draft, floorTo }, notes)} />}>
      {heldText}
    </AskBar>
  ) : (
    <AskBar id={heldId} tone="warning" icon={held?.key === 'held.offline' ? <WifiOff size={16} aria-hidden /> : <CircleAlert size={16} aria-hidden />}>
      {heldText}
    </AskBar>
  )

  // ── ONE bar inside the box, above the words: what it answers or corrects, else what a change of reader took out ─────────────────────
  const quote = link?.kind === 'reply' ? link.quote : undefined
  const bar = draft.ask ? (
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
  ) : null

  // ── the chips row: whom on the floor, the follow-up, the amount, what it is about — only when one is on ────────────────────────────
  const said = aboutWords(draft)
  // Taken back after the page was opened anew: only which part it is came back, so its kind is said.
  const about = said === '' && draft.about?.ref ? t(`about.kind.${draft.about.ref.kind}`) : said
  // In the chat panel no follow-up chip: the same reminder stands in the message's own menu ("Remind me").
  const followUp = inPanel ? null : (props.followUp ?? null)
  const floorTo = draft.forFloor && !draft.ask && !answersFloor(draft) && !context.floorHeld ? floorToOf(draft, context) : null
  const floorWords = floorToWords(floorTo, context.floorWork ?? [])
  const chipsOn = (toCustomer(draft.mode) && Boolean(followUp)) || (amount && draft.amount !== undefined) || Boolean(about) || floorWords !== null
  const chips = chipsOn ? (
    <div className="fw-rt-cx-chips">
      {floorWords && <FloorToMenu context={context} to={floorTo!} words={t(floorWords.key, floorWords.params)} onPick={(next) => props.onDraft({ ...draft, floorTo: next }, notes)} />}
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
  ) : null
  // The microphone stands where Send stands while the box is empty: every reader but an e-mail's.
  const micShows = Boolean(props.onVoice && voiceTo && showsMic({ body: draft.body, hasFiles: props.hasFiles, voice: true }) && !floorAsks(draft, context) && !filesStay(draft, context))
  const mic = micShows ? { label: t('voice.office.record'), onRecord: voice.start } : null
  const placeholder = room ? t('placeholder.floor') : audience === 'floor' ? t('placeholder.floor') : audience === 'office' ? t('placeholder.office') : bridge?.roomy ? t('placeholderBridge') : t(bridge ? 'placeholder.plain' : 'placeholder.customer', { party: hintName(party) })

  return (
    <ComposerRow
      data={{ 'data-mode': draft.mode, 'data-reader': audience }}
      tone={audiences.length > 0 ? AUDIENCE_TONE[audience] : 'plain'}
      tabs={audiences.length > 0 ? tabs : null}
      ask={ask}
      bar={bar}
      fields={
        draft.mode === 'reply' &&
        props.recipients && (
          <>
            {props.recipients}
            <MailNowLine hand="message" mail={props.mail} />
          </>
        )
      }
      chips={chips}
      plus={plus}
      camera={props.onFiles && draft.body.trim() === '' && !props.hasFiles && !filesStay(draft, context) ? <CameraButton canUpload onFiles={props.onFiles} label={t('photo.office')} /> : null}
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
            label={audience === 'floor' ? t('mode.floor') : modeWords(draft.mode)}
            rows={1}
            placeholder={placeholder}
            aria-describedby={ask && heldText ? heldId : undefined}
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
        // Saved replies: their trigger stays the menu's anchor, out of sight and out of the Tab order; the "+" row and "/" open them. A focus
        // coming back to the hidden trigger goes to the box.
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
          {context.byMailOnly && <p className="fw-rt-cx-line">{t(context.byMailOnly.before ? 'byMail.before' : 'byMail.line')}</p>}
          {/* The designer's wall: that these words wait for the office is said in words; every other reader is the box itself. */}
          {passOn && <p className="fw-rt-cx-line">{wall('composer.hint', { customer: party })}</p>}
          {draft.ask && <p className="fw-rt-cx-line">{t('ask.hint')}</p>}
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

/** The factory has the same file already (never whose, or where): the writer says once that it is right for this customer. */
function SameFileAsk({ id, words, party, ticked, onTick }: { id?: string | undefined; words: string | null; party: string; ticked: boolean; onTick: () => void }): ReactNode {
  const t = useT('record-thread-composer')
  return (
    <AskBar id={id} tone="warning" icon={<CircleAlert size={16} aria-hidden />}>
      {words && <p className="fw-rt-cx-line">{words}</p>}
      <Checkbox label={t('sameFile.tick', { party })} checked={ticked} onChange={onTick} />
    </AskBar>
  )
}

/** The API held the words: they name another customer of ours (never whom). The writer's tick, and what it means. */
function NamesOther({ id, words, ticked, onTick }: { id?: string | undefined; words: string | null; ticked: boolean; onTick: (ticked: boolean) => void }): ReactNode {
  const t = useT('record-thread-composer')
  return (
    <AskBar id={id} tone="warning" icon={<CircleAlert size={16} aria-hidden />}>
      {words && <p className="fw-rt-cx-line">{words}</p>}
      <Checkbox label={t('namesOther.tick')} checked={ticked} onChange={(event) => onTick(event.target.checked)} />
      <p className="fw-rt-cx-line">{t('namesOther.hint')}</p>
    </AskBar>
  )
}

/** Several works of the order are being made: whom is the message for — each by what it makes, or everybody. */
function FloorChoices({ context, onPick }: { context: Pick<ComposerContext, 'floorWork'>; onPick: (to: FloorTo) => void }): ReactNode {
  const t = useT('record-thread-composer')
  return (
    <>
      <Button size="sm" onClick={() => onPick({ all: true })}>
        {t('floorTo.everybody')}
      </Button>
      {(context.floorWork ?? []).map((work) => (
        <Button key={work.id} size="sm" title={work.number} onClick={() => onPick({ workOrderId: work.id })}>
          {work.name}
        </Button>
      ))}
    </>
  )
}

/** Whom on the floor the message goes to, as a chip that opens the others: everybody, everybody of one work, one basket. */
function FloorToMenu({ context, to, words, onPick }: { context: Pick<ComposerContext, 'floorWork'>; to: FloorTo; words: string; onPick: (to: FloorTo) => void }): ReactNode {
  const t = useT('record-thread-composer')
  const work = context.floorWork ?? []
  const items: MenuItemDef[] = [
    ...(work.length > 1 ? [{ id: 'all', label: t('floorTo.everybody'), checked: 'all' in to, onSelect: () => onPick({ all: true }) }] : []),
    ...work.flatMap((one, at): MenuItemDef[] => [
      ...(at > 0 || work.length > 1 ? [{ id: `sep-${one.id}`, separator: true as const }] : []),
      { id: one.id, label: t('floorTo.work', { name: one.name, count: one.baskets.length }), checked: !('all' in to) && to.workOrderId === one.id && !to.basketId, onSelect: () => onPick({ workOrderId: one.id }) },
      ...(one.baskets.length > 1 ? one.baskets.map((basket) => ({ id: basket.id, label: t('floorTo.basket', { basket: basket.name, name: one.name }), checked: !('all' in to) && to.basketId === basket.id, onSelect: () => onPick({ workOrderId: one.id, basketId: basket.id }) })) : []),
    ]),
  ]
  if (items.length < 2) {
    return (
      <span className="fw-rt-cx-chip">
        <Factory size={13} aria-hidden />
        <span>{words}</span>
      </span>
    )
  }
  return <Menu className="fw-rt-cx-to" label={<><Factory size={13} aria-hidden /><span>{words}</span><ChevronDown size={13} aria-hidden /></>} items={items} triggerProps={{ className: 'fw-rt-cx-chip', 'aria-label': `${t('floorTo.label')}: ${words}` }} />
}

'use client'

/**
 * The middle column: the head, the size card, the messages, and the write box. It owns one press at a time — send, undo,
 * copy, paste, a saved answer — and asks the page only for what goes past this chat (done, the next chat, the order).
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { AlarmClock, ArrowDown, ChevronDown, ClipboardPaste, ExternalLink, Languages, MessageSquare, Paperclip, RotateCw, Send, Sparkles, TriangleAlert } from 'lucide-react'
import { ALL_PARTS, copiedWords, copyText, type CopyParts } from '@nexus/shared/copy-for-ai'
import { ROUTE_RULES } from '@nexus/shared/message-check'
import { STATUS_WORDS, type MessageFileView, type MessageView, type PersonView, type TemplateView, type ThreadDetail, type ThreadRow } from '@nexus/shared/messages'
import { Banner, Card, EmptyState, FileDropzone, Menu, Modal, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { Lightbox } from '@/design-system/patterns'
import { commandKeyFor } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { fileUrl, moreWords, paths, send } from '../_lib/api'
import { calledAs, calledFirst, chatNotice, leaving } from '../_lib/chatModel'
import { copyWords } from '../_lib/clipboard'
import { answerThere, checkLine, dropOldEnglish, goesTo, isEmpty, placePaste, putAt, refusedWords, secondsLeft, sendButton, templateBox, templatesFor, type Box } from '../_lib/composerModel'
import { messagesHref } from '../_lib/messagesRoutes'
import { headClock } from '../_lib/listModel'
import { pickedOf, readyWords } from '../_lib/draftModel'
import { aiHeld } from '../_lib/ready'
import { momentWords } from '../_lib/timeWords'
import type { ChatBox, Sent } from '../_lib/useChatBox'
import { useNow } from '../_lib/useNow'
import { withMessage, type OpenThread } from '../_lib/useThread'
import { serverSkew } from '../_lib/useThreads'
import { ChatComposer, type ChatComposerHandle, type Side } from '../_parts/ChatComposer'
import { ChatThread, GreyThread } from '../_parts/ChatThread'
import { CopyPanel } from '../_parts/CopyPanel'
import { FailedNote } from './FailedNote'
import { SizeCard, type SizeStepId } from './SizeCard'
import { snoozeItems, ThreadHead } from './ThreadHead'
import s from './chats.module.css'

const AIS = [{ name: 'ChatGPT', href: 'https://chatgpt.com/' }, { name: 'Claude', href: 'https://claude.ai/new' }, { name: 'Gemini', href: 'https://gemini.google.com/app' }]
const FILE_KINDS = '.jpg,.jpeg,.png,.gif,.webp,.pdf,.doc,.docx,.txt'
/** "340 KB", "2.1 MB". */
const fileSize = (bytes: number): string => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`)
const NO_RIGHT = 'You can read. Ask an owner for the right to send.'

export interface ConversationHandle { write: () => void; copyChat: () => void; /** false = no message is on its way. */ undoSend: () => boolean; snooze: () => void }

export interface ConversationProps {
  id: string | null
  /** The list has chats, so one opens in a moment. */
  waiting: boolean
  known: ThreadRow | null
  open: OpenThread
  box: ChatBox
  templates: readonly TemplateView[]
  now: Date
  redBeforeHours: number | null
  me: { id: string; name: string } | null
  team: readonly PersonView[]
  canSend: boolean
  narrow: boolean
  orderOpen: boolean
  /** Our address that a channel must know, for this chat's channel. */
  address: string | null
  presence: boolean
  onBack: () => void
  onShowOrder: () => void
  onDone: (how: 'done' | 'nothing' | 'open') => void
  onAssign: (userId: string | null) => void
  onSnooze: (until: string | null) => void
  onSent: () => void
  onTyping: () => void
  /** A deleted chat comes back; null = this person may not. */
  onRestore: (() => void) | null
  /**
   * The chat stands in the order window: the window has the head, and the size card stands in the column beside the chat
   * (`aside`; null until it is drawn). `step` = the answer a press on a list already chose ("Keep M").
   */
  inOrder?: { aside: HTMLElement | null; step?: SizeStepId | null } | null
  ref?: Ref<ConversationHandle>
}

/** The message as it stands in the chat in the moment of the press, until the chat is read again. */
function leavingMessage(detail: ThreadDetail, sent: Sent, text: Box): MessageView {
  const { composer } = detail
  return {
    id: sent.messageId, side: 'us', author: 'You', at: new Date().toISOString(), status: 'QUEUED', state: STATUS_WORDS.QUEUED, body: text.text, bodyEn: text.textEn.trim() || null, bodyEnBy: text.textEn.trim() ? 'PERSON' : null,
    language: composer.language, route: composer.route, by: { kind: 'PERSON', name: null }, files: [], undoUntil: sent.undoUntil, failed: null, action: null, isDraft: false,
  }
}

export function Conversation(props: ConversationProps) {
  const { id, waiting, known, open, box, templates, now, redBeforeHours, me, team, canSend, narrow, orderOpen, address, presence, onBack, onShowOrder, onDone, onAssign, onSnooze, onSent, onTyping, onRestore, inOrder, ref } = props
  const { detail } = open
  const { toast } = useToast()
  const router = useRouter()
  const [ticked, setTicked] = useState<string[]>([])
  const [parts, setParts] = useState<CopyParts>(ALL_PARTS)
  const [panel, setPanel] = useState<{ copied: boolean } | null>(null)
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const [step, setStep] = useState<SizeStepId | null>(null)
  const [photo, setPhoto] = useState<string | null>(null)
  const [acting, setActing] = useState(false)
  const composerRef = useRef<ChatComposerHandle>(null)
  const thread = detail?.thread ?? null
  const composer = detail?.composer ?? null
  const messages = useMemo(() => detail?.messages ?? [], [detail])
  const buyer = thread?.buyer ?? known?.buyer ?? 'the buyer'

  const askedStep = inOrder?.step ?? null
  useEffect(() => { setTicked([]); setPanel(null); setSnoozeOpen(false); setPhoto(null); setStep(askedStep) }, [id, askedStep])

  // ── Scroll: a chat opens at its newest message, and stays there while the person is at the end ──
  const stream = useRef<HTMLDivElement>(null)
  const seen = useRef<{ id: string | null; last: string | null; first: string | null; height: number; atEnd: boolean }>({ id: null, last: null, first: null, height: 0, atEnd: true })
  const [below, setBelow] = useState(false)
  const lastId = messages[messages.length - 1]?.id ?? null
  const firstId = messages[0]?.id ?? null
  useLayoutEffect(() => {
    const el = stream.current
    if (!el || !detail) return
    const was = seen.current
    if (was.id !== detail.thread.id) { el.scrollTop = el.scrollHeight; setBelow(false); was.atEnd = true }
    else if (was.first !== firstId && was.last === lastId) el.scrollTop += el.scrollHeight - was.height
    else if (was.last !== lastId) { if (was.atEnd) el.scrollTop = el.scrollHeight; else setBelow(true) }
    seen.current = { id: detail.thread.id, last: lastId, first: firstId, height: el.scrollHeight, atEnd: was.atEnd }
  }, [detail, firstId, lastId])
  // Photos and fonts make a chat taller after it was drawn; at the end it stays at the end.
  useEffect(() => {
    const el = stream.current
    if (!el) return
    const observer = new ResizeObserver(() => { if (seen.current.atEnd) el.scrollTop = el.scrollHeight })
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [id, !!detail]) // eslint-disable-line react-hooks/exhaustive-deps
  const onScroll = () => {
    const el = stream.current
    if (!el) return
    seen.current.atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    if (seen.current.atEnd && below) setBelow(false)
  }
  const toEnd = () => stream.current?.scrollTo({ top: stream.current.scrollHeight, behavior: 'smooth' })

  // ── The message that leaves in these seconds ──
  const out = leaving(messages)
  const second = useNow(out ? 250 : 60_000)
  const seconds = out?.undoUntil ? secondsLeft(out.undoUntil, Math.max(second.getTime(), Date.now() - 250), serverSkew()) : 0
  const watching = useRef<{ id: string; chat: string; buyer: string } | null>(null)
  const refresh = open.refresh
  useEffect(() => { if (out && id) watching.current = { id: out.id, chat: id, buyer } }, [out, id, buyer])
  // After its seconds the server sends it: look until it says how that ended.
  const flying = messages.find((message) => message.status === 'SENDING' || (message.status === 'QUEUED' && seconds === 0))?.id ?? null
  useEffect(() => {
    if (!flying) return
    let round = 0
    const timer = window.setInterval(() => { round += 1; void refresh(); if (round >= 20) window.clearInterval(timer) }, 1_500)
    return () => window.clearInterval(timer)
  }, [flying, refresh])
  useEffect(() => {
    const watched = watching.current
    if (!watched || watched.chat !== id) return
    const message = messages.find((one) => one.id === watched.id)
    if (!message || message.status === 'QUEUED' || message.status === 'SENDING') return
    watching.current = null
    if (message.status === 'SENT') { toast(`Sent to ${calledAs(watched.buyer)}. The chat waits for the buyer.`, 'success'); onSent() }
    else if (message.status !== 'DRAFT') { toast(`Not sent to ${calledAs(watched.buyer)}. Look at the note under the message.`, 'danger', { duration: 7_000 }); onSent() }
  }, [messages, id, toast, onSent])

  // ── The box ──
  const state = box.state
  const words: Box = state?.box ?? { text: '', textEn: '' }
  const card = detail?.card ?? null
  // A press of a list can name a step this channel does not have: then the best one stands picked, as always.
  // Words kept earlier bring their own step back; kept words without one pick none.
  const picked = card ? pickedOf(card, step, state) : null
  const pickedStep = card?.steps.find((one) => one.id === picked) ?? null
  const proactive = !messages.some((message) => message.side === 'buyer') && !thread?.hasEarlier
  const draftHeld = aiHeld(composer, 'draft')
  const translateHeld = aiHeld(composer, 'translate')
  const line = composer ? checkLine(words, composer, proactive, draftHeld === null) : null
  const button = composer && line ? sendButton(composer, line, pickedStep, canSend) : null
  const held = canSend ? null : NO_RIGHT
  /** What a saved answer or the AI put in, per chat: the English beside it belongs to these words. */
  const filledIn = useRef(new Map<string, Box>())
  /** The ready answers the size card put in last, per chat. */
  const lastReady = useRef(new Map<string, Box[]>())
  const setBox = (next: Box, more?: Parameters<ChatBox['set']>[1]) => { if (more && id) filledIn.current.set(id, next); box.set(next, { ...(card ? { step: picked } : {}), ...more }); onTyping() }
  /** The step each message left with, for its Undo. */
  const sentStep = useRef(new Map<string, SizeStepId | null>())

  // ── The ready answer of the picked step ──
  // It changes with the step while the box holds nothing of the person's own, once per step: a box they empty stays empty.
  const readyFor = useRef(new Map<string, string>())
  const stepKey = `${card?.kind ?? ''}:${card?.wanted ?? ''}:${picked ?? ''}`
  const boxOpen = !!state
  const { suggest } = box
  useEffect(() => {
    if (!id || !detail || detail.thread.id !== id || !boxOpen || !canSend) return
    if (readyFor.current.get(id) === stepKey) return
    if (!card && !readyFor.current.has(id)) return
    const asBox = (reply: { text: string; textEn: string }): Box => ({ text: reply.text, textEn: detail.composer.english ? '' : reply.textEn })
    const old = lastReady.current.get(id) ?? []
    const ready = card ? card.steps.flatMap((one) => (one.reply ? [asBox(one.reply)] : [])) : old
    const next = pickedStep?.reply ? asBox(pickedStep.reply) : null
    // Kept words without a step stay as they are, also when they are a ready answer's.
    const put = !picked && state?.draftId ? null : readyWords(words, [...ready, ...old], next)
    if (put) { filledIn.current.set(id, put); suggest(put, next && pickedStep ? `Ready answer: ${pickedStep.title}` : null, picked) }
    else if (step && next && !isEmpty(words)) toast('Your own words stay in the box. Empty it to get the ready answer.', 'info')
    readyFor.current.set(id, stepKey)
    lastReady.current.set(id, ready)
  }, [id, detail, boxOpen, canSend, stepKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Files ──
  const [picking, setPicking] = useState(false)
  const files = (composer?.draft && composer.draft.messageId === state?.draftId ? composer.draft.files : null) ?? []
  const addFiles = (list: File[]) => {
    setPicking(false)
    void act(async () => {
      for (const file of list) {
        const answer = await box.attach(file, picked)
        if (answer.error) return { error: `${file.name}: ${answer.error}` }
      }
      return { error: null }
    }, list.length === 1 ? `${list[0].name} goes with your answer.` : `${list.length} files go with your answer.`)
  }

  const openChannel = () => { if (composer?.open) window.open(composer.open.url, '_blank', 'noopener,noreferrer') }
  const after = useCallback(async (answer: Awaited<ReturnType<ChatBox['submit']>>, text: Box) => {
    if (!id) return
    if (answer.data) {
      const sent: Sent = answer.data
      if (sent.status === 'QUEUED') open.patch(id, (chat) => withMessage(chat, leavingMessage(chat, sent, text)))
      if (sent.status === 'DRY_RUN') toast('Not sent: sending is off. The text stands in the chat.', 'warning', { duration: 7_000 })
    } else {
      toast(refusedWords(answer.code, answer.error, buyer), answer.code === 'NEW_MESSAGE' ? 'warning' : 'danger', { duration: 7_000 })
    }
    await refresh()
    onSent()
  }, [id, open, toast, buyer, refresh, onSent])

  const sendNow = () => {
    if (!composer || !button || box.busy) return
    if (button.held || out || flying) { toast(button.held ?? 'A message is on its way. One moment.', 'info'); return }
    const text = words
    if (button.copies) { void copyAndOpen(text); return }
    const action = pickedStep?.action ?? null
    // The size the card showed is the size that is sent, whatever the buyer writes meanwhile.
    const change = action === 'CHANGE_SIZE' && card?.wantedProductId ? { toProductId: card.wantedProductId } : null
    if (id) sentStep.current.set(id, picked)
    void box.submit({ action, change }, composer.seenMessageId).then((answer) => after(answer, text))
  }
  /** Copies the text, opens the channel's own page, and keeps the question "Did you send it?" in the chat. */
  const copying = useRef(false)
  const copyAndOpen = async (text: Box, other = false) => {
    // A double click is one press: one tab, one question.
    if (!composer || copying.current) return
    copying.current = true
    try {
      const copy = copyWords(text.text)
      openChannel()
      const copied = await copy
      if (!copied) { toast('Your browser did not let Nexus copy. Pick the text in the box and press Ctrl C.', 'warning', { duration: 7_000 }); return }
      toast(`Copied. ${composer.open ? 'The chat opens in a new tab: paste it there.' : 'Paste it where you answer.'}`, 'success')
      if (!canSend) return
      const answer = await box.submit({ copied: true }, composer.seenMessageId, other ? text : undefined)
      if (answer.error) await after(answer, text)
      else { await refresh(); onSent() }
    } finally { copying.current = false }
  }
  const undoSend = useCallback((): boolean => {
    if (!out || !id || seconds === 0 || acting) return false
    setActing(true)
    const text: Box = { text: out.body, textEn: out.bodyEn ?? '' }
    void send('POST', paths.message(out.id, 'undo')).then(async (answer) => {
      if (answer.error) toast(answer.error, 'danger', { duration: 7_000 })
      else {
        watching.current = null
        box.restore(id, text, out.id, sentStep.current.get(id) ?? null)
        open.patch(id, (chat) => ({ ...chat, messages: chat.messages.filter((message) => message.id !== out.id) }))
        toast('Not sent. Your text is back in the box.', 'success')
      }
      await refresh()
      setActing(false)
      onSent()
    })
    return true
  }, [out, id, seconds, acting, toast, box, open, refresh, onSent])

  const act = async (work: () => Promise<{ error: string | null }>, done: string | null) => {
    if (acting) return
    setActing(true)
    const answer = await work()
    if (answer.error) toast(answer.error, 'danger', { duration: 7_000 })
    else if (done) toast(done, 'success')
    await refresh()
    setActing(false)
    onSent()
  }

  const fillWith = (template: TemplateView, side: Side = 'local', from = 0, to = -1) => {
    if (!detail) return
    const filled = templateBox(template, detail)
    if (!filled) { toast(`“${template.name}” has no ${detail.composer.languageName} text yet.`, 'warning'); return }
    // From the menu, or with "/" in an empty box: both sides. In the middle of a text: only where the "/" stands.
    const rest = to < 0 ? '' : (side === 'en' ? words.textEn : words.text).replace(/\/[\p{L}\d-]*\s*$/u, '').trim()
    if (to < 0 || !rest) setBox(filled, { prepared: `Template: ${template.name}`, templateId: template.id })
    else setBox(side === 'en' ? { ...words, textEn: putAt(words.textEn, from, to, filled.textEn || filled.text) } : { ...words, text: putAt(words.text, from, to, filled.text) }, { prepared: `Template: ${template.name}`, templateId: template.id })
    if (!filled.text) toast(`This one has no ${detail.composer.languageName} text yet: only the English is filled.`, 'warning')
    composerRef.current?.focus('local')
  }
  const takePaste = (raw: string): boolean => {
    if (!composer) return false
    const placed = placePaste(raw, words, composer)
    if (!placed) return false
    setBox(placed.box, { prepared: placed.words })
    composerRef.current?.focus(placed.side)
    return true
  }
  const pasteAnswer = async () => {
    try {
      const raw = await navigator.clipboard.readText()
      if (!takePaste(raw)) toast('The clipboard holds no text.', 'warning')
    } catch {
      composerRef.current?.focus('local')
      toast('Your browser keeps the clipboard closed. The box is open: press Ctrl V.', 'info', { duration: 7_000 })
    }
  }
  const askAi = (what: 'draft-ai' | 'translate') => act(async () => {
    const answer = await send<{ textEn: string; text: string; used?: string[]; by?: string }>('POST', paths.words(id ?? '', what), what === 'translate' ? { textEn: words.textEn } : {})
    const by = answer.data?.by ?? 'The AI'
    if (answer.data) setBox({ text: answer.data.text, textEn: composer?.english ? '' : answer.data.textEn }, { prepared: what === 'translate' ? `${by} put it in ${composer?.languageName}. Read it` : `${by} wrote this.${answer.data.used?.length ? ` It used: ${answer.data.used.join(', ')}` : ''}` })
    return answer
  }, null)

  // ── Copy chat for AI ──
  const text = useMemo(() => (detail ? copyText(detail.copy, parts, ticked) : ''), [detail, parts, ticked])
  const copyTitle = detail ? `${copiedWords(detail.copy, parts, ticked)}. Name and address left out.` : ''
  const copyChat = useCallback(() => {
    if (!text) return
    void copyWords(text).then((copied) => setPanel({ copied }))
  }, [text])
  const changePart = (part: string, on: boolean) => {
    if (!detail) return
    const next = { ...parts, [part]: on }
    setParts(next)
    void copyWords(copyText(detail.copy, next, ticked)).then((copied) => setPanel({ copied }))
  }
  const copyOne = (message: MessageView) => {
    const clean = detail?.copy.messages.find((one) => one.id === message.id)?.words ?? null
    if (clean === null) return
    void copyWords(clean).then((copied) => toast(!copied ? 'Your browser did not let Nexus copy. Pick the text and press Ctrl C.' : clean === message.body.trim() ? 'Copied: 1 message' : 'Copied: 1 message. Name, address, phone and e-mail left out.', copied ? 'success' : 'warning'))
  }

  useImperativeHandle(ref, () => ({ write: () => composerRef.current?.focus('local'), copyChat, undoSend, snooze: () => setSnoozeOpen(true) }), [copyChat, undoSend])

  if (!id) {
    return <div className={s.empty}>{waiting ? null : <EmptyState icon={<MessageSquare size={22} />} title="No chat is open" description="Pick a chat on the left. New messages come in by themselves." />}</div>
  }

  const copyButton = (
    <Button variant="tonal" data-copy-chat="" aria-expanded={!!panel} aria-keyshortcuts="C" heldReason={!detail ? 'The chat is read…' : detail.copy.messages.length === 0 ? 'There is no message to copy yet.' : null} onClick={copyChat}>
      <Sparkles size={15} aria-hidden />{ticked.length ? `Copy ${ticked.length} ${ticked.length === 1 ? 'message' : 'messages'}` : <>Copy chat{!narrow && <span className={s.longer}> for AI</span>}</>}
    </Button>
  )
  const copyPanel = panel && detail && composer && (
    <CopyPanel
      title={copyTitle} copied={panel.copied} text={text} links={AIS} backWords="Then “Paste AI answer” below." onClose={() => setPanel(null)} onPart={changePart}
      parts={[
        { id: 'order', label: 'Order facts', hint: 'number, product, ship-by time', on: parts.order, none: detail.copy.order.length ? null : 'This chat has no order.' },
        { id: 'sizes', label: 'Size table', hint: `${(detail.panel.sizes?.measures ?? []).map((measure) => measure.label.replace(/ (cm|kg)$/, '').toLowerCase()).join(' and ')} in cm`, on: parts.sizes, none: detail.copy.sizes.length ? null : 'No size table of this product yet.' },
        { id: 'stock', label: 'Stock of all sizes', hint: 'only what is here', on: parts.stock, none: detail.copy.stock ? null : 'No stock is known.' },
        { id: 'rules', label: 'How to answer', hint: `in ${composer.languageName === 'Not known' ? 'the buyer’s language' : composer.languageName}, ${ROUTE_RULES[composer.route].links === 'yes' ? '' : 'no links, '}under ${composer.max.toLocaleString('en-GB')} signs`, on: parts.rules },
      ]}
    />
  )
  const clock = thread ? headClock(thread, now, redBeforeHours) : null
  const clockLeft = clock && thread?.clock && thread.state === 'TO_ANSWER' ? clock.words.replace(/^Answer: /, '') : null
  const notice = detail ? chatNotice(detail, now, (iso) => momentWords(iso, now)) : null
  const photos: MessageFileView[] = messages.flatMap((message) => message.files.filter((file) => file.href && file.mime?.startsWith('image/')))
  const fitting = thread && composer ? templatesFor(templates, thread.topic, thread.channel).filter((template) => template.topic && template.topic === thread.topic).slice(0, 3) : []
  const silent = !thread || thread.kind !== 'BUYER' || thread.deleted
  const sizeCard = card && detail && (
    <SizeCard
      card={card} buyer={buyer} picked={picked} onPick={(one) => { setStep(one); if (state?.draftId) box.set(words, { step: one }) }} stacked={narrow || !!inOrder} now={now} wrongHeld={held ?? (acting ? 'One moment…' : null)} keepHeld={held ?? (acting ? 'One moment…' : null)}
      onWrong={() => void act(() => send('POST', paths.words(id, 'size'), { kind: 'UNCLEAR' }), 'The card is gone.')}
      onKeep={(keep) => void act(() => send('POST', paths.words(id, 'keep-size'), { size: card.wanted, keep }), keep ? `1 × ${card.wanted} is kept for 24 hours. The shops show one less.` : `1 × ${card.wanted} is free again.`)}
    />
  )
  const all = thread && composer ? templatesFor(templates, thread.topic, thread.channel) : []
  const afterSend = pickedStep?.after ?? []
  const beside: ReactNode = inOrder && (
    <>
      {sizeCard}
      {afterSend.length > 0 && !narrow && <Card header="What happens after Send" headingLevel={3}><ol className={s.afterSend}>{afterSend.map((line) => <li key={line}>{line}</li>)}</ol></Card>}
    </>
  )
  const languages = (template: TemplateView) => { const count = Object.values(template.texts).filter((one) => one?.text).length; return `${count} ${count === 1 ? 'language' : 'languages'}` }

  return (
    <>
      {inOrder?.aside && createPortal(beside, inOrder.aside)}
      {inOrder ? copyPanel : <ThreadHead
        known={known} thread={thread} open={composer?.open ?? null} now={now} redBeforeHours={redBeforeHours} me={me} team={team} held={held} narrow={narrow} onBack={onBack} onShowOrder={narrow || !orderOpen ? onShowOrder : null}
        onAssign={onAssign} onSnooze={onSnooze} snoozeOpen={snoozeOpen} onSnoozeOpen={setSnoozeOpen} copyButton={copyButton}
      >
        {copyPanel}
      </ThreadHead>}
      {open.error && detail && <div className={s.stale} role="alert"><TriangleAlert size={14} aria-hidden /><span>This chat could not be read again.{moreWords(open.error.words)}</span><Button size="xs" onClick={() => void refresh()}><RotateCw size={12} aria-hidden />Try again</Button></div>}
      {sizeCard && !narrow && !inOrder && <div className={s.pin}>{sizeCard}</div>}
      <div className={s.streamWrap}>
        <div className={s.stream} ref={stream} onScroll={onScroll} tabIndex={0} role="region" aria-label={`Messages with ${buyer}`}>
          <div className={s.msgs}>
            {!detail && open.loading && <GreyThread />}
            {!detail && open.error && <EmptyState icon={<TriangleAlert size={22} />} title={open.error.gone ? 'This chat is not here' : 'This chat could not be read'} description={open.error.words} action={open.error.gone ? undefined : <Button size="sm" onClick={() => void refresh()}><RotateCw size={14} aria-hidden />Try again</Button>} />}
            {detail && (
              <>
                {messages.length === 0
                  ? <EmptyState icon={<MessageSquare size={22} />} title="Nobody wrote yet" description={composer?.draft ? 'The draft below would be the first message.' : composer?.held && composer.heldCode !== 'SENDING_OFF' ? composer.held : 'Write the first message below.'} />
                  : (
                    <ChatThread
                      label={`Messages with ${buyer}`} messages={messages} now={now} ticked={ticked} onTick={(one) => setTicked((old) => (old.includes(one) ? old.filter((x) => x !== one) : [...old, one]))} onCopy={copyOne}
                      onEarlier={detail.thread.hasEarlier ? () => void open.earlier() : undefined} loadingEarlier={open.loadingEarlier} onPhoto={(file) => setPhoto(file.id)}
                      noteOf={(message) => (message.failed && composer ? (
                        <FailedNote
                          message={message} buyer={buyer} channel={detail.thread.channel} clock={clockLeft} composer={composer} address={address} busy={acting || box.busy} canSend={canSend}
                          onAgain={() => void act(async () => { const answer = await send<Sent>('POST', paths.message(message.id, 'again'), { seenMessageId: composer.seenMessageId }, { key: commandKeyFor(`message-again:${message.id}`) }); return answer }, null)}
                          onOutside={() => void copyAndOpen({ text: message.body, textEn: message.bodyEn ?? '' }, true)}
                          onEdit={() => { setBox({ text: message.body, textEn: message.bodyEn ?? '' }, { prepared: 'The text that did not go out', templateId: null }); composerRef.current?.focus('local') }}
                          onCopyAddress={(mail) => void copyWords(mail).then((copied) => toast(copied ? `Copied: ${mail}` : mail, copied ? 'success' : 'warning'))}
                          onAnswer={(went) => void act(async () => {
                            const answer = await send('POST', paths.message(message.id, 'resolve'), { went })
                            if (!answer.error && !went && message.isDraft && isEmpty(words)) box.restore(id, { text: message.body, textEn: message.bodyEn ?? '' }, message.id)
                            return answer
                          }, went ? 'Good. The chat waits for the buyer.' : message.isDraft ? 'The text is in the box again.' : 'The chat stays with you. You can send it again.')}
                        />
                      ) : null)}
                    />
                  )}
                {notice && <Banner tone={notice.tone} title={notice.title} action={notice.action === 'wake' ? <Button size="sm" heldReason={held} onClick={() => onSnooze(null)}>Bring it back now</Button> : notice.action === 'restore' && onRestore ? <Button size="sm" onClick={onRestore}>Bring back</Button> : undefined}>{notice.words}</Banner>}
                {narrow && !inOrder && sizeCard}
                {fitting.length > 0 && isEmpty(words) && thread?.state === 'TO_ANSWER' && !silent && !card && canSend && !out && (
                  <div className={s.quick}><span>Fits this message:</span>{fitting.map((template) => <Button key={template.id} size="sm" variant="tonal" onClick={() => fillWith(template)}>{template.name}</Button>)}</div>
                )}
              </>
            )}
          </div>
        </div>
        {below && <div className={s.newest}><Button size="sm" variant="primary" onClick={toEnd}><ArrowDown size={14} aria-hidden />New message</Button></div>}
      </div>

      {detail && composer && line && button && !silent && (
        <ChatComposer
          ref={composerRef} label={`Answer to ${buyer}`} gets={`${calledFirst(buyer)} gets`} language={composer.languageName === 'Not known' ? 'their language' : composer.languageName} languageCode={composer.language} english={composer.english}
          box={words} onBox={(next, side) => setBox(side === 'local' ? dropOldEnglish(next, filledIn.current.get(id) ?? null) : next)} readOnly={!canSend} onSend={sendNow}
          placeholder={{ en: translateHeld ? 'Your words in English, for you and your team.' : `Write in English, then press “Put it in ${composer.languageName}”.`, local: composer.english ? 'Write your answer, or type / for a saved one.' : `Write or paste the ${composer.languageName} answer here. Type / for a saved one.` }}
          notKept={state?.saveProblem ?? null} prepared={isEmpty(words) ? null : state?.prepared ?? (state?.draftId && !state.saveProblem ? 'Draft kept' : null)} check={state?.problem ? { ...line, tone: 'bad', words: state.problem, short: state.problem } : line} presence={presence ? 'Somebody else writes an answer now' : null}
          suggest={(q) => templatesFor(templates, thread!.topic, thread!.channel, q).map((template) => ({ id: template.id, name: template.name, hint: `${template.shortcut ? `/${template.shortcut} · ` : ''}${template.texts[composer.language as keyof TemplateView['texts']]?.text ?? template.texts.en?.text ?? 'No text yet'}` }))}
          onSuggestion={(one, side, from, to) => { const template = templates.find((t) => t.id === one); if (template) fillWith(template, side, from, to) }}
          onPasteWhole={(raw) => takePaste(raw)}
          files={files.map((file) => ({ id: file.id, name: file.name, size: file.bytes === null ? null : fileSize(file.bytes), href: file.href ? fileUrl(file.href) : null }))} filesHeld={acting ? 'One moment…' : null} onRemoveFile={(file) => void act(() => box.detach(file), null)}
          tools={(
            <>
              {narrow && copyButton}
              <Menu
                label={<>Templates<ChevronDown size={14} aria-hidden /></>} triggerProps={{ className: 'nds-btn sm' }}
                items={[
                  ...(all.length === 0 ? [{ id: 'none', label: 'No saved answers yet', disabled: true, description: 'They come with the Templates page.' }] : all.slice(0, 8).map((template) => ({ id: template.id, label: template.name, description: [template.shortcut && `/${template.shortcut}`, languages(template)].filter(Boolean).join(' · '), disabled: !!held, onSelect: () => fillWith(template) }))),
                  { id: 'line', separator: true }, { id: 'page', label: 'All saved answers', onSelect: () => router.push(messagesHref('templates')) },
                ]}
              />
              <Button size="sm" heldReason={held ?? draftHeld ?? (acting ? 'One moment…' : null)} onClick={() => void askAi('draft-ai')}><Sparkles size={14} aria-hidden />Draft with Claude</Button>
              {!composer.english && composer.languageName !== 'Not known' && <Button size="sm" heldReason={held ?? translateHeld ?? (!words.textEn.trim() ? 'Write the English text first, at the left.' : acting ? 'One moment…' : null)} onClick={() => void askAi('translate')}><Languages size={14} aria-hidden />Put it in {composer.languageName}</Button>}
              <Button size="sm" heldReason={held} onClick={() => void pasteAnswer()}><ClipboardPaste size={14} aria-hidden />Paste AI answer</Button>
              {!composer.copyOnly && <Button size="sm" heldReason={held ?? composer.files.held ?? (files.length >= composer.files.max ? `${composer.files.words}: take one off first.` : acting ? 'One moment…' : null)} onClick={() => setPicking(true)}><Paperclip size={14} aria-hidden />File</Button>}
              {narrow && <Menu label={<><AlarmClock size={14} aria-hidden />Snooze</>} triggerProps={{ className: 'nds-btn sm' }} items={snoozeItems(now, detail.thread.snoozedUntil, held, onSnooze)} />}
              {narrow && composer.open && <Button size="sm" asChild><a href={composer.open.url} target="_blank" rel="noopener noreferrer">{composer.open.words}<ExternalLink size={13} aria-hidden /></a></Button>}
            </>
          )}
          reason={button.reason}
          reasonActions={narrow && !words.text.trim() ? undefined : (
            <>
              {composer.heldCode === 'SENDING_OFF' && <Button size="sm" variant="quiet" asChild><Link href={messagesHref('settings')}>Open Settings</Link></Button>}
              <Button size="sm" heldReason={words.text.trim() ? null : 'There is no text to copy yet.'} onClick={() => void copyWords(words.text).then((copied) => toast(copied ? 'Copied.' : 'Your browser did not let Nexus copy. Pick the text and press Ctrl C.', copied ? 'success' : 'warning'))}>Copy</Button>
              {composer.open && (words.text.trim() && canSend
                ? <Button size="sm" variant="tonal" heldReason={line.block ?? (box.busy ? 'One moment…' : null)} onClick={() => void copyAndOpen(words)}>{answerThere(detail.thread.channel)}<ExternalLink size={13} aria-hidden /></Button>
                : <Button size="sm" variant="tonal" asChild><a href={composer.open.url} target="_blank" rel="noopener noreferrer">{composer.open.words}<ExternalLink size={13} aria-hidden /></a></Button>)}
            </>
          )}
          actions={(
            <>
              {thread?.state === 'DONE' && <Button heldReason={held} onClick={() => onDone('open')}>Open again</Button>}
              {thread?.state !== 'DONE' && <Button heldReason={held} aria-keyshortcuts="N" onClick={() => onDone('nothing')}>Nothing to do</Button>}
              {thread?.state !== 'DONE' && <Button heldReason={held} aria-keyshortcuts="E" onClick={() => onDone('done')}>Done</Button>}
              <Button variant="primary" heldReason={button.held ?? (out || flying ? 'A message is on its way. One moment.' : box.busy ? 'One moment…' : null)} aria-keyshortcuts="Control+Enter" onClick={sendNow}>{button.copies ? <>{button.words}<ExternalLink size={14} aria-hidden /></> : <><Send size={14} aria-hidden />{button.words}</>}</Button>
            </>
          )}
          sending={out && seconds > 0 ? { words: goesTo(buyer, seconds), text: out.body, seconds, busy: acting, onUndo: () => void undoSend() } : null}
        />
      )}
      {composer && (
        <Modal open={picking} onClose={() => setPicking(false)} size="sm" title="Add files to your answer" subtitle={`${composer.files.words}. The place and the phone in a photo are taken out.`}>
          <FileDropzone onFiles={addFiles} accept={FILE_KINDS} maxBytes={10 * 1024 * 1024} multiple labels={{ prompt: 'Drop files here, or press to pick them' }} hint="Pictures, PDF, DOC, TXT · up to 10 MB each" />
        </Modal>
      )}
      {photos.length > 0 && (
        <Lightbox open={photo !== null} onClose={() => setPhoto(null)} index={Math.max(0, photos.findIndex((file) => file.id === photo))} onIndex={(i) => setPhoto(photos[i]?.id ?? null)}
          items={photos.map((file) => ({ url: fileUrl(file.href!), alt: file.name }))} external={composer?.open ? { label: composer.open.words, href: composer.open.url } : undefined} />
      )}
    </>
  )
}

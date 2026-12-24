'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useLocale, useReader, useT } from '../../../lib/i18n/provider'
// pt-w2 W2.3 (lane pt-, S5): the jump both doors run — pages of 200 over the SAME portal page read, at most 1,000, the row lit.
import { JUMP_LIMIT, JUMP_PAGE, jumpRefusal, lightRow, pageBackOrNow } from '../../../lib/record-thread/jump'
import { useJumpAsk } from '../../../lib/chat-panel/search/jump-ask'
import type { PortalThreadMessage } from '../../../lib/record-thread/partner/model'
import { partnerCardOf } from '../../../lib/record-thread/partner/cards'
import { useChatNav } from '../../../lib/chat-panel/nav'
import { beginText, useBegunText, withBegun } from '../../../lib/record-thread/partner/begun-text'
import type { TalkTarget } from '../../../lib/record-thread/talk/model'
import { useKeptBox, wentAlready, type KeptParts } from '../../../lib/record-thread/partner/kept-box'
import type { MessageOks } from '../../../lib/record-thread/card/view/OkPills'
import { oksAfter, sayOk, withOksOf } from '../../../lib/record-thread/oks'
import { AFTER_UNDO_MS, useWaitingClock, waitingIdOf, withWaiting } from '../../../lib/record-thread/waiting'
import { fetchChatCards, fetchThread, partnerWaitingFrom, sendWaitingMessage, takeBackMessage, writeMessage, type ChatCardRead, type ChatSaidRead, type PartnerMessageRead, type PartnerRecord, type PartnerThreadRead, type PartnerWaiting } from '../api'
// B-TH-229: reading marks the conversation read for this portal person.
import { markThreadRead } from '../api'
// B-TH-286: the pins of messages shared with this customer (never an office note's, never who pinned).
import { fetchPins, type PartnerPinRead } from '../api'
import { usePortalFrame, usePortalLive, usePortalUnsaved } from '../frame'
// ---- B-TH-273: docked in the portal record frame — the person's own new count goes to its "Messages (2 new)" button, and the
// conversation is marked read only while it is on screen (never behind the narrow page's button).
import { usePortalRecordFrame } from '../record/PortalRecordFrame'
// ---- end B-TH-273
import { frameNewCount, jumpWordsKey, portalMessageOf, replyRefusalKey, THREAD_BODY_LIMIT, threadHeldKey } from '../thread-model'
import { mentionRefusalKey } from '../thread-model' // owr-s1-7b
import { bridgePriceKey } from '../thread-model' // session 5 N23
import { backInText, deleteCardTone, listToNewest, waitingMessageOf } from '../thread-model' // owr-s1-10
import { ThreadView } from '../view/ThreadView'
// ---- F-CP-156 (customer page plan C7, D12; B-CP-078, B-CP-079): "Ask <name>, factory designer" — the one name, the chip, the "@".
import { issuePath } from '../../../lib/api/errors'
import { fetchFactoryDesigner } from '../api'
import { designerAskedOf, designerBoxShows, designerChipShows, designerRefusalKey, withDesignerMention } from '../thread-model'
// ---- end F-CP-156
// owr-s1-5 (5.2 – 5.4): photos, files and voice notes through the thread's files route; the buyer's bin; the media port.
import { chatPanelApiOf } from '../../../lib/chat-panel/api'
import { catalogueFor, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { deleteRefusalKey, deleteScopeOf, doneKeyOf, DONE_WORDS_MS, excerptOf, MessageDeleteWindow, type DeleteFor } from '../../../lib/chat-panel/delete'
import { mayDelete, portalDeleteRight } from '../../../lib/record-thread/card/model'
import { ThreadMediaContext } from '../../../lib/record-thread/card/use-thumbnails'
import { timeOf } from '../../../lib/record-thread/parts/time'
import { voiceContentType, voiceName } from '../../../lib/record-thread/voice/model'
import { addDropped, dropPreview, previewOf, type DraftFile } from '../../../lib/record-thread/attachments/model'
// The customer's answer to what the factory asks: one way and one window for every page.
import { sendAnswers, takeAnswersBack } from '../../customer/answers/api'
import { asksOf, isTyped, NS as ANSWERS_NS } from '../../customer/answers/model'
import { useAnswers } from '../../customer/answers/use-answers'
import { NS as HOME_NS } from '../../customer/home/model'
import { fetchWaiting } from '../../customer/waiting/api'
import { WithMessages } from '../../../record-panels/i18n'
import { portalMediaPort, uploadPortalFile, type PortalUpload } from './chat-media'
// owr-s1-7b (7.2): in the chat panel a post names the people of the chat the text names (the host's ChatMentions).
import { chatMentionsFor, chatMentionsIn, useChatMentions } from '../../../lib/record-thread/helpers/view/MentionInput'
import './thread.css'
import { readsLists } from '../../../lib/i18n/program-lists'

readsLists('chat-panel', 'record-thread-partner')

/**
 * The conversation about one record (or the account, `Party`) as the partner sees it: GET /portal/threads/:type/:id, a post
 * = POST …/messages/waiting under one key per draft (a retry after a lost answer posts once): ten seconds on the server with Undo, then it goes. Typed text is guarded: leaving asks
 * first (Leave without sending?). New messages arrive by the live channel's hints; the box keeps the focus after Send.
 * pt-w2 W2.3 (lane pt-; ONE SHARED THREAD): drawn by the ONE partner face (the office's row, list, composer row, pinned bar) through
 * ThreadView: Reply answers a message (`replyToMessageId`; refused: the words say why, nothing written, the text and the bar stay); a
 * quote or a pin goes to its message (older pages of 200 read if it must, at most 1,000; the row lit); older pages on scroll; the list
 * opens at the person's first new message; a live hint or a Send MERGES the newest page into what is loaded (A7). Off a record frame
 * (a project, a request, a record page) the column is bounded: its list scrolls itself (A6).
 */
export interface PortalThreadProps {
  type: string
  id: string
  /** The box takes the focus once read ("Ask a question"). */
  focus?: boolean
  title?: string
  /** The record as the partner knows it, once read (a record page fills its band with it). */
  onRecord?: (record: PartnerRecord) => void
  /** The record is not one of theirs, or no longer exists (404). */
  onMissing?: () => void
  // B-TH-222: the messages as read, oldest first (the request page quotes our question of a request that waits for the customer).
  onMessages?: (messages: readonly PortalThreadMessage[]) => void
  /** pt-w2 (A19): more sentences for the ⓘ, the page's own (the supplier order's price talk). */
  help?: readonly string[]
  /** pt-w2 (A11): the frame's widths and the current one, and its chooser (a width, 'hide', 'reset'); absent: no ⋮. */
  width?: { readonly widths: readonly string[]; readonly current: string | null } | null
  choose?: ((width: string) => void) | null
}

/** The chats the factory asks its customer in. */
const CARD_RECORDS: ReadonlySet<string> = new Set(['SalesOrder', 'PortalOrderRequest'])

export function PortalThread(props: PortalThreadProps) {
  // The window that answers a question of the factory brings its own words.
  return (
    <WithMessages namespaces={ANSWER_WORDS}>
      <Conversation {...props} />
    </WithMessages>
  )
}
const ANSWER_WORDS: readonly string[] = [ANSWERS_NS, HOME_NS, 'shell', 'ds-words']

function Conversation({ type, id, focus = false, title, onRecord, onMissing, onMessages, help, width, choose }: PortalThreadProps) {
  const frame = usePortalFrame()
  const router = useRouter()
  const t = useT('portal')
  const locale = useLocale()
  const [read, setRead] = useState<PartnerThreadRead | null>(null)
  const [older, setOlder] = useState<PartnerMessageRead[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading')
  const [olderState, setOlderState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  // ---- owr-s1-5: the bin's window (the buyer: its own messages for everyone, any for me) and its answer; the media port.
  const [deleting, setDeleting] = useState<string | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null)
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null) // owr-s1-14 (look r29)
  useEffect(() => () => {
    if (doneTimer.current) clearTimeout(doneTimer.current)
  }, [])
  const mediaPort = useMemo(() => portalMediaPort(frame.api), [frame.api])
  const deleteRight = useMemo(() => portalDeleteRight(frame.me.permissions), [frame.me.permissions])
  // video PR-3: the delete words as the page's reader reads them (outside-words.json): the portal says "Eliminato per voi.", never the office's "te".
  const reader = useReader()
  const deleteWords = useMemo(() => createTranslator(locale, catalogueFor(locale, 'chat-panel', reader)), [locale, reader])
  // owr-s1-10 (look r28): the partner face's names (PartnerColumn's), for the card's face in the writer's colour.
  const partnerWords = useMemo(() => createTranslator(locale, messagesFor(locale, ['record-thread-partner'])['record-thread-partner'] ?? {}), [locale])
  // pt-w2 W2.3: the message the box answers, what the last post said, the row a jump lights, the person's reading on arrival.
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [flash, setFlash] = useState<{ id: string; seq: number } | null>(null)
  const [arrival, setArrival] = useState<{ firstNewId: string | null; newCount: number } | null>(null)
  const key = useRef<string | null>(null)
  // The person's own messages in their ten seconds, and what each held in the box (its files stay on this device until it went).
  const [waits, setWaits] = useState<readonly PartnerWaiting[]>([])
  // What the factory asks in this chat, as cards (none on a supplier's or a workshop's record: their questions stand on their pages).
  const [cards, setCards] = useState<readonly ChatCardRead[]>([])
  // What the person answered here a moment ago, and until when Undo stands (by this screen's clock).
  const [answered, setAnswered] = useState<(ChatSaidRead & { readonly until: number | null; readonly busy?: boolean; readonly problem?: string | null }) | null>(null)
  const [cardBusy, setCardBusy] = useState<string | null>(null)
  const [cardProblem, setCardProblem] = useState<string | null>(null)
  const kept = useRef(new Map<string, { readonly files: readonly DraftFile[]; readonly replyTo: string | null; readonly ask: boolean; readonly voice?: boolean }>())
  const box = useRef<HTMLDivElement>(null)
  // owr-s1-10 (item 5, look r6 phone): after Reply and after a send the list shows its newest message (asked by a count, done once drawn).
  const [toNewest, setToNewest] = useState(0)
  useLayoutEffect(() => {
    if (toNewest > 0) listToNewest(box.current)
  }, [toNewest])
  // A7: older pages were read (a scroll up, a jump): a re-read of the newest page keeps them and their cursor.
  const olderRead = useRef(false)
  // ---- B-TH-286: the pins, read with the conversation (a failed read shows none: they are a pointer, never the only copy).
  const [pins, setPins] = useState<PartnerPinRead[]>([])
  // ---- F-CP-156: the one factory designer the customer may ask (null: none named, or not a customer's portal) and the ask.
  const [designerName, setDesignerName] = useState<string | null>(null)
  const [askDesigner, setAskDesigner] = useState(false)
  const customer = frame.kinds.includes('CUSTOMER')
  useEffect(() => {
    if (!customer) return
    const abort = new AbortController()
    fetchFactoryDesigner(frame.api, abort.signal)
      .then(setDesignerName)
      .catch(() => setDesignerName(null))
    return () => abort.abort()
  }, [customer, frame.api])
  // ---- end F-CP-156
  const told = useRef({ onRecord, onMissing, onMessages })
  told.current = { onRecord, onMissing, onMessages }
  // ---- B-TH-273
  const dockFrame = usePortalRecordFrame()
  const onScreen = dockFrame ? dockFrame.onScreen : true
  const reportNew = dockFrame?.reportNew
  // pt-fx2 (W-01b): the button says the face's own count — the band's and the down button's (the reader's own messages never new).
  const loadedRef = useRef<PartnerMessageRead[]>([])
  loadedRef.current = [...(read?.messages ?? []), ...older]
  useEffect(() => {
    if (state === 'ready') reportNew?.(frameNewCount([...(read?.messages ?? []), ...older], read?.reading))
  }, [state, read, older, reportNew])
  // ---- end B-TH-273

  const asksHere = customer && CARD_RECORDS.has(type) && frame.me.permissions.includes('threads.read')
  // A failed read keeps what stood.
  const loadCards = useCallback(
    (signal?: AbortSignal) =>
      fetchChatCards(frame.api, type, id, signal).then(
        (now) => {
          setCards(now.cards)
          setAnswered(now.said ? { ...now.said, until: now.said.inMs > 0 ? Date.now() + now.said.inMs : null } : null)
        },
        () => undefined,
      ),
    [frame.api, type, id],
  )
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const answer = await fetchThread(frame.api, type, id, null, signal)
        setRead(answer)
        setWaits((answer.waiting ?? []).map((item) => partnerWaitingFrom(item)))
        // A sent order that is an order now: what waits for them stands in the order's chat.
        if (asksHere && !answer.now) void loadCards(signal)
        told.current.onRecord?.(answer.record)
        // A7: the newest page MERGES into what is loaded — the older pages read stay (minus what the newest page holds now).
        const newest = new Set(answer.messages.map((message) => message.id))
        setOlder((now) => now.filter((message) => !newest.has(message.id)))
        if (!olderRead.current) setCursor(answer.nextCursor)
        setArrival((now) => now ?? (answer.reading ? { firstNewId: answer.reading.firstNewMessageId, newCount: answer.reading.newCount } : null))
        setState('ready')
        // B-TH-286: the pins of this conversation, as this customer may see them.
        void fetchPins(frame.api, type, id, signal)
          .then(setPins)
          .catch(() => undefined)
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') return
        if (isApiError(error) && error.kind === 'not_found') told.current.onMissing?.()
        setState('error')
      }
    },
    [frame.api, type, id, asksHere, loadCards],
  )

  useEffect(() => {
    const abort = new AbortController()
    setCards([])
    setAnswered(null)
    setCardProblem(null)
    setState('loading')
    setOlder([])
    olderRead.current = false
    setArrival(null)
    setReplyTo(null)
    setWaits([])
    void load(abort.signal)
    return () => abort.abort()
  }, [load])

  // A new message on this record (ours by mail or in the app, a colleague's in the portal): read the newest page again.
  usePortalLive({ onChange: (change) => (change.type.startsWith('thread.') || change.type.startsWith('approval_request.') || change.type === 'partner_notification.created' ? void load() : undefined), onReconnect: () => void load() })

  // B-TH-229 (B-TH-027, T1-F04, PL3-F08): reading marks the conversation read for this person — after the messages were on screen a
  // second while the page is in view, up to the newest one read; once per read (a re-read after it has nothing new). Only the
  // person's own mark: the face reports nothing it saw (A14), and nobody sees who read what.
  useEffect(() => {
    const newest = read?.messages[0]?.id
    // B-TH-273: only while the conversation is on screen (docked, or the narrow page's full-width view open).
    if (state !== 'ready' || !newest || (read?.reading?.newCount ?? 0) <= 0 || !onScreen) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        // B-TH-273: the frame's button follows the count the API answers after the mark — by the face's rule (pt-fx2: the
        // server's count holds the reader's own messages).
        if (document.visibilityState === 'visible')
          void markThreadRead(frame.api, type, id, newest)
            .then((answer) => reportNew?.(frameNewCount(loadedRef.current, answer.reading, newest)))
            .catch(() => undefined)
      }, 1_000)
    }
    if (document.visibilityState === 'visible') later()
    const onVisible = () => document.visibilityState === 'visible' && later()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [state, read, frame.api, type, id, onScreen, reportNew])

  // "Ask a question" opens the box with the focus in it.
  useEffect(() => {
    if (!focus || state !== 'ready') return
    box.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
  }, [focus, state])

  // F-CP-156: the box shows for a name to ask, on a record the customer may ask on, while it may write here.
  const boxShows = designerBoxShows({ name: designerName, type, canPost: read?.composer.canPost ?? false })
  // owr-s1-7b: the chat panel's @ for THIS chat (none on a record page, a link, or another chat).
  const chatMentions = chatMentionsFor(useChatMentions(), { type, id })
  // ---- pictures and files stand in the box with their look until Send: words beside them, more of them, one taken off. They stay on this device
  // until then (the factory sees nothing that was not sent).
  const [files, setFiles] = useState<readonly DraftFile[]>([])
  const filesRef = useRef(files)
  filesRef.current = files
  const blobs = useRef(new Map<string, File>())
  const addFiles = (dropped: readonly File[]) => {
    key.current = null
    setFailed(null)
    let now = [...filesRef.current]
    for (const file of dropped) {
      const result = addDropped(now, [{ name: file.name || 'photo.jpg', type: file.type, size: file.size }], 'PARTY', () => `box-${newIdempotencyKey()}`)
      for (const row of result.added) {
        blobs.current.set(row.key, file)
        now = [...now, row.phase === 'uploading' ? { ...row, phase: 'done' as const, ...previewOf(file) } : row]
      }
    }
    setFiles(now)
  }
  const removeFile = (fileKey: string) => {
    key.current = null
    blobs.current.delete(fileKey)
    dropPreview(filesRef.current.find((file) => file.key === fileKey))
    setFiles((now) => now.filter((file) => file.key !== fileKey))
  }
  // Words that came back into the box and went all the same (the page closed in that moment, an answer lost): out of the box once the chat is read.
  const cameBack = useRef<KeptParts | null>(null)
  useEffect(() => {
    const was = cameBack.current
    if (!read || !was) return
    cameBack.current = null
    const mine = [...read.messages.filter((message) => message.author.mine), ...(read.waiting ?? []).filter((one) => one.state !== 'FAILED' && one.state !== 'UNDONE')]
    if (wentAlready(was, mine)) setDraft((now) => (now === was.draft ? '' : now))
  }, [read])
  // What stands in the box unsent is kept: another chat, another page, the browser closed. A preview of the portal by the office keeps nothing.
  const letWordsGo = useKeptBox(frame.me.preview ? null : frame.me.user.id, { type, id }, { draft, files, replyTo }, blobs, (parts) => {
    cameBack.current = parts
    setDraft(parts.draft)
    setFiles(parts.files)
    setReplyTo(parts.replyTo)
  })
  // Words a page began for the person ("We paid: …"): into an empty box, for them to read and send.
  useBegunText({ type, id }, state === 'ready', (begun) => {
    setDraft((now) => withBegun(now, begun))
    box.current?.querySelector<HTMLTextAreaElement>('textarea.fw-rt-cx-text')?.focus()
  })
  /** Each file up, once: their ids; null: one did not make it (it says so in the box). */
  const putUp = useCallback(
    async (rows: readonly DraftFile[]): Promise<string[] | null> => {
      const ids: string[] = []
      let broke = false
      const set = (fileKey: string, change: Partial<DraftFile>) => setFiles((now) => now.map((file) => (file.key === fileKey ? { ...file, ...change } : file)))
      for (const row of rows) {
        const blob = blobs.current.get(row.key)
        if (row.fileId || !blob) {
          if (row.fileId) ids.push(row.fileId)
          continue
        }
        set(row.key, { phase: 'uploading', problem: undefined })
        try {
          const fileId = await uploadPortalFile(frame.api, type, id, { blob, name: row.name, contentType: row.contentType })
          if (!fileId) throw new Error('held')
          ids.push(fileId)
          set(row.key, { phase: 'done', fileId })
        } catch (error) {
          broke = true
          set(row.key, { phase: 'failed', problem: { key: isApiError(error) ? (error.kind === 'forbidden' ? 'failed.forbidden' : 'failed.refused') : error instanceof Error && error.message === 'held' ? 'failed.quarantined' : 'failed.failed' } })
        }
      }
      return broke ? null : ids
    },
    [frame.api, type, id],
  )
  const send = useCallback(async (): Promise<boolean> => {
    const body = draft.trim()
    const standing = filesRef.current.filter((file) => file.phase !== 'refused')
    if ((!body && standing.length === 0) || sending) return false
    key.current ??= newIdempotencyKey()
    setSending(true)
    setFailed(null)
    // The pictures and files of the box go up first, each once (one that did not make it stays, with Retry); then ONE message carries them.
    const attachments = await putUp(standing)
    if (attachments === null) {
      setSending(false)
      setFailed(t('thread.files.failed'))
      return false
    }
    const asking = boxShows && askDesigner // F-CP-156
    const mentions = chatMentions ? chatMentionsIn(body, chatMentions).map((person) => person.id) : [] // owr-s1-7b: ids still in the text, ≤ 20
    try {
      const answer = await writeMessage(frame.api, type, id, body, key.current, { askFactoryDesigner: asking, replyToMessageId: replyTo, mentions, attachments })
      key.current = null
      kept.current.set(answer.waiting.id, { files: standing, replyTo, ask: asking })
      setWaits((now) => withWaiting(now, answer.waiting))
      setDraft('')
      setFiles([])
      setReplyTo(null)
      // ---- F-CP-156: "We asked Giulia Verdi." (or: the day's asks are used up, the message reached the team) in the box's ONE bar.
      setAskDesigner(false)
      const asked = asking ? designerAskedOf(answer.designerAsk) : null
      setSaid(asked ? t(asked.key, asked.name ? { name: asked.name } : undefined) : null)
      // ---- end F-CP-156
      setToNewest((n) => n + 1) // owr-s1-10 (item 5)
      return true
    } catch (error) {
      const kind = isApiError(error) ? error.kind : 'internal'
      const paths = isApiError(error) ? error.issues.map(issuePath) : []
      // ---- owr-s1-7b: a person named who is not in the chat (400 MENTION_NOT_IN_CHAT): nothing was posted, the text stays, the words say how.
      const notInChat = mentionRefusalKey(paths)
      if (notInChat) {
        key.current = null
        setFailed(t(notInChat))
        return false
      }
      // ---- pt-w2 W2.3 (S.6): a reply the server refused wrote nothing — the text and the reply bar stay, the words say why.
      const refused = replyTo && kind === 'conflict' ? replyRefusalKey(paths) : null
      if (refused) {
        key.current = null
        setFailed(t(refused))
        return false
      }
      // ---- session 5 N23: a price in a chat the factory floor reads — nothing was posted, the text stays, the words say where prices go.
      const price = bridgePriceKey(paths)
      if (price) {
        key.current = null
        setFailed(t(price))
        return false
      }
      // ---- F-CP-156: the ask refused before the post (nothing posted): the text stays, with its words; no name now → no chip.
      const refusal = asking && kind === 'conflict' ? designerRefusalKey(paths) : null
      if (refusal) {
        key.current = null
        setAskDesigner(false)
        setFailed(t(refusal))
        return false
      }
      // ---- end F-CP-156
      setFailed(t(`thread.failed.${kind === 'conflict' || kind === 'forbidden' || kind === 'invalid' || kind === 'unavailable' ? kind : 'other'}`))
      return false
    } finally {
      setSending(false)
    }
  }, [draft, sending, frame.api, type, id, load, t, boxShows, askDesigner, replyTo, chatMentions, putUp])

  // ---- the ten seconds: when one's time is over the page asks the server to send it (the server does it too, with the page closed); Undo takes it back.
  const letGo = (waitId: string) => {
    for (const file of kept.current.get(waitId)?.files ?? []) {
      dropPreview(file)
      blobs.current.delete(file.key)
    }
    kept.current.delete(waitId)
  }
  const waitMoved = (item: PartnerWaiting) => {
    setWaits((now) => withWaiting(now, item))
    if (item.state !== 'SENT') return
    // "We asked Giulia Verdi." once it went.
    if (kept.current.get(item.id)?.ask && designerName) {
      const asked = designerAskedOf({ asked: true, name: designerName })
      if (asked) setSaid(t(asked.key, asked.name ? { name: asked.name } : undefined))
    }
    letGo(item.id)
    void load()
  }
  useWaitingClock(waits, (waitId) => sendWaitingMessage(frame.api, waitId), waitMoved)
  const undo = async (messageId: string) => {
    const waitId = waitingIdOf(messageId)
    if (!waitId) return
    setFailed(null)
    try {
      const taken = await takeBackMessage(frame.api, waitId, newIdempotencyKey())
      const was = kept.current.get(waitId)
      kept.current.delete(waitId)
      key.current = null
      setWaits((now) => withWaiting(now, taken))
      if (was?.voice) {
        setSaid(t('thread.undo.voice'))
        return
      }
      setDraft((now) => backInText(taken.body, now))
      // Its files are gone from the factory: the ones this device still holds stand in the box again, to go up anew with the next Send.
      if (was) setFiles((now) => [...was.files.filter((file) => !now.some((one) => one.key === file.key)).map((file) => ({ ...file, phase: 'done' as const, fileId: undefined, problem: undefined })), ...now])
      else if (taken.attachments.length > 0) setFailed(t('thread.undo.files'))
      setReplyTo(was?.replyTo ?? taken.replyToMessageId)
      if (was?.ask) setAskDesigner(true)
      box.current?.querySelector<HTMLTextAreaElement>('textarea.fw-rt-cx-text')?.focus()
    } catch (error) {
      const late = isApiError(error) && error.issues.some((issue) => issuePath(issue) === 'refusal/ALREADY_WENT')
      setFailed(t(late ? 'thread.undo.late' : 'thread.undo.failed'))
      if (late) void load()
    }
  }

  // ---- the cards: a question is answered the portal's one way (customer/answers): one tap says yes, anything else opens its window here; the answer
  // waits its seconds on the server, and its Undo stands at the end of the chat. Then the cards are read again: it is the factory's.
  const { refreshTasks } = frame
  const answersMoved = useCallback(() => {
    void loadCards()
    refreshTasks()
  }, [loadCards, refreshTasks])
  const windows = useAnswers({ held: frame.me.preview ? t('preview.held') : null, onChanged: answersMoved, saysItself: true })
  const goes = answered ? (answered.until ?? 0) : null
  useEffect(() => {
    if (goes === null) return
    const timer = setTimeout(answersMoved, Math.max(0, goes - Date.now()) + AFTER_UNDO_MS + 1_000)
    return () => clearTimeout(timer)
  }, [goes, answersMoved])
  // The pictures of the questions, as their own window reads them: a design's file is no photo of the chat (it has no small preview there).
  const askFiles = windows.files
  useEffect(() => {
    for (const card of cards) for (const file of card.pictures) askFiles.want(file)
  }, [cards, askFiles])
  const asking = useMemo(() => {
    const files = new Map(cards.flatMap((card) => card.pictures.map((file) => [file.id, file] as const)))
    const pictureOf = (fileId: string) => {
      const file = files.get(fileId)
      const now = file ? askFiles.of(file) : null
      return { src: now?.state === 'picture' ? now.url : null, failed: now?.state === 'error' || now?.state === 'pdf' }
    }
    const words = !answered
      ? ''
      : answered.change === 0
        ? partnerWords('card.said', { count: answered.yes })
        : answered.yes === 0
          ? partnerWords('card.saidChange', { count: answered.change })
          : partnerWords('card.saidBoth', { yes: answered.yes, change: answered.change })
    return {
      cards: cards.map((card) => partnerCardOf(card, locale, pictureOf)),
      said: answered ? { id: answered.holdIds.join(','), words, until: answered.until, busy: answered.busy === true, problem: answered.problem ?? null } : null,
      busy: cardBusy,
      problem: cardProblem,
    }
  }, [cards, answered, locale, cardBusy, cardProblem, partnerWords, askFiles])
  const undoAnswer = async () => {
    if (!answered || answered.busy) return
    setAnswered({ ...answered, busy: true })
    try {
      const { refused } = await takeAnswersBack(frame.api, answered.holdIds, newIdempotencyKey())
      if (refused !== null) return setAnswered({ ...answered, until: null, problem: refused })
    } catch {
      return setAnswered({ ...answered, problem: partnerWords('card.failedYes') })
    }
    answersMoved()
  }
  // One tap under a message: it reads so at once, then as the server says; it could not be said: as it was.
  const okMessage = async (messageId: string, word: 'OK' | 'LATER' | null) => {
    const was = [...(read?.messages ?? []), ...older].find((message) => message.id === messageId)?.oks ?? null
    const show = (oks: MessageOks | null) => {
      setRead((now) => (now ? { ...now, messages: withOksOf(now.messages, messageId, oks) } : now))
      setOlder((now) => withOksOf(now, messageId, oks))
    }
    show(oksAfter(was, word))
    try {
      show(await sayOk(frame.api, 'portal', messageId, word, newIdempotencyKey()))
    } catch {
      show(was)
      setFailed(t('thread.failed.other'))
    }
  }
  const sayYes = async (cardId: string) => {
    const card = cards.find((one) => one.id === cardId)
    if (!card || cardBusy) return
    setCardBusy(cardId)
    setCardProblem(null)
    try {
      const { rows } = await sendAnswers(frame.api, card.requests.map((request) => ({ requestId: request.id, version: request.version, decision: 'APPROVED' as const, answer: null, files: request.files })), newIdempotencyKey())
      // One of several that takes no answer any more: its card stands again and says why; the others wait their seconds.
      if (!rows.some((row) => row.held)) setCardProblem(rows.find((row) => row.refusal)?.refusal?.message ?? partnerWords('card.failedYes'))
      await loadCards()
      setToNewest((n) => n + 1)
      refreshTasks()
    } catch {
      setCardProblem(partnerWords('card.failedYes'))
      void loadCards() // answered or changed meanwhile: the cards as they are now
    } finally {
      setCardBusy(null)
    }
  }
  /** Its window, in the chat; one the law signs by hand (a typed name), or gone meanwhile: its own page. */
  const answerCard = async (cardId: string, pictureId?: string) => {
    const ids = new Set(cards.find((one) => one.id === cardId)?.requests.map((request) => request.id) ?? [cardId])
    const asks = await fetchWaiting(frame.api).then(({ items }) => asksOf(items, locale).filter((ask) => ids.has(ask.id)), () => [])
    if (asks.length > 0 && !asks.some((ask) => isTyped(ask.kind))) return windows.open(asks, asks.find((ask) => ask.files.some((file) => file.id === pictureId))?.id ?? null)
    router.push(`${frame.prefix}/waiting?decide=${encodeURIComponent(cardId)}`)
  }

  // The talk before the order, and back: the panel's own door to another chat (a page without the panel has no such line). Words typed in the old chat
  // and not sent go along into the order's box.
  const nav = useChatNav()
  const openTalk = nav
    ? (talk: TalkTarget) => {
        if (read?.now && draft.trim() !== '') {
          beginText({ type: talk.type, id: talk.id, text: draft, typed: true })
          letWordsGo()
          setDraft('')
        }
        nav.openChat(talk)
      }
    : undefined

  usePortalUnsaved(`thread:${type}:${id}`, { dirty: draft.trim() !== '' || files.length > 0, what: t('unsaved.message'), save: send })

  const messages = useMemo<PortalThreadMessage[]>(() => {
    const all = [...(read?.messages ?? []), ...older]
    // The API pages newest first; a conversation reads down, oldest first.
    return [...all.slice().reverse().map((message) => portalMessageOf(message, locale)), ...waits.map((item) => waitingMessageOf(item, locale, all))]
  }, [read, older, locale, waits])

  // B-TH-222
  useEffect(() => {
    if (state === 'ready') told.current.onMessages?.(messages)
  }, [messages, state])

  // Older pages as the person scrolls up (the list's top sentinel asks once per page; a failed page offers Retry).
  const more = async () => {
    if (!cursor || olderState === 'loading') return
    setOlderState('loading')
    try {
      const page = await fetchThread(frame.api, type, id, cursor)
      olderRead.current = true
      setOlder((now) => [...now, ...page.messages.filter((message) => !now.some((one) => one.id === message.id))])
      setCursor(page.nextCursor)
      setOlderState('idle')
    } catch {
      setOlderState('failed')
    }
  }

  // ---- pt-w2 W2.3 (S5): to a message a quote or a pin names — the SAME page read in pages of 200 until it is there (at most 1,000
  // older messages), ONE update for them all, then the row centred in its list, focused and lit. Not reached: the words say why.
  const latest = useRef({ read, older, cursor })
  latest.current = { read, older, cursor }
  const jumpTo = useCallback(
    async (messageId: string) => {
      const now = latest.current
      const loaded = new Set([...(now.read?.messages ?? []), ...now.older].map((message) => message.id))
      // pt-fx1 R-1: a loaded message is reached in this same turn (no await), the same timing in both doors.
      const back = pageBackOrNow({
        id: messageId,
        has: (one) => loaded.has(one),
        cursor: now.cursor,
        readPage: (from: string, size: number) => fetchThread(frame.api, type, id, from, undefined, size),
        page: JUMP_PAGE,
        limit: JUMP_LIMIT,
      })
      const { read: pages, cursor: after, found, failed: broke, pages: count } = back instanceof Promise ? await back : back
      if (count > 0) {
        olderRead.current = true
        setOlder((list) => [...list, ...pages.filter((message) => !list.some((one) => one.id === message.id))])
        setCursor(after)
      }
      const refusal = jumpRefusal({ found, failed: broke, cursor: after })
      if (refusal) {
        setFailed(t(jumpWordsKey(refusal)))
        return
      }
      setFlash((was) => ({ id: messageId, seq: (was?.seq ?? 0) + 1 }))
      requestAnimationFrame(() => lightRow(messageId))
    },
    [frame.api, type, id, t],
  )
  // owr-s1-7: a search hit of the chat panel opens this chat AT its message (the same jump, once the thread is read).
  useJumpAsk({ type, id }, state === 'ready', jumpTo)
  // ---- end pt-w2 W2.3

  const composer = read?.composer ?? null
  const heldKey = composer && !composer.canPost ? threadHeldKey(composer.reason) : null
  const admins = frame.access?.admins.map((admin) => admin.displayName) ?? []
  const accessLine = composer?.reason === 'NO_COMMENT' ? (admins.length > 0 ? t('thread.whoCan', { names: admins.join(', ') }) : t('thread.whoCanNoAdmin')) : null
  const isAccount = type === 'Party'
  const helpLines = [...(read?.designers ?? []).map((name) => t('thread.designer.writesWithYou', { name })), ...(help ?? [])]

  // ---- owr-s1-5 (5.2): a voice note goes up, then ONE message carries it.
  const sendUploads = async (uploads: readonly PortalUpload[]) => {
    if (uploads.length === 0) return
    setSending(true)
    setFailed(null)
    try {
      const ids: string[] = []
      for (const upload of uploads) {
        const fileId = await uploadPortalFile(frame.api, type, id, upload)
        if (fileId) ids.push(fileId)
      }
      if (ids.length === 0) throw new Error('no file available')
      const { waiting } = await writeMessage(frame.api, type, id, '', newIdempotencyKey(), { attachments: ids })
      kept.current.set(waiting.id, { files: [], replyTo: null, ask: false, voice: true })
      setWaits((now) => withWaiting(now, waiting))
      setToNewest((n) => n + 1) // owr-s1-10 (item 5)
    } catch (error) {
      setFailed(t(isApiError(error) && error.issues.some((issue) => issuePath(issue) === 'refusal/TOO_MANY_VOICE') ? 'thread.voice.tooMany' : isApiError(error) && error.issues.some((issue) => issuePath(issue) === 'refusal/VOICE_TOO_LONG') ? 'thread.voice.tooLong' : 'thread.files.failed'))
    } finally {
      setSending(false)
    }
  }
  // ---- owr-s1-5 (5.4): Delete for me / for everyone (S1-contract § 3) — the thread reads again; the done words in the ONE bar.
  const toDelete = deleting ? (messages.find((message) => message.id === deleting) ?? null) : null
  const runDelete = async (forWhom: DeleteFor) => {
    if (!toDelete) return
    setDeleteBusy(true)
    setDeleteProblem(null)
    try {
      const answer = await chatPanelApiOf(frame.api, 'portal').deleteMessage(toDelete.id, forWhom)
      setDeleting(null)
      const done = deleteWords(answer.mailed ? 'del.mailed' : doneKeyOf(forWhom))
      setSaid(done)
      // owr-s1-14 (look r29; prototype ui.js:304 `toast`: gone after 2600 ms): the done words leave the bar by themselves.
      if (doneTimer.current) clearTimeout(doneTimer.current)
      doneTimer.current = setTimeout(() => setSaid((now) => (now === done ? null : now)), DONE_WORDS_MS)
      void load()
    } catch (error) {
      setDeleteProblem(deleteRefusalKey(error))
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <ThreadMediaContext.Provider value={mediaPort}>
    <div ref={box} className={dockFrame ? 'fw-pthr' : 'fw-pthr is-bounded'}>
      <MessageDeleteWindow
        open={toDelete !== null}
        door="portal"
        card={toDelete ? { who: toDelete.author.name, you: toDelete.author.mine, time: timeOf(toDelete.at, locale), words: excerptOf({ body: toDelete.body, files: (toDelete.attachments ?? []).map((file) => ({ contentType: file.contentType ?? '' })) }), tone: deleteCardTone(messages, toDelete.id, { you: partnerWords('you'), yourTeam: partnerWords('yourTeam'), company: frame.me.company.name, factory: partnerWords('factory') /* owr-s1-14 cv-C1 */ }) } : null}
        scope={deleteScopeOf(deleteRight, toDelete?.author.mine ?? false)}
        busy={deleteBusy}
        problem={deleteProblem ? deleteWords(deleteProblem) : null}
        onCancel={() => {
          setDeleting(null)
          setDeleteProblem(null)
        }}
        onDelete={(forWhom) => void runDelete(forWhom)}
      />
      <ThreadView
        model={{
          kind: isAccount ? 'account' : 'record',
          state,
          title: title ?? (isAccount ? t('thread.accountTitle') : t('thread.title')),
          record: read ? { theirs: read.record.theirRef ?? (isAccount ? frame.me.party.name : null), ours: read.record.ourRef } : null,
          companyName: frame.me.company.name,
          messages,
          ...(asking.cards.length > 0 || asking.said ? { cards: asking } : {}),
          composer: composer
            ? {
                value: draft,
                busy: sending,
                ...(files.length > 0 ? { files } : {}),
                heldReason: heldKey ? t(heldKey) : null,
                hint: composer.replyByEmail ? t('thread.hint') : null,
                limit: THREAD_BODY_LIMIT,
              }
            : null,
          loadMore: cursor ? { busy: olderState === 'loading' } : null,
          older: olderState,
          reading: arrival,
          flash,
          replyTo,
          said,
          accessLine,
          failed,
          before: read?.before,
          nowOrder: read?.now,
          // B-TH-286: one line per pin — who wrote it, one line of its words (or why not); never who pinned.
          pins: pins.map((pin) => ({ id: pin.messageId, author: pin.message.removed ? null : pin.message.authorName, words: pin.message.excerpt, date: pin.pinnedAt, pinnedAt: pin.pinnedAt, files: pin.message.attachmentCount, removed: pin.message.removed })),
          // F-CP-156: "Ask <name>, factory designer" in the box's chips row; an "@" being typed: the chip completes it.
          designer: boxShows && designerName ? { name: designerName, ask: askDesigner, chip: designerChipShows(draft, designerName), held: null } : null,
          ...(helpLines.length > 0 ? { help: helpLines } : {}),
          width: width && choose ? { ...width, choose } : null,
        }}
        onChange={(value) => {
          setDraft(value)
          if (failed) setFailed(null)
          if (said) setSaid(null)
          // F-CP-156: the "@" shortcut — the name typed whole ("@Giulia Verdi") ticks the ask; a new ask is a new post (its own key).
          if (boxShows && designerName && !askDesigner && value.includes(`@${designerName}`)) {
            key.current = null
            setAskDesigner(true)
          }
        }}
        onSend={() => void send()}
        // ---- F-CP-156: a change of the ask is a new post (its own key); the chip, while an "@" is typed, puts "@<name> " in the text and ticks.
        onAskDesigner={(ask) => {
          key.current = null
          setAskDesigner(ask)
        }}
        onDesignerChip={() => {
          if (!designerName) return
          key.current = null
          setDraft((now) => withDesignerMention(now, designerName))
          setAskDesigner(true)
          if (failed) setFailed(null)
        }}
        // ---- end F-CP-156
        // ---- pt-w2 W2.3 (S.6): Reply answers a message (its own key); × lets it go. Never a correction from the portal.
        onReply={(messageId) => {
          key.current = null
          setReplyTo(messageId)
          setFailed(null)
          setToNewest((n) => n + 1) // owr-s1-10 (item 5): the bar above the box, the newest message right above it
        }}
        onDropReply={() => {
          key.current = null
          setReplyTo(null)
        }}
        onJump={(messageId) => void jumpTo(messageId)}
        {...(openTalk ? { onTalk: openTalk } : {})}
        onDismissNotice={() => setFailed(null)}
        onMore={() => void more()}
        onRetry={() => {
          setState('loading')
          void load()
        }}
        // ---- owr-s1-5 (5.2 – 5.4)
        onVoice={(take) => void sendUploads([{ blob: take.blob, name: voiceName(take.type, new Date()), contentType: voiceContentType(take.type), durationSeconds: take.seconds }])}
        onFiles={addFiles}
        onRemoveFile={removeFile}
        onUndo={(messageId) => void undo(messageId)}
        onYes={(cardId) => void sayYes(cardId)}
        {...(frame.me.preview ? {} : { onOk: (messageId: string, word: 'OK' | 'LATER' | null) => void okMessage(messageId, word) })}
        onAnswer={(cardId) => void answerCard(cardId)}
        onLook={(cardId, pictureId) => void answerCard(cardId, pictureId)}
        onUndoAnswer={() => void undoAnswer()}
        onDelete={(messageId) => setDeleting(messageId)}
        mayDelete={(message) => mayDelete(deleteRight, message.author.mine)}
      />
      {windows.window}
    </div>
    </ThreadMediaContext.Provider>
  )
}

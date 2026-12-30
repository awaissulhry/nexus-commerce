'use client'

import { isApiError } from '../../../lib/api/errors'
import { useBegunText, withBegun } from '../../../lib/record-thread/partner/begun-text'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { addDropped, contentTypeOf, draftOfRecordFile, kindOf, dropPreview, previewOf, sendable, uploadAudience, type DraftFile, type RecordFile } from '../../../lib/record-thread/attachments/model'
import { messageLink, type CardMessage } from '../../../lib/record-thread/card/model'
// tw- W1.4 (THE THREAD REBUILD): Reply on every message keeps the audience (D4), its bar's words; the jump's pages, words and flash.
import { excerptOf, replyWay } from '../../../lib/record-thread/card/model'
import { senderTone, tonesFor } from '../../../lib/record-thread/parts/tones'
import type { FeedPin } from '../../../lib/record-thread/feed/model'
import { JUMP_LIMIT, JUMP_PAGE, jumpRefusal, lightRow, pageBackOrNow } from '../../../lib/record-thread/jump' // pt-w1 W1.4: the jump both doors run
import { barPinsOf } from '../../../lib/record-thread/head/pins-bar' // tw- W2.1: the pinned bar (Z14: every host)
import { usePanelPlace } from '../../../lib/record-thread/head/panel-place' // session 5 N23
import { cardDepth, copyTextOf } from '../../../lib/record-thread/card/model' // B-TH-255; tw- W2.2: Copy text
import { askRemindMe } from '../../../shell/panels/remind-me/model' // tw- W2.2: a message's Remind me
import { wentAlready } from '../../../lib/record-thread/partner/kept-box'
import { useMailNow } from '../../../lib/mail-now/context'
import { composerModes, startDraft, switchMode, withAsk, type ComposerContext, type ComposerDraft } from '../../../lib/record-thread/composer/model'
// TH-1c's helpers (B-TH-208) and pop-ups (B-TH-211): the draft kept on this device, @mentions, the leave guard.
import { draftKey, mentionsIn, readDraft, withMentionWords, writeDraft, type LocalDraft } from '../../../lib/record-thread/helpers/model'
// owr-s1-7b (7.2): in the chat panel a message the customer reads names the people of the chat (the host's ChatMentions).
import { chatMentionsFor, chatMentionsIn, useChatMentions } from '../../../lib/record-thread/helpers/view/MentionInput'
import { withMentionTags } from '../../../lib/record-thread/helpers/tags'
import { useLeaveGuard } from '../../../lib/record-thread/popups/use-leave-guard'
import type { FeedModel } from '../../../lib/record-thread/feed/view/Feed'
import { anchorOf, cardOf, closedBy, eventOf, feedShowsChange, withOutbox, type ThreadApiChange, type ThreadApiDelivery, type ThreadApiEmail } from '../../../lib/record-thread/model'
import type { RecordThreadActions, RecordThreadModel } from '../../../lib/record-thread/RecordThread'
import { classify, cleanAddress, defaultSubject, defaultTo, sendBody, type CheckState, type Contact, type Recipient } from '../../../lib/record-thread/send-check/model'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix, companyPrefixOf } from '../../../lib/session/session'
import { CHAT_SWITCHES } from '@nexus/factory-domain/threads/chat/waiting'
import { isDesigner } from '../../../lib/session/designer' // the designer's wall
import { completeUpload, downloadLink, listEmails, listFiles, listPeople, readTimeline, requestUpload, setThreadStatus, type ApiFile, type MailNames } from '../../../record-panels/api'
import { useLiveChanges } from '../../../record-panels/live'
import { liveParts } from '../../../record-panels/model'
import { putToStore, sha256Hex, storeUrl, StoreError } from '../../../record-panels/store'
import { checkReply, postNoteKeyed, readContacts, readDeliveries, readThreadPage, sendReplyKeyed, shareWithParty } from './api'
// B-TH-236 / B-TH-237: the portal reply, Undo, the links and the amount; refusals in words.
import { takeBackMail, type MessageLinks } from './api'
import { discardUpload, draftOfTaken, lookAtFiles, sameFileOf, sendWaiting, takeBackWaiting, useWaitingClock, waitingCard, waitingFrom, waitingIdOf, withWaiting, writeToCustomer, type FileWord, type LinkedMessage, type WaitingMessage } from './waiting'
import { backInBox, inWhoseName, NO_MAIL_NAMES } from './state'
// owr-s1-5 (5.2, 5.4, 5.5): a voice note (the chat's voice route), a floor note on an order (floor-notes), who sees the bin.
import { announceVoice, answerFloorAsk, postFloorNote } from './api'
import { deletedHere, floorMoved, orderMadeHere, sendRefusalKey } from './chat-sends'
import { voiceContentType, voiceName } from '../../../lib/record-thread/voice/model'
import type { VoiceTake } from '../../../lib/voice'
import { officeDeleteRight } from '../../../lib/record-thread/card/model'
import { writtenByMailOnly } from '@nexus/factory-domain/threads/by-mail-only'
import { floorPriceRefused, NOT_SHAREABLE_TYPES, portalRefusal, undoRefusalKey } from './state'
import { amountBody, floorPriceFound } from '../../../lib/record-thread/helpers/amount'
import { correctionWay } from '../../../lib/record-thread/card/model'
import { answersFloor, floorLocked, floorToOf, withoutCrossed, type ComposerMode, type DraftLink, type VoiceAudience } from '../../../lib/record-thread/composer/model'
// F-SA-282a (B-SA-073): the API held a portal text that names another customer: the box holds it with the tick, then it goes again.
import { heldForNamesOther, namesNoOtherCustomerOf, sameFileSaid } from '../../../lib/record-thread/composer/model'
// F-CP-147 (B-CP-020): words that look like a price are held once with a warning; "Send anyway" sends them with pricesInWordsOk.
import { heldForNamesPrice, pricesInWordsOkOf } from '../../../lib/record-thread/composer/model'
import { namesPriceRefused } from '../../../lib/record-thread/send-check/model'
import { refusalCode } from './state'
import { isFloorReadRoom } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { chatFloorApiOf } from '../../../lib/chat-panel/api' // session 5 N23 N24
import { trayModeOf } from '../../../lib/record-thread/composer/model'
import { designerContactApiOf } from '../../../lib/designer-contact/api' // the designer's wall: what waits for the office
import { wallChanged } from '../../../lib/designer-contact/bus'
import { readFileShare } from './file-acts-api'
import { aboutRefOf, bodyWithAbout } from '../../../lib/record-thread/composer/model' // F-SA-265 (Discuss)
import { afterRead, applyNewest, applyOlder, checkProblemOf, EMPTY_SERVER, readStatusOf, replyRefusal, sendReason, stepUpOf, uploadReason, type ServerThread, type Work } from './state'
import { emptyBox, nothingInBox, readerOfDoor, untouchedStart } from './state' // owr-s1-13
import { onFloorStart, takeFloorStart, type AskToAnswer } from '../../../lib/record-frame/chat-start'
// B-TH-229: the person's own read mark (B-TH-027).
import { markThreadRead } from './api'
import { readMarker, toTellAgain } from './state'
// B-TH-286: pins (B-TH-091).
import { pinMessage, readPins, unpinMessage, type ApiPin } from './api'
import { pinRefusalKey } from './state'
// B-TH-287: the draft on the server (B-TH-092).
import { discardServerDraft, readServerDraft, saveServerDraft } from './api'
import { draftFromServer, draftToSave, DRAFT_SAVE_MS, newerCopy, type DraftSaved } from '../../../lib/record-thread/composer/server-draft'
// B-TH-289: "Remind me in 3 days if no answer" (B-TH-096) — the person's own reminder on the message that went.
import type { MessageOks } from '../../../lib/record-thread/card/view/OkPills'
import { offersOk, oksAfter, sayOk, withOksOf } from '../../../lib/record-thread/oks'
import { FOLLOW_UP_DAYS, followUpAt, followUpOffered } from '../../../lib/record-thread/helpers/model'
import { removeReminder, setReminder, type Reminder } from '../../../shell/panels/remind-me/api'
import { rightRef } from '../../../lib/i18n/rights'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale } from '../../../lib/i18n/provider'

/**
 * The office container of RecordThread v1 (B-TH-212): it reads a record's thread (page by page), its mail states and bounce tasks,
 * its files, its history and the people a note may mention, re-reads a part on the live hints (thread.message_posted,
 * file.available, email.status_changed; everything after a reconnect), and does what the column asks: a note, a reply after the send
 * check ("Send outside this customer" recorded by the API), uploads with the message's audience, sharing a file with the customer,
 * Retry with the same key, Reopen, Copy link (`?message=<id>`), the leave guard. The draft is kept apart from what the server says
 * (and on this device while offline). Office only: check-view-boundaries keeps it out of the portal.
 */
export interface RecordThreadHost {
  record: { type: string; id: string; companyId: string | null; siteId?: string | null }
  /** The record's name as its page shows it ("INQ-2026-0007 · Brand Alpha"). */
  title: string
  /** The record's number ("INQ-2026-0007"). */
  recordLabel: string
  /** The record's customer (or supplier), when it has one. */
  party?: { id: string; name: string } | null
  /** A request from someone who is not a customer yet: the reply waits for "Make the customer". */
  prospect?: { name: string } | null
  /** The record's own address, for Copy link (default: this page). */
  recordHref?: string
  onMakeCustomer?: () => void
  /** The conversation is not there for this reader. */
  onNotFound?: () => void
}

type Notice = NonNullable<RecordThreadModel['notice']>

/**
 * B-TH-300: what the docked thread's bands read of the same container (one read of each part for the page): the record, what the
 * server said, the files, who closed the thread, the person's rights, and the reads to run again.
 */
export interface RecordThreadBase {
  readonly key: { readonly type: string; readonly id: string }
  readonly server: ServerThread
  readonly files: readonly ApiFile[]
  /** The files were read once (null in the files line until then). */
  readonly filesRead: boolean
  readonly closed: { readonly by: string | null; readonly at: string | null } | null
  readonly offline: { readonly since: string } | null
  readonly held: ReadonlySet<string>
  readonly can: { readonly read: boolean; readonly post: boolean; readonly email: boolean; readonly manage: boolean; readonly readFiles: boolean; readonly upload: boolean; readonly share: boolean }
  readonly partyId: string | null
  readonly people: readonly { readonly id: string; readonly name: string }[]
  readonly loadFiles: () => Promise<void>
  readonly loadThread: () => Promise<void>
  readonly loadTimeline: () => Promise<void>
  /** owr-s1-14: also an update from the notice now (the delete's done words leave by themselves, only if still the same). */
  readonly notify: (notice: Notice | null | ((now: Notice | null) => Notice | null)) => void
  /** B-TH-229: the reader's own new messages now (the Head's "2 new", the band's "Thread · 2 new"). */
  readonly newCount: number
  /** B-TH-229: the people (Change owner's list) — read, being read, or failed; and the read again. */
  readonly peopleState: 'loading' | 'ready' | 'failed'
  readonly loadPeople: () => Promise<void>
  // ---- B-TH-286 (B-TH-091): the conversation's pins (null: not read yet), Unpin from the files line.
  readonly pins: readonly ApiPin[] | null
  readonly unpin: (messageId: string) => Promise<void>
  // ---- B-TH-288 (B-TH-097): a message found by the Head's search, or a pin's line — older pages read until it is on screen, then
  // in view and focused (false: it is not in this conversation any more, or out of reach). tw- W1.4: its row lights up (the flash).
  readonly jumpTo: (messageId: string) => Promise<boolean>
  /** owr-b-37: the address of the record's company (`/w/<code>`) — the docked window's own links. */
  readonly prefix: string
  /** The box's words go on in another chat: they are forgotten here. */
  readonly letWordsGo: () => void
}

/** Why the box for the floor is held, by what the server says of the order's work. */
const FLOOR_HELD = { NOT_STARTED: 'notStarted', OVER: 'over', RUNS: null } as const
/** Why a file does not go with an e-mail: the chat's own words (./state.ts portalRefusal). */
const FILE_REFUSALS: ReadonlySet<string> = new Set(['NO_SHARE_RIGHT', 'SAME_FILE_HERE', 'PICTURE_STAYS'])

/** Done words over the chat ("Pinned for everyone") leave by themselves. */
const DONE_MS = 4000

const EMPTY_WORK = (draft: ComposerDraft = { mode: 'note', body: '', forFloor: false }): Work => ({ draft, notes: [], files: [], to: [], cc: [], subject: '', outbox: [] })

export function useRecordThread(host: RecordThreadHost): { model: RecordThreadModel; actions: RecordThreadActions; kept: LocalDraft | null; guard: { ask: (leave: () => void) => boolean }; base: RecordThreadBase } {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const key = useMemo(() => ({ type: host.record.type, id: host.record.id }), [host.record.type, host.record.id])
  const room = isFloorReadRoom(key.type) // session 5 N24: "Floor · everybody", a team's room — everybody in it reads every note
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const withFloor = Boolean(usePanelPlace()?.bridge) // session 5 N23: a chat the office opened with the floor
  const can = useMemo(
    // Session 5 N23: no email goes out of a chat with the floor (the server refuses it: BRIDGE_NO_MAIL), so none is offered.
    () => ({ read: held.has('threads.read'), post: held.has('threads.post'), email: held.has('email.send') && !withFloor, manage: held.has('threads.manage'), readFiles: held.has('files.read'), upload: held.has('files.upload'), share: held.has('files.manage') }),
    [held, withFloor],
  )
  // owr-b-37: the thread's links (a task, Mail to sort; the docked window's place, files, in-project — `base.prefix`) go to the RECORD's
  // company: a company-B chat docked on a company-A page links /w/B/…. The page's own record is the page's company (in the lookup even
  // when the grants list other companies); a record of no company: the page's. A company not among the person's is never docked (the
  // chat list holds only rows of the companies the person's grants reach): the page's address, as before.
  const pagePrefix = companyPrefix(session.company?.code ?? '')
  const prefix = companyPrefixOf(host.record.companyId, session.company ? [session.company, ...session.companies] : session.companies, pagePrefix) ?? pagePrefix
  const locale = useLocale() // B-TH-289: the follow-up's day in words

  const [server, setServer] = useState<ServerThread>(EMPTY_SERVER)
  const [emails, setEmails] = useState<ReadonlyMap<string, ThreadApiEmail>>(new Map())
  const [mailNames, setMailNames] = useState<MailNames>(NO_MAIL_NAMES)
  const [deliveries, setDeliveries] = useState<ReadonlyMap<string, ThreadApiDelivery>>(new Map())
  const [files, setFiles] = useState<ApiFile[]>([])
  const [filesRead, setFilesRead] = useState(false) // B-TH-300
  const [changes, setChanges] = useState<ThreadApiChange[]>([])
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([])
  // B-TH-229: whether the people were read (Change owner says "reading" or "could not be read", never "nobody" before it knows).
  const [peopleState, setPeopleState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [contacts, setContacts] = useState<Contact[]>([])
  const [work, setWork] = useState<Work>(() => EMPTY_WORK())
  // The designer's wall: what a factory designer writes reaches the customer only where the office lets them write to it (the read says so);
  // else the box writes to the office — also a text kept from before.
  const mailReady = useMailNow()?.ready === true
  const tellsCustomer = !isDesigner(session.permissions) || server.contact === 'WRITE'
  // "The office passes it on": the box offers the customer, and what is written there waits for the office.
  const passesOn = isDesigner(session.permissions) && server.contact === 'PASS'
  useEffect(() => {
    if (!tellsCustomer && !passesOn) setWork((now) => (now.draft.mode === 'portal' ? { ...now, draft: { ...now.draft, mode: 'note' } } : now))
  }, [tellsCustomer, passesOn, work.draft.mode])
  // owr-s1-13: the column said it stands in the chat panel (onChatStart): Discard starts the box there again on "Customer sees it".
  const inChat = useRef(false)
  // The chat was opened beside a worker's question: an empty box turns to "For the floor" and answers that question (typed words keep who
  // they are for; words for the floor answer it too).
  const toFloorRef = useRef<() => void>(() => undefined)
  toFloorRef.current = () => {
    const start = takeFloorStart(key)
    if (!start) return
    inChat.current = true
    setWork((now) => {
      if (emptyBox(now)) return { ...now, draft: startDraft(context, { chat: true, floor: true, ask: start.ask }), notes: [] }
      return start.ask && now.draft.forFloor && !now.draft.link ? { ...now, draft: withAsk(now.draft, start.ask) } : now
    })
  }
  useEffect(() => onFloorStart(key, () => toFloorRef.current()), [key])
  const [sending, setSending] = useState(false)
  const [check, setCheck] = useState<{ state: CheckState; outside: boolean } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  useEffect(() => {
    if (notice?.tone !== 'success') return
    const id = setTimeout(() => setNotice((now) => (now === notice ? null : now)), DONE_MS)
    return () => clearTimeout(id)
  }, [notice])
  const [offline, setOffline] = useState<{ since: string } | null>(null)
  const [kept, setKept] = useState<LocalDraft | null>(null)
  // B-TH-229: the reader's reading as it was on arrival (the feed's line); reset with the record.
  const [arrival, setArrival] = useState<{ firstNewId: string | null; newCount: number } | null>(null)
  useEffect(() => setArrival(null), [key])
  // The message a link names (`?message=<id>`), read from the address once on arrival.
  const [anchor, setAnchor] = useState<string | null>(null)
  useEffect(() => setAnchor(anchorOf(window.location.search)), [])
  /** The message one came from (a notice, a task, a search), until the box started where it stands (`readerOfDoor`). */
  const [cameTo, setCameTo] = useState<string | null>(null)
  const doorIsOffice = useRef(false)
  useEffect(() => {
    doorIsOffice.current = false
    setCameTo(anchorOf(window.location.search))
  }, [key])
  // ---- B-TH-237: the API said nobody of the customer reads this record in the portal (NO_PORTAL): the choice goes for this record.
  const [portalRefused, setPortalRefused] = useState(false)
  useEffect(() => setPortalRefused(false), [key])
  // ---- B-TH-236 (B-TH-048): the mails this screen just sent, until the mail list says when they may be taken back.
  const [undoable, setUndoable] = useState<ReadonlyMap<string, { emailId: string; until: string }>>(new Map())
  // ---- end B-TH-236 / B-TH-237
  // ---- B-TH-286: the conversation's pins (null until read; read again with the thread).
  const [pins, setPins] = useState<ApiPin[] | null>(null)
  useEffect(() => setPins(null), [key])
  // ---- tw- W1.4 (13-backend §1.3): the row a jump lit up last (`seq` lights it again on the next jump).
  const [flash, setFlash] = useState<{ id: string; seq: number } | null>(null)
  useEffect(() => setFlash(null), [key])
  // ---- B-TH-287: the draft on the server — its state for the line, the version last read, the arrival read done.
  const [saved, setSaved] = useState<DraftSaved | null>(null)
  // ---- B-TH-289: the follow-ups set on messages this screen sent (a mail taken back in its 10 seconds takes its follow-up with it).
  const followUps = useRef(new Map<string, Reminder>())
  const lastRead = useRef(new Date().toISOString())
  const uploads = useRef(new Map<string, File>())
  const workRef = useRef(work)
  workRef.current = work
  const party = host.party ?? null
  const partyId = party?.id ?? server.thread?.partyId ?? null

  // ── reads ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const notFound = useRef(host.onNotFound)
  notFound.current = host.onNotFound
  const loadThread = useCallback(async () => {
    try {
      const page = await readThreadPage(api, key, null)
      lastRead.current = new Date().toISOString()
      // B-TH-229: the reading on arrival draws "New since your last visit" for the whole visit (marking read does not move it).
      setArrival((seen) => seen ?? { firstNewId: page.reading?.firstNewMessageId ?? null, newCount: page.reading?.newCount ?? 0 })
      setServer((current) => {
        const next = applyNewest(current, { thread: page.thread ? { id: page.thread.id, status: page.thread.status, version: page.thread.version, partyId: page.thread.partyId } : null, messages: page.messages, nextCursor: page.nextCursor, noPortal: page.noPortal, reading: page.reading, head: page.head, waitingMail: page.waitingMail /* B-TH-255 */, done: page.done /* B-TH-288 */, place: page.place ?? null /* F-SA-244 */, ...(page.contact ? { contact: page.contact } : {}), ...(page.floorWork ? { floorWork: page.floorWork } : {}), ...(page.before ? { before: page.before } : {}), ...(page.now ? { now: page.now } : {}), waiting: (page.waiting ?? []).map((item) => waitingFrom(item)) })
        setWork((now) => afterRead(now, next))
        return next
      })
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') notFound.current?.()
      setServer((current) => (current.status === 'ready' ? current : { ...current, status: readStatusOf(error), ...(stepUpOf(error) ? { stepUp: true } : {}) /* tw- W2.4 (B6) */ }))
    }
  }, [api, key])
  const loadOlder = useCallback(async () => {
    const cursor = server.cursor
    if (!cursor) return
    setServer((current) => ({ ...current, older: 'loading' }))
    try {
      const page = await readThreadPage(api, key, cursor)
      setServer((current) => applyOlder(current, page))
    } catch {
      setServer((current) => ({ ...current, older: 'failed' }))
    }
  }, [api, key, server.cursor])
  const loadEmails = useCallback(async () => {
    try {
      const { emails: list, goesOn, companies, about } = await listEmails(api, key)
      setMailNames({ goesOn, companies, about })
      setEmails(new Map(list.flatMap((email) => (email.messageId ? [[email.messageId, email] as const] : []))))
    } catch {
      // The mail states are a detail of the cards: without them the messages still show.
    }
    try {
      const { messages } = await readDeliveries(api, key)
      setDeliveries(new Map(messages.flatMap((delivery) => (delivery.messageId ? [[delivery.messageId, delivery] as const] : []))))
    } catch {
      // Without the bounce tasks a bounce still says why.
    }
  }, [api, key])
  const loadFiles = useCallback(async () => {
    if (!can.readFiles) return
    try {
      setFiles((await listFiles(api, key)).files)
    } catch {
      // "From this record" then offers nothing; the cards still name their files.
    } finally {
      setFilesRead(true)
    }
  }, [api, key, can.readFiles])
  const loadTimeline = useCallback(async () => {
    try {
      const page = await readTimeline(api, key, 'change')
      setChanges(page.entries.flatMap((entry) => (entry.kind === 'change' ? [entry as ThreadApiChange] : [])))
    } catch {
      // The quiet steps are a detail: without them the messages still show.
    }
  }, [api, key])
  const loadPeople = useCallback(async () => {
    if (!can.post) return
    setPeopleState('loading')
    try {
      setPeople((await listPeople(api, key)).people)
      setPeopleState('ready')
    } catch {
      // Without the list a note mentions nobody (Change owner says it could not be read, with Try again).
      setPeopleState('failed')
    }
  }, [api, key, can.post])

  // ---- B-TH-286 (B-TH-091): the pins, as the reader may see them (every pin and who pinned it: the office).
  const loadPins = useCallback(async () => {
    if (!can.read) return
    try {
      setPins(await readPins(api, key))
    } catch {
      // The pins are a detail of the files line: without them the thread still shows.
    }
  }, [api, key, can.read])
  // ---- end B-TH-286

  const loadAll = useCallback(() => {
    void loadThread()
    void loadEmails()
    void loadFiles()
    void loadTimeline()
    void loadPins() // B-TH-286
  }, [loadThread, loadEmails, loadFiles, loadTimeline, loadPins])

  useEffect(() => {
    if (!can.read) {
      setServer({ ...EMPTY_SERVER, status: 'forbidden' })
      return
    }
    loadAll()
    void loadPeople()
  }, [can.read, loadAll, loadPeople])

  // The customer's contacts, once a reply is wanted (To's suggestions and its first address).
  const contactsRead = useRef(false)
  useEffect(() => {
    if (work.draft.mode !== 'reply' || !partyId || contactsRead.current) return
    contactsRead.current = true
    readContacts(api, partyId)
      .then((list) => {
        setContacts(list)
        setWork((now) => (now.to.length === 0 ? { ...now, to: defaultTo(list, party?.name ?? null) } : now))
      })
      .catch(() => setNotice({ ns: 'record-thread', key: 'notice.partyUnread', tone: 'info' }))
  }, [api, work.draft.mode, partyId, party?.name])

  useLiveChanges({
    onChange: (change) => {
      // owr-s1-5 (5.4; owr-s1-2's live event, ids only): a message deleted for everyone in THIS thread — the open thread reads again (the
      // record panels' `liveParts` knows no such event: it routes posts, files and mails only).
      if (deletedHere(change, key)) {
        void loadThread()
        void loadPins()
      }
      if (orderMadeHere(change, key)) void loadThread()
      // Two messages in one moment: "seen" may arrive before what tells of the first one is made. Said once more when a notification comes.
      if (change.type === 'notification.created') {
        const again = toTellAgain(toldNamed.current, Date.now())
        if (again.length > 0) void markThreadRead(api, key, again.at(-1)!, again).catch(() => undefined)
      }
      for (const part of liveParts(change, key)) {
        if (part === 'thread') {
          void loadThread()
          void loadPins() // B-TH-286: a pin of a colleague, a message erased
        }
        if (part === 'emails') void loadEmails()
        if (part === 'files') void loadFiles()
        if (part === 'timeline') void loadTimeline()
      }
    },
    onReconnect: loadAll,
  })

  // ── offline: the last messages and since when; Send waits; the text stays on this device ─────────────────────────────
  useEffect(() => {
    const down = () => setOffline({ since: lastRead.current })
    const up = () => {
      setOffline(null)
      loadAll()
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) down()
    window.addEventListener('offline', down)
    window.addEventListener('online', up)
    return () => {
      window.removeEventListener('offline', down)
      window.removeEventListener('online', up)
    }
  }, [loadAll])

  // The draft on this device (TH-1c's store, B-TH-208: per person, record and audience, 30 days): read once on arrival (every visit
  // starts on Office note, so the note's draft first), written a moment after typing stops under the box's audience (the other
  // audience's is forgotten: the text survives a switch), forgotten after a send.
  const storage = (): Storage | null => {
    try {
      return window.localStorage
    } catch {
      return null
    }
  }
  const personId = session.user.id
  /**
   * A text kept for the customer, read back before this box can offer the customer (who it is comes a moment later): it stands as a note until then, is
   * saved nowhere as one, and goes back to the customer once the box can (below). Null: nothing waits; a press of the writer's own ends the wait too.
   */
  const offersCustomer = () => composerModes(contextRef.current).includes('portal')
  const keptForCustomer = useRef<string | null>(null)
  const waitsForCustomer = (draft: Pick<ComposerDraft, 'mode' | 'body' | 'forFloor'>) => keptForCustomer.current !== null && draft.mode === 'note' && !draft.forFloor && draft.body === keptForCustomer.current
  useEffect(() => {
    const now = Date.now()
    const note = readDraft(storage(), draftKey(personId, key, 'note'), now)
    const reply = note ? null : readDraft(storage(), draftKey(personId, key, 'reply'), now)
    // What was written for the customer comes back for the customer: from an office note it would never reach them, and nobody would see that.
    const portal = note || reply ? null : readDraft(storage(), draftKey(personId, key, 'portal'), now)
    const found = note ?? reply ?? portal
    arrivalLocal.current = found // B-TH-287: compared with the server's draft when it is read
    if (!found) return
    setKept(found)
    const forCustomer = portal !== null && offersCustomer()
    keptForCustomer.current = portal && !forCustomer ? portal.text : null
    setWork((latest) => (latest.draft.body === '' ? { ...latest, draft: { ...latest.draft, mode: reply && can.email && partyId ? 'reply' : forCustomer ? 'portal' : 'note', body: found.text } } : latest))
    // Only on arrival: the record's draft.
  }, [personId, key])
  useEffect(() => {
    const id = setTimeout(() => {
      const now = Date.now()
      if (waitsForCustomer(work.draft)) return
      // A text read back is no new text: its own time stays, so the server's copy with its files is not taken for the older one.
      const same = readDraft(storage(), draftKey(personId, key, work.draft.mode), now)
      if (same && same.text === work.draft.body) return setKept(same)
      // The other audiences' drafts are forgotten (the text survives a switch); B-TH-237: three audiences.
      for (const other of (['note', 'reply', 'portal'] as const).filter((mode) => mode !== work.draft.mode)) writeDraft(storage(), draftKey(personId, key, other), '', now)
      setKept(writeDraft(storage(), draftKey(personId, key, work.draft.mode), work.draft.body, now))
    }, 600)
    return () => clearTimeout(id)
  }, [work.draft.body, work.draft.mode, personId, key])
  const forgetDraft = () => {
    const now = Date.now()
    writeDraft(storage(), draftKey(personId, key, 'note'), '', now)
    writeDraft(storage(), draftKey(personId, key, 'reply'), '', now)
    writeDraft(storage(), draftKey(personId, key, 'portal'), '', now) // B-TH-237
    setKept(null)
    stopSaving() // B-TH-287: what was typed went (the send's own command clears the server's draft) or was discarded
  }

  // ---- B-TH-287 (B-TH-092; T5-F10, T8-F07): the draft on the server — one per person and record, so another computer finds it ("Draft
  // saved 10:42"). Read on arrival (the newer of it and the device copy goes in the box, while nothing was typed yet), saved a pause
  // after typing stops (DRAFT_SAVE_MS) and at once when the page is hidden or left, with the version last read (two tabs: the newest
  // wins, and the line says it replaced a newer one); an empty box discards it. A send clears it in the send's own command: a save
  // still on its way then is followed by a discard, so a sent text never comes back. The device copy stays as the fallback (offline,
  // a failed save).
  const arrivalLocal = useRef<LocalDraft | null>(null)
  const draftVersion = useRef<number | undefined>(undefined)
  const draftReady = useRef(false)
  const lastSaved = useRef('')
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveSeq = useRef(0)
  const stoppedAt = useRef(0)
  const inflight = useRef(0)
  const offlineRef = useRef(offline !== null)
  offlineRef.current = offline !== null
  const canReplyRef = useRef(false)
  canReplyRef.current = can.email && partyId !== null
  const partsOf = (now: Work) => draftToSave({ draft: now.draft, to: now.to, cc: now.cc, subject: now.subject, files: now.files })
  const saveNow = async (force = false) => {
    if (!draftReady.current || !can.post) return
    const parts = partsOf(workRef.current)
    const signature = parts ? JSON.stringify(parts) : ''
    if (!force && signature === lastSaved.current) return
    if (offlineRef.current) {
      setSaved({ state: 'offline' })
      return
    }
    if (!parts) {
      // An empty box: the server's draft goes — also one a save still on its way would make (none known: nothing to do).
      const known = draftVersion.current !== undefined || inflight.current > 0
      stopSaving()
      if (!known) return
      try {
        await discardServerDraft(api, key)
      } catch {
        // Kept on the server for now: the next visit reads it back, and the person may empty the box again.
      }
      return
    }
    const seq = ++saveSeq.current
    setSaved({ state: 'saving' })
    inflight.current += 1
    try {
      const answer = await saveServerDraft(api, key, { ...parts, ...(draftVersion.current !== undefined ? { version: draftVersion.current } : {}) })
      if (seq <= stoppedAt.current) {
        // Sent or discarded while this save was on its way: it never comes back (unless a newer save already started).
        if (saveSeq.current === stoppedAt.current) void discardServerDraft(api, key).catch(() => undefined)
        return
      }
      draftVersion.current = answer.draft.version
      lastSaved.current = signature
      setSaved(answer.replacedNewer ? { state: 'replaced', at: answer.draft.savedAt } : { state: 'saved', at: answer.draft.savedAt })
    } catch {
      if (seq > stoppedAt.current) setSaved({ state: 'failed' })
    } finally {
      inflight.current -= 1
    }
  }
  const saveRef = useRef(saveNow)
  saveRef.current = saveNow
  const scheduleSave = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null
      void saveRef.current()
    }, DRAFT_SAVE_MS)
  }
  /** After a send or a discard: no save is waiting, one on its way is followed by a discard, the next starts a new draft. */
  function stopSaving() {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    stoppedAt.current = ++saveSeq.current
    draftVersion.current = undefined
    lastSaved.current = ''
    setSaved(null)
  }
  const [draftRead, setDraftRead] = useState(false)
  const drafted = (read: boolean) => {
    draftReady.current = read
    setDraftRead(read)
  }
  // The arrival read: the newer of the server's draft and the device copy goes in the box, while nothing was typed since.
  useEffect(() => {
    // Another record: a save still waiting for the one before is not sent under this one.
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    drafted(false)
    draftVersion.current = undefined
    lastSaved.current = ''
    setSaved(null)
    if (!can.post) {
      drafted(true)
      return
    }
    const controller = new AbortController()
    readServerDraft(api, key, controller.signal)
      .then((found) => {
        draftVersion.current = found?.version
        const local = arrivalLocal.current
        const choice = newerCopy(local, found)
        const now = workRef.current
        const untouched = (now.draft.body === '' || now.draft.body === (local?.text ?? '')) && now.files.length === 0
        if (found && choice === 'server' && untouched) {
          const parts = draftFromServer(found, { reply: canReplyRef.current, portal: offersCustomer() })
          keptForCustomer.current = found.audience === 'PARTNER' && found.fields.mode === 'portal' && parts.mode === 'note' ? parts.draft.body : null
          setWork((latest) => ({ ...latest, draft: parts.draft, notes: [], to: [...parts.to], cc: [...parts.cc], subject: parts.subject, files: [...parts.files] }))
          const restored = draftToSave(parts)
          lastSaved.current = restored ? JSON.stringify(restored) : ''
          setSaved({ state: 'saved', at: found.savedAt })
        }
        drafted(true)
        // A newer copy on this device (typed offline, or here before the server had it) goes to the server.
        if (choice === 'local' || (found && choice === 'server' && !untouched)) scheduleSave()
      })
      .catch(() => {
        // Not read (a fault, no right): the device copy stays; saving still tries (and says "Not saved" if it fails).
        drafted(true)
      })
    return () => controller.abort()
    // Only on arrival: the record's draft.
  }, [api, key, can.post])
  // Words that go along from the talk before this order (lib/record-thread/talk), once the kept draft is in the box: after what stands there, for the
  // office's eyes until the person says otherwise.
  useBegunText(key, server.status === 'ready' && draftRead, (begun) => setWork((now) => ({ ...now, draft: { ...now.draft, mode: 'note', body: withBegun(now.draft.body, begun) } })))
  // A pause after the box changes: the draft is saved (a box the arrival read is still filling waits for it).
  const draftFiles = work.files.filter((file) => file.phase === 'done' && file.fileId).map((file) => `${file.fileId}:${file.audience}`).join(',')
  const draftLines = [...work.to, ...work.cc].map((item) => item.address).join(',')
  useEffect(() => {
    if (!draftReady.current || !can.post || waitsForCustomer(workRef.current.draft)) return
    scheduleSave()
    // The box's own fields: scheduleSave reads the newest work.
  }, [work.draft.body, work.draft.mode, work.draft.forFloor, work.draft.link?.messageId, work.subject, draftLines, draftFiles, can.post])
  // Hidden, closed or left (the thread leaves the page): what waits is saved at once.
  useEffect(() => {
    const flush = () => {
      if (!saveTimer.current) return
      clearTimeout(saveTimer.current)
      saveTimer.current = null
      void saveRef.current()
    }
    const onHidden = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])
  // Back online: what waited is saved.
  useEffect(() => {
    if (offline === null && draftReady.current && saved?.state === 'offline') void saveRef.current(true)
  }, [offline, saved?.state])
  // ---- end B-TH-287

  // ── the leave guard (T5-F10; TH-1c's useLeaveGuard): the browser's own question on close; a link of this app outside the
  // thread waits for "Leave with unsent text?" (Stay / Discard; Discard forgets the draft, then the move goes on) ────────────
  const unsentFiles = work.files.filter((file) => file.phase !== 'refused').length
  // ---- B-TH-287: with the draft on the server (saved, or being saved — leaving saves what waits) nothing is lost by leaving: no
  // question; only files still going up are not kept (a draft keeps the files that went up).
  const keptOnServer = saved !== null && (saved.state === 'saved' || saved.state === 'replaced' || saved.state === 'saving')
  const notKept = work.files.filter((file) => file.phase === 'uploading' || file.phase === 'failed').length
  const leave = useLeaveGuard(keptOnServer ? { text: '', files: notKept } : { text: work.draft.body, files: unsentFiles })
  // ---- end B-TH-287
  const askRef = useRef(leave.ask)
  askRef.current = leave.ask
  const discardRef = useRef<() => void>(() => undefined)
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
      const link = (event.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!link || link.target === '_blank' || link.closest('.fw-rt-column')) return
      const to = new URL(link.href, window.location.href)
      if (to.origin !== window.location.origin || (to.pathname === window.location.pathname && to.search === window.location.search)) return
      const address = `${to.pathname}${to.search}${to.hash}`
      if (
        askRef.current(() => {
          discardRef.current()
          router.push(address)
        })
      ) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [router])

  // ── the recipients as the check sees them (the chips' organisations), a moment after they change ────────────────────
  const lineKey = [...work.to, ...work.cc].map((item) => item.address).join(',')
  useEffect(() => {
    if (work.draft.mode !== 'reply' || lineKey === '' || !can.email) return
    const controller = new AbortController()
    const id = setTimeout(() => {
      const now = workRef.current
      checkReply(api, key, { addresses: [...now.to, ...now.cc].map((item) => item.address), subject: now.subject, body: now.draft.body, attachments: sendable(now.files).map((file) => file.fileId as string) }, controller.signal)
        .then((answer) => setWork((latest) => ({ ...latest, to: latest.to.map((item) => classify(item, answer)), cc: latest.cc.map((item) => classify(item, answer)) })))
        .catch(() => undefined)
    }, 700)
    return () => {
      clearTimeout(id)
      controller.abort()
    }
  }, [api, key, lineKey, work.draft.mode, can.email])

  // ── what the column draws ──────────────────────────────────────────────────────────────────────────────────────────
  // owr-s1-7b: while the chat panel shows THIS record, the chat's people name its mentions too (a customer's person in a shared message).
  const chatMentions = chatMentionsFor(useChatMentions(), key)
  const chatPeople = chatMentions?.people
  const names = useMemo(
    () => new Map<string, string>([...(chatPeople ?? []).map((person) => [person.id, person.name] as const), ...people.map((person) => [person.id, person.name] as const), [session.user.id, session.user.displayName]]),
    [chatPeople, people, session.user],
  )
  // B-TH-286: the pinned messages (the card's pin and its ⋯ "Unpin").
  const pinnedIds = useMemo(() => new Set((pins ?? []).map((pin) => pin.messageId)), [pins])
  // tw- W1.3 (10-design §7): "Alex Demo pinned a message" — the office's pins with who pinned them (this container is office only).
  // tw- W2.1 (W-080, P11, R12): the pinned bar's pins, newest first (a writer kept back by the gate: "A person on the floor").
  const pinned = useMemo(() => barPinsOf(pins ?? []), [pins])
  const pinPills = useMemo<FeedPin[]>(() => (pins ?? []).flatMap((pin) => (pin.pinnedBy?.name ? [{ messageId: pin.messageId, at: pin.pinnedAt, by: pin.pinnedBy.name }] : [])), [pins])
  const cards = useMemo<CardMessage[]>(
    // B-TH-255 (T3-F14, T3-F15): each card also says whether its writer was erased and which files of its mail were not kept.
    () => server.messages.map((message) => ({ ...cardOf(message, { emails, deliveries, names, taskHref: (taskId) => `${prefix}/home/tasks?open=${encodeURIComponent(taskId)}`, me: session.user.id, undo: undoable }), ...cardDepth(message), ...(message.broughtBy?.id === session.user.id ? { broughtByMe: true } : {}), ...(pinnedIds.has(message.id) ? { pinned: true } : {}) /* B-TH-286 */, ...(room ? { room } : {}) /* session 5 N24 */ })),
    [server.messages, emails, deliveries, names, prefix, session.user.id, undoable, pinnedIds, room],
  )
  // The reader's own words for the customer in their ten seconds, at the end of the chat: only they see them, with Undo (./waiting.ts).
  const waitingCards = useMemo<CardMessage[]>(() => (server.waiting ?? []).map((item) => ({ ...waitingCard(item, { id: session.user.id, name: session.user.displayName }, { emails, deliveries, names, me: session.user.id }), ...(item.replyToMessageId ? quotedIn(cards, item.replyToMessageId) : {}) })), [server.waiting, cards, emails, deliveries, names, session.user.id, session.user.displayName])
  // The newest message of somebody else offers "OK" by itself, while this person may write here and has nothing of their own on its way.
  // A sent order that is an order now: its talk is there to read, and the order's conversation is where one writes.
  const writes = server.now ? { post: false, email: false } : { post: can.post, email: can.email }
  const offered = writes.post && waitingCards.length === 0 ? offersOk(cards.map((card) => ({ id: card.id, mine: Boolean(card.mine), quiet: Boolean(card.event || card.deleted || card.erased), oks: card.oks }))) : null
  const tones = useMemo(() => tonesFor(cards.map((card) => card.senderKey)), [cards]) // tw- fx2 (G-7)
  const closed = server.thread?.status === 'CLOSED' ? closedBy(changes, names) : null
  const lastSubject = useMemo(() => {
    const mails = server.messages.filter((message) => emails.has(message.id))
    return mails.length > 0 ? (emails.get(mails[mails.length - 1].id)?.subject ?? null) : null
  }, [server.messages, emails])
  const recordFiles = useMemo<RecordFile[]>(
    () =>
      files
        .filter((file) => !file.supersededAt)
        .map((file) => ({ id: file.id, name: file.originalName, sizeBytes: file.sizeBytes, contentType: file.contentType, available: file.status === 'AVAILABLE', shared: partyId !== null && file.partyId === partyId && (file.visibility.includes('PARTNER') || file.visibility.includes('LINK')), ...(file.locked ? { locked: file.locked } : {}) /* F-CP-144: never offered to attach */ })),
    [files, partyId],
  )
  // Before the press: does the factory have one of these files already? Asked once for each file that is to go to the customer.
  const [fileWords, setFileWords] = useState<Readonly<Record<string, FileWord>>>({})
  const goingIds = (work.draft.mode === 'reply' || (work.draft.mode === 'portal' && !passesOn)) && !work.draft.forFloor && partyId !== null ? sendable(work.files).map((file) => file.fileId as string) : []
  const unasked = goingIds.filter((id) => !(id in fileWords)).join(',')
  useEffect(() => {
    if (unasked === '') return
    const control = new AbortController()
    // Not answered: the press says it (the server asks again there).
    lookAtFiles(api, key, unasked.split(','), control.signal).then((words) => setFileWords((now) => ({ ...now, ...words }))).catch(() => undefined)
    return () => control.abort()
  }, [api, key, unasked])
  const sameFile = sameFileOf(goingIds, fileWords)
  // Nobody of the customer can sign in to the portal, and mail can go from here: what is written for them begins as an e-mail.
  const byMailFirst = server.noPortal === true && mailReady && writes.email && party !== null && !passesOn
  const context: ComposerContext = {
    recordType: host.record.type,
    recordId: host.record.id, // owr-s1-7b: the chat panel's @ is for THIS chat only
    recordLabel: host.recordLabel,
    party: party ? { name: party.name } : null,
    prospect: host.prospect ?? null,
    can: { post: writes.post, email: writes.email, manage: can.manage, price: held.has('money.price') },
    closed,
    offline: offline !== null,
    // owr-s1-31 (the full list's row 3): while the chat panel shows THIS chat, an office note's @ writes the first name too ("@Dora",
    // unique in this list — helpers' withMentionWords); elsewhere the whole name, as before.
    people: chatMentions ? withMentionWords(withMentionTags(key, people.filter((person) => person.id !== session.user.id))) : withMentionTags(key, people.filter((person) => person.id !== session.user.id)),
    // B-TH-237: "In the portal only" — a customer, threads.post, a thread shared with customers, and no NO_PORTAL answer yet.
    // The designer's wall: a factory designer writes to the office alone, until the office lets them write to this customer.
    portal: party !== null && writes.post && !NOT_SHAREABLE_TYPES.has(host.record.type) && !writtenByMailOnly(host.record.type) && !portalRefused && (tellsCustomer || passesOn),
    ...(byMailFirst ? { byMailFirst } : {}),
    ...(passesOn ? { passOn: true } : {}),
    ...(party !== null && writtenByMailOnly(host.record.type) ? { byMailOnly: { before: cards.some((card) => card.kind === 'ours' && card.channel === 'PORTAL') } } : {}),
    // A designer's own files go by the office's look, or with their own words; who manages orders sends what they put in themselves; any
    // other file of the record, and everybody else's, needs the right to share files.
    ...(can.share || isDesigner(session.permissions) ? {} : { showsFiles: CHAT_SWITCHES.writerSendsOwnFiles && held.has('orders.manage') ? ('OWN' as const) : false }),
    ...(sameFile ? { sameFile } : {}),
    // Whom a message for the floor can reach now: nobody before the work starts or once it is over (said before the press).
    ...(server.floorWork ? { floorHeld: FLOOR_HELD[server.floorWork.state], floorWork: server.floorWork.work } : {}),
  }
  const contextRef = useRef(context)
  contextRef.current = context
  // The box can offer the customer now: the text that waited for it (keptForCustomer) goes back to the customer, whichever copy it came from.
  const customerOffered = context.portal === true
  useEffect(() => {
    if (!customerOffered || !waitsForCustomer(work.draft)) return
    keptForCustomer.current = null
    setWork((now) => ({ ...now, draft: { ...now.draft, mode: byMailFirst ? 'reply' : 'portal' } }))
  }, [customerOffered, work.draft])
  // Whether anybody of the customer signs in is known a moment after the box stands there: what was begun for the portal goes on as an e-mail, with its
  // words and files. Once: who chooses the portal in the "+" after that keeps it.
  useEffect(() => {
    if (byMailFirst) setWork((now) => (now.draft.mode === 'portal' ? { ...now, draft: switchMode(now.draft, 'reply', contextRef.current.people).draft } : now))
  }, [byMailFirst])
  const feed: FeedModel = {
    state: server.status,
    ...(server.status === 'forbidden' && server.stepUp ? { forbiddenWhy: 'stepUp' as const } : {}), // tw- W2.4 (B6)
    messages: withOutbox([...cards.map((card) => (card.id === offered ? { ...card, offerOk: true } : card)), ...waitingCards], work.outbox),
    events: changes.filter(feedShowsChange).map((entry) => eventOf(entry, names)),
    context: {
      partyName: party?.name ?? null,
      canReadFiles: can.readFiles,
      // B-TH-237: a customer's message may be answered by e-mail or in the portal.
      canReply: (can.email || (context.portal === true && !passesOn)) && party !== null, // a thing that waits answers no message
      canTask: false,
      anchorId: anchor,
      // B-TH-236 (B-TH-050): Correct on one's own message, by the way it went.
      canCorrect: { note: writes.post, email: writes.email && party !== null, portal: context.portal === true && !passesOn },
      // B-TH-286 (B-TH-091): pin for everyone — whoever may write on the conversation, online.
      canPin: writes.post && offline === null,
      // tw- W1.4 (D4, Z12): Reply on every message, the way the reader may answer — an office note, the customer by email, the portal.
      replyWays: { note: writes.post, email: writes.email && party !== null, portal: context.portal === true && !passesOn },
      // tw- W2.2: "Remind me" on a message — the reader's own reminders live on Home (home.view).
      canRemind: held.has('home.view'),
      // tw- fx2 (walk G-7): one colour per person in this thread (the reply bar's quote takes the same).
      tones,
      // owr-s1-5 (5.4): the bin — only the owner (threads.erased.read), any message; offline: none.
      canDelete: offline === null ? officeDeleteRight(held) : { all: 'none', me: false },
    },
    more: server.more,
    older: server.older,
    offline,
    now: new Date().toISOString(),
    // B-TH-229
    firstNewId: arrival?.firstNewId ?? null,
    newSince: arrival?.newCount ?? 0,
    // B-TH-255 (T4-F10): the mail for this conversation that waits for a person; Review opens Home › Mail to sort (email.triage only:
    // the API's `mayReview` says whether this reader may; anyone else reads that a reply waits for a colleague, never why or from whom).
    waitingMail: server.waitingMail ? { ...server.waitingMail, reviewHref: server.waitingMail.mayReview ? `${prefix}/home/mail-to-sort` : null } : null,
    // tw- W1.3 / W1.4: the row a jump lit up; the office's pin pills.
    flash,
    pins: pinPills,
  }

  const model: RecordThreadModel = {
    title: host.title,
    feed,
    composer: {
      context,
      draft: work.draft,
      notes: work.notes,
      mail: inWhoseName(mailNames, session.company?.id ?? null, work.draft.link?.messageId ?? null),
      sending,
      files: work.files,
      recordFiles,
      canUpload: can.upload,
      canShare: can.share && partyId !== null,
      canPick: can.readFiles,
      to: work.to,
      cc: work.cc,
      subject: work.subject || defaultSubject(lastSubject, mailNames.about, host.recordLabel),
      contacts,
      // B-TH-289 (B-TH-096; T8-F05): on a message to the customer — reminders are Home's (home.view), held offline.
      followUp: !passesOn && followUpOffered(work.draft.mode, { remind: true })
        ? { on: work.followUp === true, held: !held.has('home.view') ? { key: 'followUp.held', params: { right: rightRef('home.view') } } : offline ? { key: 'followUp.offline' } : null, party: party?.name ?? host.prospect?.name ?? '' }
        : null,
    },
    pickerOpen,
    check,
    leaving: leave.asking,
    kept,
    notice,
    saved, // B-TH-287
    pinned, // tw- W2.1
  }

  // ── doing ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const patch = (next: Partial<Work>) => setWork((now) => ({ ...now, ...next }))

  // Session 5 N24: a file put in a room of the floor is the floor's too — of the room's own place (GET /chat/floor-rooms says which).
  const roomSite = useRef<string | null>(null)
  const siteOfRoom = async (): Promise<string> => {
    roomSite.current ??= host.record.siteId ?? (await chatFloorApiOf(api).rooms()).rooms.find((one) => one.recordId === key.id)?.site.id ?? null
    if (!roomSite.current) throw new Error('the room has no site')
    return roomSite.current
  }
  const upload = async (row: DraftFile, file: File) => {
    const set = (next: Partial<DraftFile>) => setWork((now) => ({ ...now, files: now.files.map((item) => (item.key === row.key ? { ...item, ...next } : item)) }))
    let storeFailed = false
    try {
      const bytes = await file.arrayBuffer()
      const sha256 = await sha256Hex(bytes)
      const contentType = contentTypeOf(file)
      const announced = await requestUpload(api, {
        companyId: host.record.companyId,
        record: key,
        kind: kindOf(contentType),
        name: row.name,
        contentType,
        sizeBytes: file.size,
        sha256,
        visibility: room ? ['OFFICE', 'FLOOR'] : row.audience === 'PARTY' ? ['OFFICE', 'PARTNER'] : ['OFFICE'],
        floorSiteId: room ? await siteOfRoom() : null,
        partyId: row.audience === 'PARTY' ? partyId : null,
        // B-TH-283 (B-TH-083): filed as a measurement sheet (body data).
        ...(row.sheet ? { measurementSheet: true } : {}),
      })
      set({ fileId: announced.file.id, progress: 50 })
      try {
        await putToStore(announced.upload, new Blob([bytes], { type: contentType }))
      } catch (error) {
        storeFailed = error instanceof StoreError
        throw error
      }
      const { file: done } = await completeUpload(api, announced.file.id)
      if (done.status === 'AVAILABLE') {
        set({ phase: 'done', progress: undefined })
        uploads.current.delete(row.key)
      } else set({ phase: 'failed', problem: { key: 'failed.quarantined' } })
      void loadFiles()
    } catch (error) {
      set({ phase: 'failed', progress: undefined, problem: { key: uploadReason(error, storeFailed) } })
    }
  }

  // Photos and files stand in the box first, with their look: words beside them, more of them, one taken off; then one Send.
  const addFiles = (dropped: File[], sheet = false) => {
    const audience = uploadAudience(trayModeOf(workRef.current.draft.mode), can.share, partyId !== null)
    let current = workRef.current.files
    let leftOut = 0
    const added: Array<[DraftFile, File]> = []
    for (const file of dropped) {
      const result = addDropped(current, [{ name: file.name || 'Pasted image.png', type: file.type, size: file.size }], audience, () => `up-${newIdempotencyKey()}`, sheet)
      leftOut += result.leftOut
      current = result.files
      for (const row of result.added) added.push([row.phase === 'uploading' ? { ...row, ...previewOf(file) } : row, file])
    }
    setWork((latest) => ({ ...latest, files: [...latest.files, ...added.map(([row]) => row)] }))
    if (leftOut > 0) setNotice({ ns: 'record-thread-attach', key: 'notice.leftOut', params: { count: leftOut }, tone: 'warning' })
    for (const [row, file] of added) {
      if (row.phase !== 'uploading') continue
      uploads.current.set(row.key, file)
      void upload(row, file)
    }
  }

  // ---- B-TH-289 (B-TH-096): the follow-up on a message that went to the customer — the person's own reminder at the message, three
  // days on; the API stops it when the customer answers (or the conversation closes). Said in words; a failure keeps the message sent.
  const setFollowUp = async (messageId: string) => {
    try {
      const reminder = await setReminder(api, { record: key, messageId, kind: 'AT_TIME', remindAt: followUpAt(Date.now()), note: null })
      followUps.current.set(messageId, reminder)
      setNotice({ ns: 'record-thread-helpers', key: 'followUp.set', params: { date: reminder.remindAt ? formatDate(reminder.remindAt, { locale }) : '' }, tone: 'success' })
    } catch {
      setNotice({ ns: 'record-thread-helpers', key: 'followUp.failed', tone: 'warning' })
    }
  }
  // ---- end B-TH-289

  const sendNote = async (item: { key: string; idempotencyKey: string; body: string; mentions: string[]; attachments: string[]; forFloor: boolean; card: CardMessage; amount?: { value: number; currency: string } | null; links?: MessageLinks; snapshot?: Work; /* F-CP-147 */ pricesInWordsOk?: boolean }) => {
    setSending(true)
    try {
      const messageId = await postNoteKeyed(api, key, { body: item.body, mentions: item.mentions, attachments: item.attachments, forFloor: item.forFloor, amount: item.amount ?? null, ...item.links, ...(item.pricesInWordsOk ? { pricesInWordsOk: true } : {}) /* F-CP-147 */ }, item.idempotencyKey)
      setWork((now) => ({ ...now, outbox: now.outbox.map((entry) => (entry.key === item.key ? { ...entry, messageId } : entry)) }))
      void loadThread()
      void loadTimeline()
    } catch (error) {
      // B-TH-236 (B-TH-049): the API's price check held a floor note — the text comes back into the box with what looked like a price.
      if (floorPriceRefused(error) && item.snapshot) {
        const snapshot = item.snapshot
        setWork((now) => ({ ...now, draft: snapshot.draft, files: snapshot.files, outbox: now.outbox.filter((entry) => entry.key !== item.key) }))
        setNotice({ ns: 'record-thread', key: 'notice.floorPrice', params: { found: floorPriceFound(item.body, true) ?? item.body.slice(0, 40) }, tone: 'danger' })
        return
      }
      // ---- F-CP-147 (B-CP-020): the words look like a price — the text and files come back into the box, warned (no amount repeated);
      // Send is "Send anyway" for the same words.
      if (namesPriceRefused(refusalCode(error)) && item.snapshot) {
        const snapshot = item.snapshot
        setWork((now) => ({ ...now, draft: heldForNamesPrice(snapshot.draft), files: snapshot.files, outbox: now.outbox.filter((entry) => entry.key !== item.key) }))
        return
      }
      // ---- end F-CP-147
      setWork((now) => ({ ...now, outbox: now.outbox.map((entry) => (entry.key === item.key ? { ...entry, state: 'failed', reason: sendReason(error) } : entry)) }))
    } finally {
      setSending(false)
    }
  }

  // ---- B-TH-237 (B-TH-044): a message the customer reads in its portal, no e-mail -------------------------------------------------
  // What stood in the box when a waiting message was sent: Undo puts exactly that back (a page opened again has the server's words and files).
  const waitingWork = useRef(new Map<string, Work>())
  const waitingMoved = (item: WaitingMessage) => {
    setServer((now) => ({ ...now, waiting: withWaiting(now.waiting ?? [], item) }))
    if (item.state !== 'SENT') return
    // The server set the reminder with the message (also with this page closed); an answer of the customer stops it.
    if (item.messageId && item.remindInDays !== undefined) setNotice({ ns: 'record-thread-helpers', key: 'followUp.set', params: { date: formatDate(followUpAt(Date.now()), { locale }) }, tone: 'success' })
    for (const file of waitingWork.current.get(item.id)?.files ?? []) dropPreview(file)
    waitingWork.current.delete(item.id)
    void loadThread()
  }
  useWaitingClock(server.waiting ?? [], (id) => sendWaiting(api, id), waitingMoved)
  /** Undo, or "Back to the box" for one that could not go: it never goes; its words and files stand in the box, before what was typed since. */
  const linkedOf = (messageId: string | null | undefined): LinkedMessage | null => {
    const message = messageId ? server.messages.find((item) => item.id === messageId) : undefined
    const card = message ? cards.find((item) => item.id === message.id) : undefined
    if (!message || !card) return messageId ? { at: new Date().toISOString(), who: party?.name ?? null } : null
    const who = message.authorHidden ? null : message.author.name
    return { at: message.at, who, quote: { name: who, ...(card.mine ? { you: true } : {}), tone: (card.senderKey ? tones.get(card.senderKey) : undefined) ?? senderTone(card.senderKey), line: excerptOf(card.body) } }
  }
  const undoWaiting = async (id: string) => {
    try {
      const taken = await takeBackWaiting(api, id, `undo-${id}`)
      const kept = waitingWork.current.get(id)
      waitingWork.current.delete(id)
      setServer((now) => ({ ...now, waiting: (now.waiting ?? []).filter((item) => item.id !== id) }))
      setWork((now) => ({ ...backInBox(now, kept ?? { draft: draftOfTaken(taken, linkedOf(taken.correctsMessageId ?? taken.replyToMessageId)), files: taken.attachments.map((file) => draftOfRecordFile({ id: file.id, name: file.originalName, sizeBytes: file.sizeBytes, contentType: file.contentType, shared: true /* they go with these words to the customer, as before */, available: file.status === 'AVAILABLE' }, `back-${file.id}`)) }), ...(taken.remindInDays !== undefined ? { followUp: true } : {}) }))
    } catch (error) {
      setNotice({ ns: 'record-thread-composer', key: refusalCode(error) === 'ALREADY_WENT' ? 'refusal.ALREADY_WENT' : 'refusal.undo', tone: 'warning' })
      void loadThread()
    }
  }

  const sendPortal = async (item: { key: string; idempotencyKey: string; body: string; attachments: string[]; links?: MessageLinks; snapshot: Work; /* F-SA-282a */ namesNoOtherCustomer?: boolean; sameFileOk?: boolean; /* F-CP-147 */ pricesInWordsOk?: boolean; /* owr-s1-7b */ mentions?: readonly string[] }) => {
    setSending(true)
    try {
      // Checked now, then it waits ten seconds on the server with Undo.
      const waiting = await writeToCustomer(api, key, { body: item.body, attachments: item.attachments, ...(item.snapshot.followUp ? { remindInDays: FOLLOW_UP_DAYS } : {}), ...item.links, ...(item.namesNoOtherCustomer ? { namesNoOtherCustomer: true } : {}), ...(item.sameFileOk ? { sameFileOk: true } : {}), ...(item.pricesInWordsOk ? { pricesInWordsOk: true } : {}) /* F-CP-147 */, ...(item.mentions && item.mentions.length > 0 ? { mentions: item.mentions } : {}) /* owr-s1-7b */ }, item.idempotencyKey)
      waitingWork.current.set(waiting.id, item.snapshot)
      setServer((now) => ({ ...now, waiting: withWaiting(now.waiting ?? [], waiting) }))
      setWork((now) => ({ ...now, outbox: now.outbox.filter((entry) => entry.key !== item.key) }))
    } catch (error) {
      // ---- F-CP-147 (B-CP-020): the words look like a price — back into the box, warned, the audience kept ("Send anyway").
      if (namesPriceRefused(refusalCode(error))) {
        const snapshot = item.snapshot
        setWork((now) => ({ ...now, draft: heldForNamesPrice(snapshot.draft), files: snapshot.files, outbox: now.outbox.filter((entry) => entry.key !== item.key) }))
        return
      }
      // ---- end F-CP-147
      // The factory got the same file meanwhile (or the look before the press had no answer): back into the box, which asks it now.
      if (refusalCode(error) === 'SAME_FILE_ASK') {
        const snapshot = item.snapshot
        setFileWords((now) => ({ ...now, ...Object.fromEntries(item.attachments.map((id) => [id, 'ASK' as const])) }))
        setWork((now) => ({ ...now, draft: { ...snapshot.draft, sameFileOk: undefined }, files: snapshot.files, outbox: now.outbox.filter((entry) => entry.key !== item.key) }))
        return
      }
      const refusal = portalRefusal(error)
      if (refusal) {
        // The person must change it: the text and files come back into the box, with why. Nobody reads the portal here: the choice goes.
        const snapshot = item.snapshot
        const noPortal = refusal === 'notice.portal.NO_PORTAL'
        if (noPortal) setPortalRefused(true)
        const back: ComposerMode = noPortal ? (can.email && party ? 'reply' : 'note') : snapshot.draft.mode
        // F-SA-282a: the text names another customer — back in the portal box, held, with the tick "This text names no other customer".
        const namesOther = refusal === 'notice.portal.NAMES_OTHER_CUSTOMER'
        const returned: ComposerDraft = namesOther ? heldForNamesOther(snapshot.draft) : { ...snapshot.draft, mode: back, ...(noPortal && snapshot.draft.link?.kind === 'correct' ? { link: undefined } : {}) }
        setWork((now) => ({ ...now, draft: returned, files: snapshot.files, outbox: now.outbox.filter((entry) => entry.key !== item.key) }))
        setNotice({ ns: 'record-thread', key: refusal, tone: 'danger' })
      } else {
        setWork((now) => ({ ...now, outbox: now.outbox.map((entry) => (entry.key === item.key ? { ...entry, state: 'failed', reason: sendReason(error) } : entry)) }))
      }
    } finally {
      setSending(false)
    }
  }
  // ---- end B-TH-237

  const retries = useRef(new Map<string, () => Promise<void>>())
  // tw- W1.4: a message on its way is the reader's own — on the right, in their run.
  const mineOf = { mine: true, senderKey: `USER:${session.user.id}` } as const

  // ---- a message for the floor of an ORDER stands in the chat of the work that is being made (floor-notes): everybody on the order, one work's
  // people, or one basket's — as the box says it. An answer (`answers`) goes where the message it answers stands: nobody picks one.
  const sendFloor = async (now: Work, answers?: string) => {
    setSending(true)
    const to = floorToOf(now.draft, contextRef.current)
    try {
      await postFloorNote(api, key.id, { body: bodyWithAbout(now.draft), attachments: sendable(now.files).map((file) => file.fileId as string), ...(answers ? { replyToMessageId: answers } : (to ?? {})) }, newIdempotencyKey())
      // The box stays on the floor, to the same people.
      setWork((latest) => ({ ...latest, draft: { mode: 'note', body: '', forFloor: true, ...(now.draft.floorTo ? { floorTo: now.draft.floorTo } : {}) }, notes: [], files: [] }))
      forgetDraft()
      void loadThread()
    } catch (error) {
      // The work changed since the page was read (another one started, this one is over): read again — the box asks whom, or says why not.
      if (floorMoved(error)) {
        patch({ draft: { ...workRef.current.draft, floorTo: undefined } })
        void loadThread()
      } else setNotice({ ns: 'record-thread-composer', key: sendRefusalKey(error), tone: 'warning' })
    } finally {
      setSending(false)
    }
  }
  // The answer to a worker's question: on the basket it was asked for (one press for one answer: pressed again after a lost answer, one thing).
  const askKey = useRef<{ readonly of: Work; readonly key: string } | null>(null)
  const sendAnswer = async (now: Work, ask: AskToAnswer) => {
    if (askKey.current?.of !== now) askKey.current = { of: now, key: newIdempotencyKey() }
    setSending(true)
    try {
      await answerFloorAsk(api, key.id, ask.callId, { answer: now.draft.body.trim(), fileIds: sendable(now.files).map((file) => file.fileId as string) }, askKey.current.key)
      setWork((latest) => ({ ...latest, draft: { mode: 'note', body: '', forFloor: true }, notes: [], files: [] }))
      forgetDraft()
      setNotice({ ns: 'record-thread-composer', key: ask.basket ? 'ask.sent' : 'ask.sentPlain', params: { basket: ask.basket ?? '' }, tone: 'success' })
      void loadThread()
    } catch (error) {
      setNotice({ ns: 'record-thread-composer', key: sendRefusalKey(error), tone: 'warning' })
    } finally {
      setSending(false)
    }
  }
  // ---- owr-s1-5 (5.2; S1-contract § 4): a voice note — announced on the chat's voice route (its length only for the server's check, never
  // stored; the audience is the chip's), stored, completed, then sent as an office note or in the portal with the file alone.
  const sendVoice = async (take: VoiceTake, audience: VoiceAudience) => {
    setSending(true)
    try {
      const bytes = await take.blob.arrayBuffer()
      const contentType = voiceContentType(take.type)
      const announced = await announceVoice(api, key, { originalName: voiceName(take.type, new Date()), contentType, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes), durationSeconds: take.seconds, audience: 'OFFICE' })
      await putToStore(announced.upload, new Blob([bytes], { type: contentType }))
      const { file } = await completeUpload(api, announced.file.id)
      if (file.status !== 'AVAILABLE') throw new Error('not available')
      if (audience === 'FLOOR') {
        // To the same people the box names, as its words go (the server shows the file to that floor alone).
        const draft = workRef.current.draft
        await postFloorNote(api, key.id, { body: '', attachments: [file.id], ...(answersFloor(draft) && draft.link ? { replyToMessageId: draft.link.messageId } : (floorToOf(draft, contextRef.current) ?? {})) }, newIdempotencyKey())
      } else if (audience === 'PARTNER') {
        // Shown to the customer when it goes: until then it is the office's own.
        const waiting = await writeToCustomer(api, key, { body: '', attachments: [file.id] }, newIdempotencyKey())
        setServer((now) => ({ ...now, waiting: withWaiting(now.waiting ?? [], waiting) }))
        return
      }
      else await postNoteKeyed(api, key, { body: '', mentions: [], attachments: [file.id], forFloor: false, amount: null }, newIdempotencyKey())
      void loadThread()
    } catch (error) {
      setNotice({ ns: 'record-thread-composer', key: sendRefusalKey(error), tone: 'warning' })
    } finally {
      setSending(false)
    }
  }
  // ---- end owr-s1-5

  // The designer's wall: words for the customer that wait for the office (the card over the box says so); refused, they stay in the box.
  const handOverKey = useRef<{ readonly of: Work; readonly key: string } | null>(null)
  const handOver = async (now: Work) => {
    if (key.type !== 'SalesOrder' && key.type !== 'PortalOrderRequest') return
    if (handOverKey.current?.of !== now) handOverKey.current = { of: now, key: newIdempotencyKey() } // pressed again after a lost answer: one thing
    setSending(true)
    try {
      await designerContactApiOf(api).handOver({ type: key.type, id: key.id }, { kind: 'MESSAGE', body: now.draft.body, attachments: sendable(now.files).map((file) => file.fileId as string) }, handOverKey.current.key)
      setWork((latest) => ({ ...latest, draft: { mode: 'portal', body: '', forFloor: false }, notes: [], files: [] }))
      forgetDraft()
      wallChanged(key)
    } catch (error) {
      setNotice({ ns: 'record-thread-composer', key: sendRefusalKey(error), tone: 'warning' })
    } finally {
      setSending(false)
    }
  }

  const send = () => {
    // "You wrote this for the office. Send it to …?" was answered with yes by the press itself.
    const now = { ...workRef.current, draft: withoutCrossed(workRef.current.draft) }
    if (now.draft.mode === 'reply') {
      runCheck()
      return
    }
    // owr-s1-5 (5.5): For the floor on an order chat → its work order's floor notes.
    if (key.type === 'SalesOrder' && now.draft.mode === 'note' && now.draft.forFloor && now.draft.ask) {
      void sendAnswer(now, now.draft.ask)
      return
    }
    if (key.type === 'SalesOrder' && now.draft.mode === 'note' && (now.draft.forFloor || floorLocked(now.draft))) {
      void sendFloor(now, answersFloor(now.draft) ? now.draft.link?.messageId : undefined)
      return
    }
    if (now.draft.mode === 'portal' && passesOn) {
      void handOver(now)
      return
    }
    const outboxKey = `local-${newIdempotencyKey()}`
    const idempotencyKey = newIdempotencyKey()
    const attachments = sendable(now.files).map((file) => file.fileId as string)
    // F-SA-265 (Discuss): what the message is about goes with it (never an office-only chip to the customer).
    const about = aboutRefOf(now.draft)
    const links = { ...linksOf(now.draft.link), ...(about ? { about } : {}) }
    // ---- B-TH-237: in the portal — ours, on the PORTAL channel, no mail.
    if (now.draft.mode === 'portal') {
      // owr-s1-7b: the people of the chat the text names (ids still written in it, at most 20) — only while the panel shows THIS chat.
      const named = chatMentions ? chatMentionsIn(now.draft.body, chatMentions) : []
      const card: CardMessage = { id: outboxKey, kind: 'ours', channel: 'PORTAL', author: session.user.displayName, authorKind: 'USER', at: new Date().toISOString(), body: now.draft.body, mentions: named.map((person) => person.name), files: [], ...mineOf }
      const item = { key: outboxKey, idempotencyKey, body: now.draft.body, attachments, links, snapshot: now, /* F-SA-282a */ namesNoOtherCustomer: namesNoOtherCustomerOf(now.draft), sameFileOk: sameFileSaid(now.draft, contextRef.current), /* F-CP-147 */ pricesInWordsOk: pricesInWordsOkOf(now.draft), /* owr-s1-7b */ mentions: named.map((person) => person.id) }
      retries.current.set(outboxKey, () => sendPortal(item))
      setWork((latest) => ({ ...latest, draft: { mode: latest.draft.mode, body: '', forFloor: false }, notes: [], files: [], followUp: false /* B-TH-289 */, outbox: [...latest.outbox, { key: outboxKey, card, state: 'sending' }] }))
      forgetDraft()
      void sendPortal(item)
      return
    }
    // ---- end B-TH-237
    const forFloor = now.draft.forFloor || floorLocked(now.draft)
    const amount = amountBody(now.draft.amount, now.draft.currency)
    // F-SA-265: a part the conversation cannot keep goes as the note's first line.
    const noteBody = bodyWithAbout(now.draft)
    const card: CardMessage = { id: outboxKey, kind: 'note', channel: 'APP', author: session.user.displayName, authorKind: 'USER', at: new Date().toISOString(), body: noteBody, forFloor, mentions: [], files: [], ...(amount ? { amount } : {}), ...mineOf, ...(room ? { room } : {}) }
    const item = { key: outboxKey, idempotencyKey, body: noteBody, mentions: mentionsIn(now.draft.body, context.people), attachments, forFloor, card, amount, links, snapshot: now, /* F-CP-147 */ pricesInWordsOk: pricesInWordsOkOf(now.draft) }
    retries.current.set(outboxKey, () => sendNote(item))
    // owr-s1-14 (prototype chat.js:131): the chip stays as chosen after a send — "For the floor" stays "For the floor".
    setWork((latest) => ({ ...latest, draft: { mode: latest.draft.mode, body: '', forFloor: latest.draft.forFloor }, notes: [], files: [], outbox: [...latest.outbox, { key: outboxKey, card, state: 'sending' }] }))
    forgetDraft()
    void sendNote(item)
  }

  const runCheck = () => {
    const now = workRef.current
    const subject = model.composer.subject
    setCheck({ state: { status: 'checking' }, outside: false })
    checkReply(api, key, { addresses: [...now.to, ...now.cc].map((item) => item.address), subject, body: now.draft.body, attachments: sendable(now.files).map((file) => file.fileId as string) })
      .then((answer) => {
        setCheck((current) => (current ? { ...current, state: { status: 'ready', check: answer } } : current))
        setWork((latest) => ({ ...latest, to: latest.to.map((item) => classify(item, answer)), cc: latest.cc.map((item) => classify(item, answer)) }))
      })
      .catch((error) => setCheck((current) => (current ? { ...current, state: { status: 'error', ...checkProblemOf(error) } } : current)))
  }

  const confirm = () => {
    const now = workRef.current
    const outside = check?.outside ?? false
    const subject = model.composer.subject
    // B-TH-236 (B-TH-050): the message it answers or corrects goes with it.
    // F-SA-265: what the mail is about goes with it (never an office-only chip to the customer).
    const about = aboutRefOf(now.draft)
    const body = { ...sendBody({ to: now.to, cc: now.cc, subject, body: now.draft.body, attachments: sendable(now.files).map((file) => file.fileId as string), outside }), ...linksOf(now.draft.link), ...(about ? { about } : {}), ...(sameFileSaid(now.draft, contextRef.current) ? { sameFileOk: true as const } : {}) }
    const outboxKey = `local-${newIdempotencyKey()}`
    const idempotencyKey = newIdempotencyKey()
    const card: CardMessage = { id: outboxKey, kind: 'ours', channel: 'EMAIL', author: session.user.displayName, authorKind: 'USER', at: new Date().toISOString(), body: now.draft.body, mentions: [], files: [], email: { to: body.to, subject, status: 'QUEUED' }, ...mineOf }
    const snapshot = now
    const go = async () => {
      setSending(true)
      try {
        const { messageId, email } = await sendReplyKeyed(api, key, body, idempotencyKey)
        setWork((latest) => ({ ...latest, outbox: latest.outbox.map((entry) => (entry.key === outboxKey ? { ...entry, messageId } : entry)) }))
        if (snapshot.followUp) void setFollowUp(messageId) // B-TH-289
        // B-TH-236 (B-TH-048): "Sending to <customer>… · Undo" from the answer, before the next read of the mail list.
        if (email?.undoUntil) setUndoable((known) => new Map(known).set(messageId, { emailId: email.id, until: email.undoUntil! }))
        void loadThread()
        void loadEmails()
      } catch (error) {
        // A file that may not go: said in the chat's words. One that is asked about first: the box asks it, with its own tick (no notice beside it).
        const file = FILE_REFUSALS.has(refusalCode(error) ?? '')
        const asked = refusalCode(error) === 'SAME_FILE_ASK'
        const refusal = file ? portalRefusal(error) : replyRefusal(error)
        if (refusal || asked) {
          // The person must change it: the text, files and recipients come back into the box, with why.
          if (asked) setFileWords((words) => ({ ...words, ...Object.fromEntries(body.attachments.map((id) => [id, 'ASK' as const])) }))
          setWork((latest) => ({ ...latest, draft: asked ? { ...snapshot.draft, sameFileOk: undefined } : snapshot.draft, files: snapshot.files, to: snapshot.to, cc: snapshot.cc, subject: snapshot.subject, followUp: snapshot.followUp, outbox: latest.outbox.filter((entry) => entry.key !== outboxKey) }))
          if (refusal && !asked) setNotice({ ns: file ? 'record-thread' : 'record-thread-send', key: refusal, tone: 'danger' })
        } else {
          setWork((latest) => ({ ...latest, outbox: latest.outbox.map((entry) => (entry.key === outboxKey ? { ...entry, state: 'failed', reason: sendReason(error) } : entry)) }))
        }
      } finally {
        setSending(false)
      }
    }
    retries.current.set(outboxKey, go)
    setCheck(null)
    // After a send the mode stays as used while the person stays on the record (T5-F02); its link goes with the message.
    setWork((latest) => ({ ...latest, draft: { mode: latest.draft.mode, body: '', forFloor: latest.draft.forFloor }, notes: [], files: [], followUp: false /* B-TH-289 */, outbox: [...latest.outbox, { key: outboxKey, card, state: 'sending' }] }))
    forgetDraft()
    void go()
  }

  // ── B-TH-229 (T1-F04): reading marks the thread read for this person, forward only and once per message; the server's own mark
  // is known first, so an older message never sends. Office people only (this container); never the floor; no "seen by" list.
  const marker = useMemo(
    () =>
      readMarker(async (messageId) => {
        const reading = await markThreadRead(api, key, messageId)
        setServer((current) => (current.status === 'ready' ? { ...current, reading } : current))
      }),
    [api, key],
  )
  useEffect(() => {
    const id = server.reading?.lastReadMessageId
    const message = id ? server.messages.find((item) => item.id === id) : undefined
    marker.known(message ? { id: message.id, at: message.at } : null)
  }, [marker, server.reading?.lastReadMessageId, server.messages])
  // What names this person and stood on their screen is done in their bell and on Today: told once for each, whether the mark moves with it or not (they
  // may have scrolled up to it), and told again when the call failed.
  const toldNamed = useRef(new Map<string, number>())
  const me = session.user.id
  const onSeen = useCallback(
    (messageId: string, onScreen: readonly string[] = []) => {
      if (!can.read) return
      // owr-s1-c2 (S5's look18 N10): a work order's floor note shown in the order chat is on ANOTHER thread — never this thread's read mark.
      const own = (id: string) => server.messages.find((item) => item.id === id && ownThreadMessage(item, server.thread?.id))
      const newest = own(messageId)
      const named = onScreen.filter((id) => !toldNamed.current.has(id) && own(id)?.mentions?.includes(me))
      if (named.length > 0) {
        for (const id of named) toldNamed.current.set(id, Date.now())
        const upTo = newest ?? own(named.at(-1)!)!
        void markThreadRead(api, key, upTo.id, named)
          .then((reading) => setServer((current) => (current.status === 'ready' ? { ...current, reading } : current)))
          .catch(() => {
            for (const id of named) toldNamed.current.delete(id)
          })
      } else if (newest) marker.seen({ id: newest.id, at: newest.at })
    },
    [server.messages, server.thread?.id, marker, can.read, me, api, key],
  )

  // ---- B-TH-286 (B-TH-091): pin for everyone, unpin — the answer is the conversation's pins again; a refusal in words.
  const pinOrUnpin = async (messageId: string, pin: boolean) => {
    try {
      setPins(await (pin ? pinMessage(api, key, messageId) : unpinMessage(api, key, messageId)))
      setNotice({ ns: 'record-thread', key: pin ? 'notice.pinned' : 'notice.unpinned', tone: 'success' })
    } catch (error) {
      setNotice({ ns: 'record-thread', key: pinRefusalKey(error), tone: 'warning' })
      void loadPins()
    }
  }
  // ---- end B-TH-286

  // ---- B-TH-288 (B-TH-097) / tw- W1.4 (13-backend §1.3; Z10, B10): to a message — older pages of 200 read until it is there (at
  // most 1,000 older messages), ONE render for them all, then in view (centred, at once: rows may still arrive), focused and its whole
  // row lit (the flash). Not reached: the words say why (a page could not be read; too far back; out of the reader's reach).
  const serverRef = useRef(server)
  serverRef.current = server
  const jumpTo = useCallback(
    async (messageId: string): Promise<boolean> => {
      const current = serverRef.current
      // pt-w1 W1.4: the ONE loop both doors run (lib/record-thread/jump.ts) over this thread's own page read. pt-fx1 R-1: a message
      // loaded already is reached in this same turn (no await), so a caller's focus after the jump (the Answer door's box) comes last.
      const back = pageBackOrNow({
        id: messageId,
        has: (id) => current.messages.some((message) => message.id === id),
        cursor: current.cursor,
        readPage: (after: string, size: number) => readThreadPage(api, key, after, undefined, size),
        page: JUMP_PAGE,
        limit: JUMP_LIMIT,
      })
      const { read, cursor, found, failed, pages } = back instanceof Promise ? await back : back
      if (pages > 0) setServer((now) => applyOlder(now, { messages: read, nextCursor: cursor }))
      const refusal = jumpRefusal({ found, failed, cursor })
      if (refusal) {
        setNotice({ ...refusal, tone: 'warning' })
        return false
      }
      setFlash((now) => ({ id: messageId, seq: (now?.seq ?? 0) + 1 }))
      requestAnimationFrame(() => lightRow(messageId))
      return true
    },
    [api, key],
  )

  // ---- tw- W1.4 (D4, Z12, P15, R4): Reply on EVERY message keeps the audience of what it answers (`replyWay`); Reply privately is an
  // office note that quotes the customer's message. The box names the message it answers (its bar: name, colour, one line).
  /** One tap under a message: it reads so at once, then as the server says; it could not be said: as it was. */
  const okMessage = async (messageId: string, word: 'OK' | 'LATER' | null) => {
    const was = server.messages.find((message) => message.id === messageId)?.oks ?? null
    const show = (oks: MessageOks | null) => setServer((current) => ({ ...current, messages: withOksOf(current.messages, messageId, oks) }))
    show(oksAfter(was, word))
    try {
      show(await sayOk(api, 'office', messageId, word, newIdempotencyKey()))
    } catch {
      show(was)
      setNotice({ ns: 'record-thread', key: 'notice.failed', tone: 'warning' })
    }
  }
  const answer = (messageId: string, privately: boolean) => {
    const card = cards.find((item) => item.id === messageId)
    const message = server.messages.find((item) => item.id === messageId)
    if (!card || !message) return
    const way: ComposerMode | null = privately ? (can.post ? 'note' : null) : replyWay(card, feed.context)
    if (!way) return
    // The link of an earlier reply or correction gives way to this one (no note about the old one).
    const switched = switchMode({ ...workRef.current.draft, link: undefined }, way, context.people)
    const contact = card.kind === 'theirs' ? contacts.find((item) => item.name === message.author.name && cleanAddress(item.email)) : undefined
    const mail = card.kind === 'ours' ? emails.get(messageId) : undefined
    // A message for the floor is answered to the floor: on an order's chat it stands on a work order's thread (`message.floor`).
    const toFloor = !privately && key.type === 'SalesOrder' ? message.floor != null : key.type === 'WorkOrder' && !privately && (card.kind === 'floor' || message.forFloor === true)
    const link: DraftLink = {
      kind: 'reply',
      messageId: message.id,
      who: message.authorHidden ? null : message.author.name,
      at: message.at,
      audience: card.kind === 'note' || card.kind === 'floor' ? 'note' : 'shared',
      ...(toFloor && key.type === 'SalesOrder' ? { forFloor: true, ...(message.floor?.open === false ? { floorOver: true } : {}) } : {}),
      before: workRef.current.draft.link?.kind === 'reply' ? (workRef.current.draft.link.before ?? workRef.current.draft.mode) : workRef.current.draft.mode, // tw- fx2 (G-24)
      quote: { name: message.authorHidden ? null : message.author.name, ...(card.mine ? { you: true } : {}), tone: (card.senderKey ? tones.get(card.senderKey) : undefined) ?? senderTone(card.senderKey), line: excerptOf(card.body) },
    }
    setWork((now) => ({
      ...now,
      draft: { ...switched.draft, forFloor: toFloor, link },
      notes: switched.notes,
      // By email: the customer's person who wrote it; our own mail's recipients when it answers ours (P15).
      to: way === 'reply' && contact ? [{ address: contact.email.toLowerCase(), name: contact.name, kind: 'PARTY', organisation: party?.name ?? null } satisfies Recipient] : way === 'reply' && mail ? mail.to.map((address) => ({ address, name: null, kind: null, organisation: null }) satisfies Recipient) : now.to,
    }))
  }
  // Words kept on this device that went all the same (the page closed in that moment, an answer lost): out of the box once the chat is read.
  const lookedBack = useRef<string | null>(null)
  useEffect(() => {
    const at = `${key.type}:${key.id}`
    if (server.status !== 'ready' || lookedBack.current === at) return
    lookedBack.current = at
    const kept = arrivalLocal.current
    if (!kept || workRef.current.draft.body !== kept.text || workRef.current.files.length > 0) return
    const mine = feed.messages.filter((message) => message.mine && !message.outbox).map((message) => ({ body: message.body, at: message.at }))
    if (!wentAlready({ draft: kept.text, savedAt: kept.savedAt }, mine)) return
    forgetDraft()
    setWork((now) => (now.draft.body === kept.text ? { ...now, draft: { ...now.draft, body: '', link: undefined } } : now))
  }, [server.status, server.messages, key])
  // The door: once the message one came from is read, an empty box starts with that message's reader; what somebody typed stays.
  useEffect(() => {
    if (cameTo === null || server.status !== 'ready') return
    const card = cards.find((item) => item.id === cameTo)
    const message = server.messages.find((item) => item.id === cameTo)
    if (!card || !message) return
    setCameTo(null)
    const reader = nothingInBox(workRef.current) ? readerOfDoor(key, message, card.kind) : null
    if (reader === 'floor') answer(cameTo, false)
    else if (reader === 'office') {
      doorIsOffice.current = true
      setWork((now) => (nothingInBox(now) ? { ...now, draft: { ...now.draft, mode: 'note' } } : now))
    }
  }, [cameTo, server.status, server.messages, cards, key])
  // ---- end B-TH-288

  const showFile = async (fileId: string, to: 'brand' | 'floor') => {
    try {
      const { version } = await readFileShare(api, fileId)
      await chatFloorApiOf(api).showFile(key.id, fileId, to, version)
      setNotice({ ns: 'record-thread', key: to === 'brand' ? 'notice.shownToBrand' : 'notice.shownToFloor', tone: 'success' })
    } catch {
      setNotice({ ns: 'record-thread', key: 'notice.showFailed', tone: 'warning' })
    } finally {
      void loadThread()
      void loadFiles()
    }
  }
  // Next round PR-11 (D2 = A): "Hide from the brand" · "Hide from the floor" — the way back of Show (the file's version as read).
  const hideFile = async (fileId: string, from: 'brand' | 'floor') => {
    try {
      const { version } = await readFileShare(api, fileId)
      await chatFloorApiOf(api).hideFile(key.id, fileId, from, version)
      setNotice({ ns: 'record-thread', key: from === 'brand' ? 'notice.hiddenFromBrand' : 'notice.hiddenFromFloor', tone: 'success' })
    } catch {
      setNotice({ ns: 'record-thread', key: 'notice.hideFailed', tone: 'warning' })
    } finally {
      void loadThread()
      void loadFiles()
    }
  }

  const actions: RecordThreadActions = {
    onSeen,
    onDraft: (draft, notes) => {
      keptForCustomer.current = null
      patch({ draft: room && draft.forFloor ? { ...draft, forFloor: false } : draft, notes }) // session 5 N24: composer/model roomDraft
    },
    // Session 5 N23: "Show to the brand" · "Show to the floor" on a waiting paper of a chat with the floor (the office has checked it); who
    // may press it is the server's word on each file (`mayShow`: the owner, Sales), so the act is given to every reader of the chat.
    ...(key.type === 'ChatGroup' && offline === null ? { onShowFile: (fileId: string, to: 'brand' | 'floor') => void showFile(fileId, to), onHideFile: (fileId: string, from: 'brand' | 'floor') => void hideFile(fileId, from) } : {}),
    // ---- B-TH-286 / B-TH-287 / B-TH-289
    onPin: (messageId) => void pinOrUnpin(messageId, true),
    onUnpin: (messageId) => void pinOrUnpin(messageId, false),
    onRetryDraft: () => void saveRef.current(true),
    onFollowUp: (on) => patch({ followUp: on }),
    // ---- end B-TH-286 / B-TH-287 / B-TH-289
    onSend: send,
    // ---- owr-s1-5 (5.2, 5.5)
    onVoice: (take, audience) => void sendVoice(take, audience),
    // ---- end owr-s1-5
    // owr-s1-13 (look r8; prototype core.js defaultUI `thread:'customer'`): the column stands in the chat panel — a box nobody has
    // touched yet (Office note, no words, no files, no reply, no About, no amount) starts on the design's "Customer sees it": the portal
    // when it is offered (startDraft). A kept or server draft, Reply and Discuss keep theirs.
    onChatStart: () => {
      inChat.current = true
      if (doorIsOffice.current) return // one came from an office note: the box stands on it
      setWork((now) => (untouchedStart(now) ? { ...now, draft: startDraft(context, { chat: true }) } : now))
      toFloorRef.current()
    },
    onReopen: async () => {
      if (!server.thread) return
      try {
        await setThreadStatus(api, key, 'OPEN', server.thread.version)
        setNotice({ ns: 'record-thread', key: 'notice.reopened', tone: 'success' })
      } catch {
        setNotice({ ns: 'record-thread', key: 'notice.statusConflict', tone: 'warning' })
      } finally {
        void loadThread()
        void loadTimeline()
      }
    },
    onMakeCustomer: host.onMakeCustomer,
    onFiles: addFiles,
    onRemoveFile: (fileKey) => {
      uploads.current.delete(fileKey)
      const gone = workRef.current.files.find((file) => file.key === fileKey)
      dropPreview(gone)
      setWork((now) => ({ ...now, files: now.files.filter((file) => file.key !== fileKey) }))
      // It was put in here and goes nowhere: it does not stay on the record (a photo dropped into the wrong chat).
      if (gone?.fileId && gone.source === 'device') void discardUpload(api, gone.fileId).then(() => loadFiles()).catch(() => undefined)
    },
    onRetryFile: (fileKey) => {
      const file = uploads.current.get(fileKey)
      const row = workRef.current.files.find((item) => item.key === fileKey)
      if (!file || !row) return
      const again = { ...row, phase: 'uploading' as const, problem: undefined, fileId: undefined }
      setWork((now) => ({ ...now, files: now.files.map((item) => (item.key === fileKey ? again : item)) }))
      void upload(again, file)
    },
    onShareFile: async (fileKey) => {
      const row = workRef.current.files.find((item) => item.key === fileKey)
      const file = files.find((item) => item.id === row?.fileId)
      if (!row || !file || !partyId) return
      try {
        await shareWithParty(api, file, partyId)
        setWork((now) => ({ ...now, files: now.files.map((item) => (item.key === fileKey ? { ...item, audience: 'PARTY' } : item)) }))
        setNotice({ ns: 'record-thread-attach', key: 'notice.shared', params: { name: row.name, party: party?.name ?? '' }, tone: 'success' })
        void loadFiles()
      } catch (error) {
        setNotice({ ns: 'record-thread-attach', key: 'notice.shareFailed', params: { name: row.name, reason: '' }, tone: 'danger' })
        void error
      }
    },
    onPicker: setPickerOpen,
    onAddRecordFiles: (ids) => setWork((now) => ({ ...now, files: [...now.files, ...recordFiles.filter((file) => ids.includes(file.id) && !now.files.some((item) => item.fileId === file.id)).map((file) => draftOfRecordFile(file, `record-${file.id}`))] })),
    onLines: (next) => patch({ to: next.to, cc: next.cc, subject: next.subject }),
    onCheckBack: () => setCheck(null),
    onCheckRetry: runCheck,
    onOutside: (ticked) => setCheck((current) => (current ? { ...current, outside: ticked } : current)),
    onConfirm: confirm,
    onStay: leave.stay,
    onDiscard: leave.discard,
    onDismissNotice: () => setNotice(null),
    onOlder: () => void loadOlder(),
    onReload: loadAll,
    onRetry: (messageId) => {
      const again = retries.current.get(messageId)
      if (!again) return
      setWork((now) => ({ ...now, outbox: now.outbox.map((entry) => (entry.key === messageId ? { ...entry, state: 'sending', reason: undefined } : entry)) }))
      void again()
    },
    // ---- tw- W1.4: Reply on every message, Reply privately, and the doors of a quote / "Correction of" / "Corrected" (a pane host has no
    // View: the docked host puts its View back to All first, jumpInView).
    onReply: (messageId) => answer(messageId, false),
    onCameTo: (messageId) => setCameTo(messageId),
    onOk: offline === null && writes.post ? (messageId, word) => void okMessage(messageId, word) : undefined,
    onReplyPrivately: (messageId) => answer(messageId, true),
    onJump: (messageId) => void jumpTo(messageId),
    // ---- B-TH-236 (B-TH-050): Correct — a new message linked to the old one, the way it went (never an edit).
    onCorrect: (messageId) => {
      const card = cards.find((item) => item.id === messageId)
      const message = server.messages.find((item) => item.id === messageId)
      if (!card || !message) return
      const way = correctionWay(card, feed.context)
      if (!way) return
      const switched = switchMode(workRef.current.draft, way, context.people)
      const link: DraftLink = { kind: 'correct', messageId, who: null, at: message.at, way, ...(message.forFloor ? { forFloor: true } : {}) }
      const mail = emails.get(messageId)
      setWork((now) => ({
        ...now,
        draft: { ...switched.draft, ...(message.forFloor ? { forFloor: true } : {}), link },
        notes: switched.notes,
        // A mail's correction goes to whoever got it: To, Cc and the subject of the mail it corrects.
        ...(way === 'reply' && mail
          ? {
              to: mail.to.map((address) => ({ address, name: null, kind: null, organisation: null }) satisfies Recipient),
              cc: (mail.cc ?? []).map((address) => ({ address, name: null, kind: null, organisation: null }) satisfies Recipient),
              subject: mail.subject,
            }
          : {}),
      }))
    },
    // ---- B-TH-236 (B-TH-048): Undo in the mail's 10 seconds — taken back, its text, recipients, files and link come back into the box.
    onUndo: async (messageId) => {
      const waitId = waitingIdOf(messageId)
      if (waitId) return undoWaiting(waitId)
      const emailId = undoable.get(messageId)?.emailId ?? emails.get(messageId)?.id
      if (!emailId) return
      try {
        const taken = await takeBackMail(api, key, emailId)
        const text = taken.text
        const linkedId = text.correctsMessageId ?? text.replyToMessageId ?? null
        const linked = linkedId ? server.messages.find((item) => item.id === linkedId) : undefined
        const link: DraftLink | undefined = linked
          ? text.correctsMessageId
            ? { kind: 'correct', messageId: linked.id, who: null, at: linked.at, way: 'reply' }
            : { kind: 'reply', messageId: linked.id, who: linked.authorHidden ? null : linked.author.name, at: linked.at }
          : undefined
        const asRecipient = (address: string): Recipient => {
          const contact = contacts.find((item) => item.email.toLowerCase() === address.toLowerCase())
          return { address, name: contact?.name ?? null, kind: contact ? 'PARTY' : null, organisation: contact ? (party?.name ?? null) : null }
        }
        const files = text.attachments.flatMap((id) => {
          const known = recordFiles.find((file) => file.id === id)
          return known ? [{ ...draftOfRecordFile(known, `record-${id}`), source: 'device' as const }] : [] // it stood in the box before: the server says whose it is
        })
        setWork((now) => ({ ...now, draft: { mode: 'reply', body: text.body, forFloor: false, ...(link ? { link } : {}) }, notes: [], to: text.to.map(asRecipient), cc: text.cc.map(asRecipient), subject: text.subject, files }))
        setUndoable((known) => {
          const next = new Map(known)
          next.delete(messageId)
          return next
        })
        // B-TH-289: a mail taken back takes its follow-up with it (nothing went to wait for an answer to).
        const followUp = followUps.current.get(messageId)
        if (followUp) {
          followUps.current.delete(messageId)
          void removeReminder(api, followUp).catch(() => undefined)
        }
        setNotice({ ns: 'record-thread-send', key: 'notice.takenBack', tone: 'success' })
      } catch (error) {
        setNotice({ ns: 'record-thread-send', key: undoRefusalKey(error), tone: 'warning' })
      } finally {
        void loadThread()
        void loadEmails()
      }
    },
    // ---- B-TH-283 (B-TH-083): files that go up as measurement sheets.
    onSheets: (dropped) => addFiles(dropped, true),
    // ---- end B-TH-236 / B-TH-283
    // tw- W2.2 (10-design §9): Copy text — the message's own words; said copied (or why not) as Copy link says it.
    onCopyText: (messageId) => {
      const words = copyTextOf(cards.find((card) => card.id === messageId) ?? {})
      if (words === null) return
      navigator.clipboard
        ?.writeText(words)
        .then(() => setNotice({ ns: 'record-thread', key: 'notice.textCopied', tone: 'success' }))
        .catch(() => setNotice({ ns: 'record-thread', key: 'notice.textFailed', tone: 'warning' }))
    },
    // tw- W2.2: Remind me — the record's ONE Remind me dialog about this message (use-thread-reminder answers the window event).
    ...(held.has('home.view') ? { onRemind: (messageId: string) => askRemindMe({ recordType: key.type, recordId: key.id, messageId }) } : {}),
    onCopyLink: (messageId) => {
      const base = host.recordHref ?? `${window.location.pathname}${window.location.search}`
      const address = `${window.location.origin}${messageLink(base, messageId)}`
      navigator.clipboard
        ?.writeText(address)
        .then(() => setNotice({ ns: 'record-thread', key: 'notice.linkCopied', tone: 'success' }))
        .catch(() => setNotice({ ns: 'record-thread', key: 'notice.linkFailed', tone: 'warning' }))
    },
    onOpenFile: async (fileId) => {
      try {
        const { download } = await downloadLink(api, fileId)
        const anchor = document.createElement('a')
        anchor.href = storeUrl(download.url)
        anchor.rel = 'noopener'
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
      } catch {
        setNotice({ ns: 'record-thread', key: 'notice.openFailed', tone: 'danger' })
      }
    },
  }

  discardRef.current = () => {
    setWork((now) => ({ ...EMPTY_WORK(startDraft(context, { chat: inChat.current } /* owr-s1-13 */)), outbox: now.outbox }))
    forgetDraft()
    // B-TH-287: Discard is the person's word: the server's draft goes too.
    if (can.post) void discardServerDraft(api, key).catch(() => undefined)
  }

  // Forgotten on this device and on the server at once: the chat may go off the screen with the same press. What else stands in the box stays.
  const letWordsGo = () => {
    const left = { ...workRef.current, draft: { ...workRef.current.draft, body: '' }, notes: [] }
    workRef.current = left
    setWork((now) => ({ ...now, draft: { ...now.draft, body: '' }, notes: [] }))
    if (partsOf(left) !== null) {
      for (const mode of ['note', 'reply', 'portal'] as const) writeDraft(storage(), draftKey(personId, key, mode), '', Date.now())
      return void saveRef.current(true)
    }
    forgetDraft()
    if (can.post) void discardServerDraft(api, key).catch(() => undefined)
  }

  const base: RecordThreadBase = { key, server, files, filesRead, closed, offline, held, can, partyId, people, loadFiles, loadThread, loadTimeline, notify: setNotice, newCount: server.reading?.newCount ?? 0, peopleState, loadPeople, pins, unpin: (messageId) => pinOrUnpin(messageId, false) /* B-TH-286 */, jumpTo /* B-TH-288 */, prefix /* owr-b-37 */, letWordsGo }
  return { model, actions, kept, guard: { ask: leave.ask }, base }
}

// ---- B-TH-236 (B-TH-050): what a draft's link sends — the message it answers, or the one it corrects (one at most). ----------------
function linksOf(link: DraftLink | undefined): MessageLinks {
  if (!link) return {}
  return link.kind === 'correct' ? { correctsMessageId: link.messageId } : { replyToMessageId: link.messageId }
}

/** owr-s1-c2 (S5's look18 N10): a message of the record's OWN thread (one shown from another thread — a work order's floor note — is not). */
export const ownThreadMessage = (message: { readonly threadId?: string | undefined }, threadId: string | undefined): boolean => message.threadId === undefined || message.threadId === threadId

/** The quote of a waiting answer, from the message it answers (on this page; else none: the message itself will have it). */
function quotedIn(cards: readonly CardMessage[], messageId: string): Pick<CardMessage, 'replyTo'> {
  const card = cards.find((one) => one.id === messageId)
  return card ? { replyTo: { id: card.id, author: card.author, excerpt: excerptOf(card.body), at: card.at, ...(card.senderKey ? { senderKey: card.senderKey } : {}), ...(card.mine ? { mine: true } : {}) } } : {}
}

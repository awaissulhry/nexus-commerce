'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { WithMessages } from '../../../record-panels/i18n'
import type { Locale } from '../../i18n/locales'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { useLocale, useT } from '../../i18n/provider'
import { ChatMentionContext, type ChatMentions } from '../../record-thread/helpers/view/MentionInput'
import { dayOf } from '../../record-thread/parts/time'
import { CHAT_PANEL_NS, formOf, type ChatDoor } from '../door'
import type { ChatPanelApi, ChatPeople, ChatSlotProps } from '../index'
import { titleOf, type ChatKey, type ConversationRow } from '../model'
import { useChatNav } from '../nav'
import { askChatInfo, onPeopleChanged } from '../profile/bus'
import { CHAT_PROFILE_NS, chatKeyText, sameChat } from '../profile/model'
import { askJump } from './jump-ask'
import { mentionChipsOf, mentionFacesOf, mentionPeopleOf } from './mentions'
import { CHAT_SEARCH_NS, fromOptions, NO_SEARCH, SEARCH_NAMESPACES, type SearchCriteria, type SearchHit, type SearchKind } from './model'
import { useListSearch, useSearchRun, type SearchRun } from './use-chat-search'
import { ChatSearchView } from './view/ChatSearch'
import { hitTitle } from './view/HitRow'
import { MentionBadgeView } from './view/MentionBadge'
import { MentionAtButton, MentionChips, MentionEmpty, MentionNote, MentionOption } from './view/MentionPicker'
import { readsLists } from '../../i18n/program-lists'

readsLists(CHAT_SEARCH_NS)

/**
 * owr-s1-7 — the CONTAINERS of web A's search slots (cp/slots.ts → ./index.ts; props `ChatSlotProps = { door, chat?, api }`):
 * `ChatSearch` (the list's, under its head — its words live in the tab's list store, so web A's ChatList knows when its results replace
 * the Show tabs and rows; one chat's, in the `find` view — its own words, empty each time) and `MentionBadge` (a row's "@"). They read
 * through the door's port (`api.search`, `api.thumbnails`), move with the panel's nav (`openChat`, `back`), and leave the jump to the
 * message for the chat's thread (./jump-ask.ts).
 */

/** The small previews of the photo hits (a locked one never asked). */
function useHitThumbs(api: ChatPanelApi, hits: readonly SearchHit[]): Readonly<Record<string, string | null>> {
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({})
  const apiRef = useRef(api)
  apiRef.current = api
  const askedRef = useRef(new Set<string>())
  const wanted = hits
    .filter((hit) => hit.message.kind === 'PHOTO' && hit.message.file && hit.message.file.locked === undefined)
    .map((hit) => hit.message.file?.id ?? '')
    .filter((id) => id !== '' && !askedRef.current.has(id))
  const wantedKey = wanted.join(',')
  useEffect(() => {
    if (wantedKey === '') return
    const ids = wantedKey.split(',').slice(0, 60)
    for (const id of ids) askedRef.current.add(id)
    const control = new AbortController()
    apiRef.current
      .thumbnails(ids, control.signal)
      .then((answer) => setThumbs((was) => ({ ...was, ...Object.fromEntries(answer.items.map((item) => [item.fileId, item.url])) })))
      .catch(() => {
        for (const id of ids) askedRef.current.delete(id)
      })
    return () => control.abort()
  }, [wantedKey])
  return thumbs
}

export interface ChatSearchProps extends ChatSlotProps {
  readonly inChat: boolean
}

export function ChatSearch(props: ChatSearchProps) {
  return <WithMessages namespaces={SEARCH_NAMESPACES}>{props.inChat ? props.chat ? <ChatScope {...props} chat={props.chat} /> : null : <ListScope {...props} />}</WithMessages>
}

function useFactoryWord(): string {
  return useT(CHAT_SEARCH_NS)('search.factory')
}

/** The list's search: its words in the tab's store (web A's ChatList reads `useChatSearchOpen`). */
function ListScope({ door, api }: ChatSearchProps) {
  const [criteria, setCriteria] = useListSearch()
  const { run, more, retry } = useSearchRun(api, criteria, null)
  return <SearchBody door={door} api={api} inChat={false} chat={null} criteria={criteria} setCriteria={setCriteria} run={run} more={more} retry={retry} />
}

/** One chat's search (the `find` view): its own words, empty each time it opens; Back leaves it. */
function ChatScope({ door, api, chat }: ChatSearchProps & { readonly chat: ChatKey }) {
  const [criteria, setCriteria] = useState<SearchCriteria>(NO_SEARCH)
  const { run, more, retry } = useSearchRun(api, criteria, chat)
  return <SearchBody door={door} api={api} inChat chat={chat} criteria={criteria} setCriteria={setCriteria} run={run} more={more} retry={retry} />
}

function SearchBody({
  door,
  api,
  inChat,
  chat,
  criteria,
  setCriteria,
  run,
  more,
  retry,
}: {
  readonly door: ChatSlotProps['door']
  readonly api: ChatPanelApi
  readonly inChat: boolean
  readonly chat: ChatKey | null
  readonly criteria: SearchCriteria
  readonly setCriteria: (next: SearchCriteria) => void
  readonly run: SearchRun
  readonly more: () => void
  readonly retry: () => void
}) {
  const nav = useChatNav()
  const panelT = useT(CHAT_PANEL_NS)
  const factory = useFactoryWord()
  const thumbs = useHitThumbs(api, run.hits)
  const options = useMemo(() => fromOptions(run.from, criteria.from, factory), [run.from, criteria.from, factory])

  const openHit = (hit: SearchHit) => {
    const same = chat !== null && chat.recordType === hit.key.recordType && chat.recordId === hit.key.recordId
    if (inChat && same) nav?.back()
    else nav?.openChat({ type: hit.key.recordType, id: hit.key.recordId, label: hitTitle(hit, door, panelT) })
    // The jump to the message is the chat's thread's (./jump-ask.ts). Asked after the chat is on screen (two frames: the office frame
    // portals its record's thread into the panel in the render after the view changes); a thread that mounts later takes it on mount.
    const ask = { type: hit.key.recordType, id: hit.key.recordId, messageId: hit.message.id }
    requestAnimationFrame(() => requestAnimationFrame(() => askJump(ask)))
  }
  const openChat = (row: ConversationRow) => nav?.openChat({ type: row.key.recordType, id: row.key.recordId, label: titleOf(row, door, panelT) })

  return (
    <ChatSearchView
      model={{ door, inChat, criteria, fromOptions: options, run, thumbs, today: dayOf(new Date()), focus: inChat }}
      actions={{
        onWords: (q) => setCriteria({ ...criteria, q }),
        onClear: () => setCriteria(NO_SEARCH),
        onKind: (kind: SearchKind) => setCriteria({ ...criteria, kind }),
        onFrom: (key) => setCriteria({ ...criteria, from: key ? (options.find((option) => option.key === key) ?? { key, name: factory }) : null }),
        onPerson: (key) => setCriteria({ ...NO_SEARCH, from: options.find((option) => option.key === key) ?? null }),
        onOpenChat: openChat,
        onOpenHit: openHit,
        onMore: more,
        onRetry: retry,
      }}
    />
  )
}

export interface MentionBadgeProps extends ChatSlotProps {
  readonly row: ConversationRow
}

/** A list row's "@" (the row is mentioned). */
export function MentionBadge({ row, door }: MentionBadgeProps) {
  if (row.mentioned !== true) return null
  return (
    <WithMessages namespaces={[CHAT_SEARCH_NS]}>
      <MentionBadgeView mentioned door={door} />
    </WithMessages>
  )
}

// ── the chat's @ (step 7.2) ─────────────────────────────────────────────────────────────────────────────────────────────

/** The catalogues the @'s parts read (each part brings them: the host's own catalogues may not hold them). */
const MENTION_NAMESPACES: readonly string[] = [CHAT_SEARCH_NS, CHAT_PROFILE_NS]

export interface MentionPickerProps extends ChatSlotProps {
  /** Bump to read the chat's people again (the panel's re-read: a live thread change, a reconnect). */
  readonly refresh?: number
  readonly children?: ReactNode
}

/**
 * owr-s1-7b step 7.2 — web A's slot `MentionPicker` (cp/slots.ts): around the chat panel, it reads the people of the chat the panel shows
 * (THE people read, `api.people`; again on `peopleChanged` and the panel's re-read) and hands the panel's threads their ChatMentions
 * (rt/helpers/view/MentionInput): the people a message the customer reads may name — `mentionable` only, never the writer, never a
 * hidden face — and the parts that draw them: the round @, a person's row, "Nobody else is in this chat yet.", the lock note (its "Add
 * the person first." opens the chat's info with Add people, only when the read's `may.addPeople`), the "You mention:" chips. No chat
 * (the list, a closed panel, the floor) or a failed read: nothing — the box keeps today's mentions (office notes only).
 */
export function MentionPicker({ door, chat, api, refresh = 0, children }: MentionPickerProps) {
  const locale = useLocale()
  const key = chat ? chatKeyText(chat) : null
  const [read, setRead] = useState<{ readonly key: string; readonly answer: ChatPeople } | null>(null)
  const [tick, setTick] = useState(0)
  const apiRef = useRef(api)
  apiRef.current = api
  const chatRef = useRef(chat)
  chatRef.current = chat

  // Add / Take out in the chat info: the people read again.
  useEffect(() => onPeopleChanged((changed) => (sameChat(changed, chatRef.current) ? setTick((n) => n + 1) : undefined)), [])
  useEffect(() => {
    const now = chatRef.current
    if (!key || !now) return
    const control = new AbortController()
    apiRef.current
      .people(now, control.signal)
      .then((answer) => setRead({ key, answer }))
      .catch(() => undefined)
    return () => control.abort()
  }, [key, refresh, tick])

  const value = useMemo<ChatMentions | null>(() => {
    const now = chatRef.current
    if (!key || !now || !read || read.key !== key) return null
    return chatMentionsOf({ door, chat: now, answer: read.answer, locale })
  }, [key, read, door, locale])

  return <ChatMentionContext.Provider value={value}>{children}</ChatMentionContext.Provider>
}

/**
 * The ChatMentions of one chat's people read: its `mentionable` people (mentions.ts) and the parts that draw them, each part with its own
 * catalogues; "Add the person first." only with the read's `may.addPeople` (it asks the panel for the chat's info with Add people open).
 */
export function chatMentionsOf({ door, chat, answer, locale }: { readonly door: ChatDoor; readonly chat: ChatKey; readonly answer: ChatPeople; readonly locale: Locale }): ChatMentions {
  const faces = mentionFacesOf(answer.people)
  const words = createTranslator(locale, messagesFor(locale, [CHAT_SEARCH_NS])[CHAT_SEARCH_NS] ?? {})
  const wrap = (node: ReactNode) => <WithMessages namespaces={MENTION_NAMESPACES}>{node}</WithMessages>
  const addFirst = answer.may.addPeople ? () => askChatInfo(chat, { add: true, opened: true }) : null
  return {
    chat: { recordType: chat.recordType, recordId: chat.recordId },
    people: mentionPeopleOf(faces),
    button: ({ pressed, onPress }) => wrap(<MentionAtButton door={door} pressed={pressed} onPress={onPress} />),
    option: (person) => {
      const face = faces.find((one) => one.userId === person.id)
      return face ? wrap(<MentionOption face={face} door={door} />) : person.name
    },
    listLabel: words(`at.${formOf(door)}.button`),
    empty: wrap(<MentionEmpty />),
    foot: wrap(<MentionNote door={door} onAddFirst={addFirst} />),
    chips: ({ people: named, onDrop }) => wrap(<MentionChips door={door} people={mentionChipsOf(named, faces)} onDrop={onDrop} />),
  }
}

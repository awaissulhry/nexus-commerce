'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { WithMessages } from '../../../record-panels/i18n'
import { useT } from '../../i18n/provider'
import { dayOf } from '../../record-thread/parts/time'
import { CHAT_PANEL_NS } from '../door'
import type { ChatPanelApi, ChatSlotProps } from '../index'
import { titleOf, type ChatKey, type ConversationRow } from '../model'
import { useChatNav } from '../nav'
import { askJump } from './jump-ask'
import { CHAT_SEARCH_NS, fromOptions, NO_SEARCH, SEARCH_NAMESPACES, type SearchCriteria, type SearchHit, type SearchKind } from './model'
import { useListSearch, useSearchRun, type SearchRun } from './use-chat-search'
import { ChatSearchView } from './view/ChatSearch'
import { hitTitle } from './view/HitRow'
import { MentionBadgeView } from './view/MentionBadge'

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

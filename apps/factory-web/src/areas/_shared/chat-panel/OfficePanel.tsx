'use client'

import { useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import type { ChatTarget } from '../../../lib/chat-panel'
import { keyOf, sameTarget, titleOf } from '../../../lib/chat-panel/model'
import { ChatPanel } from '../../../lib/chat-panel/view/ChatPanel'
import { useT } from '../../../lib/i18n/provider'
import { OfficeRecordThread } from '../record-thread/OfficeThread'
import { chatPrefixOf, hostOf, openHrefOf, rowOf } from './host'
import type { OfficeChatState } from './state'
import { useUnlisted } from './unlisted'

/** The open panel of the office (OfficeChatPanel.tsx): the list of chats, and the chat that is shown. Its program is large; it comes when the page stands. */
export function OfficePanel({ state }: { readonly state: OfficeChatState }) {
  const { core, api, prefix, panelId, offered, setHost, setPlace, pictures, companies } = state
  const router = useRouter()
  const t = useT('chat-panel')
  const target = core.shown
  const pageRecord = target && offered && sameTarget(target, offered)
  const rows = core.list.state === 'ready' ? core.list.rows : null
  const row = target ? rowOf(rows, target) : null
  const title = row ? titleOf(row, 'office', t) : (target?.label ?? '')
  // Not in the list (an older chat, opened from Today or a notice): the server says whose it is; both heads take its name from the target.
  const found = useUnlisted(api, target, !pageRecord && rows !== null && row === null)
  const { relabel } = core
  const foundTitle = found ? titleOf({ ...found, party: found.party ?? null }, 'office', t) : null
  useEffect(() => {
    if (foundTitle && target && target.label !== foundTitle) relabel({ ...target, label: foundTitle })
  }, [foundTitle, target, relabel])
  const conversation = !target ? null : pageRecord ? (
    // The page's own record: the frame portals its thread here (RecordFrame, owr-b-3 item 4) — never a second thread.
    <div ref={setHost} className="fw-cp-record" data-record={keyOf(target)} />
  ) : (
    <OfficeRecordThread key={keyOf(target)} docked {...hostOf(row, target, title, prefix, companies, found?.party ?? null)} />
  )
  // owr-b-33: "Open the order" of a row of ANOTHER company opens in THAT company (`row.companyId` → its /w/<code>), never the address's.
  const openHref = useCallback((chat: ChatTarget) => openHrefOf(chat, chatPrefixOf(rowOf(rows, chat), companies, prefix)), [rows, companies, prefix])
  // Big, "Open the order" shows the order also when its page is the one under the chat already.
  const { makeRoom } = core
  const navigate = useCallback(
    (href: string) => {
      makeRoom()
      router.push(href)
    },
    [router, makeRoom],
  )
  return (
    <ChatPanel
      door="office"
      id={panelId}
      view={core.view}
      nav={core.nav}
      width={core.width}
      layout={core.layout}
      list={core.list}
      tab={core.tab}
      unreadMessages={core.unreadMessages}
      api={api}
      read={pictures}
      conversation={conversation}
      narrow={core.narrow}
      openHrefOf={openHref}
      onNavigate={navigate}
      onPlace={setPlace}
      focusSeq={core.focusSeq}
      onTab={core.setTab}
      onPick={(picked) => core.openAt(picked.target)}
      onRetry={core.refresh}
      onMore={core.readMore}
      onWidth={core.onWidth}
      refreshSeq={core.refreshSeq}
      big={core.big}
    />
  )
}

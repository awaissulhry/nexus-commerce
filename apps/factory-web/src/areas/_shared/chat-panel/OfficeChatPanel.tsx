'use client'

import { CHAT_PARAM, chatInAddress } from '../../../lib/chat-panel/address'
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { browserApi } from '../../../lib/api/browser'
import type { ChatTarget } from '../../../lib/chat-panel'
import { ChatPeopleHostProvider, chatPeopleHostOf, NO_PEOPLE_HOST } from '../../../lib/chat-panel/profile'
import { chatKeyOf, keyOf, sameTarget, titleOf } from '../../../lib/chat-panel/model'
import { MentionPicker } from '../../../lib/chat-panel/search'
import { useChatPanelCore } from '../../../lib/chat-panel/use-chat-panel'
import { ChatPanel } from '../../../lib/chat-panel/view/ChatPanel'
import { useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { ChatPanelContext, type ChatPanel as FramePanel, type ChatPanelRecord } from '../../../lib/record-frame/chat-panel'
import { PanelHostContext, type PanelPlace } from '../../../lib/record-thread/head/panel-place'
import { forgetInAddress } from '../../../lib/links/forget-in-address'
import { useOfficeSession } from '../../../lib/session/context'
import { splitOfficePath, type OfficeSession } from '../../../lib/session/session'
import { useLiveChanges } from '../../../record-panels/live'
import { WithMessages } from '../../../record-panels/i18n'
import { OfficeRecordThread } from '../record-thread/OfficeRecordThread'
import { useUnlisted } from './unlisted'
import { officeChatApi } from './api'
import { chatPrefixOf, hostOf, openHrefOf, rowOf } from './host'
import { chatReadsOf, OfficeChatStateContext, type OfficeChatState } from './state'

export { useOfficeChatApi, useOfficeChatCount } from './state'

/**
 * owr-s1-4 step 4.3 (plan § 1 group 2 "ONE chat panel beside every page"; prototype app.js :100 the top bar opens at the page's record,
 * :131 the open panel follows the page; brief C2) — the OFFICE's chat panel, mounted in BASE's slot (shell/office/chat/OfficeChatPanel.tsx):
 *   - `OfficeChatPanelHost` (around the whole office) provides the record frame's chat-panel context (lib/record-frame/chat-panel.ts:
 *     open · offer · release · toggle · showing · recordHost · isOpen · panelId), the top bar's count (`useOfficeChatCount`), and the place
 *     of the shown chat for the thread the frame portals into the panel (rt/head/panel-place PanelHostContext);
 *   - `OfficeChatPanel` (after the page) draws the panel: `GET /chat/conversations?tab=` (paged), `GET /chat/count`, re-read on the live
 *     thread changes (debounced 1 s) and on reconnect — gh-b-17: while the panel is closed only the count (state.ts `chatReadsOf`); the
 *     conversations when it opens and on the changes while open. The page's own record goes to the record host (the frame portals its thread
 *     there: every dock door rides along); any other chat is `<OfficeRecordThread docked …hostOf(row)>`.
 * No session (a design case, a unit render of the shell): no context at all — every record frame keeps today's dock.
 */

/** The signed-in person, or null outside the office layout (the shell's design cases and unit renders have no session). */
function useSessionOrNull(): OfficeSession | null {
  try {
    return useOfficeSession()
  } catch {
    return null
  }
}

const targetOf = (record: ChatPanelRecord): ChatTarget => ({ type: record.type, id: record.id, label: record.label })
const THREAD_CHANGE = /^(thread|message|chat)/

export function OfficeChatPanelHost({ prefix, children }: { readonly prefix: string; readonly children: ReactNode }): ReactElement {
  const session = useSessionOrNull()
  if (!session) return <>{children}</>
  // A person who may read no thread gets no panel and no top-bar Chat (a door to nothing); every frame keeps today's dock.
  // PR-23: still the SAME host around the page (it then gives no context and reads nothing): threads.read comes or goes with a refresh
  // (the roles wait for two-factor until its code is proved), and another wrapper around the page would mount the page afresh — its
  // state lost (the first recovery codes on My profile vanished before the person could save them).
  return (
    <Host session={session} prefix={prefix} reads={session.permissions.includes('threads.read')}>
      {children}
    </Host>
  )
}

function Host({ session, prefix, reads, children }: { readonly session: OfficeSession; readonly prefix: string; readonly reads: boolean; readonly children: ReactNode }) {
  const company = session.company?.code ?? null
  const client = useMemo(() => browserApi({ company }), [company])
  const api = useMemo(() => officeChatApi(client), [client])
  const pictures = useMemo(() => pictureReader(client), [client])
  // owr-s1-6: the people's host extras of the office (New group: threads.groups.manageOwn / .manage; People by customer for roles.assign;
  // the group photo upload), around the whole office: the panel's New group and chat info, and the band's People faces.
  // owr-s1-19 (F42, look r23): People by customer is the ADDRESS's company (`prefix`, `/w/<code>`). owr-b-33: the company session now
  // sits around the whole shell (OfficeShell.tsx), so `company` above is the address's too (and the client sends its x-factory-company);
  // before, this host read the office layout's session, whose company is null in a tenant of several — the owner's link was never drawn.
  const pageCompany = splitOfficePath(prefix).company ?? company
  const peopleHost = useMemo(() => chatPeopleHostOf({ door: 'office', permissions: session.permissions, companyCode: pageCompany, client }), [session.permissions, pageCompany, client])
  const enabled = reads // without threads.read: no read, no live, no context (OfficeChatPanelHost)
  const panelId = `fw-chat-panel-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const core = useChatPanelCore({ api, door: 'office', personId: session.user.id, panelId, enabled, offersBig: true })
  const coreRef = useRef(core)
  coreRef.current = core

  // ── the record page on screen (the frame offers it; C2: an open panel follows it) ──
  const [offered, setOffered] = useState<ChatPanelRecord | null>(null)
  const offeredRef = useRef(offered)
  offeredRef.current = offered
  const lastOffered = useRef<string | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [place, setPlace] = useState<PanelPlace | null>(null)
  const showing = core.shown && offered && sameTarget(core.shown, offered) ? offered : null

  // Another page while the chat is big: it stands beside that page (the person sees where they went).
  const path = usePathname()
  const lastPath = useRef(path)
  useEffect(() => {
    if (lastPath.current === path) return
    lastPath.current = path
    coreRef.current.makeRoom()
  }, [path])

  // A notice or a row of Today names a chat in the address: the panel opens at it once, and the address is clean again (Back does not open it anew).
  const search = useSearchParams()
  const asked = search?.get(CHAT_PARAM) ?? null
  useEffect(() => {
    const target = reads ? chatInAddress(asked) : null
    if (!target) return
    coreRef.current.openAt(target)
    forgetInAddress([CHAT_PARAM])
  }, [asked, reads])

  // ── live: the count follows the thread changes (debounced 1 s) and comes back after a reconnect (and on the tab's fallback poll); the
  // list too, only while the panel is open (gh-b-17, chatReadsOf: asked when the read starts; opening the panel reads the list) ──
  const readAgain = useCallback(() => {
    const now = coreRef.current
    if (chatReadsOf(now.isOpen).conversations) now.refresh()
    else now.refreshCount()
  }, [])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(readAgain, 1000)
  }, [readAgain])
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), [])
  useLiveChanges({ onChange: (change) => (THREAD_CHANGE.test(change.type) ? soon() : undefined), onReconnect: readAgain }, enabled)

  const value = useMemo<FramePanel>(
    () => ({
      open: (record) => coreRef.current.openAt(targetOf(record)),
      offer: (record) => {
        const key = keyOf(record)
        setOffered(record)
        const now = coreRef.current
        // C2 (prototype app.js :131): an open panel shows the page's record at once; the same record offered again (its words changed) only relabels.
        if (now.isOpen && lastOffered.current !== key) now.openAt(targetOf(record))
        else if (now.shown && sameTarget(now.shown, record)) now.relabel(targetOf(record))
        lastOffered.current = key
      },
      release: (record) => {
        setOffered((now) => (now && sameTarget(now, record) ? null : now))
        // The page left: its record may be offered again by the next page (then the panel follows it).
        queueMicrotask(() => {
          if (!offeredRef.current) lastOffered.current = null
        })
      },
      toggle: (record) => {
        const now = coreRef.current
        if (record) {
          if (now.isOpen && now.shown && sameTarget(now.shown, record)) now.close()
          else now.openAt(targetOf(record))
          return
        }
        // The top bar's Chat: at the page's record (prototype app.js :100), else the list.
        if (now.isOpen) now.close()
        else if (offeredRef.current) now.openAt(targetOf(offeredRef.current))
        else now.openList()
      },
      showing,
      recordHost: showing ? host : null,
      isOpen: core.isOpen,
      panelId,
    }),
    [showing, host, core.isOpen, panelId],
  )
  const hosted = useMemo(() => ({ host: showing ? host : null, place }), [showing, host, place])
  // owr-s1-7b (7.2): the @ of the chat the open panel shows, around the whole office (the frame portals the page's own thread into the panel).
  const mentionChat = reads && core.isOpen && core.shown ? chatKeyOf(core.shown) : null
  // owr-b-33: the person's companies ride along — "Open the order" of another company's row opens in ITS company (host.ts chatPrefixOf).
  const companies = session.companies
  const state = useMemo<OfficeChatState>(() => ({ core, api, prefix, panelId, offered, setHost, setPlace, pictures, companies }), [core, api, prefix, panelId, offered, pictures, companies])
  // PR-23: without threads.read every context below is the one of no host (each context's default): no panel, no Chat, today's dock.
  return (
    <OfficeChatStateContext.Provider value={reads ? state : null}>
      <ChatPanelContext.Provider value={reads ? value : null}>
        <PanelHostContext.Provider value={reads ? hosted : null}>
          <ChatPeopleHostProvider value={reads ? peopleHost : NO_PEOPLE_HOST}>
            <MentionPicker door="office" api={api} {...(mentionChat ? { chat: mentionChat } : {})} refresh={core.refreshSeq}>
              {children}
            </MentionPicker>
          </ChatPeopleHostProvider>
        </PanelHostContext.Provider>
      </ChatPanelContext.Provider>
    </OfficeChatStateContext.Provider>
  )
}

/** The panel itself, after the page (nothing while closed, or without the host's state). */
export function OfficeChatPanel(): ReactElement | null {
  const state = useContext(OfficeChatStateContext)
  if (!state || !state.core.isOpen) return null
  return (
    <WithMessages namespaces={['chat-panel']}>
      <Panel state={state} />
    </WithMessages>
  )
}

function Panel({ state }: { state: OfficeChatState }) {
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

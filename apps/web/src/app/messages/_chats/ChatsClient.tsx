'use client'

/**
 * Messages › Chats — "Who waits for me? Answer." Three columns, full height: the list, the open chat, the order. The page
 * opens on the most urgent chat. What a person picked stands in the address (view, search, channel, chat), so Back, a new
 * tab and a copied address work. Everything is live: a hint from the server reads the list and the open chat again.
 */
import { PageMark } from '@/app/_shared/PageMark'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import type { MessageSettingsView, PersonView, TemplateView, ThreadChange, ThreadRow } from '@nexus/shared/messages'
import { Modal, useNarrow, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useSearchParams } from '@/lib/workspaces/navigation'
import { get, messagesPath, paths, send } from '../_lib/api'
import { keyAction } from '../_lib/keys'
import { chatAfter, closeQuestion, howMany, nextChat, tick, worstChannel } from '../_lib/listModel'
import { messagesHref } from '../_lib/messagesRoutes'
import { readAddress, takeStart, writeAddress, type ChatsAddress } from '../_lib/params'
import { momentWords } from '../_lib/timeWords'
import { useChanges } from '../_lib/useChanges'
import { useChatBox } from '../_lib/useChatBox'
import { useNow } from '../_lib/useNow'
import { useThread } from '../_lib/useThread'
import { useThreads } from '../_lib/useThreads'
import { WaitWindow } from '../../orders/_parts/WaitWindow'
import { ColumnsFrame } from '../_parts/ColumnsFrame'
import { HealthLine } from '../_parts/HealthLine'
import { MessagesPage, useMessagesArea } from '../_shell/MessagesShell'
import { Conversation, type ConversationHandle } from './Conversation'
import { ListPane, type BulkAct } from './ListPane'
import { OrderColumn } from './OrderColumn'
import s from './chats.module.css'

const ORDER_OPEN = 'nexus:messages:order'
const READ_AFTER = 1_200
const POLL = 30_000
const WRITING_EVERY = 4_000
const WRITING_FOR = 7_000

export function ChatsClient() {
  const pathname = usePathname()
  const search = useSearchParams()
  const { status, user, has } = useAuth()
  const authed = status === 'authed'
  const area = useMessagesArea()
  const { toast } = useToast()
  const narrow = useNarrow()
  const now = useNow(30_000)
  const at = useMemo(() => readAddress(search ?? new URLSearchParams()), [search])
  const me = useMemo(() => (user ? { id: user.id, name: user.displayName } : null), [user])
  const canSend = authed && has('messages.send')
  const canManage = authed && has('messages.manage')

  // ── The address ──
  const here = useRef(at)
  const pushed = useRef(0)
  useEffect(() => { here.current = at }, [at])
  const go = useCallback((change: Partial<ChatsAddress>, how: 'push' | 'replace' = 'push') => {
    const next = { ...here.current, ...change }
    here.current = next
    const query = writeAddress(next)
    const url = `${window.location.pathname}${query ? `?${query}` : ''}`
    if (url === `${window.location.pathname}${window.location.search}`) return
    if (how === 'push') { pushed.current += 1; window.history.pushState(null, '', url) } else window.history.replaceState(null, '', url)
  }, [])
  const hrefOf = useCallback((id: string) => { const query = writeAddress({ ...at, chat: id, step: 'chat' }); return `${pathname}?${query}` }, [at, pathname])

  // ── What is read ──
  const threads = useThreads(at, authed)
  const { rows } = threads
  const open = useThread(authed ? at.chat : null)
  const { detail } = open
  const [templates, setTemplates] = useState<TemplateView[]>([])
  const [settings, setSettings] = useState<MessageSettingsView | null>(null)
  const [team, setTeam] = useState<PersonView[]>([])
  useEffect(() => {
    if (!authed) return
    void get<{ templates: TemplateView[] }>(messagesPath('/templates')).then((answer) => { if (answer.data) setTemplates(answer.data.templates) })
    void get<{ settings: MessageSettingsView }>(messagesPath('/settings')).then((answer) => { if (answer.data) setSettings(answer.data.settings) })
    void get<{ people: PersonView[] }>(messagesPath('/people')).then((answer) => { if (answer.data) setTeam(answer.data.people) })
  }, [authed])
  const redBeforeHours = settings?.redBeforeHours ?? null
  const { setCounts } = area
  useEffect(() => { if (threads.counts && !at.place) setCounts(threads.counts) }, [threads.counts, at.place, setCounts])

  const { refresh: refreshList } = threads
  const { refresh: refreshChat, prefetch } = open
  const readAll = useCallback(() => { void refreshList(); void refreshChat() }, [refreshList, refreshChat])

  // ── Live ──
  const [writing, setWriting] = useState<{ chat: string; until: number } | null>(null)
  const myId = me?.id ?? null
  useEffect(() => {
    let timer: number | null = null
    const stop = area.onLive((event) => {
      if (event.type === 'message.writing') { if (event.userId !== myId) setWriting({ chat: event.threadId, until: Date.now() + WRITING_FOR }); return }
      if (timer !== null) return
      timer = window.setTimeout(() => { timer = null; readAll() }, 300)
    })
    return () => { stop(); if (timer !== null) window.clearTimeout(timer) }
  }, [area.onLive, myId, readAll]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!writing) return
    const timer = window.setTimeout(() => setWriting(null), Math.max(0, writing.until - Date.now()))
    return () => window.clearTimeout(timer)
  }, [writing])
  // Without the stream the page reads by itself; and always when a person comes back to the tab.
  useEffect(() => {
    if (!authed) return
    const timer = area.live ? null : window.setInterval(() => { if (!document.hidden) readAll() }, POLL)
    const onShow = () => { if (!document.hidden) readAll() }
    document.addEventListener('visibilitychange', onShow)
    return () => { if (timer !== null) window.clearInterval(timer); document.removeEventListener('visibilitychange', onShow) }
  }, [authed, area.live, readAll])

  // ── Which chat ──
  const openChat = useCallback((id: string, how: 'push' | 'replace' = 'push') => go({ chat: id, step: 'chat', order: null }, how), [go])
  useEffect(() => {
    // The page opens on the most urgent chat; a phone starts with the list.
    if (narrow || at.chat || at.order || rows.length === 0) return
    openChat(rows[0].id, 'replace')
  }, [narrow, at.chat, at.order, rows, openChat])
  const known = rows.find((row) => row.id === at.chat) ?? detail?.thread ?? null
  const index = rows.findIndex((row) => row.id === at.chat)
  useEffect(() => {
    // J and K are instant: the neighbours are read before the press.
    if (!detail) return
    prefetch(rows[index + 1]?.id)
    if (index > 0) prefetch(rows[index - 1]?.id)
  }, [detail, index, rows, prefetch])

  // From an order ("Contact buyer"): find or make its chat, and put the words that came along into the box.
  const [start, setStart] = useState<{ chat: string; text: string } | null>(null)
  const orderAsked = useRef<string | null>(null)
  useEffect(() => {
    const orderId = at.order
    if (!authed || !orderId || orderAsked.current === orderId) return
    orderAsked.current = orderId
    void send<{ threadId: string }>('POST', paths.forOrder(orderId)).then((answer) => {
      orderAsked.current = null
      if (!answer.data) { toast(`The chat of this order could not be opened. ${answer.error}`, 'danger', { duration: 7_000 }); go({ order: null }, 'replace'); return }
      const text = takeStart(orderId)
      if (text) setStart({ chat: answer.data.threadId, text })
      go({ view: 'all', sort: null, q: '', place: null, chat: answer.data.threadId, step: 'chat', order: null }, 'replace')
    })
  }, [authed, at.order, go, toast])

  // ── The box ──
  const box = useChatBox(authed ? at.chat : null, detail, canSend, refreshChat)
  const { state: boxState, set: setBox } = box
  useEffect(() => {
    if (!start || start.chat !== at.chat || !boxState || !detail || detail.thread.id !== start.chat) return
    setStart(null)
    if (boxState.box.text.trim() || boxState.box.textEn.trim()) return
    setBox(detail.composer.english ? { text: start.text, textEn: '' } : { text: '', textEn: start.text }, { prepared: 'Words from the order page' })
  }, [start, at.chat, boxState, detail, setBox])
  const lastWriting = useRef(0)
  const typing = useCallback(() => {
    const chat = here.current.chat
    if (!chat || !canSend || Date.now() - lastWriting.current < WRITING_EVERY) return
    lastWriting.current = Date.now()
    void send('POST', paths.writing(chat))
  }, [canSend])

  // ── Changes ──
  const [ticked, setTicked] = useState<string[]>([])
  const lastTick = useRef<string | null>(null)
  const nameOf = useCallback((id: string) => (id === me?.id ? me.name : team.find((person) => person.id === id)?.name ?? 'Somebody'), [me, team])
  const changed = useCallback((ids: readonly string[]) => { if (here.current.chat && ids.includes(here.current.chat)) void refreshChat() }, [refreshChat])
  const changes = useChanges({ threads, view: at.view, people: nameOf, onChanged: changed })
  const moveOn = useCallback((leaving: readonly string[]) => {
    const current = here.current.chat
    if (!current || !leaving.includes(current) || here.current.view === 'all') return
    if (narrow) { go({ chat: null, step: 'list' }, 'replace'); return }
    const next = chatAfter(rows, leaving, current)
    if (next) openChat(next, 'replace')
  }, [rows, narrow, go, openChat])
  const words = (act: ThreadChange, chats: string): string => {
    const whom = chats.replace(/\.$/, '')
    switch (act.change) {
      case 'done': return `Done: ${whom}.`
      case 'nothing': return `Nothing to do: ${whom}.`
      case 'open': return `Open again: ${whom}.`
      case 'snooze': return act.until ? `Snoozed: ${whom}. Back ${momentWords(act.until, new Date())}.` : `Back in the list: ${whom}.`
      case 'assign': return act.userId ? `For ${act.userId === me?.id ? 'you' : nameOf(act.userId)}: ${whom}.` : `For nobody: ${whom}.`
      case 'read': return `Read: ${whom}.`
      case 'unread': return `New again: ${whom}.`
      default: return `Changed: ${whom}.`
    }
  }
  /** "Done" for chats that still wait for something: asked first, for one chat and for many. */
  const [closing, setClosing] = useState<{ rows: ThreadRow[]; act: ThreadChange; one: boolean } | null>(null)
  const changeOpen = (act: ThreadChange, sure?: ThreadRow) => {
    const row = sure ?? known
    if (!row) return
    if (!canSend) { toast('You can read. Ask an owner for the right to change chats.', 'info'); return }
    if (!sure && closeQuestion([row as ThreadRow], act.change)) { setClosing({ rows: [row as ThreadRow], act, one: true }); return }
    open.patch(row.id, (chat) => ({ ...chat, thread: { ...chat.thread, ...(act.change === 'assign' ? { assignedTo: act.userId ? { id: act.userId, name: nameOf(act.userId) } : null } : act.change === 'snooze' ? { snoozedUntil: act.until } : {}) } }))
    const leaves = act.change === 'done' || act.change === 'nothing' ? at.view !== 'done' : act.change === 'snooze' ? !!act.until && at.view === 'answer' : act.change === 'open' ? at.view === 'done' : false
    void changes.change([row], act, words(act, row.buyer), () => { if (leaves) openChat(row.id, 'replace') })
    if (leaves) moveOn([row.id])
  }
  const [erase, setErase] = useState<ThreadRow[] | null>(null)
  const bulk = (act: BulkAct) => {
    const chosen = rows.filter((row) => ticked.includes(row.id))
    if (chosen.length === 0) return
    if (act.change === 'erase') { setErase(chosen); return }
    if (act.change === 'delete' || act.change === 'restore') { setTicked([]); void changes.remove(chosen, act.change); moveOn(chosen.map((row) => row.id)); return }
    if (closeQuestion(chosen, act.change)) setClosing({ rows: chosen, act, one: false })
    else changeMany(chosen, act)
  }
  const changeMany = (chosen: readonly ThreadRow[], act: ThreadChange) => {
    setTicked([])
    const ids = chosen.map((row) => row.id)
    void changes.change(chosen, act, words(act, chosen.length === 1 ? chosen[0].buyer : howMany(chosen.length)))
    if (['done', 'nothing', 'snooze', 'open'].includes(act.change)) moveOn(ids)
  }
  useEffect(() => { setTicked([]); lastTick.current = null }, [at.view])
  useEffect(() => { setTicked((old) => { const still = old.filter((id) => rows.some((row) => row.id === id)); return still.length === old.length ? old : still }) }, [rows])

  // A chat somebody looks at is read: after a moment, and only while the page is in front.
  const unread = known?.unread ?? 0
  const openRow = useRef(known)
  useEffect(() => { openRow.current = known })
  const { change: applyChange } = changes
  useEffect(() => {
    if (!detail || !canSend || unread === 0 || detail.thread.id !== at.chat || (narrow && at.step === 'list')) return
    const timer = window.setTimeout(() => { if (!document.hidden && openRow.current) void applyChange([openRow.current], { change: 'read' }, null) }, READ_AFTER)
    return () => window.clearTimeout(timer)
  }, [detail, canSend, unread, at.chat, at.step, narrow, applyChange])

  // ── The search follows a moment after the last key ──
  const [typed, setTyped] = useState(at.q)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setTyped(at.q) }, [at.q])
  useEffect(() => {
    if (typed.trim() === at.q.trim()) return
    const timer = window.setTimeout(() => go({ q: typed.trim() }, 'replace'), 250)
    return () => window.clearTimeout(timer)
  }, [typed, at.q, go])

  // ── The order column: open by itself where there is room, then as the person left it ──
  const [orderOpen, setOrderOpen] = useState(true)
  useEffect(() => {
    let kept: string | null = null
    try { kept = window.localStorage.getItem(ORDER_OPEN) } catch { /* as if nobody chose */ }
    // In a small window it lies over the chat (columnsFrame.module.css), so it waits for a press.
    const room = window.innerWidth > 1240
    setOrderOpen(kept === null || !room ? room : kept === '1')
  }, [])
  const showOrder = (on: boolean) => { setOrderOpen(on); if (window.innerWidth <= 1240) return; try { window.localStorage.setItem(ORDER_OPEN, on ? '1' : '0') } catch { /* only this visit then */ } }

  // ── Back on a phone: the browser's own way when we came from the list, so its Back button stays right ──
  const back = (to: Partial<ChatsAddress>) => { if (pushed.current > 0) { pushed.current -= 1; window.history.back() } else go(to, 'replace') }

  // ── Keys ──
  const conversation = useRef<ConversationHandle>(null)
  const press = useRef<(event: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    press.current = (event) => {
      const target = event.target as HTMLElement | null
      if (event.defaultPrevented || target?.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return
      if (event.key === 'Enter' && target?.closest('a, button, input, [role="button"], summary')) return
      const action = keyAction(event)
      if (!action || (action !== 'search' && action !== 'undo' && !known && rows.length === 0)) return
      event.preventDefault()
      switch (action) {
        case 'next': case 'previous': { const id = nextChat(rows, at.chat, action === 'next' ? 1 : -1); if (id) openChat(id, 'replace'); return }
        case 'write': conversation.current?.write(); return
        case 'done': case 'nothing': if (known && known.state !== 'DONE') changeOpen({ change: action }); return
        case 'snooze': conversation.current?.snooze(); return
        case 'copy': conversation.current?.copyChat(); return
        case 'tick': if (at.chat && index >= 0) setTicked((old) => tick(rows, old, at.chat!, null, false)); return
        case 'undo': if (!conversation.current?.undoSend()) changes.undoLast(); return
        case 'search': searchRef.current?.focus(); searchRef.current?.select(); return
      }
    }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => press.current(event)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // ── A phone's keyboard: the write box stays above it ──
  const page = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = window.visualViewport
    if (!narrow || !view) return
    const fit = () => page.current?.closest<HTMLElement>('.nds-area-frame')?.style.setProperty('--messages-keyboard', `${Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop))}px`)
    view.addEventListener('resize', fit)
    fit()
    return () => view.removeEventListener('resize', fit)
  }, [narrow])

  const question = closing && closeQuestion(closing.rows, closing.act.change)
  const step = narrow ? (at.step === 'list' ? 'start' : at.step === 'order' ? 'end' : 'main') : 'start'
  const worst = worstChannel(area.band)
  const address = area.sources.find((source) => source.sendingAddress && (source.markets.includes(known?.market ?? '') || source.markets.length === 0) && source.kind === (known?.channel === 'AMAZON' ? 'AMAZON_MAIL' : 'SHOP_MAIL'))?.sendingAddress ?? null

  return (
    <MessagesPage kind="sheet">
      <div ref={page} className={s.page} data-messages-area="" data-messages-fill="" data-messages-bare={narrow && step !== 'start' ? '' : undefined}><PageMark is="messages" />
        {narrow && step === 'start' && worst && <HealthLine items={[worst]} href={messagesHref('settings')} single />}
        <ColumnsFrame
          step={step} endOpen={orderOpen} labels={{ start: 'Chats', main: known ? `Chat with ${known.buyer}` : 'Chat', end: 'The order' }}
          start={(
            <ListPane
              at={at} threads={threads} sources={area.sources} sourcesKnown={area.sourcesKnown} now={now} redBeforeHours={redBeforeHours} current={at.chat} hrefOf={hrefOf} search={typed} onSearch={setTyped} searchRef={searchRef}
              onAt={(change) => go('view' in change && change.view !== at.view ? { ...change, chat: null, step: 'list' } : change, 'replace')}
              onOpen={(id) => openChat(id, id === at.chat && !narrow ? 'replace' : 'push')} onNear={prefetch}
              ticked={ticked} onTick={(id, shift) => { const from = lastTick.current; lastTick.current = id; setTicked((old) => tick(rows, old, id, from, shift)) }} onTickAll={setTicked} onBulk={bulk} me={myId} canChange={canSend} canDelete={canManage}
            />
          )}
          main={(
            <Conversation
              ref={conversation} id={at.chat} waiting={threads.loading || !!at.order || rows.length > 0} known={known as ThreadRow | null} open={open} box={box} templates={templates} now={now} redBeforeHours={redBeforeHours} me={me} team={team} canSend={canSend} narrow={narrow} orderOpen={orderOpen}
              address={address} presence={writing?.chat === at.chat}
              onBack={() => back({ chat: null, step: 'list' })} onShowOrder={() => (narrow ? go({ step: 'order' }) : showOrder(true))}
              onDone={(how) => changeOpen({ change: how })} onAssign={(userId) => changeOpen({ change: 'assign', userId })} onSnooze={(until) => changeOpen({ change: 'snooze', until })}
              onSent={refreshList} onTyping={typing} onRestore={canManage && known ? () => void changes.remove([known as ThreadRow], 'restore') : null}
            />
          )}
          end={(
            <>
              {narrow && <div className={s.backRow}><Button variant="quiet" onClick={() => back({ step: 'chat' })}><ChevronLeft size={18} aria-hidden />Back to the chat</Button></div>}
              <OrderColumn detail={detail} known={known as ThreadRow | null} now={now} canSend={canSend} refresh={refreshChat} offer={changes.offer} chatHref={hrefOf} onOpenChat={(id) => openChat(id)} onHide={narrow ? undefined : () => showOrder(false)} />
            </>
          )}
        />
        {closing && question && (
          <WaitWindow
            {...question} no={closing.rows.length === 1 ? 'Keep it open' : 'Keep them open'} onClose={() => setClosing(null)}
            onYes={() => { setClosing(null); if (closing.one) changeOpen(closing.act, closing.rows[0]); else changeMany(closing.rows, closing.act) }}
            onLeave={question.rest && (() => { setClosing(null); changeMany(question.rest!, closing.act) })}
          />
        )}
        <Modal
          open={!!erase} onClose={() => setErase(null)} size="sm" title={`Delete ${howMany(erase?.length ?? 0)} for good?`} subtitle="The words, names and files go away. Nobody can bring them back."
          footer={<><Button data-autofocus onClick={() => setErase(null)}>Keep them</Button><Button variant="danger" onClick={() => { const chosen = erase ?? []; setErase(null); setTicked([]); void changes.remove(chosen, 'erase'); moveOn(chosen.map((row) => row.id)) }}>Delete for good</Button></>}
        >
          <p className={s.note}>Order numbers stay in the log of the automatic messages, so no order is asked twice.</p>
        </Modal>
      </div>
    </MessagesPage>
  )
}

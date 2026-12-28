'use client'

/**
 * The tab Messages of the order window: the chat of Messages itself (same messages, same write box, same size card), beside it the
 * answer to a size and every other chat with this buyer. A chat is made only when a person wants to write, never by looking.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, MessageSquare, Send, Sparkles } from 'lucide-react'
import type { MessageSettingsView, SourceView, TemplateView, ThreadChange } from '@nexus/shared/messages'
import type { OrderWindowData } from '@nexus/shared/orders'
import { Card, EmptyState, useNarrow, useToast } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { Conversation, type ConversationHandle } from '../../messages/_chats/Conversation'
import { get, messagesPath, paths, send } from '../../messages/_lib/api'
import { templateBox } from '../../messages/_lib/composerModel'
import { openLive } from '../../messages/_lib/liveEvents'
import { messagesHref } from '../../messages/_lib/messagesRoutes'
import { dateWords } from '../../messages/_lib/timeWords'
import { useChatBox } from '../../messages/_lib/useChatBox'
import { useNow } from '../../messages/_lib/useNow'
import { useThread } from '../../messages/_lib/useThread'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import type { OrderHint } from './orderTabs'
import { changedOrder } from './useOrder'
import s from './orderWindow.module.css'

/** Read once for the page: the saved answers, the settings and our mail addresses are the same for every order. */
let shared: Promise<{ templates: TemplateView[]; settings: MessageSettingsView | null; sources: SourceView[] }> | null = null
const readShared = () => {
  shared ??= Promise.all([get<{ templates: TemplateView[] }>(messagesPath('/templates')), get<{ settings: MessageSettingsView }>(messagesPath('/settings')), get<{ sources: SourceView[] }>(messagesPath('/sources'))])
    .then(([templates, settings, sources]) => {
      if (!templates.data) shared = null
      return { templates: templates.data?.templates ?? [], settings: settings.data?.settings ?? null, sources: sources.data?.sources ?? [] }
    })
  return shared
}

export function MessagesTab({ order, hint, onLeave }: { order: OrderWindowData; hint: OrderHint | null; /** The chat is answered or closed: the order may wait no longer. */ onLeave?: () => void }) {
  const { row } = order
  const narrow = useNarrow()
  const now = useNow(30_000)
  const { toast } = useToast()
  const { user, has, status } = useAuth()
  const canSend = status === 'authed' && has('messages.send')
  const chats = order.chats
  const [made, setMade] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const chat = picked ?? chats?.[0]?.id ?? made
  const [making, setMaking] = useState(false)
  const [aside, setAside] = useState<HTMLElement | null>(null)
  const conversation = useRef<ConversationHandle>(null)
  const [more, setMore] = useState<Awaited<ReturnType<typeof readShared>>>({ templates: [], settings: null, sources: [] })
  useEffect(() => { let gone = false; void readShared().then((all) => { if (!gone) setMore(all) }); return () => { gone = true } }, [])

  const write = useCallback(async () => {
    if (making) return
    setMaking(true)
    const answer = await send<{ threadId: string }>('POST', paths.forOrder(row.id))
    setMaking(false)
    // The order is read again: closed and opened, it still knows the chat.
    if (answer.data) { setMade(answer.data.threadId); changedOrder(row.id) }
    else toast(`The chat could not be opened. ${answer.error}`, 'danger', { duration: 7_000 })
  }, [making, row.id, toast])
  const wanted = useRef(!!hint?.write)
  useEffect(() => { if (wanted.current && chats && chats.length === 0 && canSend) { wanted.current = false; void write() } }, [chats, canSend, write])

  const open = useThread(chats ? chat : null)
  const { detail, refresh } = open
  const box = useChatBox(chats ? chat : null, detail, canSend, refresh)
  // Live like Messages: a hint from the server reads the chat again.
  useEffect(() => {
    if (typeof EventSource === 'undefined' || !streamsEnabled()) return
    return openLive({ onState: () => {}, onEvent: (event) => { if (event.type !== 'message.writing') void refresh() } })
  }, [refresh])

  // "Ask the buyer" for the street number: the saved answer for it stands ready in an empty box.
  const { suggest, state } = box
  const asked = useRef(hint?.words === 'ask_address')
  useEffect(() => {
    if (!asked.current || !detail || !state || state.box.text.trim() || state.box.textEn.trim()) return
    const template = more.templates.find((one) => one.topic === 'ADDRESS')
    if (!more.templates.length) return
    asked.current = false
    const words = template && templateBox(template, detail)
    if (words) suggest(words, `Template: ${template.name}`)
  }, [detail, state, more.templates, suggest])

  // "Write to buyer" while the chat is open: the write box takes the keys. Not on a phone, where the keyboard would hide the chat.
  const ready = !!detail
  useEffect(() => { if (hint?.write && ready && canSend && !narrow) conversation.current?.write() }, [hint, ready, canSend, narrow])

  const start = useRef(hint?.text ?? null)
  useEffect(() => {
    if (!start.current || !detail || !state || state.box.text.trim() || state.box.textEn.trim()) return
    const words = start.current
    start.current = null
    suggest(detail.composer.english ? { text: words, textEn: '' } : { text: '', textEn: words }, 'Words to start from')
  }, [detail, state, suggest])

  const me = useMemo(() => (user ? { id: user.id, name: user.displayName } : null), [user])
  const change = useCallback(async (what: ThreadChange, words: string) => {
    if (!chat) return
    const answer = await send('POST', paths.state, { ids: [chat], ...what })
    if (answer.error) toast(answer.error, 'danger', { duration: 7_000 })
    else { toast(words, 'success'); onLeave?.() }
    await refresh()
    changedOrder(row.id)
  }, [chat, toast, refresh, onLeave, row.id])

  if (!chats) return <EmptyState icon={<MessageSquare size={22} />} title="You cannot read the chats" description="Ask an owner for the right to see messages." />
  const address = more.sources.find((source) => source.sendingAddress && (source.markets.includes(row.market ?? '') || source.markets.length === 0) && source.kind === (row.channel === 'AMAZON' ? 'AMAZON_MAIL' : 'SHOP_MAIL'))?.sendingAddress ?? null
  const earlier = detail?.panel.buyer.earlier.filter((one) => one.kind === 'CHAT' && one.id !== chat) ?? []
  const others = [...chats.filter((one) => one.id !== chat).map((one) => ({ id: one.id, words: 'Another chat about this order', at: one.lastAt as string | null, state: { words: one.words, tone: one.tone } })), ...earlier]

  return (
    <div className={s.grid}>
      <div className={`${s.col} ${s.chat}`}>
        {chat ? (
          <Conversation
            key={chat} ref={conversation} id={chat} waiting known={null} open={open} box={box} templates={more.templates} now={now} redBeforeHours={more.settings?.redBeforeHours ?? null} me={me} team={[]} canSend={canSend} narrow={narrow} orderOpen address={address} presence={false}
            inOrder={{ aside, step: hint?.step ?? null }} onBack={() => {}} onShowOrder={() => {}} onRestore={null}
            onDone={(how) => void change({ change: how }, how === 'open' ? 'The chat is open again.' : how === 'done' ? 'Done.' : 'Nothing to do: noted.')} onAssign={(userId) => void change({ change: 'assign', userId }, 'Noted.')} onSnooze={(until) => void change({ change: 'snooze', until }, 'Noted.')}
            onSent={() => changedOrder(row.id)} onTyping={() => {}}
          />
        ) : making ? <div className={s.waitChat}><Skeleton height={64} /><Skeleton height={160} /></div> : (
          <EmptyState icon={<MessageSquare size={22} />} title="No message yet" description={row.ships === 'AMAZON' ? 'Amazon ships this order and answers most questions itself.' : `Write first: it goes out on ${row.channelName}.`}
            action={<Button variant="primary" touch={narrow} heldReason={canSend ? null : 'You can read. Ask an owner for the right to send.'} onClick={() => void write()}>Write to the buyer</Button>} />
        )}
      </div>
      <div className={`${s.col} ${s.beside}`}>
        <div ref={setAside} className={s.col} data-size-aside="" />
        <Card header="All chats with this buyer" headingLevel={3}>
          {others.length === 0 ? <p className={s.note}>{detail && detail.panel.buyer.words && row.channel === 'AMAZON' ? detail.panel.buyer.words : 'No other chat.'}</p> : (
            <ul className={s.list}>{others.map((one) => <li key={one.id}><span className={s.grow}><Button variant="link" size="sm" inline className={s.tap} onClick={() => setPicked(one.id)}><span className={s.cut} title={one.words}>{one.at && `${dateWords(one.at)}: `}{one.words}</span></Button></span><Tag tone={one.state.tone}>{one.state.words}</Tag></li>)}</ul>
          )}
          {chat && (
            <div className={s.kvBtns}>
              <Button size={narrow ? 'md' : 'xs'} touch={narrow} asChild><Link href={`${messagesHref('chats')}?view=all&chat=${encodeURIComponent(chat)}`}><Send size={12} aria-hidden />Open in Messages</Link></Button>
              <Button size={narrow ? 'md' : 'xs'} touch={narrow} heldReason={detail?.messages.length ? null : 'There is no message to copy yet.'} onClick={() => conversation.current?.copyChat()}><Sparkles size={12} aria-hidden />Copy chat for AI</Button>
              {detail?.composer.open && <Button size={narrow ? 'md' : 'xs'} touch={narrow} asChild><a href={detail.composer.open.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={12} aria-hidden />{detail.composer.open.words}</a></Button>}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}

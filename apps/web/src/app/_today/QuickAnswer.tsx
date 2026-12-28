'use client'

/**
 * The chat that waits the longest, answered on Today: what they wrote, the write box, Send. The words, the checks and the ten
 * seconds to take it back are those of Messages (the same draft stands there). A chat that needs more than words (another size, a
 * channel that Nexus may not write to) opens in Messages.
 */
import { useEffect, useMemo } from 'react'
import { useToast } from '@/design-system/components'
import { Button, Skeleton, Textarea } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import { UndoWords } from '../insights/_parts/UndoWords'
import { paths, send } from '../messages/_lib/api'
import { calledAs } from '../messages/_lib/chatModel'
import { checkLine, sendButton } from '../messages/_lib/composerModel'
import { messagesHref } from '../messages/_lib/messagesRoutes'
import { useChatBox } from '../messages/_lib/useChatBox'
import { useThread } from '../messages/_lib/useThread'
import s from './today.module.css'

const LONG = 260
export function QuickAnswer({ threadId, canSend, narrow, onSent }: { threadId: string; canSend: boolean; narrow: boolean; onSent: () => void }) {
  const { toast } = useToast()
  const open = useThread(threadId)
  const { detail, error } = open
  const box = useChatBox(threadId, detail, canSend, () => void open.refresh())
  const href = `${messagesHref('chats')}?chat=${encodeURIComponent(threadId)}`
  const last = useMemo(() => [...(detail?.messages ?? [])].reverse().find((one) => one.side === 'buyer') ?? null, [detail])
  useEffect(() => { void open.refresh() }, [threadId]) // eslint-disable-line react-hooks/exhaustive-deps
  const size = narrow ? 'md' as const : 'sm' as const
  const toChat = <Button size={size} touch={narrow} asChild><Link href={href}>Open the chat</Link></Button>
  if (!detail) return error ? <div className={s.chat}><p className={s.en}>The chat could not be read. {error.words}</p><span />{toChat}</div> : <Skeleton height={86} radius={10} />

  const { composer, card, thread } = detail
  const words = box.state?.box ?? { text: '', textEn: '' }
  const line = checkLine(words, composer, !last, false)
  const button = sendButton(composer, line, null, canSend)
  const said = last?.body ?? ''
  const theirs = (
    <div className={s.said}>
      <p lang={last?.language ?? undefined}>{said ? (said.length > LONG ? `${said.slice(0, LONG).trimEnd()}…` : said) : 'They sent no words.'}</p>
      {last?.bodyEn && last.bodyEn !== said && <p className={s.en}>{last.bodyEn.length > LONG ? `${last.bodyEn.slice(0, LONG).trimEnd()}…` : last.bodyEn}</p>}
    </div>
  )
  // Another size, a cancel: the answer and the change are one press there. A held or copy-only channel says why there.
  if (card || button.copies || button.reason) return <div className={`${s.chat} ${s.noBox}`}>{theirs}<p className={s.en}>{card ? 'This answer changes the order too: choose it in the chat.' : button.reason ?? 'This channel is answered on its own page.'}</p>{toChat}</div>

  const go = async () => {
    if (box.busy || button.held) return
    const answer = await box.submit({ action: null, change: null, copied: false }, composer.seenMessageId)
    if (!answer.data) { toast(answer.error, 'danger', { duration: 8_000 }); void open.refresh(); return }
    const sent = answer.data
    if (sent.status === 'DRY_RUN') toast('Not sent: sending is off. The text stands in the chat.', 'warning', { duration: 7_000 })
    else toast(<UndoWords words={`Goes to ${calledAs(thread.buyer)} in 10 seconds.`} after="Not sent. The words stand in the box again." undo={async () => {
      const back = await send('POST', paths.message(sent.messageId, 'undo'))
      if (back.error !== null) return back.error
      box.restore(threadId, words, sent.messageId)
      onSent()
      return null
    }} />, 'success', { duration: 9_000 })
    emitInvalidation({ type: 'shipment.updated', meta: { orderId: null } })
    onSent()
  }
  return (
    <div className={s.chat}>
      {theirs}
      <div className={s.reply}>
        <Textarea rows={narrow ? 5 : 3} honourRows value={words.text} lang={composer.language} maxLength={composer.max} placeholder={`Your answer to ${calledAs(thread.buyer)}${composer.english ? '' : ` in ${composer.languageName}`}`} aria-label={`Your answer to ${calledAs(thread.buyer)}`}
          onChange={(e) => box.set({ text: e.target.value, textEn: '' })} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void go() } }} />
        {words.textEn && <p className={s.en}>{words.textEn}</p>}
        {line.block && !!words.text.trim() && <p className={s.en}>{line.block}</p>}
      </div>
      <span className={s.chatFoot}><Button size={size} touch={narrow} variant="primary" heldReason={box.busy ? 'Sending…' : button.held} onClick={() => void go()}>Send</Button><Button size={size} touch={narrow} variant="quiet" asChild><Link href={href}>Open</Link></Button></span>
    </div>
  )
}

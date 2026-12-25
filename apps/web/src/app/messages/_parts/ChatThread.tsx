'use client'

/**
 * The messages of one chat: the buyer on the left, us on the right, a notice of the channel in the middle. Each one: who,
 * when, did it arrive, the text as it was written, the English under a thin line, a Copy button that always shows and a tick
 * to pick several. Plain text only: a buyer's HTML is drawn as the signs it is.
 */
import { Fragment, useState, type ReactNode } from 'react'
import { Bot, Check, CheckCheck, CircleHelp, Clock3, Copy, FileText, History, Image as ImageIcon, Sparkles, TriangleAlert, UserRound } from 'lucide-react'
import type { MessageFileView, MessageView } from '@nexus/shared/messages'
import { READ_BY_BUYER } from '@nexus/shared/messages'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { Button, Checkbox, Skeleton } from '@/design-system/primitives'
import { fileUrl } from '../_lib/api'
import { byDay } from '../_lib/chatModel'
import { clockAt } from '../_lib/timeWords'
import s from './chatThread.module.css'

export interface ChatThreadProps {
  label: string
  messages: readonly MessageView[]
  now: Date
  ticked: readonly string[]
  onTick: (id: string) => void
  onCopy: (message: MessageView) => void
  /** What stands under a message: the red note of one that did not go out. */
  noteOf?: (message: MessageView) => ReactNode
  /** There are older messages than these. */
  onEarlier?: () => void
  loadingEarlier?: boolean
  onPhoto?: (file: MessageFileView) => void
}

const STATE_ICON = { danger: TriangleAlert, warning: TriangleAlert, info: Clock3, neutral: Clock3, success: Check } as const

function State({ message }: { message: MessageView }) {
  if (!message.state?.words) return null
  const Icon = message.status === 'UNKNOWN' || message.status === 'PENDING' ? CircleHelp : message.state.words === READ_BY_BUYER ? CheckCheck : STATE_ICON[message.state.tone]
  return <span className={s.state} data-tone={message.state.tone}><Icon size={13} aria-hidden />{message.state.words}</span>
}

function Photo({ file, onOpen }: { file: MessageFileView; onOpen: (() => void) | null }) {
  const [failed, setFailed] = useState(false)
  if (!file.href || failed) return <span className={s.file} data-gone=""><ImageIcon size={14} aria-hidden />{file.name}<span className={s.fileNote}>{file.href ? 'cannot be shown here yet' : 'deleted by the channel'}</span></span>
  const src = fileUrl(file.href)
  const picture = <img className={s.photo} src={src} alt={file.name} loading="lazy" onError={() => setFailed(true)} />
  return <a className={s.photoLink} href={src} target="_blank" rel="noopener noreferrer" aria-label={`Open the photo ${file.name}`} onClick={(event) => { if (!onOpen || event.metaKey || event.ctrlKey) return; event.preventDefault(); onOpen() }}>{picture}</a>
}
function File({ file, onPhoto }: { file: MessageFileView; onPhoto?: (file: MessageFileView) => void }) {
  if (file.mime?.startsWith('image/')) return <Photo file={file} onOpen={onPhoto ? () => onPhoto(file) : null} />
  const name = <><FileText size={14} aria-hidden />{file.name}</>
  if (!file.href) return <span className={s.file} data-gone="">{name}<span className={s.fileNote}>deleted by the channel</span></span>
  return <a className={s.file} href={fileUrl(file.href)} target="_blank" rel="noopener noreferrer">{name}</a>
}

export function ChatThread({ label, messages, now, ticked, onTick, onCopy, noteOf, onEarlier, loadingEarlier, onPhoto }: ChatThreadProps) {
  return (
    <div className={s.wrap}>
      {onEarlier && <div className={s.day}><Button size="sm" variant="quiet" onClick={onEarlier} heldReason={loadingEarlier ? 'Reading…' : null}><History size={14} aria-hidden /><SteadyWords now={loadingEarlier ? 'Reading the earlier messages…' : 'Show earlier messages'} all={['Show earlier messages', 'Reading the earlier messages…']} /></Button></div>}
      <ol className={s.list} aria-label={label}>
        {byDay(messages, now).map((day) => (
          <Fragment key={day.key}>
            <li className={s.day}><span>{day.words}</span></li>
            {day.messages.map((message) => {
              const time = clockAt(message.at)
              if (message.side === 'channel') return <li key={message.id} className={s.notice}><span><b>{message.author}</b> {time}</span>{message.body}</li>
              const ours = message.side === 'us'
              const note = noteOf?.(message)
              return (
                <li key={message.id} className={s.item} data-message={message.id}>
                  <div className={s.msg} data-ours={ours ? '' : undefined} data-picked={ticked.includes(message.id) ? '' : undefined} data-leaving={message.status === 'QUEUED' || message.status === 'SENDING' ? '' : undefined}>
                    <div className={s.meta}>
                      <Checkbox checked={ticked.includes(message.id)} onChange={() => onTick(message.id)} aria-label={`Pick the message of ${message.author}, ${time}`} />
                      <span className={s.who}>{message.by.kind === 'RULE' ? <Bot size={13} aria-hidden /> : message.by.kind === 'CLAUDE' ? <Sparkles size={13} aria-hidden /> : ours ? null : <UserRound size={13} aria-hidden />}<span className={s.whoName} title={message.author}>{message.author}</span></span>
                      <time dateTime={message.at}>{time}</time>
                      <State message={message} />
                      <span className={s.grow} />
                      <Button size="xs" variant="quiet" onClick={() => onCopy(message)} aria-label={`Copy the message of ${message.author}, ${time}`}><Copy size={12} aria-hidden />Copy</Button>
                    </div>
                    <div className={s.bubble}>
                      {message.body && <p className={s.text} lang={message.language ?? undefined}>{message.body}</p>}
                      {message.files.length > 0 && <div className={s.files}>{message.files.map((file) => <File key={file.id} file={file} onPhoto={onPhoto} />)}</div>}
                      {message.bodyEn && message.bodyEn !== message.body && <p className={s.en} lang="en">{message.bodyEn}</p>}
                      {message.action && <p className={s.action}>{message.action.done ? <Check size={13} aria-hidden /> : <Clock3 size={13} aria-hidden />}{message.action.words}</p>}
                    </div>
                  </div>
                  {note}
                </li>
              )
            })}
          </Fragment>
        ))}
      </ol>
    </div>
  )
}

/** Grey bubbles while a chat is read for the first time. */
export function GreyThread() {
  return (
    <div className={s.list} aria-hidden>
      {[['us', 3], ['buyer', 2], ['us', 2]].map(([side, lines], i) => (
        <div key={i} className={s.msg} data-ours={side === 'us' ? '' : undefined}>
          <Skeleton width={150} height={12} />
          <div className={s.bubble}>{Array.from({ length: Number(lines) }, (_, n) => <Skeleton key={n} width={n === Number(lines) - 1 ? '62%' : '100%'} height={13} className={s.greyLine} />)}</div>
        </div>
      ))}
    </div>
  )
}

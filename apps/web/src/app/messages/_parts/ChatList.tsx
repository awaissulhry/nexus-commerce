'use client'

/**
 * The rows of a list of chats: tick, photo, name, clock, first words, a grey second line, marks. A row is a real link (a new
 * tab, a copied address), a plain click opens the chat in place. Only the current and the ticked rows carry a ground; the
 * list scrolls the current row into view when the keys move it.
 */
import { memo, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { AlarmClock, Clock, MessageSquare } from 'lucide-react'
import { Checkbox, Skeleton } from '@/design-system/primitives'
import { cdnSquare } from '@/design-system/lib/cdn-image'
import type { Tone } from '@nexus/shared/messages'
import s from './chatList.module.css'

export interface ChatListRow {
  id: string
  href: string
  title: string
  words: string
  /** The grey line: the same words in English, or what the chat is about. */
  second: string
  /** The second line is English while the first is not. */
  secondIsEnglish: boolean
  image: string | null
  unread: boolean
  clock: { words: string; tone: Tone; icon: 'clock' | 'snooze' | null }
  marks: ReactNode
  /** The whole row for a screen reader. */
  name: string
}

export interface ChatListProps {
  label: string
  rows: readonly ChatListRow[]
  current: string | null
  onOpen: (id: string) => void
  /** The pointer or the focus came near: read this chat before it is asked for. */
  onNear?: (id: string) => void
  ticked: readonly string[]
  onTick: (id: string, shift: boolean) => void
  loading?: boolean
  empty?: ReactNode
  /** Called when the end of the list comes into view. */
  onEnd?: () => void
}

function Picture({ src }: { src: string | null }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!src || failed === src) return <span className={s.pic} data-none=""><MessageSquare size={18} aria-hidden /></span>
  return <img className={s.pic} src={cdnSquare(src, 88)} alt="" width={44} height={44} loading="lazy" decoding="async" onError={() => setFailed(src)} />
}

const plain = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey

const Row = memo(function Row({ row, on, ticked, onOpen, onNear, onTick }: { row: ChatListRow; on: boolean; ticked: boolean; onOpen: (id: string) => void; onNear?: (id: string) => void; onTick: (id: string, shift: boolean) => void }) {
  const shift = useRef(false)
  return (
    <li className={s.row} data-on={on ? '' : undefined} data-ticked={ticked ? '' : undefined} data-chat={row.id}>
      <span className={s.tick} onClickCapture={(event) => { shift.current = event.shiftKey }}>
        <Checkbox checked={ticked} onChange={() => onTick(row.id, shift.current)} aria-label={`Tick ${row.title}`} />
      </span>
      <a
        className={s.open} href={row.href} aria-current={on ? 'true' : undefined} aria-label={row.name}
        onPointerEnter={() => onNear?.(row.id)} onFocus={() => onNear?.(row.id)}
        onClick={(event) => { if (!plain(event)) return; event.preventDefault(); onOpen(row.id) }}
      >
        <Picture src={row.image} />
        <span className={s.words}>
          <span className={s.line1}>
            {row.unread && <span className={s.dot} aria-hidden />}
            <span className={s.name} data-unread={row.unread ? '' : undefined}>{row.title}</span>
            <span className={s.clock} data-tone={row.clock.tone}>
              {row.clock.icon === 'clock' && <Clock size={12} aria-hidden />}{row.clock.icon === 'snooze' && <AlarmClock size={12} aria-hidden />}{row.clock.words}
            </span>
          </span>
          <span className={s.first}>{row.words || 'No words yet'}</span>
          <span className={s.en} lang={row.secondIsEnglish ? 'en' : undefined}>{row.second}</span>
          <span className={s.tags}>{row.marks}</span>
        </span>
      </a>
    </li>
  )
})

function GreyRows() {
  return (
    <>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <li key={i} className={s.row} aria-hidden>
          <span className={s.tick}><Skeleton width={15} height={15} radius={4} /></span>
          <span className={s.open}>
            <Skeleton width={44} height={44} radius={8} />
            <span className={s.grey}><Skeleton width={`${46 - (i % 3) * 8}%`} height={12} /><Skeleton width="92%" height={11} /><Skeleton width={`${78 - (i % 2) * 14}%`} height={10} /><Skeleton width={96} height={16} radius={6} /></span>
          </span>
        </li>
      ))}
    </>
  )
}

export function ChatList({ label, rows, current, onOpen, onNear, ticked, onTick, loading, empty, onEnd }: ChatListProps) {
  const list = useRef<HTMLUListElement>(null)
  const end = useRef<HTMLLIElement>(null)
  const latest = useRef(onEnd)
  useEffect(() => { latest.current = onEnd })

  const there = !!current && rows.some((row) => row.id === current)
  useEffect(() => {
    if (!current || !there) return
    list.current?.querySelector(`[data-chat="${CSS.escape(current)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [current, there])
  const watch = !!onEnd && !loading
  useEffect(() => {
    if (!watch || !end.current) return
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) latest.current?.() }, { root: list.current, rootMargin: '240px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [watch, rows.length])

  return (
    <ul ref={list} className={s.list} aria-label={label} aria-busy={loading || undefined}>
      {loading ? <GreyRows /> : rows.length === 0 ? <li>{empty}</li>
        : rows.map((row) => <Row key={row.id} row={row} on={row.id === current} ticked={ticked.includes(row.id)} onOpen={onOpen} onNear={onNear} onTick={onTick} />)}
      {watch && <li ref={end} className={s.end} aria-hidden />}
    </ul>
  )
}

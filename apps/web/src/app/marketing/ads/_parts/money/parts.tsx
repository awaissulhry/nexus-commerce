'use client'

/** Small parts of the pages that move money: until when the money of a day lasts, a number typed in a list, who sets it, the facts under the tiles, "planned", and the question before a person leaves with changes. */
import { limitsWords, serverWords } from '../../_shared/serverWords'
import { roomFor } from './room'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { Button, Input, Tag } from '@/design-system/primitives'
import type { Queued } from '../stopTime'
import type { ReviewResult } from '@/design-system/patterns'
import { useRouter } from '@/lib/workspaces/navigation'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { guardLeaving } from '../../rules-automation/_shared/leaveGuard'
import { centsOf, clock, euro, signOf } from './format'
import './money.css'

/** One day, 24 hours: green while there is money, striped red when it is gone. The hour stands beside it in words. */
export function DayTrack({ at, now }: { at: number | null; now: number | null }) {
  const left = (m: number): CSSProperties => ({ left: `${(m / 1440) * 100}%` })
  return <span className="ads-m-track" role="img" aria-label={at == null ? 'Money lasts all day' : `Money lasts until about ${clock(at)}`}><span className="has" style={{ width: `${((at ?? 1440) / 1440) * 100}%` }} />{at != null && <span className="no" />}{[6, 12, 18].map((h) => <i key={h} className="q" style={left(h * 60)} />)}{now != null && <i className="now" style={left(now)} />}</span>
}
export const Num2 = ({ v, s, right, title }: { v: ReactNode; s?: ReactNode; right?: boolean; title?: string }) => <span className={right ? 'ads-m-num2 r' : 'ads-m-num2'} title={title} data-grows={(typeof v === 'string' && /^[−-]?\D?\d/.test(v)) || undefined}><b>{v}</b>{s != null && <em>{s}</em>}</span>
export const Facts = ({ items }: { items: Array<{ v: ReactNode; w: ReactNode; tip?: string } | null | false> }) => <ul className="ads-m-facts">{items.map((x, i) => x && <li key={i} title={x.tip}><b>{x.v}</b> {x.w}</li>)}</ul>
export const WhoTag = ({ who, title }: { who: string; title?: string }) => <span title={title}><Tag tone={who === 'Nobody' ? 'warning' : who === 'You' || who === 'Only read' || who === 'Closed' ? 'neutral' : 'info'}>{who}</Tag></span>

export interface EditNumProps {
  /** Cents for '€', the number itself for '%'. NaN: the text is no number. */
  value: number | null
  /** The stored value: another one gets a mark, and "was …" beside it. */
  was?: number | null
  unit: '€' | '%'
  label: string
  onChange: (v: number | null) => void
  /** What is wrong with it, in one sentence: the box is red. */
  bad?: string | null
  /** Why it cannot be changed: it is shown as text. */
  held?: string | null
  quiet?: boolean; none?: string; w?: number; currency?: string | null
}
const textOf = (v: number | null, unit: '€' | '%') => (v == null || Number.isNaN(v) ? '' : unit === '%' ? String(v) : v % 100 === 0 ? String(v / 100) : (v / 100).toFixed(2))
const readOf = (t: string, unit: '€' | '%'): number | null => (unit === '€' ? centsOf(t) : t.trim() === '' ? null : /^\d+$/.test(t.trim()) ? Number(t) : NaN)
/** A number a person types in a list. Nothing is sent before "Look and save". */
/** "1234567.89": nothing longer is a budget, so nothing longer is taken. */
export const MOST_LETTERS = 10
/** The box of a number of four figures, or of the longest one of its column. */
export const boxOf = (values: ReadonlyArray<number | null | undefined>, least = 84): number => Math.max(least, ...values.map((v) => Math.ceil(textOf(v ?? null, '€').length * 7.2 + 56)))
export function EditNum({ value, was, unit, label, onChange, bad, held, quiet, none = 'None', w, currency }: EditNumProps) {
  const [t, setT] = useState(textOf(value, unit)), said = useRef(value); said.current = value
  // A new value from outside (discard, a fresh read) comes into the box; what is typed stays as it is typed ("12.").
  useEffect(() => { setT((now) => { const own = readOf(now, unit); return own === value || (Number.isNaN(own) && value !== null && Number.isNaN(value)) ? now : textOf(value, unit) }) }, [value, unit])
  // The box is as wide as its number: 1234567.89 is read whole.
  const show = (v: number | null) => (v == null ? none : unit === '€' ? euro(v, currency) : `+${v}%`), changed = was !== undefined && was !== value
  // In a table it keeps the room of a long number and of "was …" from the start, so nothing beside it moves while somebody types.
  const long = (t || none).length, wide = { '--w': `${Math.max(w ?? 78, long > 2 ? Math.ceil(long * 7.2 + 56) : 0)}px`, '--room': `${132 + (quiet || was === undefined ? 0 : roomFor(0, [`was ${show(was)}`], 12, 8))}px` } as CSSProperties
  if (held) return <span className="ads-m-held" role="note" style={w ? ({ '--w': `${w}px` } as CSSProperties) : undefined} title={held} aria-label={`${label}: ${show(value)}. ${held}`}>{show(value)}</span>
  return (
    <span className="ads-m-edit" data-new={(changed && !bad) || undefined} data-bad={!!bad || undefined} title={bad ?? undefined} style={wide}>
      <span className="box"><Input size="xs" inputMode="decimal" aria-label={bad ? `${label}. ${bad}` : label} aria-invalid={!!bad || undefined} value={t} placeholder={none} prefix={unit === '€' ? signOf(currency) : undefined} suffix={unit === '%' ? '%' : undefined}
        onChange={(e) => { if (e.target.value.length > (unit === '%' ? 4 : MOST_LETTERS)) return; setT(e.target.value); onChange(readOf(e.target.value, unit)) }} /></span>
      {changed && !quiet && <span className="was">was {show(was ?? null)}</span>}
    </span>
  )
}

/**
 * A page that holds changes which are not saved: a link, Back and the browser's own question wait for an answer. `guard`: the
 * same for a step inside the page (another view).
 */
export function useLeave(changes: number): { guard: (go: () => void) => void; window: ReactNode } {
  const router = useRouter(), [to, setTo] = useState<(() => void) | null>(null), count = useRef(changes), free = useRef(false); count.current = changes
  useEffect(() => guardLeaving(window as never, () => count.current > 0 && !free.current, () => setTo(() => () => window.history.back())), [])
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!count.current || free.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self') || a.origin !== window.location.origin || a.pathname === window.location.pathname || a.closest('[role=dialog]')) return
      e.preventDefault(); e.stopPropagation()
      const href = withoutWorkspace(a.pathname + a.search); setTo(() => () => router.push(href))
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [router])
  return {
    guard: (go) => { if (count.current) setTo(() => go); else go() },
    window: to && <Modal open onClose={() => setTo(null)} size="sm" title={`You have ${changes} ${changes === 1 ? 'change' : 'changes'}. Leave?`} subtitle="They are not saved and not sent. When you leave, they are lost."
      footer={<><span className="ads-grow" /><Button onClick={() => { const go = to; free.current = true; setTo(null); go(); window.setTimeout(() => { free.current = false }, 500) }}>Leave</Button><Button variant="primary" onClick={() => setTo(null)}>Stay here</Button></>} />,
  }
}

/** One line of the answer to a request for many campaigns. */
export interface Line { id: string; ok: boolean; same?: true; error?: string; asks?: string[]; changedSince?: true; actionLogId?: string | null; /** The write while it waits, and until when. */ queueId?: string | null; stopUntil?: string; /** What "Stop" needs, while it can be stopped (`back.ts`). */ queue?: Queued; /** The server's own words for a line that went. */ note?: string }
/** The answer as the review window says it; `sent`: the words of a line that went. */
export const resultsOf = (lines: readonly Line[], sent: (l: Line) => string): Record<string, ReviewResult> => Object.fromEntries(lines.map((l) => [l.id, l.ok ? { ok: true, words: l.same ? 'It has this value already' : sent(l) } : { ok: false, words: l.asks?.length ? `Not sent: ${limitsWords(l.asks)}` : l.error ? serverWords(l.error) : 'Not sent' }]))

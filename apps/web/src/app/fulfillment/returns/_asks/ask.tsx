'use client'

/**
 * The frame of every question of Returns, and how one is read. A question says who, how much, on which channel, and what happens, before
 * the press. While a press runs the window cannot close and the button cannot be pressed again.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ReturnRow } from '@nexus/shared/returns'
import { Banner, Modal, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useToastOverWindow } from '@/lib/toast-over-window'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import type { Answer } from '../_lib/api'
import { FootWords, partStyles as s } from '../_parts/parts'

export const WAIT = 'One moment…'
const SLOW = 8_000

export interface AskProps { row: ReturnRow; onClose: () => void; /** Another question of the same return takes its place. */ onNext: (kind: AskKind, about?: string) => void }
export type AskKind = 'pay' | 'answer' | 'approve' | 'decline' | 'swap' | 'swap_asks' | 'compare' | 'find_parcel' | 'find_order' | 'label' | 'claim' | 'close' | 'posted'

/** "Shopify IT  order #1437 · RMA-26-0861". */
export const AboutLine = ({ row, words }: { row: ReturnRow; words?: ReactNode }) => <>{row.channel !== 'UNKNOWN' && <ChannelMark channel={row.channel} market={row.market} />} {words ?? [row.order && `order ${row.order.number}`, row.number].filter(Boolean).join(' · ')}</>

export function AskWindow({ title, about, size = 'lg', busy, foot, main, no = 'Not now', onClose, children }: { title: ReactNode; about?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl'; busy: boolean; foot?: ReactNode; /** The button that does it. */ main?: ReactNode; no?: string | null; onClose: () => void; children: ReactNode }) {
  useToastOverWindow()
  const narrow = useNarrow()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    if (!busy) return
    const timer = window.setTimeout(() => setSlow(true), SLOW)
    return () => window.clearTimeout(timer)
  }, [busy])
  const buttons = <>{no && <Button data-autofocus heldReason={busy ? 'Wait for the answer first' : null} onClick={onClose}>{no}</Button>}{main}</>
  return (
    <Modal
      open onClose={onClose} size={size} sheet title={title} subtitle={about} busy={busy} closeHeld={busy ? 'Wait for the answer first' : null}
      footer={<><span className={`grow ${s.status}`} role="status">{slow ? <FootWords>This takes longer than usual. Do not press again: the answer comes.</FootWords> : foot}</span>{narrow ? buttons : <span className={s.footButtons}>{buttons}</span>}</>}
    >{children}</Modal>
  )
}

/**
 * Words that come after a press, or while a person types, above what they work on. A window stands in the middle, so it would move every
 * field and button by half of the height of these words. Here it grows upwards: what stands under the words stays where it was.
 */
export function InPlace({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const own = box.current, frame = own?.closest<HTMLElement>('.nds-modal')
    if (!own || !frame) return
    const shifted = () => Number.parseFloat(frame.style.translate.split(' ')[1] ?? '0') || 0
    const shift = (by: number) => { const to = shifted() + by; frame.style.translate = Math.abs(to) < 1 ? '' : `0 ${to}px` }
    const withWords = frame.getBoundingClientRect()
    own.style.display = 'none'
    const without = frame.getBoundingClientRect()
    own.style.display = ''
    const up = Math.min(withWords.bottom - without.bottom, Math.max(0, withWords.top - 12))
    if (up < 1) return
    shift(-up)
    return () => shift(up)
  }, [])
  return <div ref={box}>{children}</div>
}
/** What went wrong with the press, at the top of the question: it comes into sight, however far down a person had scrolled. */
export function Problem({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }) }, [])
  return <InPlace><div ref={box}><Banner tone="danger" title={title} action={action}>{children}</Banner></div></InPlace>
}

export interface Question<T> { data: T | null; error: string | null; reading: boolean; again: () => void }
/** Reads a question again whenever `key` changes; what was read before stays until the new answer is here. */
export function useQuestion<T>(key: string, ask: () => Promise<Answer<T>>): Question<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null; reading: boolean }>({ data: null, error: null, reading: true })
  const [turn, setTurn] = useState(0)
  const doer = useRef(ask)
  doer.current = ask
  useEffect(() => {
    let gone = false
    setState((old) => ({ ...old, reading: true, error: null }))
    void doer.current().then((answer) => { if (!gone) setState((old) => (answer.data !== null ? { data: answer.data, error: null, reading: false } : { data: old.data, error: answer.error, reading: false })) })
    return () => { gone = true }
  }, [key, turn])
  return { ...state, again: useCallback(() => setTurn((n) => n + 1), []) }
}
/** One press at a time: a second quick press finds the door closed before React has drawn the button grey. */
export function usePress(): { busy: boolean; run: (work: () => Promise<void>) => Promise<void> } {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const run = useCallback(async (work: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try { await work() } finally { running.current = false; setBusy(false) }
  }, [])
  return { busy, run }
}

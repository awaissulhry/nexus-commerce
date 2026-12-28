'use client'

/**
 * A window with something typed or picked in it: Escape, the cross and a press beside it do not throw that away, they ask first.
 * `Cancel` is a word that says it, so it closes at once. The question stands on top: Escape closes only the question.
 */
import { useRef, useState, type ComponentProps, type FocusEvent, type ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

type Written = HTMLInputElement | HTMLTextAreaElement
/** A box to find something, a tick or a choice holds nothing that somebody wrote. */
const isWritten = (e: EventTarget): e is Written => e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && !/^(checkbox|radio|search|button|file)$/.test(e.type) && !/^(Find|Search)\b/.test(e.getAttribute('aria-label') ?? ''))
/** Something is written in a box that is still there, and it is not what stood in it before. */
export const isTyped = (first: ReadonlyMap<Pick<Written, 'value' | 'isConnected'>, string>): boolean => [...first].some(([e, was]) => e.isConnected && e.value !== was)
/** Two states of a window: the same words, picks and numbers in the same order. */
export const sameAs = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

export interface TypedKept { /** For `onClose` of the window. */ close: () => void; /** Any other press that takes away what is written: another tab, the next line. */ before: (go: () => void, /** What is picked stays there; only what is written goes. */ writtenOnly?: boolean) => void; /** It is sent or kept now: nothing would be lost. */ saved: () => void; /** Around what stands in the window. */ watch: { className: string; onFocusCapture: (e: FocusEvent) => void }; /** Beside the window. */ ask: ReactNode }
/** `changed`: something was picked in it (what is written, this sees itself). */
export function useTypedKept(onClose: () => void, changed = false): TypedKept {
  const first = useRef(new Map<Written, string>()), [then, setThen] = useState<(() => void) | null>(null)
  const before = (go: () => void, writtenOnly = false) => ((changed && !writtenOnly) || isTyped(first.current) ? setThen(() => go) : go())
  return {
    before, close: () => before(onClose), saved: () => first.current.clear(),
    watch: { className: 'ads-as-is', onFocusCapture: (e) => { if (isWritten(e.target) && !first.current.has(e.target)) first.current.set(e.target, e.target.value) } },
    ask: then ? <Modal open onClose={() => setThen(null)} size="sm" title="Go on without saving?" footer={<><span className="ads-grow" /><Button onClick={() => { first.current.clear(); setThen(null); then() }}>Do not save</Button><Button variant="primary" onClick={() => setThen(null)}>Stay here</Button></>}>What you wrote or picked in this window is lost. Nothing else changes.</Modal> : null,
  }
}
/** A window of the design system that keeps what is typed in it. */
export function TypedModal({ changed, onClose, children, ...rest }: ComponentProps<typeof Modal> & { changed?: boolean }) {
  const kept = useTypedKept(onClose, changed)
  return <><Modal {...rest} onClose={kept.close}><div {...kept.watch}>{children}</div></Modal>{kept.ask}</>
}

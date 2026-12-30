import { useEffect } from 'react'
import { useToast } from '@nexus/ui/components'
import { seenOnly } from './seen-only'
import { seenAround, SAID_MS } from './use-said-in-sight'

/**
 * Most pages say what a press did in a line at their top ("1 rule switched on."). Somebody who pressed far down saw nothing. The line stays where it is; when it
 * stands above what the person sees, the same words are also said at the foot of the window. One place for every page (lib/undo/place.tsx).
 *
 * Only for a line that came by itself after a press: not one that belongs to a part that was opened (a tab with its own note), not one that came with the
 * page, and none below: what a press opens further down is no answer to it. A page that goes to its line by itself (lib/undo/ActLine) is waited for.
 */
const LINE = '.nds-banner'
/** An answer that comes later than this did not come from the press. */
const ANSWER_MS = 10_000
/** A page that goes to its line is there by then. */
const GOING_MS = 700

type Tone = 'info' | 'success' | 'warning' | 'danger'
const TONES: readonly Tone[] = ['success', 'warning', 'danger']
export const toneOf = (line: Pick<Element, 'classList'>): Tone => TONES.find((tone) => line.classList.contains(tone)) ?? 'info'

const flat = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim()
/** The words of a line: its title, else what stands under it; never the words of its buttons. */
export const wordsOf = (line: ParentNode): string => flat(line.querySelector('.nds-banner-title')?.textContent) || flat(line.querySelector('.nds-banner-desc')?.textContent)

/** A line that counts the time ("sent 5 s ago") says the same each second: it is said once for a press. "Saving…" and "Saved.", "2 of 5" and "5 of 5" are two. */
const TIME = /\d+(?=\s*(?:s|sec|seconds?|second[oi]|min|minutes?|minut[oi]|h|hours?|or[ae])\b)/gi
export const saysTheSame = (one: string, other: string): boolean => one.replace(TIME, '') === other.replace(TIME, '')

/** The line that came with this change, when it came alone. */
export function lineOf(change: Pick<MutationRecord, 'type' | 'target' | 'addedNodes'>): Element[] {
  const around = (change.target.nodeType === 1 ? (change.target as Element) : change.target.parentElement)?.closest(LINE)
  if (around) return [around]
  return Array.from(change.addedNodes).flatMap((node) => {
    if (node.nodeType !== 1) return []
    const part = node as Element
    if (part.matches(LINE)) return [part]
    const line = part.querySelector(LINE)
    return line && flat(line.textContent) === flat(part.textContent) ? [line] : []
  })
}

export function useSaidAbove(): void {
  const { toast } = useToast()
  useEffect(() => {
    let at = 0
    let where = ''
    const waiting = new Map<Element, ReturnType<typeof setTimeout>>()
    let last = { words: '', press: 0 }
    const press = () => {
      at = Date.now()
      where = window.location.pathname
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape' || event.ctrlKey || event.metaKey) press()
    }
    const recent = () => Date.now() - at < ANSWER_MS && where === window.location.pathname
    const look = (line: Element) => {
      waiting.delete(line)
      if (!line.isConnected || line.getClientRects().length === 0 || where !== window.location.pathname) return
      const words = wordsOf(line)
      if (!words || line.getBoundingClientRect().bottom > seenAround(line).top) return
      if (last.press === at && saysTheSame(last.words, words)) return
      last = { words, press: at }
      toast(seenOnly(words), toneOf(line), { duration: SAID_MS })
    }
    const watch = new MutationObserver((changes) => {
      if (!recent()) return
      for (const line of new Set(changes.flatMap(lineOf))) {
        clearTimeout(waiting.get(line))
        waiting.set(line, setTimeout(() => look(line), GOING_MS))
      }
    })
    watch.observe(document.body, { childList: true, characterData: true, subtree: true })
    document.addEventListener('pointerdown', press, true)
    document.addEventListener('keydown', key, true)
    return () => {
      watch.disconnect()
      for (const timer of waiting.values()) clearTimeout(timer)
      document.removeEventListener('pointerdown', press, true)
      document.removeEventListener('keydown', key, true)
    }
  }, [toast])
}

'use client'

import { useEffect, useReducer, useRef } from 'react'
import { useCardList } from '@nexus/ui/grid/card-list/index'
import { bringTable, useTableHere } from './program'

/** A field that is being typed in, or a window that is open over the list: what stands in them is not the page's yet. (A search is: its words stay.) */
const FIELD = 'textarea, select, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="search"])'
/** (The small bar of a window that was put away lies over nothing: it is not modal.) */
const windows = (): readonly Element[] => [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]
const typing = () => !!document.activeElement?.matches(FIELD)
/** How soon the table comes after the last word was typed. */
const LOOKS_MS = 300
/** One look for all parts of a page that wait for it: they turn in one step. */
const waiting = new Set<() => void>()
let looks: ReturnType<typeof setInterval> | undefined
function whenNobodyTypes(tell: () => void): () => void {
  waiting.add(tell)
  looks ??= setInterval(() => {
    if (!typing()) for (const one of [...waiting]) one()
  }, LOOKS_MS)
  return () => {
    waiting.delete(tell)
    if (waiting.size > 0) return
    clearInterval(looks)
    looks = undefined
  }
}

/**
 * Whether a list draws its cards. On a phone, always. When the phone is turned on its side, or a window is made wide, the cards stay until the table's
 * program is here and nobody types in them, and then the table stands in their place in one step; without a network they simply stay. `phone`: what the
 * list's own room says. A page that puts its own buttons in another place on a phone asks the same (`useListAsCards`), so all turns together.
 */
export function useCardsUntilTable(phone: boolean): boolean {
  const there = useTableHere()
  const [, look] = useReducer((times: number) => times + 1, 0)
  // The windows that were open when the list came: it may stand in one of them. One that opens later is over it.
  const around = useRef<readonly Element[] | null>(null)
  useEffect(() => void (around.current = windows()), [])
  const cards = useRef(phone)
  if (phone) cards.current = true
  else if (cards.current && there && !typing() && !(around.current && windows().some((one) => !around.current!.includes(one)))) cards.current = false
  const holds = !phone && cards.current
  useEffect(() => {
    if (!holds) return
    if (there) return whenNobodyTypes(look)
    const ask = () => void bringTable().catch(() => undefined)
    ask()
    window.addEventListener('online', ask)
    return () => window.removeEventListener('online', ask)
  }, [holds, there])
  return phone || holds
}

/** The same by the width of the screen, as the design system's lists decide it (`useCardList`). */
export const useListAsCards = (): boolean => useCardsUntilTable(useCardList())

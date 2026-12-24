'use client'

/**
 * Opens, moves and closes the return window in the address of the page (`?return=<id>&part=<tab>`), without asking the server for the
 * page again. The first open is a step of Back; J and K and another tab replace it. The list it was opened from stands here too.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { ReturnRow } from '@nexus/shared/returns'
import { withWindow, type WindowSpec } from '../../_area/window/windowParam'

/** `drawer` is the word the older page used: a kept link still opens its return. */
export const RETURN_WINDOW: WindowSpec = { key: 'return', tabKey: 'part', legacy: [{ key: 'drawer', resolve: 'rename' }] }
export const RETURN_TABS = ['overview', 'goods', 'money', 'messages', 'history'] as const
export type ReturnTab = (typeof RETURN_TABS)[number]
export const returnTabOf = (part: string | null | undefined): ReturnTab => ((RETURN_TABS as readonly string[]).includes(part ?? '') ? (part as ReturnTab) : 'overview')

let pushed = 0
const urlWith = (id: string | null, tab?: ReturnTab) => {
  const query = withWindow(RETURN_WINDOW, window.location.search, id, undefined, tab && tab !== 'overview' ? tab : null)
  return `${window.location.pathname}${query ? `?${query}` : ''}`
}
export function openReturn(id: string, tab: ReturnTab = 'overview'): void {
  if (new URLSearchParams(window.location.search).has(RETURN_WINDOW.key)) window.history.replaceState(null, '', urlWith(id, tab))
  else { pushed += 1; window.history.pushState(null, '', urlWith(id, tab)) }
}
export function closeReturn(): void {
  if (pushed > 0) { pushed -= 1; window.history.back(); return }
  window.history.replaceState(null, '', urlWith(null))
}
/** Back closed it: that step is gone. */
export function forgetSteps(): void { pushed = 0 }

export interface ReturnList { name: string; rows: readonly ReturnRow[]; offset?: number; total?: number }
let current: ReturnList | null = null
const listeners = new Set<() => void>()
const publish = (list: ReturnList | null) => { if (list === current) return; current = list; for (const tell of listeners) tell() }
const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell) } }
/** The list that J and K walk. */
export const useReturnList = (): ReturnList | null => useSyncExternalStore(subscribe, () => current, () => null)
export function usePublishReturnList(list: ReturnList | null): void {
  useEffect(() => { publish(list); return () => { if (current === list) publish(null) } }, [list])
}

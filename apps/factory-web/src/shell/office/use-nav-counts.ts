'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import type { AreaNav, AreaNavItem } from '@nexus/ui/patterns/shell/index'
import { browserApi } from '../../lib/api/browser'
import type { ApiClient } from '../../lib/api/client'
import { useLiveChanges } from '../../record-panels/live'

/**
 * F-SA-210 (sales page plan N1, pick P1; 12-lists-board §1.1, §1.3): the sub-sidebar's counts — today one, Sales › Incoming's
 * "N waiting on us" (GET /sales/incoming/waiting-count, B-SA-010: the rows whose next move is ours, under the reader's own walls,
 * so a person limited to some customers counts only theirs). Built like the bell (use-bell.ts): ONE light read when the shell
 * mounts, only for a person who reaches Incoming (sales.inquiries.view), then again when the live stream says a request, a
 * catalogue order or a change request moved, after a reconnect; a burst of changes is one read. An unknown count (reading,
 * failed, offline, or a reader who lists no kind) has no key, so the row shows no badge — never a guessed 0; the design system
 * draws a badge only above 0. Office shell only: never in the portal.
 *
 * owb-fl-lm9 (LM look row 28; the prototype's number on Production › Baskets board, P/ui.js pageCount 'board'): a second count, the
 * baskets on the board (GET /production/baskets/board/count: the board's columns, Ready to ship left out, under the board's own
 * brand wall), read the same way — only for a person who reaches the board (workorders.view) and only on a Production page, the one
 * place its row is drawn; again on each Production page opened (a move by hand sends no live change) and when the live stream says
 * production or a work order moved.
 */

/** The Incoming row's badge key (areas/sales/nav.ts). */
export const INCOMING_WAITING = 'sales.incoming.waiting'

/** The permission that reaches Incoming (its row's own). */
const INCOMING_VIEW = 'sales.inquiries.view'

/** The events that move the count (each names its customer: party-limited people get them too). */
export const NAV_COUNT_EVENTS: readonly string[] = Object.freeze([
  'inquiry.received',
  'inquiry.changed',
  'inquiry.closed',
  'portal_order_request.sent',
  'portal_order_request.accepted',
  'portal_order_request.refused',
  'portal_order_request.withdrawn',
  'order_change_request.asked',
  'order_change_request.withdrawn',
  'order_change_request.answered',
  'order_change_request.countered',
  'order_change_request.counter_answered',
])

/** A burst of changes is one read (a busy floor's scans: at most one board count a few seconds). */
const SETTLE_MS = 500
const BOARD_SETTLE_MS = 3000

const waitingSchema = z.object({ count: z.number().nullable(), asOf: z.string() })
export type WaitingCount = z.infer<typeof waitingSchema>

export function fetchWaitingCount(api: ApiClient, signal?: AbortSignal): Promise<WaitingCount> {
  return api.get('/sales/incoming/waiting-count', { schema: waitingSchema, signal })
}

/** The shell asks for the count only for a person who reaches Incoming. */
export const navCountsWanted = (permissions: readonly string[]): boolean => permissions.includes(INCOMING_VIEW)

/** A count by its badge key: unknown (no answer, a null count) → no key. */
const countOf = (key: string, answer: { readonly count: number | null } | null): Readonly<Record<string, number>> =>
  answer && typeof answer.count === 'number' && answer.count >= 0 ? { [key]: answer.count } : {}

/** The counts by badge key from the answer: none known (null answer or null count) → no key. */
export function navCountsOf(answer: Pick<WaitingCount, 'count'> | null): Readonly<Record<string, number>> {
  return countOf(INCOMING_WAITING, answer)
}

// ── owb-fl-lm9: Production › Baskets board's number ──
/** The Baskets board row's badge key (areas/production/nav.ts). */
export const BASKETS_ON_BOARD = 'production.baskets.onBoard'

/** The permission that reaches the Baskets board (its row's own). */
const BOARD_VIEW = 'workorders.view'

const boardCountSchema = z.object({ count: z.number(), asOf: z.string() })
export type BoardCount = z.infer<typeof boardCountSchema>

export function fetchBoardCount(api: ApiClient, signal?: AbortSignal): Promise<BoardCount> {
  return api.get('/production/baskets/board/count', { schema: boardCountSchema, signal })
}

/** The shell asks for the board's number only for a person who reaches the board, and only on a Production page (its row's place). */
export const boardCountWanted = (permissions: readonly string[], path: string): boolean => permissions.includes(BOARD_VIEW) && (path === '/production' || path.startsWith('/production/'))

/** The changes that may move a basket on or off the board: the ones the board page reads again on, help calls aside. */
export const movesTheBoard = (type: string): boolean => type.startsWith('production.') || type.startsWith('workorder.')

/** The board's number by its badge key: unknown → no key. */
export function boardCountsOf(answer: Pick<BoardCount, 'count'> | null): Readonly<Record<string, number>> {
  return countOf(BASKETS_ON_BOARD, answer)
}
// ── end owb-fl-lm9 ──

/**
 * The navigation with each counted row's screen-reader name in words ("Incoming, 3 waiting on us"), set only when its count is
 * known (factory code: the design system draws the badge from `counts`, its row takes an `ariaLabel`). `words` says the words.
 */
export function withNavCountWords(nav: AreaNav, counts: Readonly<Record<string, number>>, words: (badge: string, count: number) => string): AreaNav {
  if (Object.keys(counts).length === 0) return nav
  const row = (item: AreaNavItem): AreaNavItem => {
    const count = item.badge ? counts[item.badge] : undefined
    const named = count === undefined ? item : { ...item, ariaLabel: words(item.badge!, count) }
    return named.children ? { ...named, children: named.children.map(row) } : named
  }
  return { ...nav, areas: nav.areas.map((area) => (area.sections ? { ...area, sections: area.sections.map((section) => ({ ...section, items: section.items.map(row) })) } : area)) }
}

/** No count known (one object, so a count that stays unknown draws nothing again). */
const NONE: Readonly<Record<string, number>> = Object.freeze({})

/**
 * One count: one light read when it is wanted (again when `again` changes), again on a change `moves` names and after a reconnect;
 * the first change of a burst starts the wait and the rest join it, so a steady stream is one read a `settleMs`. Unknown (reading,
 * failed, offline, not wanted) → no key.
 */
function useCount(enabled: boolean, again: string, read: () => Promise<Readonly<Record<string, number>>>, moves: (type: string) => boolean, settleMs: number): Readonly<Record<string, number>> {
  const [counts, setCounts] = useState<Readonly<Record<string, number>>>(NONE)
  const seq = useRef(0)
  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const answer = await read()
      if (mine === seq.current) setCounts(answer)
    } catch {
      // Unknown: no badge (never a guessed 0).
      if (mine === seq.current) setCounts(NONE)
    }
  }, [read])

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])
  const soon = useCallback(() => {
    if (timer.current) return
    timer.current = setTimeout(() => {
      timer.current = null
      void load()
    }, settleMs)
  }, [load, settleMs])
  useEffect(() => stop, [stop])

  useEffect(() => {
    if (enabled) void load()
    else {
      // An answer still on its way is not kept.
      seq.current++
      stop()
      setCounts(NONE)
    }
  }, [enabled, again, load, stop])
  useLiveChanges({ onChange: (change) => moves(change.type) && soon(), onReconnect: soon }, enabled)
  // Offline: the count may be old — no badge until the stream is back (the reconnect reads it again).
  useEffect(() => {
    if (!enabled) return
    const offline = () => setCounts(NONE)
    window.addEventListener('offline', offline)
    return () => window.removeEventListener('offline', offline)
  }, [enabled])

  return enabled ? counts : NONE
}

const movesIncoming = (type: string): boolean => NAV_COUNT_EVENTS.includes(type)

/** The shell's counts (see the file's head): Incoming's, and on a Production page the Baskets board's. `path`: the page's company-free address. */
export function useNavCounts(company: string, permissions: readonly string[], path: string): Readonly<Record<string, number>> {
  const api = useMemo(() => browserApi({ company }), [company])
  const readIncoming = useCallback(async () => navCountsOf(await fetchWaitingCount(api)), [api])
  const readBoard = useCallback(async () => boardCountsOf(await fetchBoardCount(api)), [api])
  const incoming = useCount(navCountsWanted(permissions), '', readIncoming, movesIncoming, SETTLE_MS)
  const boardWanted = boardCountWanted(permissions, path)
  const board = useCount(boardWanted, boardWanted ? path : '', readBoard, movesTheBoard, BOARD_SETTLE_MS)
  return useMemo(() => ({ ...incoming, ...board }), [incoming, board])
}

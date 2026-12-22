'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import type { AreaNav, AreaNavItem } from '@nexus/ui/patterns/shell/index'
import { browserApi } from '../../lib/api/browser'
import type { ApiClient } from '../../lib/api/client'
import type { Translate } from '../../lib/i18n/messages'
import { useLiveChanges } from '../../record-panels/live'

/**
 * F-SA-210 (sales page plan N1, pick P1; 12-lists-board §1.1, §1.3): the sub-sidebar's counts. Built like the bell (use-bell.ts): ONE
 * light read when the shell mounts, then again when the live stream says something the counts follow moved, after a reconnect; a burst
 * of changes is one read. An unknown count (reading, failed, offline, or a reader without the page's right) has no key, so the row shows
 * no badge — never a guessed 0; the design system draws a badge only above 0. Office shell only: never in the portal.
 *
 * owr-b-4 (order workflow, the rest; R2 § 3 C1–C2, coverage O1; prototype ui.js `pageCount` + `railHTML`): the menu's numbers come from
 * ONE read, `GET /shell/nav-counts` (apps/factory-api platform/shell/nav-counts.ts) — each key only for a reader who holds that page's
 * right, counted under the page's own walls, equal to what the page lists by default: Orders (the sheet's "all") · Incoming ("N waiting
 * on us"; also the Sales rail's number, areas/sales/nav.ts) · Teams (orders with no team yet, of the shell's site) · Order structures
 * (rules never used) · Ready to ship · Our warehouses (shipments at our warehouse) · Finance › Prices by customer (the "not equal" lines,
 * S4's count; absent until owr-s4-2). Plain numbers: the design's colours wait for owr-b-7 (the DS badge has no tone yet). Read again
 * on the live changes `movesTheCounts` names, after a reconnect, on the tab's fallback poll while the stream is down and on the frame's
 * Retry (the bus's read-again) — gh-b-17 (glitch hunt 12-07, S4's speed sweep row 8): never because another page opened (the read is 11
 * queries; before, every page change read it, for Teams and Order structures, which changed without a live change — `readsTheCountsAgain`).
 * gh-b-27: their writes now send one (production.order_teams_changed, production.order_structure_changed: NAV_COUNT_EVENTS). Was
 * Incoming's own read (GET /sales/incoming/waiting-count, F-SA-210): its number now comes in the shell's read.
 *
 * owb-fl-lm9 (LM look row 28; the prototype's number on Production › Baskets board, P/ui.js pageCount 'board'): the baskets on the board
 * keep their own read (GET /production/baskets/board/count: the board's columns, Ready to ship left out, under the board's own brand
 * wall) — only for a person who reaches the board (workorders.view) and only on a Production page, the one place its row is drawn;
 * again on each Production page opened (a move by hand sends no live change) and when the live stream says production or a work order
 * moved.
 */

// The badge keys the nav rows name (each area's nav.ts), one per counted page.
/** The Incoming row's badge key (areas/sales/nav.ts) — and the Sales area's (the rail). */
export const INCOMING_WAITING = 'sales.incoming.waiting'
/** owr-b-4: Sales › Orders. */
export const ORDERS_ALL = 'sales.orders.all'
/** owr-b-4: Production › Teams. */
export const TEAMS_NO_TEAM = 'production.teams.noTeam'
/** owr-b-4: Production › Order structures. */
export const STRUCTURES_NEVER_USED = 'production.orderStructures.neverUsed'
/** owr-b-4: Shipping › Ready to ship. */
export const READY_TO_SHIP = 'shipping.readyToShip.ready'
/** owr-b-4: Shipping › Our warehouses. */
export const AT_OUR_WAREHOUSE = 'shipping.ourWarehouses.atWarehouse'
/** owr-b-4: Finance › Prices by customer. */
export const PRICES_NOT_EQUAL = 'finance.prices.notEqual'

/** owr-b-4: the shell read's keys → the nav rows' badge keys. */
export const NAV_COUNT_BADGES = Object.freeze({
  orders: ORDERS_ALL,
  incoming: INCOMING_WAITING,
  teams: TEAMS_NO_TEAM,
  orderStructures: STRUCTURES_NEVER_USED,
  readyToShip: READY_TO_SHIP,
  ourWarehouses: AT_OUR_WAREHOUSE,
  pricesNotEqual: PRICES_NOT_EQUAL,
} as const)
export type NavCountKey = keyof typeof NAV_COUNT_BADGES

/** owr-b-4: each badge's words for a screen reader ("Incoming, 3 to answer"), message keys of `shell` (plural forms). */
export const NAV_COUNT_WORDS: Readonly<Record<string, string>> = Object.freeze({
  [INCOMING_WAITING]: 'nav.sales.incomingWaiting',
  [ORDERS_ALL]: 'nav.sales.ordersCount',
  [TEAMS_NO_TEAM]: 'nav.production.teamsNoTeam',
  [STRUCTURES_NEVER_USED]: 'nav.production.orderStructuresNeverUsed',
  [READY_TO_SHIP]: 'nav.shipping.readyToShipCount',
  [AT_OUR_WAREHOUSE]: 'nav.shipping.ourWarehousesCount',
  [PRICES_NOT_EQUAL]: 'nav.finance.pricesNotEqual',
})

/**
 * The rights that give the shell read a key (the counted pages' own; apps/factory-api platform/shell/nav-counts.ts). Finance › Prices
 * needs both of its rights (pricelists.view AND the price grain), so it is asked apart (`navCountsWanted`).
 */
const COUNTED_RIGHTS: readonly string[] = Object.freeze(['orders.view', 'orders.view.own', 'sales.inquiries.view', 'workorders.view', 'production.structures.manage', 'production.structures.rules', 'shipping.view'])

/** The events that move a count (each names its customer: party-limited people get them too). F-SA-210's for Incoming. */
export const NAV_COUNT_EVENTS: readonly string[] = Object.freeze([
  'inquiry.received',
  'inquiry.changed',
  'inquiry.closed',
  'portal_order_request.sent',
  'portal_order_request.accepted',
  'portal_order_request.refused',
  'portal_order_request.open_again',
  'portal_order_request.withdrawn',
  'order_change_request.asked',
  'order_change_request.withdrawn',
  'order_change_request.answered',
  'order_change_request.countered',
  'order_change_request.counter_answered',
  // gh-b-27 (glitch hunt 12-07): Teams (an order's teams given, by hand or by its structures) and Order structures (a structure or a
  // rule changed: which rules are "Never used"); a structure, a move of the rules and a rule of any customer name no customer, so
  // they reach people of every customer only (factory-domain events/live.ts).
  'production.order_teams_changed',
  'production.order_structure_changed',
])

/**
 * owr-b-4: the families of changes that may move Orders, Teams (an order Confirmed or in production), Ready to ship, Our warehouses or
 * Prices (a sales order's or a shipment's change, a portal order request's), beside Incoming's events. A floor scan or a basket move is
 * none of them (the Baskets board's own read follows those).
 */
const COUNT_FAMILIES: readonly string[] = Object.freeze(['sales_order.', 'portal_order_request.', 'shipment.'])

/** A burst of changes is one read (a busy floor's scans: at most one board count a few seconds). */
const SETTLE_MS = 500
const BOARD_SETTLE_MS = 3000

const count = z.number().int().min(0).optional()
const navCountsSchema = z.object({ orders: count, incoming: count, teams: count, orderStructures: count, readyToShip: count, ourWarehouses: count, pricesNotEqual: count })
export type NavCountsAnswer = z.infer<typeof navCountsSchema>

/** owr-b-4: GET /shell/nav-counts — `siteId` the shell's site (Teams counts its board), none for all sites. */
export function fetchNavCounts(api: ApiClient, siteId: string | null, signal?: AbortSignal): Promise<NavCountsAnswer> {
  return api.get('/shell/nav-counts', { query: siteId ? { siteId } : {}, schema: navCountsSchema, signal })
}

/** The shell asks only a person who holds a counted page's right (else the answer could hold no key). */
export const navCountsWanted = (permissions: readonly string[]): boolean =>
  COUNTED_RIGHTS.some((right) => permissions.includes(right)) || (permissions.includes('pricelists.view') && permissions.includes('money.price'))

/** The changes the shell read follows: Incoming's events, an order's teams and the order structures (gh-b-27), and the order, request and shipment families. */
export const movesTheCounts = (type: string): boolean => NAV_COUNT_EVENTS.includes(type) || COUNT_FAMILIES.some((family) => type.startsWith(family))

/** A count by its badge key: unknown (no answer, a null count) → no key. */
const countOf = (key: string, answer: { readonly count: number | null } | null): Readonly<Record<string, number>> =>
  answer && typeof answer.count === 'number' && answer.count >= 0 ? { [key]: answer.count } : {}

/** owr-b-4: the counts by badge key from the shell read's answer: a key the answer lacks (or a null answer) → no key, so no badge. */
export function navCountsOf(answer: NavCountsAnswer | null): Readonly<Record<string, number>> {
  if (!answer) return {}
  const counts: Record<string, number> = {}
  for (const [key, badge] of Object.entries(NAV_COUNT_BADGES) as [NavCountKey, string][]) {
    const value = answer[key]
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) counts[badge] = value
  }
  return counts
}

// ── FR-12 (R2 #20): a counted row's door ──
/**
 * FR-12 (R2 #20) — the Incoming row's number (and the Sales rail's: the same key) is exactly Incoming's "To answer" rows: requests New or
 * In progress, portal orders sent, change requests open (factory-domain sales/incoming/rules.ts TO_ANSWER = the API's `waitingCount`).
 * The page's five design tiles hold no such number, so the rail said 7 and the page none. While the number shows (above 0), the row
 * opens Incoming at those rows (`?tile=TO_ANSWER`, the saved row "To answer" with its chip): the menu's number is the number of rows
 * the page lists. Without a number, Incoming as it opens by itself. Only the row's LINK changes: its address (the lit row, the crumbs,
 * the page's name, the pages a person may open, the palette) stays `/sales/incoming`. No new tile: the design's five stay.
 *
 * A reader of the orders needs no such door: Incoming opens for them on the sent orders with a line for the other requests, and that card says
 * the same number (`unless`: the count only they get). The page of a reader without the orders is the list itself.
 */
export const NAV_COUNT_DOORS: Readonly<Record<string, { readonly badge: string; readonly door: string; readonly unless: string }>> = Object.freeze({
  '/sales/incoming': { badge: INCOMING_WAITING, door: '/sales/incoming?tile=TO_ANSWER', unless: ORDERS_ALL },
})

/** The address a sub-sidebar row's link opens: its counted door while its number shows (above 0), else the row's own address. */
export function navRowDoorOf(address: string, count: (badge: string) => number | undefined): string {
  const door = NAV_COUNT_DOORS[address]
  if (door && count(door.unless) !== undefined) return address
  const shown = door ? count(door.badge) : undefined
  return door && shown !== undefined && shown > 0 ? door.door : address
}
// ── end FR-12 ──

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

// ── gh-b-17 (glitch hunt 12-07, S4's speed sweep row 8 "Shell"): what reads a count again once it is read ──
/**
 * `page`: another page opened; `change`: a live change of that type; `resync`: the bus's read-again (shell/live/bus.ts `onResync`) — the
 * stream back after a break, the tab's fallback poll while it is down (every 30 s), the frame's Retry.
 */
export type CountCause = { readonly kind: 'page' } | { readonly kind: 'change'; readonly type: string } | { readonly kind: 'resync' }

/**
 * The menu's numbers (the shell read, 11 queries): a live change `movesTheCounts` names and the bus's read-again — never a page opened
 * alone (another company or site is another read: the hook's own inputs).
 */
export const readsTheCountsAgain = (cause: CountCause): boolean => cause.kind === 'resync' || (cause.kind === 'change' && movesTheCounts(cause.type))

/** The Baskets board's number: also on each Production page opened (a move by hand sends no live change), as before. */
export const readsTheBoardAgain = (cause: CountCause): boolean => cause.kind !== 'change' || movesTheBoard(cause.type)
// ── end gh-b-17 ──

/**
 * The navigation with each counted row's screen-reader name in words ("Incoming, 3 to answer"), set only when its count is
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
 * One count: one light read when it is wanted (again when its read changes: another company or site), then again on what `reads`
 * names (gh-b-17): another page opened (`path`), a live change, the bus's read-again (a reconnect, the fallback poll, Retry); the first
 * change of a burst starts the wait and the rest join it, so a steady stream is one read a `settleMs`. Unknown (reading, failed,
 * offline, not wanted) → no key.
 */
function useCount(enabled: boolean, path: string, read: () => Promise<Readonly<Record<string, number>>>, reads: (cause: CountCause) => boolean, settleMs: number): Readonly<Record<string, number>> {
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

  // gh-b-17: a page opened reads again only a count that follows the page; for any other the key stays the same.
  const again = enabled && reads({ kind: 'page' }) ? path : ''
  useEffect(() => {
    if (enabled) void load()
    else {
      // An answer still on its way is not kept.
      seq.current++
      stop()
      setCounts(NONE)
    }
  }, [enabled, again, load, stop])
  useLiveChanges({ onChange: (change) => reads({ kind: 'change', type: change.type }) && soon(), onReconnect: () => reads({ kind: 'resync' }) && soon() }, enabled)
  // Offline: the count may be old — no badge until the stream is back (the reconnect reads it again).
  useEffect(() => {
    if (!enabled) return
    const offline = () => setCounts(NONE)
    window.addEventListener('offline', offline)
    return () => window.removeEventListener('offline', offline)
  }, [enabled])

  return enabled ? counts : NONE
}

/**
 * The shell's counts (see the file's head): the menu's numbers (one read), and on a Production page the Baskets board's. `path`: the
 * page's company-free address; `siteId`: the shell's site (null: all sites).
 */
export function useNavCounts(company: string, permissions: readonly string[], path: string, siteId: string | null = null): Readonly<Record<string, number>> {
  const api = useMemo(() => browserApi({ company }), [company])
  const readMenu = useCallback(async () => navCountsOf(await fetchNavCounts(api, siteId)), [api, siteId])
  const readBoard = useCallback(async () => boardCountsOf(await fetchBoardCount(api)), [api])
  const wanted = navCountsWanted(permissions)
  const menu = useCount(wanted, path, readMenu, readsTheCountsAgain, SETTLE_MS)
  const boardWanted = boardCountWanted(permissions, path)
  const board = useCount(boardWanted, path, readBoard, readsTheBoardAgain, BOARD_SETTLE_MS)
  return useMemo(() => ({ ...menu, ...board }), [menu, board])
}

/** owr-b-4: a counted row's words for a screen reader, by its badge key (`t` = the `shell` namespace). */
export function navCountWordsOf(t: Translate): (badge: string, count: number) => string {
  return (badge, count) => {
    const key = badge === BASKETS_ON_BOARD ? 'nav.production.basketsOnBoard' : NAV_COUNT_WORDS[badge]
    return key ? t(key, { count }) : String(count)
  }
}

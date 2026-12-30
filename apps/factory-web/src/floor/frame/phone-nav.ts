/**
 * owb-fl-lm1 (look match; P/floor.js floorApp: `fl-top`, `fl-nav`, `fl-bottom`) — the phone's floor pages, without React: which pages
 * the bar holds for a worker and for a team leader, which one a path marks, and whether the head shows "‹ Back".
 *
 *   worker        Baskets · Scan · Me                 (PC tab row: + Chains when the device stands on a chain)
 *   team leader   Baskets · Board · Scan · Me         (PC tab row: Baskets · Baskets board · Scan · Chains · Me)
 *
 * owr-s5-3 (D13; P/floor.js:112 `['chat','chat','msg']`): Chat before Me in the bar and the tab row ONLY while the site's FLOOR_CHAT gate
 * is ON (`chat`: the device's unread; null: OFF or not read yet — no tab, today's bar). The phone bar never holds Chains (the proto's bottom bar leaves it out; the home's Chains part opens it).
 * A basket page marks the page it was opened from and shows Back; any other page outside the bar shows Back and marks none.
 * The phone frame stands on a device of the basket world of a person who scans (production.scan, lead settle 9): a PHONE on every page
 * but sign-in, the worker notice, enrolment and the line TV; owr-s5-4 (R6 D8; design § 6 "One layout … Tablet: two columns"): a
 * STATION tablet at a production station on the basket pages only (Baskets, a basket, Board, Scan, Chains, Me) — its task pages
 * (Operation: the station's timing and crews; every other tile) keep today's frame with its Home and operator menu. The frame is the
 * same; its width makes the tablet's two columns (the tab row at 760 px, the cards side by side, a basket in two columns at 900 px).
 */

export const PHONE_PAGES = ['home', 'board', 'scan', 'chains', 'chat', 'me'] as const
export type PhonePage = (typeof PHONE_PAGES)[number]

export const PHONE_PATHS: Readonly<Record<PhonePage, string>> = Object.freeze({ home: '/floor', board: '/floor/board', scan: '/floor/scan', chains: '/floor/chains', chat: '/floor/chat', me: '/floor/me' })

/** The pages that never take the phone frame: who is this, the notice to read first, setting the device up, a line TV. */
const OUTSIDE = ['/floor/sign-in', '/floor/notice', '/floor/enrol', '/floor/display']

/**
 * owr-s5-4 (R6 D8): the production stations whose tablets open the basket screens — the modes owb-fl5's Baskets tile had (the tile is
 * gone: these tablets open the basket home at /floor). A warehouse tablet, a line tablet and a line TV keep today's screens.
 */
export const BASKET_STATION_MODES = ['sewing', 'cutting', 'packing', 'inspection'] as const

/** Does this device open the basket screens? A PHONE; a STATION tablet at a production station (`stationMode`: floor/model.ts modeOf). */
export function basketDeviceOn(mode: string | null | undefined, stationMode?: string | null): boolean {
  if (mode === 'PHONE') return true
  return mode === 'STATION' && typeof stationMode === 'string' && (BASKET_STATION_MODES as readonly string[]).includes(stationMode)
}

export interface PhoneNav {
  /** The PC tab row (a frame 760 px wide or more). */
  readonly tabs: readonly PhonePage[]
  /** The phone's bottom bar (under 760 px). */
  readonly bar: readonly PhonePage[]
  /** owr-s5-3: the Chat tab's number (the device's unread; 0: no number). */
  readonly chatUnread?: number
  /** The page marked in the bar and the tab row; null: none (a task page). */
  readonly current: PhonePage | null
  /** "‹ Back" in the head: on every page the bar does not hold. */
  readonly back: boolean
}

/** The bar page a path is, or null. */
export function phonePageOf(path: string): PhonePage | null {
  const clean = path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/floor'
  return PHONE_PAGES.find((page) => PHONE_PATHS[page] === clean) ?? null
}

export const isBasketPath = (path: string): boolean => /^\/floor\/basket\/[^/]+/.test(path)

/** Does this page take the phone frame? `stationMode`: the tablet's station's mode (floor/model.ts modeOf); a phone needs none. */
export function phoneFrameOn(input: { readonly mode: string | null | undefined; readonly stationMode?: string | null; readonly signedIn: boolean; readonly pinMustChange: boolean; readonly permissions: readonly string[]; readonly path: string }): boolean {
  if (!basketDeviceOn(input.mode, input.stationMode) || !input.signedIn || input.pinMustChange || !input.permissions.includes('production.scan')) return false
  // owr-s5-4: a tablet takes it on the basket pages only; its task pages keep today's frame (Operation's timing and crews, the menu).
  if (input.mode !== 'PHONE') return phonePageOf(input.path) !== null || isBasketPath(input.path)
  return !OUTSIDE.some((path) => input.path === path || input.path.startsWith(`${path}/`))
}

/**
 * The bar of this person on this page. `leader`: floor.lead. `onChain`: the device stands on a chain (its line). `from`: the bar page
 * last opened (a basket page marks it; Back goes there). `chat` (owr-s5-3): null / absent while the gate is not ON, else the unread.
 */
export function phoneNavOf(input: { readonly leader: boolean; readonly onChain: boolean; readonly path: string; readonly from: PhonePage | null; readonly chat?: number | null }): PhoneNav {
  const chat = typeof input.chat === 'number'
  const tabs: PhonePage[] = ['home', ...(input.leader ? (['board'] as const) : []), 'scan', ...(input.leader || input.onChain ? (['chains'] as const) : []), ...(chat ? (['chat'] as const) : []), 'me']
  const bar = tabs.filter((page) => page !== 'chains')
  const page = phonePageOf(input.path)
  const current = page ?? (isBasketPath(input.path) ? (input.from && tabs.includes(input.from) ? input.from : 'home') : null)
  return { tabs, bar, current, back: page === null, ...(chat ? { chatUnread: Math.max(0, input.chat ?? 0) } : {}) }
}

/** Where Back goes: the bar page this one was opened from, else the basket home. */
export const backPathOf = (from: PhonePage | null): string => PHONE_PATHS[from ?? 'home']

/** The pages where the Undo bar never stands (P/fsteps.js fundoBar): Me, Scan, Chains and (owr-s5-3) Chat — nothing there was just moved. */
const NO_UNDO: readonly PhonePage[] = ['me', 'scan', 'chains', 'chat']

/** Does the Undo bar stand on this page? */
export const undoShownOn = (path: string): boolean => !NO_UNDO.includes(phonePageOf(path) ?? 'home')

/**
 * Does "All used?" stand on this page? On a phone it is the first card of the basket list, where a Done leads: at the foot, with the Undo bar and Start,
 * it took most of the glass. A wider glass has room for it at the foot, wherever the Undo bar stands.
 */
export const usedShownOn = (path: string, onPhone: boolean): boolean => (onPhone ? phonePageOf(path) === 'home' : undoShownOn(path))

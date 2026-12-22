import { createContext, useContext, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react'
import type { MenuItemDef } from '@nexus/ui/components'

/**
 * owr-s1-4 step 4.2 (design § 5d "the panel's head is ONE row"; prototype chat.js `chatConversation` :121-124, `headBtn` :118) — a thread
 * drawn INSIDE the chat panel: its head joins the panel's head as ONE row (back · the picture + title + sub as ONE button · the thread's
 * tools · Open the order · close), and a bubble's face and coloured name open the person's profile. Null everywhere else (a page, a
 * window, Incoming's pane): every head and bubble is today's, node for node.
 *
 * Two ways a thread reaches the panel:
 *   - the panel draws it itself (another chat of the list; the portal's chat): `PanelPlaceContext` around it;
 *   - the office record frame PORTALS the page's own thread into the panel's record host (RecordFrame, owr-b-3 item 4): React context
 *     then comes from the page, not the panel, so the office host provides `PanelHostContext` around the whole office and the thread's
 *     column asks `useHostedPanelPlace(ref)` whether its element sits inside the host (the held copy, hidden in the page, does not).
 */
export interface PanelPlace {
  readonly door: 'office' | 'portal' | 'floor'
  /** The chat's title ("SO-2026-0142 · Race suits 2027", "Seed Racing · General"). */
  readonly title: string
  /** The sub line ("Brand Alpha · In production"); null: none. */
  readonly sub: string | null
  /** The 40 px picture (order picture, group tile, General letters). */
  readonly picture: ReactNode
  /** Null: the list stands beside the chat (the big view). */
  readonly onBack: (() => void) | null
  /** Close the panel; null on the floor (its Chat is a page). */
  readonly onClose: (() => void) | null
  /** The title block opens the chat info; null while the profile part is not built (then plain words, no button). */
  readonly onInfo: (() => void) | null
  /** A face or coloured name opens that person (a Face.key); null: faces are no buttons. */
  readonly onPerson: ((faceKey: string) => void) | null
  /**
   * The panel's own Search in this chat (the `find` view; owr-s1-14: the office's too, look r26); null: none (the floor's page gives its
   * own). Outside the panel the office head keeps its own inline search.
   */
  readonly onFind: (() => void) | null
  /** owr-s1-14 (prototype chat.js:121 `aria-pressed="${!!c.find}"`, app.js:113 `chatFindOpen` toggles): the `find` view is on screen. */
  readonly finding?: boolean
  /** An order chat's page ("Open the order", ShoppingBag); null for General, a group, a record that is no order. */
  readonly openHref: string | null
  /** A plain click on Open the order goes through the app's router (absent: the link loads the page). */
  readonly onNavigate?: (href: string) => void
  /** The panel is under 400 px wide. owr-s1-13: the office head no longer reads it (its Files and ⓘ are ⋮ rows at every width). */
  readonly narrow: boolean
  /**
   * owr-s5-3 (lead 68, decision A; additive): the host's own words for the head's back, Search and open buttons — the floor's Chat page in
   * the floor's language (Urdu too; the panel's catalogue has none). Absent: the panel's words, as before.
   */
  readonly words?: { readonly back: string; readonly search: string; readonly open: string }
  /** Session 5 N23: what stands under the head of a chat with the floor — who is in it and the banner (lib/chat-panel/bridge). Absent: nothing. */
  readonly band?: ReactNode
  /**
   * Session 5 N23: the chat is one the office opened with the floor. The office's thread draws "Close the chat" / "Open again" in its head
   * and the floor people's real names (`names`, by face key; empty where the reader may not read them); `mine`: the reader opened it (they
   * may close it without threads.manage); `roomy`: the box has room for its long words (the panel is 480 or wider). Absent: any other chat.
   */
  readonly bridge?: { readonly names: ReadonlyMap<string, { readonly name: string; readonly shownName: string }>; readonly mine: boolean; readonly roomy?: boolean }
  /** The open button's icon (the floor: Package for "Open the basket"). Absent: ShoppingBag ("Open the order"), as before. */
  readonly openIcon?: ReactNode
}

export const PanelPlaceContext = createContext<PanelPlace | null>(null)

/** The office's host: the panel's record host element and the place of the chat it shows (for the frame's portaled thread). */
export interface PanelHost {
  readonly host: HTMLElement | null
  readonly place: PanelPlace | null
}

export const PanelHostContext = createContext<PanelHost | null>(null)

/** The panel place of the thread being drawn (null: not in the chat panel). */
export function usePanelPlace(): PanelPlace | null {
  return useContext(PanelPlaceContext)
}

/**
 * For a thread's column (the element `ref` names): the place handed down directly, else the office host's place while the element sits
 * inside the host's element (the frame portaled it there). Read after layout, before paint; never on the server (no portal there).
 */
export function useHostedPanelPlace(ref: RefObject<Element | null>): PanelPlace | null {
  const direct = useContext(PanelPlaceContext)
  const hosted = useContext(PanelHostContext)
  const [inside, setInside] = useState(false)
  const host = hosted?.host ?? null
  useLayoutEffect(() => {
    const node = ref.current
    const next = Boolean(host && node && host.contains(node))
    setInside((was) => (was === next ? was : next))
  })
  return direct ?? (inside ? (hosted?.place ?? null) : null)
}

/**
 * The record page's pick (ThreadPick: This order · General · All of <Customer> · project · work order) as rows of the head's ⋮ in the
 * panel (lead 68: a "Chat of" group at the top of the ⋮), with the pick's second select and its quieter note drawn under the head.
 * ThreadPick provides it; null without a pick (one thread alone needs none).
 */
export interface PickRows {
  /** The group's heading words ("Chat of"). */
  readonly heading: string
  readonly items: readonly MenuItemDef[]
  readonly extra: ReactNode
  readonly note: string | null
  /** The picked thread is office only (a work order's notes): the head shows a lock by its title (never told by colour alone). */
  readonly office: boolean
}

export const PickRowsContext = createContext<PickRows | null>(null)

export function usePickRows(): PickRows | null {
  return useContext(PickRowsContext)
}

/** The ⋮ rows in the panel: the pick's "Chat of" group first (heading, rows, a separator), then the head's own rows. */
export function withPickRows(pick: PickRows | null, items: readonly MenuItemDef[]): MenuItemDef[] {
  if (!pick || pick.items.length === 0) return [...items]
  return [{ id: 'chat-of-heading', heading: true, label: pick.heading }, ...pick.items, ...(items.length > 0 ? [{ id: 'sep-chat-of', separator: true } as MenuItemDef] : []), ...items]
}

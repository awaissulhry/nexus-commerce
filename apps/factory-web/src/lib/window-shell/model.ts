/**
 * owb-b5 (w5.3; design plan § 5zd "windows with every option", § 5s alignment, § 5y "the page follows its room"; word table: Cancel ·
 * Close) — the ONE window frame's rules, without a screen. Pure. Owner after the base: S2.
 *
 * - A window is a centred DS dialog: its name, a body that scrolls, and its foot FIXED at the bottom (the DS Modal's footer stays
 *   outside the scrolling body). On a phone (under 720 px of screen) it is a bottom sheet (the DS Modal's `sheet`).
 * - The foot: other doors at its left · the way out · the window's ONE act last. A window that acts says **Cancel**; a window that
 *   only shows (or whose act is done) says **Close** (the design's word table).
 * - Keys: ⌘ Enter (Ctrl Enter) does the act when nothing holds it; Escape is the way out (Cancel or Close: the DS Modal's own Escape
 *   calls the same `onClose`).
 * - The room (room.css): a narrow-screen rule has its narrow-ROOM twin at the same number; a table keeps its smallest width and
 *   scrolls inside its card; one button height in a title bar. A part that must know its room in code measures it with
 *   `useRoomWidth(roomOf, …)` (lib/order-cells/use-room-width.ts) — no second hook.
 */

/** Under this screen width a window is a bottom sheet (the DS Modal's `sheet`: the BottomBar's breakpoint). */
export const WINDOW_SHEET_BELOW = 720

/**
 * owb-of-lm6 (prototype ui.js modalShell + M_ICON): the tones a window's head tile may take — the ten DS group tones
 * (`--nds-grid-tone-<tone>-{bg,fg}`, light and dark), as a department or a section mark draws them.
 */
export const WINDOW_TONES = ['slate', 'blue', 'emerald', 'yellow', 'orange', 'red', 'violet', 'pink', 'cyan', 'purple'] as const
export type WindowTone = (typeof WINDOW_TONES)[number]

/** The way out of a window: Cancel when it acts, Close when it only shows. */
export type WindowLeave = 'cancel' | 'close'

/**
 * A part of the foot, left to right: the host's other doors, the gap, the way out, the act.
 * owr-b-18 (18.4): `beside` — the host's door right beside the act (between the way out and the act).
 * owr-b-23 (S3's ask, LF2/shared-asks.md 2026-11-30 20:05): `before` — the host's door on the right BEFORE the way out (after the gap).
 */
export type FootPart = 'more' | 'grow' | 'before' | 'leave' | 'beside' | 'act'

export interface WindowFoot {
  readonly leave: WindowLeave
  /** The parts in their order (the act last: the primary sits at the right, and on a phone sheet at the thumb). */
  readonly parts: readonly FootPart[]
}

/**
 * The foot of a window from what it has: an act or not, other doors or not.
 * owr-b-18 (18.3; prototype js/ship.js:186): `leaveButton: false` leaves the way-out button (Cancel / Close) out of the foot — the
 * design's feet that hold their acts only; the window still closes by Escape, the head's × and the backdrop (the DS Modal's own).
 * Absent or true: the foot as before.
 * owr-b-18 (18.4; prototype js/ship.js:186 `btn(Mark as packed) + btn(Ship it now, primary)` in `.mfoot`, css/base.css:222
 * `justify-content:flex-end`, css/v2.css:851 `gap:10px`): `beside: true` puts the host's door right beside the act, on the right — not at
 * the foot's left as the other doors (`more`). Absent or false: the foot as before.
 * owr-b-23 (prototype js/rules.js:168, the open structure's foot `Close this structure · Copy ‖ New rule with it… · Cancel · Save the
 * structure`): `before: true` puts the host's door on the right, right after the gap and BEFORE the way out. Absent or false: as before.
 */
export function windowFootOf(input: { readonly acts: boolean; readonly more: boolean; readonly leaveButton?: boolean; readonly beside?: boolean; readonly before?: boolean }): WindowFoot {
  const leave: WindowLeave = input.acts ? 'cancel' : 'close'
  const parts: FootPart[] = []
  if (input.more) parts.push('more')
  parts.push('grow')
  if (input.before) parts.push('before')
  if (input.leaveButton !== false) parts.push('leave')
  if (input.beside) parts.push('beside')
  if (input.acts) parts.push('act')
  return { leave, parts }
}

/** owr-b-18 (18.3): a foot with something to press is drawn; one left with only its gap is not (the design draws no empty foot). */
export function windowFootShown(foot: WindowFoot): boolean {
  return foot.parts.some((part) => part !== 'grow')
}

// ── owr-b-18 (18.1) the design's window widths (window-width.css holds the same numbers; a test pins them equal) ──────────────────

/**
 * The widths the design draws an office or portal window at (prototype `css/base.css:219` `.modal{width:min(var(--mw,560px),…)}`, each
 * window's `--mw`) that the DS sizes (sm 440 · md 560 · lg 660 · xl 920) do not have: 520 `.paymodal` (v2.css:852) · 760 `.sendmodal`
 * (v2.css:869, after `.wide`) · 780 `.tmmodal` (v2.css:1115) · 860 `.wide` (v2.css:408) · 880 `.oemodal` (v2.css:1120) · 980 `.rbmodal`
 * (v2.css:993) · 1180 `.mkmodal` (v2.css:733) · 800 "Move 3 orders to a step" (owner round 2026-12-17, Session 3 design.html, picture 19). The design's default 560 is the DS `md`; the floor's 640 (v2.css:413) is floor.css's own.
 */
export const WINDOW_WIDTHS = [520, 760, 780, 800, 860, 880, 980, 1180] as const
export type WindowWidth = (typeof WINDOW_WIDTHS)[number]

/** The class a design width puts on the window (window-width.css: from 720 px; under it every window is the phone's bottom sheet). */
export function windowWidthClass(width: WindowWidth): string {
  return `fw-win-w${width}`
}

/** The window's own class with its design width's class after it; without a width, the window's own class untouched. */
export function classWithWidth(className: string | undefined, width: WindowWidth | undefined): string | undefined {
  if (width === undefined) return className
  return className ? `${className} ${windowWidthClass(width)}` : windowWidthClass(width)
}

/** What a key does in a window: the act, the way out, or nothing. */
export type WindowKey = 'act' | 'leave' | null

export interface WindowKeyEvent {
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  /** A key that ends a composition (an IME) is not a command. */
  readonly isComposing?: boolean
  /** The key is held down: this is not a new press. */
  readonly repeat?: boolean
}

/**
 * ⌘ Enter or Ctrl Enter → the act, only while the window acts and nothing holds or runs it; Escape → the way out (Cancel / Close).
 * Alt is never part of it; any other key does nothing here (Enter alone stays the focused control's own).
 */
export function windowKeyOf(event: WindowKeyEvent, state: { readonly acts: boolean; readonly held?: string | null; readonly busy?: boolean }): WindowKey {
  if (event.isComposing) return null
  if (event.key === 'Escape') return 'leave'
  if (event.key !== 'Enter' || event.altKey || !(event.metaKey || event.ctrlKey)) return null
  if (event.repeat) return null // a key that is held down did its act already: it never does the one of the window that opens after it
  return state.acts && !state.held && !state.busy ? 'act' : null
}

/** Why the act cannot run now: the host's reason first; while it runs, the shell's own words ("Working on it…"). Null: it runs. */
export function actHeldOf(input: { readonly held?: string | null; readonly busy?: boolean }, busyWords: string): string | null {
  if (input.held) return input.held
  return input.busy ? busyWords : null
}

// ── the room (room.css holds the same numbers; a test pins them equal) ─────────────────────────────────────────────────────────────

/** A room under this width is narrow: the screen's rule (@media) and its room's twin (@container fwroom) share this number. */
export const ROOM_NARROW_BELOW = 720

export type Room = 'narrow' | 'wide'

/** The room a part has, from its own width (never the window's): use it with `useRoomWidth(roomOf, 'wide')`. */
export function roomOf(width: number): Room {
  return width < ROOM_NARROW_BELOW ? 'narrow' : 'wide'
}

/** The smallest width a table keeps per column before it scrolls inside its card (§ 5y rule 3: 8 columns ≈ 960 px). */
export const TABLE_COLUMN_MIN = 120

/** A table's smallest width (px) by its number of columns: set as `--fw-room-min` on its `.fw-room-scroll` box. */
export function tableMinWidth(columns: number): number {
  return Math.max(1, Math.floor(columns)) * TABLE_COLUMN_MIN
}

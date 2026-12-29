'use client'

import { Fragment, useEffect, useRef, type ReactElement, type ReactNode } from 'react'
import { Info, Minus, type LucideIcon } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../i18n/ds-parts'
import { actHeldOf, windowFootOf, windowFootShown, windowKeyOf, type WindowTone, type WindowWidth } from '../model'
import { useWindowWords } from '../words'
import '../room.css'
import '../window-shell.css'

/**
 * owb-b5 (w5.3; design plan § 5zd, § 5s; word table: Cancel · Close) — THE window frame: a centred DS dialog (lib/i18n/ds-parts Modal,
 * its words in the person's language) with the window's name, a body that scrolls, and the foot FIXED at the bottom (the DS footer,
 * outside the scrolling body); on a phone a bottom sheet (`sheet`). The foot: the host's other doors at the left · Cancel (a window that
 * acts) or Close (a window that only shows) · the ONE act last. ⌘ Enter (Ctrl Enter) does the act anywhere in the window while nothing
 * holds it; Escape, the backdrop, the X, the sheet's pull and Cancel / Close are ONE way out (`onClose`). The body is a room
 * (room.css `fwroom`): what is inside follows the window's width, never the screen's. Draws what it is given; fetches nothing.
 * Owner after the base: S2. S3's windows (Print and start the work, Print again, Ship the whole order, Place the scan code, the
 * warehouse leg) are drawn with it.
 */

/** The window's ONE act: the primary, last in the foot. */
export interface WindowAct {
  /** What it says, in the host's words ("Print and start the work", "Ship"). */
  readonly words: string
  readonly onAct: () => void
  /** Why it cannot act now: the button stays, focusable, and says why (the DS held button); null: it acts. */
  readonly held?: string | null
  /** A danger act ("Delete this draft") draws red. */
  readonly danger?: boolean
  /** The act runs: the button says "Working on it…" and holds; ⌘ Enter does nothing. */
  readonly busy?: boolean
  /** owb-of-lm6 (prototype ui.js modalShell): the act's icon before its words (a send arrow, a printer). */
  readonly icon?: ReactNode
}

export interface WindowShellProps {
  readonly open: boolean
  /** The one way out: Cancel / Close, Escape, the backdrop, the X and the phone sheet's pull. */
  readonly onClose: () => void
  /** Where the place goes as it closes, when the page knows it better than the button that was pressed last (a window that opened by itself). */
  readonly returnFocusTo?: (() => HTMLElement | null) | undefined
  /** The window's name ("Print and start the work"), in the host's words. */
  readonly title: ReactNode
  /** One line under the name (the order's number and subject). */
  readonly subtitle?: ReactNode
  /** The window's ONE act; absent or null: a window that only shows (or whose act is done) — its foot says Close. */
  readonly act?: WindowAct | null
  /** What the act says yes to and must be read before it: its own row at the top of the foot, right above the buttons, never scrolled away. */
  readonly above?: ReactNode
  /** The host's other doors, at the foot's left (a quiet "Print again…"). */
  readonly more?: ReactNode
  /**
   * owr-b-18 (18.4; prototype js/ship.js:186, css/base.css:222 `.mfoot{justify-content:flex-end}`, css/v2.css:851 `.mfoot{gap:10px}`,
   * :860 the phone's `column-reverse`): the host's door RIGHT BESIDE the act ("Mark as packed" · "Ship it now"; "Unpack" · "Ship it") — on
   * the right, 10 px before the act (after the way out, if any); a direct button of the foot, so it wears the foot's buttons and, on a
   * phone, stacks under the act at the full width. The host draws it (a DS Button). Absent (or false): none; `more` keeps its place.
   */
  readonly beside?: ReactNode
  /**
   * owr-b-23 (S3's ask 2026-11-30 20:05; prototype js/rules.js:168 `… ‖ New rule with it… · Cancel · Save the structure`): the host's
   * door on the right BEFORE the way out — after the gap, 10 px before Cancel / Close (or before `beside` / the act when the window has
   * no way-out button). A direct button of the foot, as `beside`: it wears the foot's buttons and, on a phone, stacks under the way out
   * at the full width. The host draws it (a DS Button). Absent (or null / false): none.
   */
  readonly before?: ReactNode
  /**
   * How wide on a PC (the DS sizes: md 560 · lg 660 · xl 920; owb-of-lm6: `full` = the design's New order window — owr-b-35: 18 px from
   * each edge of the screen, at most 1320 px wide (window-shell.css) — its body still scrolling); a phone always gets the bottom sheet
   * (`full`: the whole phone screen).
   */
  readonly size?: 'md' | 'lg' | 'xl' | 'full'
  /**
   * owr-b-18 (18.1): one of the design's widths on a PC instead of the size's (model WINDOW_WIDTHS: 520 · 760 · 780 · 860 · 880 · 980 ·
   * 1180 — e.g. the shipment window's 760, prototype `.sendmodal`); the factory Modal draws it, a phone keeps the bottom sheet; `full`
   * keeps its own room (window-width.css leaves it out). Absent: `size` as before.
   */
  readonly width?: WindowWidth
  /**
   * owb-of-lm6, owr-b-10 (prototype ui.js:285 modalShell + M_ICON): the head's icon tile, left of the name, in its tone (one of the DS
   * group tones) — drawn by the factory Modal (lib/i18n/ds-parts, view/WindowTitle). Absent: the design's own default, `Info` in
   * slate (every window of the design has a tile); null: none.
   */
  readonly icon?: LucideIcon | null
  readonly tone?: WindowTone
  /**
   * owr-b-18 (18.2; prototype js/ship.js:181 `<div class="mtitle">…</div>${shChip(sh, false)}${ibtn('closeModal' …)}`, css/v2.css:849
   * `.mhead{gap:12px}` `.mtitle{flex:1;min-width:0}`): a state chip in the head ("Draft") — after the name and its line, which take the
   * room, so it stands at the head's right, 12 px before the ×, centred with them; on a phone in the same place. The host draws it (a DS
   * Tag / Pill). Absent (or false): none.
   */
  readonly headChip?: ReactNode
  /** owb-of-lm6: a minimise button in the head (the host keeps what is typed and draws the window small). Absent: none. */
  readonly onMinimise?: () => void
  /**
   * owb-of-lm6: the way out's own words instead of Cancel / Close ("Save and close"); it still calls `onClose`.
   * owr-b-18 (18.3; prototype js/ship.js:186): `false` — no way-out button in the foot, the design's feet that hold their acts only (a
   * draft shipment: Mark as packed · Ship it now; a delivered one: Close alone, given as the act). Escape, the head's ×, the backdrop and
   * the phone sheet's pull still close the window (the DS Modal's own, `onClose`); a foot left with nothing to press is not drawn.
   */
  readonly leave?: string | false
  /** Why the window cannot close now (while an act runs): the X, Escape and the backdrop wait and say why. */
  readonly closeHeld?: string | null
  /** The body: it scrolls between the name and the foot. */
  readonly children: ReactNode
}

export function WindowShell({ open, onClose, returnFocusTo, title, subtitle, act = null, above, more, beside, before, size = 'md', width, closeHeld = null, headChip, icon = Info, tone = 'slate', onMinimise, leave, children }: WindowShellProps): ReactElement {
  const t = useWindowWords()
  const body = useRef<HTMLDivElement>(null)
  const foot = windowFootOf({ acts: act !== null, more: more !== undefined && more !== null, leaveButton: leave !== false, beside: beside != null && beside !== false, before: before != null && before !== false })
  const held = act ? actHeldOf(act, t('busy')) : null

  // ⌘ Enter anywhere in THIS window (its body or its foot) does the act; a window opened over it keeps the key (its own target).
  const latest = useRef({ act, held })
  latest.current = { act, held }
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      const dialog = body.current?.closest('[role="dialog"]')
      if (event.defaultPrevented || !dialog || !(event.target instanceof Node) || !dialog.contains(event.target)) return
      const now = latest.current
      if (windowKeyOf(event, { acts: now.act !== null, held: now.held, busy: now.act?.busy }) !== 'act' || !now.act) return
      event.preventDefault()
      now.act.onAct()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  const parts = foot.parts.map((part) => {
    switch (part) {
      case 'more':
        return <span key="more" className="fw-wsh-more">{more}</span>
      case 'grow':
        return <span key="grow" className="grow" />
      case 'before':
        // owr-b-23: no wrapper — the host's button is the foot's own child, as `beside`
        return <Fragment key="before">{before}</Fragment>
      case 'leave':
        return (
          <Button key="leave" size="sm" onClick={onClose} heldReason={closeHeld}>
            {leave ?? t(foot.leave)}
          </Button>
        )
      case 'beside':
        // owr-b-18 (18.4): no wrapper — the host's button is the foot's own child, as the design's `.btn` in `.mfoot`
        return <Fragment key="beside">{beside}</Fragment>
      case 'act':
        return act ? (
          <Button key="act" size="sm" variant={act.danger ? 'danger' : 'primary'} heldReason={held} aria-busy={act.busy || undefined} aria-keyshortcuts="Meta+Enter Control+Enter" onClick={act.onAct}>
            {act.icon ? (
              <span className="fw-wsh-act-i" aria-hidden="true">
                {act.icon}
              </span>
            ) : null}
            {act.words}
          </Button>
        ) : null
    }
  })

  // Over the buttons, in the same fixed foot: what the act says yes to is on the screen with it.
  if (above != null && above !== false) parts.unshift(<div key="above" className="fw-wsh-above">{above}</div>)

  // owr-b-18 (18.2): the state chip, first among the head's actions — right after the name block (the DS head: name · actions · X).
  const chip = headChip == null || headChip === false ? null : <span className="fw-wsh-chip">{headChip}</span>
  // owb-of-lm6: the minimise button among the head's actions (before the DS X). owr-b-10: the head's icon tile is the factory Modal's.
  const headActions = onMinimise ? (
    <>
      {chip}
      <Button size="sm" variant="quiet" className="fw-wsh-min" aria-label={t('minimise')} title={t('minimise')} onClick={onMinimise}>
        <Minus size={16} aria-hidden />
      </Button>
    </>
  ) : (chip ?? undefined)
  return (
    <Modal open={open} onClose={onClose} icon={icon} tone={tone} title={title} subtitle={subtitle} size={size} width={width} className={size === 'full' ? 'fw-wsh fw-wsh-full' : 'fw-wsh'} headerActions={headActions} sheet closeHeld={closeHeld} footer={windowFootShown(foot) ? <>{parts}</> : undefined} returnFocusTo={returnFocusTo}>
      <div ref={body} className="fw-wsh-body">
        {children}
      </div>
    </Modal>
  )
}

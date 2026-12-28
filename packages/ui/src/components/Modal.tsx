'use client'

import { useEffect, useLayoutEffect, useId, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { phoneTouchClass, usePhoneTouch } from '../lib/phoneTouch'
import type { Size } from '../primitives/size'
import { Tooltip } from '../primitives/Tooltip'
import { keepTop } from './keepTop'
import { createLayerStack, ownsKeys, returnFocusOrder, type ReturnFocusTarget } from './modalStack'
import { createBackdropPress, watchGridEscape } from './overlayDismiss'
import { opensDark } from '../lib/opens-dark'
import { mergeLabels } from '../lib/labels'
import { useHydrated } from './useHydrated'
import { MODAL_LABELS, type ModalLabels } from './ModalLabels'
import './modalSheet.css'

/**
 * The narrowest screen on which an anchored dialog is placed beside its anchor; narrower, it takes the usual modal layout.
 * A phone sheet (`sheet`) is a bottom sheet under 720 px (modalSheet.css), so it anchors only from 720 px: between 640 and
 * 719 px the anchor's `position: fixed; left; top` pulled the full-width sheet off the page (Factory N1, 2026-12-17: the
 * notifications window). Every other dialog keeps 640, as before.
 */
const anchorFromPx = (sheet: boolean): number => (sheet ? 720 : 640)

/** B-W2b-155 — how far the grab handle of a phone sheet must be pulled down before the sheet closes. */
const SHEET_CLOSE_PX = 72

// Shared stack keeps background content out of keyboard and assistive-technology navigation. Bottom first: the last
// dialog opened is on top, answers Esc and Tab, and everything else — the dialogs under it too — is inert (modalStack.ts).
const modalStack = createLayerStack<HTMLElement>()
const previousInert = new Map<HTMLElement, boolean>()
function updateModalBackground() {
  const top = modalStack.top()
  if (!top) {
    for (const [element, inert] of previousInert) element.inert = inert
    previousInert.clear()
    return
  }
  for (const element of Array.from(document.body.children)) {
    if (!(element instanceof HTMLElement)) continue
    if (!previousInert.has(element)) previousInert.set(element, element.inert)
    // The small messages stand over every dialog: "Undo" in one has to take a press, and a screen reader reads it.
    element.inert = element !== top && !element.classList.contains('nds-toasts')
  }
}

/** True when `dialog` is the dialog of the Modal on top of the shared stack (a review stacked over a detail is; the detail under it is not). */
export function isTopModal(dialog: Element | null | undefined): boolean {
  const backdrop = dialog?.parentElement
  return !!backdrop && modalStack.isTop(backdrop)
}

/** Another kind of modal surface (a Drawer, a Builder) that comes after this dialog in the page, or inside it, covers it. */
function coveredByOther(dialog: HTMLElement): boolean {
  for (const other of Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]'))) {
    if (other === dialog) continue
    // Another Modal: the stack decides, not where its portal sits in the page.
    if (other.parentElement && modalStack.has(other.parentElement)) continue
    if (dialog.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) return true
  }
  return false
}

/** Focus it if it can take focus now (in the page, not inert or hidden); true when the focus really landed there. */
function focusIfAble(element: HTMLElement): boolean {
  if (!element.isConnected || element === document.body || element.closest('[inert], [hidden]')) return false
  element.focus()
  return document.activeElement === element
}

export interface ModalProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  subtitle?: ReactNode
  /** footer slot, right-aligned (e.g. Cancel / Save buttons).
   *  A `<span className="grow" />` between children splits it: left group / right group. */
  footer?: ReactNode
  /**
   * 440 (sm) / 560 (md) / 660 (lg) / 920 (xl) / 1040 (xxl, for table modals) /
   * `full` (a MEDIA surface: `min(1680px, 96vw)` × 94vh) /
   * `detail` (a row's detail: 1160px wide, the viewport's height less a margin and at most 880px, so Prev / Next and
   * the tabs never make it jump; header and `subheader` stay, the body scrolls; a full-screen sheet on a phone).
   *
   * `full` exists because the DS had no surface for inspecting a picture. A product photo is
   * checked for framing, background and text overlay at something near its own size, and `xxl`
   * caps at 1040px × 82vh — a 2250×2250 image arrives there smaller than the tile it was opened
   * from. Added by PES.7 for the Product Edit Studio's image viewer; additive, so every existing
   * consumer renders byte-for-byte as before.
   */
  size?: Size | 'xxl' | 'full' | 'detail'
  children?: ReactNode
  /** Stronger text contrast and focus for editing; preserves each control’s Nexus size. */
  readable?: boolean
  className?: string
  /** Optional grid-cell anchor. On narrow screens uses the usual modal layout and focus contract. */
  anchor?: HTMLElement | null
  /** accessible name when there is no visible `title` (a titled modal names itself) */
  'aria-label'?: string
  /**
   * Where the focus goes when the dialog closes. Default: the element that had it when the dialog opened; when that
   * one is gone (a re-rendered grid cell, a button the save removed), the dialog now on top — a review closing over a
   * detail lands back inside the detail. A function is read at close time: name a cell that may have been re-rendered,
   * or the row Prev / Next moved to. If the host moved the focus itself while closing, it stays where the host put it.
   */
  returnFocusTo?: ReturnFocusTarget<HTMLElement>
  /** Controls in the header row, before Close (a detail's actions and Prev / Next). */
  headerActions?: ReactNode
  /** A row fixed under the header that does not scroll with the body (a detail's tabs). */
  subheader?: ReactNode
  /** What takes the focus on open: the first control (default), or the dialog itself — its title is read first and the
   *  host's keys work at once (a detail, whose first control would be a Prev button). `[data-autofocus]` wins either way. */
  initialFocus?: 'first' | 'dialog'
  /** The body is being read (`aria-busy`). */
  busy?: boolean
  /**
   * HELD close: why the dialog cannot close now ("This window can close once the publish has started"). Null /
   * undefined = it closes. The X keeps its place and its focus, looks held, says why on hover and focus (a portal
   * `Tooltip`) and to a screen reader (`aria-description`), and does nothing when pressed; Esc and a backdrop click do
   * nothing either. The Button's `heldReason` rule: a control that refuses says why (`scripts/check-silent-disabled.mjs`).
   */
  closeHeld?: string | null
  /** Its words in the person's language (B-W2b-04): the close button's name. Default English ("Close"). */
  labels?: Partial<ModalLabels>
  /**
   * The phone sheet (B-W2b-155, DS-GAPS R1): under 720 px the dialog is a bottom sheet — the full width from the bottom
   * edge, rounded top corners, a grab handle (pull it down to close; Esc, Close and the backdrop as ever, and a held close
   * stays held), the foot padded by the phone's safe area. From 720 px nothing changes. Default false: a dialog that does
   * not ask draws exactly as before. Ignored with `size="detail"` (already a full-screen sheet on a phone) and `"full"`.
   */
  sheet?: boolean
}

/**
 * Centered modal (H10 `.h10-modal` spec). Portaled to <body>; Esc + backdrop
 * click close; scrollable body between bordered header/footer. Modals stack: a second one opens above the first,
 * Esc closes only the top one, and the focus goes back to the opener — also when the opener is inside the modal below.
 * A drag that starts inside and is let go over the backdrop never closes it, and Esc in a grid's own menu or cell
 * editor closes only that (overlayDismiss.ts).
 */
export function Modal({
  open, onClose, title, subtitle, footer, size = 'sm', children, readable = false, className, anchor, 'aria-label': ariaLabel,
  returnFocusTo, headerActions, subheader, initialFocus = 'first', busy = false, closeHeld = null, labels, sheet = false,
}: ModalProps) {
  const words = mergeLabels(MODAL_LABELS, labels)
  const asSheet = sheet && size !== 'detail' && size !== 'full'
  const hydrated = useHydrated()
  const titleId = useId()
  const phoneTouch = usePhoneTouch()
  const subtitleId = useId()
  const modalRef = useRef<HTMLDivElement>(null)
  const [anchoredStyle, setAnchoredStyle] = useState<CSSProperties>()
  useLayoutEffect(() => {
    if (!open || !hydrated || !anchor) { setAnchoredStyle(undefined); return }
    const place = () => {
      const dialog = modalRef.current
      if (!dialog || !anchor.isConnected || window.innerWidth < anchorFromPx(asSheet)) { setAnchoredStyle(undefined); return }
      const a = anchor.getBoundingClientRect(), d = dialog.getBoundingClientRect(), pad = 8
      const left = Math.max(pad, Math.min(a.left, window.innerWidth - d.width - pad))
      const below = a.bottom + pad, above = a.top - d.height - pad
      const top = Math.max(pad, Math.min(below + d.height <= window.innerHeight - pad ? below : above >= pad ? above : pad, window.innerHeight - d.height - pad))
      setAnchoredStyle({ position: 'fixed', left, top })
    }
    place(); window.addEventListener('resize', place); window.addEventListener('scroll', place, true)
    const observer = new ResizeObserver(place); if (modalRef.current) observer.observe(modalRef.current)
    return () => { observer.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, hydrated, anchor, asSheet])
  // In the middle when it opens; once it was used, its upper edge stays (keepTop.ts).
  useLayoutEffect(() => {
    const dialog = modalRef.current, backdrop = dialog?.parentElement
    if (!open || !hydrated || !dialog || !backdrop) return
    return keepTop(dialog, backdrop)
  }, [open, hydrated])
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const closeHeldRef = useRef(closeHeld)
  closeHeldRef.current = closeHeld
  const returnFocusRef = useRef(returnFocusTo)
  returnFocusRef.current = returnFocusTo
  const initialFocusRef = useRef(initialFocus)
  initialFocusRef.current = initialFocus
  const wasOpen = useRef(false)
  const opener = useRef<HTMLElement | null>(null)
  if (open && !wasOpen.current && typeof document !== 'undefined') opener.current = document.activeElement as HTMLElement | null
  wasOpen.current = open
  const dark = opensDark(opener.current)
  const backdropPress = useRef(createBackdropPress()).current
  // The dialog's node exists once `hydrated` is true (a dialog open when the page loads draws one render later).
  useEffect(() => {
    if (!open || !hydrated) return
    const dialog = modalRef.current
    const previous = opener.current
    const backdrop = dialog?.parentElement
    if (backdrop) { modalStack.push(backdrop); updateModalBackground() }
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]') ?? [])
      .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[inert], [hidden]') && element.getClientRects().length > 0)
    if (dialog && !dialog.contains(document.activeElement)) {
      const elements = focusable()
      const auto = elements.find(element => element.matches('[data-autofocus], [autofocus]'))
      ;(auto ?? (initialFocusRef.current === 'dialog' ? dialog : elements[0] ?? dialog)).focus()
    }
    const gridEscape = watchGridEscape(document)
    const onKey = (event: KeyboardEvent) => {
      if (!dialog || !backdrop || !ownsKeys(modalStack, backdrop, { coveredByOther: coveredByOther(dialog), handled: event.defaultPrevented })) return
      if (event.key === 'Escape' && !gridEscape.owns(event)) { event.preventDefault(); if (!closeHeldRef.current) closeRef.current() }
      if (event.key !== 'Tab') return
      const elements = focusable()
      const first = elements[0] ?? dialog
      const last = elements[elements.length - 1] ?? dialog
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) { event.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      gridEscape.stop()
      if (backdrop) { modalStack.remove(backdrop); updateModalBackground() }
      // The host put the focus somewhere on purpose while this closed (outside this dialog, not <body>): leave it.
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== document.body && active.isConnected && !dialog?.contains(active)) return
      const below = modalStack.top()?.querySelector<HTMLElement>(':scope > [role="dialog"]') ?? null
      for (const target of returnFocusOrder({ override: returnFocusRef.current, opener: previous, below })) if (focusIfAble(target)) break
    }
  }, [open, hydrated])

  // The phone sheet's grab handle: pulled down past SHEET_CLOSE_PX it closes the sheet (unless the close is held).
  const drag = useRef<{ pointer: number; from: number; by: number } | null>(null)
  const moveSheet = (by: number) => {
    const dialog = modalRef.current
    if (dialog) dialog.style.transform = by > 0 ? `translateY(${by}px)` : ''
  }
  const grab = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      drag.current = { pointer: e.pointerId, from: e.clientY, by: 0 }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d || d.pointer !== e.pointerId) return
      d.by = Math.max(0, e.clientY - d.from)
      moveSheet(d.by)
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d || d.pointer !== e.pointerId) return
      drag.current = null
      moveSheet(0)
      if (d.by >= SHEET_CLOSE_PX && !closeHeldRef.current) closeRef.current()
    },
    onPointerCancel: () => {
      drag.current = null
      moveSheet(0)
    },
  }

  if (!open || !hydrated) return null

  return createPortal(
    <div
      className={['nds-backdrop', size === 'detail' ? 'detail' : '', asSheet ? 'sheet' : '', phoneTouchClass(phoneTouch)].filter(Boolean).join(' ')}
      // Capture phase: a control inside that stops its own pointer events still counts as a press inside.
      onPointerDownCapture={(e) => backdropPress.down(e.target === e.currentTarget)}
      onPointerUpCapture={(e) => backdropPress.up(e.target === e.currentTarget)}
      onClick={(e) => { if (backdropPress.clickCloses(e.target === e.currentTarget) && !closeHeld) onClose() }}
    >
      <div
        ref={modalRef}
        style={anchoredStyle}
        tabIndex={-1}
        className={['nds-modal', readable ? 'nds-readable' : '', dark ? 'dark' : '', size === 'sm' ? '' : size, asSheet ? 'sheet' : '', className ?? ''].filter(Boolean).join(' ')}
        // A light modal is a light place: a modal, menu or editor opened from inside it stays light too (lib/opens-dark).
        data-nds-light={dark ? undefined : ''}
        role="dialog"
        aria-modal="true"
        aria-describedby={subtitle != null ? subtitleId : undefined}
        aria-labelledby={title != null ? titleId : undefined}
        aria-label={title == null ? ariaLabel : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        {asSheet && <div className="nds-modal-grab" aria-hidden {...grab} />}
        <div className="nds-modal-h">
          <div className="nds-modal-hl">
            {title != null && <div className="t" id={titleId}>{title}</div>}
            {subtitle != null && <div className="sub" id={subtitleId}>{subtitle}</div>}
          </div>
          {headerActions != null && <div className="nds-modal-h-actions">{headerActions}</div>}
          {closeHeld
            ? <Tooltip label={closeHeld} portal>
                <button type="button" className="nds-modal-x" aria-label={words.close} aria-disabled aria-description={closeHeld}><X size={18} /></button>
              </Tooltip>
            : <button type="button" className="nds-modal-x" onClick={onClose} aria-label={words.close}>
                <X size={18} />
              </button>}
        </div>
        {subheader != null && <div className="nds-modal-sh">{subheader}</div>}
        <div className="nds-modal-b" aria-busy={busy || undefined}>{children}</div>
        {footer != null && <div className="nds-modal-f">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

'use client'

import { forwardRef, useCallback, useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, FocusEvent, MouseEvent } from 'react'
import { Tooltip } from './Tooltip'

/**
 * The `<button>` that `Button` draws, plain or held (`heldReason`); use `Button`, never this. It stands in a file of its own because it
 * remembers the focus, which only the browser can do, while a page of the server draws `Button` too.
 *
 * Held, the button stands inside its tooltip: another element for React. The pressed one ("Save" → "Saving…") left the page with the
 * focus on it, and the next Tab began at the top of the page. So the one that takes its place takes the focus too.
 */
export const PressButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { heldReason?: string | null }>(function PressButton(
  { heldReason, type, disabled, onClick, onFocus, onBlur, children, ...rest },
  ref,
) {
  const own = useRef<HTMLButtonElement | null>(null), focused = useRef(false), isHeld = !!heldReason
  const setOwn = useCallback((node: HTMLButtonElement | null) => { own.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node }, [ref])
  useLayoutEffect(() => { if (focused.current && document.activeElement === document.body) own.current?.focus({ preventScroll: true }) }, [isHeld])
  const watch = {
    onFocus: (e: FocusEvent<HTMLButtonElement>) => { focused.current = true; onFocus?.(e) },
    onBlur: (e: FocusEvent<HTMLButtonElement>) => { focused.current = false; onBlur?.(e) },
  }
  if (!heldReason) return <button ref={setOwn} type={type} disabled={disabled} onClick={onClick} {...rest} {...watch}>{children}</button>
  // Held: focusable, announced with its reason, and inert to a click. It never submits a form.
  const held = { 'aria-disabled': true as const, 'aria-description': heldReason, onClick: (e: MouseEvent<HTMLElement>) => e.preventDefault() }
  return <Tooltip label={heldReason} portal><button ref={setOwn} type="button" {...rest} {...held} {...watch}>{children}</button></Tooltip>
})

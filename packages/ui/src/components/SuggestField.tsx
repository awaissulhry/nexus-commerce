'use client'

/**
 * SuggestField — a search box whose matches open BELOW it as a short list (Outbound v2 scan box, board O01/O02:
 * "Scan order, tracking, SKU or batch" with its match menu). The person types or scans; the caller reads the matches
 * and passes them in; each match is a real link (⌘-click, middle-click work) or an action ("Filter the queue by …").
 *
 * The box is the DS `Input` (`size="sm"`, a leading icon); the list is the DS menu panel (`.nds-menu`, portaled and placed
 * by `usePopoverPosition`, right edges aligned with `align="end"`). It is an ARIA combobox: focus stays in the box, ↑/↓
 * move the highlight (`aria-activedescendant`), Enter opens the highlighted match (nothing highlighted: the caller's
 * `onEnter`, e.g. a scanner's Enter), Esc closes the list, a second Esc empties the box (neither Esc travels further). A
 * click outside closes it. The `note` is also said through a visually hidden polite status.
 *
 * App-free: the caller owns reading (debounce, abort) and navigation (`onNavigate` for client-side routing).
 */
import { forwardRef, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Input } from '../primitives/Input'
import { useClickAway } from './useClickAway'
import { usePopoverPosition } from './usePopoverPosition'

export interface SuggestItem {
  id: string
  /** The first line ("Order 13-11902-44610"). */
  name: ReactNode
  /** The muted second line ("Amazon IT · Marco Rossi · opens the order"). */
  desc?: ReactNode
  /** A link: rendered as `<a href>`. */
  href?: string
  /** An action (or, with `href`, a note that it was chosen). */
  onSelect?: () => void
}

export interface SuggestFieldProps {
  value: string
  onChange: (value: string) => void
  /** The matches now; the list shows while the box has text and `open` is not false. */
  items: readonly SuggestItem[]
  /** A heading row after the matches ("No order or SKU matches yet"); alone, it still opens the list. */
  note?: ReactNode
  /** Extra control of the list (e.g. false while the first read runs). Default: open while there is text. */
  open?: boolean
  /** The box's accessible name (the placeholder is not one). */
  ariaLabel: string
  placeholder?: string
  leadingIcon?: ReactNode
  /** Enter with no match highlighted (a scanner ends with Enter). */
  onEnter?: (value: string) => void
  /** A link match was chosen: call `event.preventDefault()` and route on the client. */
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>, item: SuggestItem) => void
  className?: string
  /** Touch size (a phone, a floor screen): the box is at least 44 px tall, as Input's `touch`. */
  touch?: boolean
}

/** The list shows when the box has words and either matches or a note to say. PURE. */
export function suggestListShown(value: string, items: readonly unknown[], note: unknown, open?: boolean): boolean {
  if (open === false || !value.trim()) return false
  return items.length > 0 || note != null
}

export const SuggestField = forwardRef<HTMLInputElement, SuggestFieldProps>(function SuggestField(
  { value, onChange, items, note = null, open, ariaLabel, placeholder, leadingIcon, onEnter, onNavigate, className, touch },
  ref,
) {
  const listId = useId()
  const wrap = useRef<HTMLSpanElement>(null)
  const [dismissed, setDismissed] = useState(false)
  const [active, setActive] = useState(-1)
  const shown = !dismissed && suggestListShown(value, items, note, open)
  const { popRef, style } = usePopoverPosition(shown, wrap, { width: 'anchor', align: 'end' })
  useClickAway([wrap, popRef], () => setDismissed(true), shown)
  const itemKey = items.map((it) => it.id).join('\u0000')
  // New matches: nothing highlighted until the person moves (a scanner's Enter must not pick a stale first row).
  useEffect(() => { setActive(-1) }, [itemKey])
  const optionId = (i: number) => `${listId}-o${i}`

  const choose = (i: number) => {
    const it = items[i]
    if (!it) return
    const el = popRef.current?.querySelector<HTMLElement>(`#${CSS.escape(optionId(i))}`)
    if (it.href && el instanceof HTMLAnchorElement) { el.click(); return }
    setDismissed(true)
    it.onSelect?.()
  }

  return (
    <span ref={wrap} className={`nds-suggest${className ? ` ${className}` : ''}`}>
      <Input
        ref={ref}
        size="sm"
        touch={touch}
        type="search"
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={shown && active >= 0 ? optionId(active) : undefined}
        placeholder={placeholder}
        leadingIcon={leadingIcon}
        fieldClassName="nds-suggest-field"
        value={value}
        onChange={(e) => { setDismissed(false); onChange(e.target.value) }}
        onFocus={() => setDismissed(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!items.length) return
            e.preventDefault()
            setDismissed(false)
            const step = e.key === 'ArrowDown' ? 1 : -1
            setActive((i) => (i < 0 ? (step > 0 ? 0 : items.length - 1) : (i + step + items.length) % items.length))
            return
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            if (shown && active >= 0) choose(active)
            else onEnter?.(value)
            return
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            // An open list (or words to clear) owns this Esc: it must not also close a dialog or popup around the page.
            if (shown) { e.stopPropagation(); setDismissed(true) }
            else if (value) { e.stopPropagation(); onChange('') }
          }
        }}
      />
      {/* The note ("No order or SKU matches yet", a failed read) is also SAID: focus stays in the box, so a screen reader
          would not reach the list's heading. Always in the page, so the change is announced. */}
      <span className="nds-suggest-status" role="status" aria-live="polite">{shown && note != null ? note : null}</span>
      {shown && typeof document !== 'undefined' && createPortal(
        <div id={listId} ref={popRef} style={style} className="nds-menu nds-suggest-list" role="listbox" aria-label={ariaLabel}>
          {items.map((it, i) => {
            const body = (
              <span className="nds-menu-item-text">
                <span className="nds-menu-item-name">{it.name}</span>
                {it.desc != null && <span className="nds-menu-item-desc">{it.desc}</span>}
              </span>
            )
            const common = {
              id: optionId(i),
              role: 'option' as const,
              'aria-selected': i === active,
              className: it.desc != null ? 'has-desc' : undefined,
              onMouseEnter: () => setActive(i),
              // Focus stays in the box: a press on a match must not take it away.
              onMouseDown: (event: MouseEvent) => event.preventDefault(),
            }
            return it.href ? (
              <a key={it.id} {...common} href={it.href} tabIndex={-1}
                onClick={(event) => { setDismissed(true); onNavigate?.(event, it); it.onSelect?.() }}>
                {body}
              </a>
            ) : (
              <button key={it.id} {...common} type="button" tabIndex={-1} onClick={() => choose(i)}>{body}</button>
            )
          })}
          {note != null && <div className="nds-menu-heading" role="presentation">{note}</div>}
        </div>,
        document.body,
      )}
    </span>
  )
})

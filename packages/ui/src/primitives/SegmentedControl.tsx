'use client'

/**
 * SegmentedControl — a compact single-select toggle on a sunken track, the active
 * segment raised. The space-efficient alternative to a radio group or a row of tabs for
 * 2–4 mutually-exclusive view modes (e.g. List / Board, Live / Official). Accessible
 * `role="radiogroup"` with ArrowLeft/Right roving selection.
 *
 * 🔴 **It imports its own stylesheet.** The docblock used to say "requires
 * `styles/primitives.css`" and leave that to the caller — an instruction four routes silently
 * failed to follow. Measured on prod 2026-08-19: on `/marketing/ads/rules-automation/automations`
 * **0 of the 8,800 loaded CSS rules defined `.nds-seg`**, so the control rendered as
 * run-together plain text ("ActorsLedgerQueueLimits") with no padding and no track. An unstyled
 * component looks like a layout bug, not a missing import, which is why it survived.
 *
 * A component that cannot render correctly on its own is not a shared component. Next dedupes the
 * import, so this costs nothing and cannot regress.
 */
import '../styles/primitives.css'
import { useCallback, useEffect, useRef, type ReactNode, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Size } from './size'
import { rovingTabIndex } from '../lib/roving-tabindex'
import { revealDelta, stripStep } from '../components/tabsScroll'
import { useStripEdges } from '../components/useStripEdges'

export interface SegmentedOption {
  value: string
  label: ReactNode
  icon?: ReactNode
  /**
   * Disable this segment alone. The group-level `disabled` turns the whole control off; this is
   * for a mode that is unavailable in the current context while its neighbours are not.
   *
   * `move()` skips these. It did NOT before this prop existed — it stepped to the next index and
   * selected it — so adding per-option disable without that fix would have let an arrow key
   * select an option the user cannot select and then fail to focus it, losing focus from the
   * control entirely.
   */
  disabled?: boolean
  /**
   * Native tooltip for the whole segment.
   *
   * Without it a per-option explanation had to ride inside the `label` node, where it covers the
   * text rather than the segment — so hovering the words showed nothing.
   */
  title?: string
}
export interface SegmentedControlProps {
  /**
   * Accessible name for the `radiogroup`.
   *
   * A radiogroup with no name is announced as an unlabelled group — the reader hears the options
   * but never what they choose between. Optional only so this does not break the call sites that
   * predate it; pass it.
   */
  ariaLabel?: string
  options: SegmentedOption[]
  value: string
  onChange: (value: string) => void
  size?: Extract<Size, 'sm' | 'md'>
  disabled?: boolean
  /** Wrap long choices on narrow surfaces without changing keyboard order. */
  wrap?: boolean
  /**
   * Options wider than their room (glitch hunt gh-b-42: /admin/documents' five views in a phone's toolbar ran past the
   * screen's edge, "Required d…" cut, with no sign of more): the track scrolls sideways inside its room, and each edge
   * with more options beyond it fades out and shows an arrow that scrolls that way — the DS Tabs' overflow marker
   * (`Tabs overflow="scroll"`, rules in `components/tabsScroll.ts`). The chosen option is brought wholly into view,
   * clear of the fade, when it changes and when the options or their sizes change. The arrows are for a pointer: no
   * focus, hidden from screen readers, which hear every option; ← → move the choice and the track follows. No scrollbar
   * (in a toolbar the track keeps its height); a trackpad, Shift + wheel and a finger still scroll it. A track that
   * fits looks as without it; the track sits in `.nds-seg-scroller` (it holds the arrows), `className` stays on the
   * track. Default: the track keeps its full width, as before.
   */
  overflow?: 'scroll'
  className?: string
}

export function SegmentedControl({ options, value, onChange, size = 'md', disabled = false, wrap = false, overflow, ariaLabel, className }: SegmentedControlProps) {
  const ref = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const scrolls = overflow === 'scroll'
  const selectedIndex = options.findIndex((o) => o.value === value)
  // The option values in order, as one value: an option added or taken away moves the chosen one.
  const optionKey = options.map((o) => o.value).join('\u0000')
  // Each edge with more options beyond it is marked on the frame, which the CSS turns into a fade and an arrow.
  useStripEdges(ref, frameRef, scrolls, optionKey, '.nds-seg-opt')
  // The chosen option comes wholly into view, clear of the fade — now, and whenever an option's size changes (a label
  // that arrives late, a font that loads) — as a Tabs strip does with its tab. Only the track scrolls. The option counts
  // with the track's padding beside it, so the first and the last one take the track to its very end: 2px of padding
  // left beyond them would still be "more", and the fade and the arrow would sit on the option just shown.
  useEffect(() => {
    const track = ref.current
    if (!scrolls || !track || selectedIndex < 0) return
    const reveal = () => {
      const on = track.querySelectorAll<HTMLElement>('.nds-seg-opt')[selectedIndex]
      if (!on) return
      const style = getComputedStyle(track)
      const box = on.getBoundingClientRect()
      const room = { left: box.left - (parseFloat(style.paddingLeft) || 0), right: box.right + (parseFloat(style.paddingRight) || 0) }
      const delta = revealDelta(track.getBoundingClientRect(), room, track)
      if (delta) track.scrollLeft += delta
    }
    reveal()
    if (typeof ResizeObserver === 'undefined') return
    const sizes = new ResizeObserver(reveal)
    track.querySelectorAll<HTMLElement>('.nds-seg-opt').forEach((opt) => sizes.observe(opt))
    return () => sizes.disconnect()
  }, [scrolls, selectedIndex, optionKey])
  const scrollTrack = useCallback((dir: -1 | 1) => {
    const track = ref.current
    if (!track) return
    const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    track.scrollBy({ left: dir * stripStep(track.clientWidth), behavior: still ? 'auto' : 'smooth' })
  }, [])

  const move = (dir: 1 | -1) => {
    const idx = options.findIndex((o) => o.value === value)
    const n = options.length
    // Skip DISABLED options. Without this, an arrow key selects one the user cannot select and
    // then tries to focus a disabled button — which takes no focus, so focus is lost from the
    // control entirely. Bounded by n, so an all-disabled group simply does nothing.
    for (let step = 1; step <= n; step++) {
      const next = (((idx + dir * step) % n) + n) % n
      const opt = options[next]
      if (!opt || opt.disabled) continue
      onChange(opt.value)
      // shift focus to the newly-selected segment so keyboard nav stays on the active option
      requestAnimationFrame(() => {
        ref.current?.querySelectorAll<HTMLButtonElement>('.nds-seg-opt')[next]?.focus()
      })
      return
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(1) }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
  }

  const cls = ['nds-seg', size, wrap ? 'wrap' : '', scrolls ? 'scrollable' : '', disabled ? 'disabled' : '', className ?? ''].filter(Boolean).join(' ')

  const track = (
    <div ref={ref} className={cls} role="radiogroup" aria-label={ariaLabel} onKeyDown={onKeyDown}>
      {options.map((opt, i) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={rovingTabIndex(active, selectedIndex, i)}
            className={`nds-seg-opt ${active ? 'on' : ''}`}
            title={opt.title}
            disabled={disabled || opt.disabled}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon && <span className="nds-seg-icon">{opt.icon}</span>}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
  if (!scrolls) return track
  return (
    <div className="nds-seg-scroller" ref={frameRef}>
      {track}
      {([-1, 1] as const).map((dir) => (
        <button key={dir} type="button" className={`nds-seg-more ${dir < 0 ? 'start' : 'end'}`} tabIndex={-1} aria-hidden="true"
          onMouseDown={(e) => e.preventDefault()} onClick={() => scrollTrack(dir)}>
          {dir < 0 ? <ChevronLeft size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
        </button>
      ))}
    </div>
  )
}

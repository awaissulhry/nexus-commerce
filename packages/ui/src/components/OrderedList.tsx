'use client'

import { useRef, useState, type ReactNode, type Ref } from 'react'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import { ToolbarButton } from '../primitives/ToolbarButton'
import { usePointerReorder } from './usePointerReorder'
import { useSortableDrag } from './useSortableDrag'
import { mergeLabels } from '../lib/labels'
import { ORDERED_LIST_LABELS, type OrderedListLabels } from './OrderedListLabels'

export interface OrderedListProps {
  label: string
  items: readonly string[]
  onChange: (items: string[]) => void
  renderItem?: (item: string) => ReactNode
  /** Human-readable control names and announcements while items retain stable IDs. */
  itemLabel?: (item: string) => string
  disabled?: boolean
  /** Use the focusable grip with ArrowUp/ArrowDown instead of separate arrow buttons. */
  keyboardGrip?: boolean
  /** Unboxed 28px rows for compact mapping forms. */
  compact?: boolean
  draggable?: boolean
  /**
   * Opt-in drag that shows the result while it happens (2026-09-28, Owner: "the ui and ux of drag and drop has to be
   * improved"): the whole row is the handle, the row lifts and follows the pointer, the other rows slide to open the
   * gap, Esc cancels, the list auto-scrolls near its edges. The grip keeps its keyboard (↑ ↓) and spoken position.
   * Off by default, so every current list behaves exactly as before until it opts in (`useSortableDrag`).
   */
  liveDrag?: boolean
  /** B-W2b-F41: the list's words in the person's language; a word left out stays English. */
  labels?: Partial<OrderedListLabels>
  /**
   * owr-b-7 (D8): what a row shows at its end, after ↑ ↓ — the design's × that takes a step out (a `ToolbarButton` of the
   * caller's, named for its row). Drawn on every row, also when the list has one item (nothing to move, still something to
   * take out); a button in it never starts a live drag. Absent: every row is exactly as before.
   */
  renderTrailing?: (item: string, index: number) => ReactNode
  /**
   * BO-AUTO AUTO-2: the first item's Move up and the last item's Move down stay focusable and HELD with their reason
   * (`firstHeld` / `lastHeld`: on hover, focus and to a screen reader), not greyed out. Off by default: every current list
   * is exactly as before.
   */
  holdEnds?: boolean
}

/** Controlled ordering with equivalent pointer and keyboard actions; identities remain stable. */
export function OrderedList({ label, items, onChange, renderItem, itemLabel = item => item, disabled = false, draggable = true, keyboardGrip = false, compact = false, liveDrag = false, labels, renderTrailing, holdEnds = false }: OrderedListProps) {
  const words = mergeLabels(ORDERED_LIST_LABELS, labels)
  const dragged = useRef<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const move = (from: number, to: number) => {
    if (disabled || from < 0 || to < 0 || to >= items.length || from === to) return
    const next = [...items]; const [item] = next.splice(from, 1); next.splice(to, 0, item)
    onChange(next); setAnnouncement(words.position(itemLabel(item), to + 1, items.length))
  }
  /** An end button: greyed out as before, or (`holdEnds`) held with its reason; `move` ignores the click either way. */
  const endProps = (atEnd: boolean, reason: string) =>
    holdEnds && atEnd && !disabled
      ? { 'aria-disabled': true as const, 'aria-description': reason, description: reason }
      : { disabled: disabled || atEnd }
  const pointer = usePointerReorder({ disabled, onMove: move })
  const live = liveDrag && draggable && items.length > 1
  const sort = useSortableDrag({
    disabled: disabled || !live, onMove: move,
    onDragState: state => { if (state) setAnnouncement(words.moving(itemLabel(items[state.from]), state.to + 1, items.length)) },
  })
  return <>
    <ol ref={live ? sort.listRef as unknown as Ref<HTMLOListElement> : undefined}
      className={`nds-ordered-list${compact ? ' compact' : ''}${live ? ' live' : ''}${sort.drag ? ' dragging' : ''}`} aria-label={label} data-nds-reorder-list>
      {items.map((item, index) => {
        const liveProps = live ? sort.itemProps(index) : null
        return <li key={item} data-nds-reorder-item {...liveProps} className={`nds-ordered-list-item${pointer.dragging === index ? ' dragging' : ''}`}
        onDragOver={live ? undefined : event => { if (dragged.current && !disabled) event.preventDefault() }}
        onDrop={live ? undefined : event => { event.preventDefault(); if (dragged.current) move(items.indexOf(dragged.current), index); dragged.current = null }}>
        {draggable && items.length > 1 && (keyboardGrip
          ? <ToolbarButton className="nds-ordered-list-grip" tooltip={false} label={words.reorder(itemLabel(item))} icon={<GripVertical size={16} />} disabled={disabled}
              data-nds-sort-handle=""
              onKeyDown={event => {
                if (event.key === 'Escape') pointer.cancel()
                if (['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); move(index, index + (event.key === 'ArrowUp' ? -1 : 1)) }
              }}
              {...(live ? {} : pointer.handleProps(index))} />
          : live
            ? <span className="nds-ordered-list-handle" data-nds-sort-handle="" aria-hidden><GripVertical size={16} /></span>
            : <span draggable={!disabled} onDragStart={event => { dragged.current = item; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item) }} onDragEnd={() => { dragged.current = null }} aria-hidden><GripVertical size={16} /></span>)}
        <span className="nds-ordered-list-content">{renderItem ? renderItem(item) : item}</span>
        {items.length > 1 && !keyboardGrip && <><ToolbarButton label={words.moveUp(itemLabel(item))} icon={<ArrowUp size={16} />} {...endProps(index === 0, words.firstHeld ?? ORDERED_LIST_LABELS.firstHeld!)} onClick={() => move(index, index - 1)} />
        <ToolbarButton label={words.moveDown(itemLabel(item))} icon={<ArrowDown size={16} />} {...endProps(index === items.length - 1, words.lastHeld ?? ORDERED_LIST_LABELS.lastHeld!)} onClick={() => move(index, index + 1)} /></>}
        {renderTrailing?.(item, index)}
      </li>})}
    </ol>
    <span className="sr-only" role="status">{announcement}</span>
  </>
}

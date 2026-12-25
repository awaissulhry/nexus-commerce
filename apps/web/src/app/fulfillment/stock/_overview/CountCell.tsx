'use client'

/**
 * ISR v2 ST-2 — set the count in the row (board S01b). The On hand cell of a size or a product on an own shelf:
 *
 *   view     ✎ 9                       a button: click, Enter or Space opens the editor
 *   edit     9 → [ 7 ] (−2) [Recount ▾]   Enter saves · Esc puts 9 back · leaving the cell saves
 *            9 → [ 12,5 ] Write a whole number, like 12.   in red beside the field: a hint above it hides under the head
 *   saved    7  Saved                    the number shows at once; the page toasts "… set to 7 (−2, Recount) · Undo"
 *
 * A refusal rolls the number back to the server's (the page shows the 409 banner or the refusal's own words). No pencil
 * without the Adjust stock permission (S14 "View only"), on a family (sizes are counted), or where the product has no own
 * shelf; the cell's title says why. FBA is never in this cell: Amazon's number has its own locked column.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Pencil } from 'lucide-react'
import { Button, Input, Select, Tag, Tooltip } from '@/design-system/primitives'
import { countProblem } from '@/lib/typed-count'
import { COUNT_REASONS, DEFAULT_COUNT_REASON, deltaWords, parseCount, type CountAnswer } from './countModel'
import type { OverviewRow } from './overviewModel'
import s from './overview.module.css'

export interface CountCellCtx {
  /** Why the person may not set counts (no permission); null when they may. */
  heldReason: string | null
  save: (row: OverviewRow, seen: number, value: number, reasonId: string) => Promise<CountAnswer>
}

type Mode = { kind: 'view' } | { kind: 'edit'; seen: number } | { kind: 'busy'; value: number } | { kind: 'saved'; value: number }

const SAVED_MS = 4000

export function CountCell({ row, ctx, touch }: { row: OverviewRow; ctx: CountCellCtx; touch?: boolean }) {
  const [mode, setMode] = useState<Mode>({ kind: 'view' })
  const [draft, setDraft] = useState('')
  const [reason, setReason] = useState(DEFAULT_COUNT_REASON)
  const [bad, setBad] = useState(false)
  const pencil = useRef<HTMLButtonElement | null>(null)
  const box = useRef<HTMLSpanElement | null>(null)
  const committing = useRef(false)
  const problemId = useId()
  // True only while the editor is open: Esc clears it first, so the blur that follows the editor's unmount saves nothing.
  const editing = useRef(false)

  // "Saved" stays a moment, or until the server's number arrives.
  useEffect(() => {
    if (mode.kind !== 'saved') return
    if (row.onHand === mode.value) {
      const t = window.setTimeout(() => setMode({ kind: 'view' }), SAVED_MS)
      return () => window.clearTimeout(t)
    }
    const t = window.setTimeout(() => setMode({ kind: 'view' }), SAVED_MS * 2)
    return () => window.clearTimeout(t)
  }, [mode, row.onHand])

  const n = (v: number) => v.toLocaleString('en-GB')

  if (!row.countable || ctx.heldReason) {
    const why = row.countable ? ctx.heldReason : row.notCountable
    return <span className={s.count} title={why ?? undefined}>{n(row.onHand)}</span>
  }

  const open = () => {
    const seen = mode.kind === 'saved' ? mode.value : row.onHand
    setDraft(String(seen))
    setReason(DEFAULT_COUNT_REASON)
    setBad(false)
    editing.current = true
    setMode({ kind: 'edit', seen })
  }
  const close = (focus: boolean) => {
    editing.current = false
    setMode({ kind: 'view' })
    if (focus) window.setTimeout(() => pencil.current?.focus(), 0)
  }
  const commit = async (focusAfter: boolean) => {
    if (mode.kind !== 'edit' || committing.current || !editing.current) return
    const value = parseCount(draft)
    if (value === null) { setBad(true); return }
    if (value === mode.seen) { close(focusAfter); return }
    editing.current = false
    committing.current = true
    setMode({ kind: 'busy', value })
    try {
      const answer = await ctx.save(row, mode.seen, value, reason)
      if (answer.kind === 'saved') setMode({ kind: 'saved', value })
      else setMode({ kind: 'view' })
    } finally {
      committing.current = false
      if (focusAfter) window.setTimeout(() => pencil.current?.focus(), 0)
    }
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void commit(true) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true) }
  }

  if (mode.kind === 'edit') {
    const value = parseCount(draft)
    const delta = value === null ? '' : deltaWords(mode.seen, value)
    return (
      <span className={s.count}>
      <span
        ref={box}
        className={s.countEdit}
        onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) void commit(false) }}
        // Capture: the grid's own Escape (back to the cell) would blur the input first, and a blur saves.
        onKeyDownCapture={onKey}
      >
        <span className={s.seen}>{n(mode.seen)} →</span>
        {/* The DS tooltip also tells the grid to unclip this cell, so the editor can spill over its neighbours. */}
        <Tooltip label={`Enter saves · Esc puts ${mode.seen} back`}>
          <Input
            autoFocus
            size="xs"
            touch={touch}
            inputMode="numeric"
            className={s.countInput}
            fieldClassName={s.countInput}
            aria-label={`New on hand for ${row.sku} at ${row.locationCode ?? ''}: was ${mode.seen}`}
            aria-invalid={bad || undefined}
            aria-describedby={bad ? problemId : undefined}
            value={draft}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => { setDraft(e.target.value); setBad(false) }}
          />
        </Tooltip>
        {bad && <span id={problemId} role="alert" className={s.countProblem}>{countProblem(draft)}</span>}
        {!bad && delta && <span className={delta.startsWith('(−') ? s.minus : s.plus}>{delta}</span>}
        <Select size="xs" touch={touch} aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}>
          {(['Count', 'Write-off', 'Adjustment'] as const).map((g) => (
            <optgroup key={g} label={g}>
              {COUNT_REASONS.filter((r) => r.group === g).map((r) => <option key={r.id} value={r.id}>{r.label}{r.fiscal ? ' (Italian fiscal)' : ''}</option>)}
            </optgroup>
          ))}
        </Select>
      </span>
      </span>
    )
  }

  if (mode.kind === 'busy') {
    return (
      <span className={s.count} aria-live="polite">
        {n(mode.value)}
        <Tag tone="neutral">Saving…</Tag>
      </span>
    )
  }

  // View, or just saved: the pencil stays (focus comes back to it after Enter or Esc); "Saved" beside the new number.
  const shown = mode.kind === 'saved' ? mode.value : row.onHand
  return (
    <span className={s.count} aria-live="polite">
      {mode.kind === 'saved' && <Tooltip label="Saved. Undo is in the message below for 30 s."><Tag tone="success">Saved</Tag></Tooltip>}
      <Button
        ref={pencil}
        variant="quiet"
        size="xs"
        touch={touch}
        className={s.pencil}
        aria-label={`Set the count: ${row.sku} at ${row.locationCode ?? ''}, on hand ${shown}`}
        title="Set the count (type what is on the shelf)"
        onClick={(e) => { e.stopPropagation(); open() }}
      >
        <Pencil size={12} aria-hidden />
        {n(shown)}
      </Button>
    </span>
  )
}

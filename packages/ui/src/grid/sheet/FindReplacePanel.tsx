'use client'

/**
 * Find and replace in the sheet's titles (Bulk operations DS-5, 2026-12-08; board "Find and replace in titles").
 *
 * The panel opens under the sheet's toolbar: Find · Replace with · Match case · Whole word · In (which title columns) ·
 * Rows (the ticked rows, or every row on screen) · "41 titles match" · Review. The review is the DS `ReviewChangesModal`:
 * Now and New with the changed words marked, a note per line, and a new title over a channel's limit kept out unless the
 * person ticks "Include them". Replace hands the changes to the host as ONE set: the host writes them as one operation
 * (one save, one ⌘Z). Rules and words: `findReplaceModel.ts`.
 */
import { Fragment, useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'

import { Field } from '../../components/Field'
import { Button } from '../../primitives/Button'
import { Checkbox } from '../../primitives/Checkbox'
import { Input } from '../../primitives/Input'
import { SegmentedControl } from '../../primitives/SegmentedControl'
import { ReviewChangesModal } from '../../patterns/ReviewChangesModal'
import {
  DEFAULT_FIND_REPLACE_QUERY, findReplaceChanges, includeOverLabel, lineNote, matchCountLabel, overLimitSentence, planFindReplace,
  replaceButtonLabel, reviewButtonLabel, reviewHeldReason, reviewLine, reviewSummary, reviewTitleWords,
  type FindReplaceCell, type FindReplacePlan, type FindReplaceQuery, type FindReplaceTarget, type MarkedPart,
} from './findReplaceModel'
import type { SheetCellChange } from './sheetUndo'

/** The words a change takes out (`out`, in "Now") or puts in (`in`, in "New"), marked inside the value. */
export function ChangedWords({ parts, kind }: { parts: readonly MarkedPart[]; kind: 'out' | 'in' }) {
  const Mark = kind === 'out' ? 'del' : 'ins'
  return <>{parts.map((part, i) => part.marked
    ? <Mark key={i} className={`nds-changed-${kind}`}>{part.text}</Mark>
    : <Fragment key={i}>{part.text}</Fragment>)}</>
}

/** Which rows the search reads: the ticked rows (when any), or every row on screen. */
export interface FindReplaceRows {
  id: 'ticked' | 'all'
  /** The choice: "Ticked rows · 44", "This page · 25 products". */
  label: string
  /** The rows in the review's line: "44 ticked rows", "this page". */
  words: string
}

export interface FindReplacePanelProps {
  /** The title columns to search in; the first is the default ("Title · IT"), then "All languages on screen". */
  targets: readonly FindReplaceTarget[]
  /** The ticked rows first (only when some are ticked), then every row on screen. */
  rows: readonly FindReplaceRows[]
  /** Reads the cells of these columns in those rows, as the grid holds them now. */
  readCells: (colIds: readonly string[], rows: FindReplaceRows['id']) => FindReplaceCell[]
  /** The Shared product says when the listings that follow it get the new title. */
  scope: 'master' | 'channel'
  /** The changes as ONE set: the host writes them as one operation (one save, one ⌘Z). */
  onApply: (changes: SheetCellChange[]) => void
  onClose: () => void
}

export function FindReplacePanel({ targets, rows, readCells, scope, onApply, onClose }: FindReplacePanelProps) {
  const [query, setQuery] = useState<FindReplaceQuery>(DEFAULT_FIND_REPLACE_QUERY)
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '')
  const [rowsId, setRowsId] = useState<FindReplaceRows['id']>(rows[0]?.id ?? 'all')
  const [review, setReview] = useState<FindReplacePlan | null>(null)
  const [includeOver, setIncludeOver] = useState(false)
  const target = targets.find((t) => t.id === targetId) ?? targets[0]
  const rowsChoice = rows.find((r) => r.id === rowsId) ?? rows[0]
  const set = (patch: Partial<FindReplaceQuery>) => setQuery((q) => ({ ...q, ...patch }))
  // Read as the grid holds the cells now, on every change of the search; the review reads again when it opens.
  const plan = target && rowsChoice ? planFindReplace(readCells(target.colIds, rowsChoice.id), query) : { lines: [], held: 0 }
  const held = reviewHeldReason(query, plan.lines.length)
  const openReview = () => {
    if (!target || !rowsChoice || held) return
    setIncludeOver(false)
    setReview(planFindReplace(readCells(target.colIds, rowsChoice.id), query))
  }
  const changes = review ? findReplaceChanges(review.lines, includeOver) : []
  const overSentence = review ? overLimitSentence(review.lines) : null
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !review) { event.stopPropagation(); onClose() }
  }

  return (
    <div className="nds-find-replace" role="search" aria-label="Find and replace in titles" onKeyDown={onKeyDown}>
      <div className="nds-find-replace-row">
        <span className="nds-find-replace-text">
          <Field label="Find"><Input size="sm" autoFocus value={query.find} onChange={(e) => set({ find: e.target.value })} /></Field>
        </span>
        <span className="nds-find-replace-text">
          <Field label="Replace with"><Input size="sm" value={query.replace} onChange={(e) => set({ replace: e.target.value })} /></Field>
        </span>
        <span className="nds-find-replace-checks">
          <Checkbox label="Match case" checked={query.matchCase} onChange={(e) => set({ matchCase: e.target.checked })} />
          <Checkbox label="Whole word" checked={query.wholeWord} onChange={(e) => set({ wholeWord: e.target.checked })} />
        </span>
        <span className="nds-find-replace-grow" />
        <Button size="sm" variant="ghost" aria-label="Close find and replace" onClick={onClose}><X size={14} aria-hidden /></Button>
      </div>
      <div className="nds-find-replace-row">
        {targets.length > 0 && (
          <span className="nds-find-replace-choice">
            <span className="nds-field-lbl" aria-hidden="true">In</span>
            <SegmentedControl size="sm" ariaLabel="In" value={target?.id ?? ''} onChange={setTargetId} options={targets.map((t) => ({ value: t.id, label: t.label }))} />
          </span>
        )}
        {rows.length > 0 && (
          <span className="nds-find-replace-choice">
            <span className="nds-field-lbl" aria-hidden="true">Rows</span>
            <SegmentedControl size="sm" ariaLabel="Rows" value={rowsChoice?.id ?? 'all'} onChange={(v) => setRowsId(v as FindReplaceRows['id'])} options={rows.map((r) => ({ value: r.id, label: r.label }))} />
          </span>
        )}
        <span className="nds-find-replace-grow" />
        <span className="nds-find-replace-count" role="status">{query.find ? matchCountLabel(plan.lines.length) : ''}</span>
        <Button size="sm" variant="primary" heldReason={held} onClick={openReview}>{reviewButtonLabel(plan.lines.length)}</Button>
      </div>
      {review && target && rowsChoice && (
        <ReviewChangesModal
          open
          size="xl"
          onClose={() => setReview(null)}
          title={reviewTitleWords(query)}
          summary={reviewSummary(target.label, rowsChoice.words, scope)}
          lead={<p className="nds-review-line">{reviewLine(review)}</p>}
          warnings={overSentence ? [
            <span key="over" className="nds-find-replace-choice">
              <span>{overSentence}</span>
              <Checkbox tone="warning" label={includeOverLabel(review.lines)} checked={includeOver} onChange={(e) => setIncludeOver(e.target.checked)} />
            </span>,
          ] : undefined}
          changes={review.lines.map((line) => ({
            id: line.id,
            where: line.where,
            what: line.what,
            now: <ChangedWords parts={line.beforeParts} kind="out" />,
            next: <ChangedWords parts={line.afterParts} kind="in" />,
            note: lineNote(line, includeOver),
          }))}
          saveLabel={replaceButtonLabel(changes.length)}
          leadHeld={changes.length === 0 ? 'Every new title is kept out: include them to replace' : null}
          onSave={() => {
            onApply(changes)
            setReview(null)
            onClose()
          }}
        />
      )}
    </div>
  )
}

'use client'

import { ArrowRight, Check, Info, List, Send, Undo2, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { usePageWords } from '../page-words'
import './review-ask.css'

/**
 * owr-s2-12 step 6 (S1's walk 49, shots LF2/look/S1/m49-*; prototype rec.js "Review and ask the factory" — moved on purpose: the 3-step
 * "Ask for a change · Step 2 of 3" wizard, 660 × 708, that still showed the OLD pieces): on a confirmed order's Lines, the asks typed in
 * the table go to the factory through ONE window, 760 px — a table "Line · what | Before → After | an ask", "Why (if you want)", the
 * confirmed-order note, and the foot Cancel · Discard · Ask the factory. The SAME ask command as before (today's change request: the
 * asked pieces as cells, every ask in its note, the why under them); Send still waits for what it means (the impact read). Draws its
 * model only.
 */

export interface ReviewAskRow {
  readonly id: string
  /** "Race suit 1 · Pieces". */
  readonly what: string
  readonly before: string
  readonly after: string
}

export interface ReviewAskModel {
  readonly open: boolean
  /** "Your order 14 · Race suits 2027 · 1 change". */
  readonly subtitle: string
  readonly rows: readonly ReviewAskRow[]
  readonly why: string
  /** Why "Ask the factory" waits (words: the rules or what it means are read, a preview, offline), or null. */
  readonly held: string | null
  readonly busy: boolean
  /** A refusal in words, or null. */
  readonly problem: string | null
}

export interface ReviewAskActions {
  readonly onWhy: (text: string) => void
  readonly onSend: () => void
  /** Cancel, Esc, the X: the window closes, the asks stay in the table. */
  readonly onClose: () => void
  /** Discard: the asks go, the lines read as ordered. */
  readonly onDiscard: () => void
}

/** The why's longest words (the change request's note holds the asks and the why: 2000). */
export const WHY_MAX = 500

export function ReviewAskWindow({ model, actions }: { model: ReviewAskModel; actions: ReviewAskActions }) {
  const page = usePageWords()
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={page('review.title')}
      subtitle={model.subtitle}
      icon={List}
      tone="orange"
      size="lg"
      width={760} // owr-s2-24: P/rec.js:394 leReviewModal `.modal.wide.sendmodal` through owr-b-18's prop (no hand-made width rule)
      act={{ words: page('review.send'), icon: <Send size={14} aria-hidden />, onAct: actions.onSend, held: model.held, busy: model.busy }}
      // owr-s2-24: Cancel · Discard · Ask the factory, all at the right (rec.js:400 `.mfoot`, no `.grow`) — owr-b-18's `beside`, not a CSS reorder
      beside={
        <Button size="sm" variant="quiet" className="fw-prv-discard" heldReason={model.busy ? page('review.busy') : null} onClick={actions.onDiscard}>
          <X size={14} aria-hidden /> {page('review.discard')}
        </Button>
      }
      closeHeld={model.busy ? page('review.busy') : null}
    >
      <ReviewAskBody model={model} actions={actions} />
    </WindowShell>
  )
}

/** The window's body (exported for the tests: a window draws nothing on the server). */
export function ReviewAskBody({ model, actions }: { model: ReviewAskModel; actions: Pick<ReviewAskActions, 'onWhy'> }) {
  const page = usePageWords()
  return (
    <div className="fw-prv">
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      <table className="fw-prv-table">
        <thead>
          <tr>
            <th scope="col">{page('review.colWhat')}</th>
            <th scope="col">{page('review.colBefore')}</th>
            <th scope="col" aria-hidden />
            <th scope="col">{page('review.colAfter')}</th>
            <th scope="col">
              <span className="fw-prv-sr">{page('review.colKind')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">{row.what}</th>
              <td className="fw-prv-num">{row.before}</td>
              <td className="fw-prv-arrow" aria-hidden>
                <ArrowRight size={16} />
              </td>
              <td className="fw-prv-num">
                <strong>{row.after}</strong>
              </td>
              <td>
                <Pill tone="warning">{page('review.anAsk')}</Pill>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Field label={page('review.why')}>
        <Input value={model.why} maxLength={WHY_MAX} placeholder={page('review.whyPh')} disabled={model.busy} onChange={(event) => actions.onWhy(event.target.value)} />
      </Field>
      <p className="fw-prv-note" role="note">
        <Info size={16} aria-hidden />
        <span>
          <b>{page('review.noteLead')}</b> {page('review.note')}
        </span>
      </p>
    </div>
  )
}

/**
 * owr-s2-12 step 6 (walk 49; prototype rec.js savebar — moved on purpose: a light bar in the page "1 change not asked yet · Undo · Save
 * with ⌘S"): the dark bar floating at the foot of the Lines — "1 change not saved", Undo last edit, Discard, Review and ask….
 */
export function AskBar({ count, held, onUndo, onDiscard, onReview }: { count: number; held: string | null; onUndo: () => void; onDiscard: () => void; onReview: () => void }) {
  const page = usePageWords()
  return (
    <div className="fw-prv-bar" role="region" aria-label={page('review.barLabel')}>
      <strong className="fw-prv-bar-n" aria-live="polite">
        {page('review.notSaved', { count })}
      </strong>
      <span className="fw-prv-bar-grow" />
      <Button size="sm" variant="secondary" className="fw-prv-bar-btn" onClick={onUndo}>
        <Undo2 size={14} aria-hidden /> {page('review.undo')}
      </Button>
      <Button size="sm" variant="secondary" className="fw-prv-bar-btn" onClick={onDiscard}>
        <X size={14} aria-hidden /> {page('review.discard')}
      </Button>
      <Button size="sm" variant="primary" heldReason={held} onClick={onReview}>
        <Check size={14} aria-hidden /> {page('lines.review')}
      </Button>
    </div>
  )
}

'use client'

import { ArrowRight, Info, List, Send, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { usePageWords } from '../page-words'
import { AskImpact, type AskImpactModel } from './AskImpact'
import './review-ask.css'

/**
 * owr-s2-12 step 6 (prototype rec.js "Review and ask the factory") + Session 2 PR 4 (N10; design 3) — what was typed on a confirmed order's
 * Lines goes to the factory through ONE window, 760 px: a table "Line · what | Before → After | an ask", "Why (if you want)" for a change of
 * the order's own lines, the confirmed-order note, and the foot Cancel · Discard · Ask the factory. Draws its model only.
 */

export interface ReviewAskRow {
  readonly id: string
  /** "Race suit No. 27 · line 2 · Pieces". */
  readonly what: string
  readonly before: string
  readonly after: string
}

export interface ReviewAskModel {
  readonly open: boolean
  /** "2 changes". */
  readonly subtitle: string
  readonly rows: readonly ReviewAskRow[]
  /** The why's words; null: nothing here takes one (new lines only, each with its own note). */
  readonly why: string | null
  /** The customer has a change waiting already: this one joins it, in the server's words. */
  readonly adds: string | null
  readonly note: string
  /** A part that is fixed or has a price, and why; null: none. */
  readonly impact?: AskImpactModel | null
  /** Why "Ask the factory" waits (words: a preview, offline), or null. */
  readonly held: string | null
  readonly busy: boolean
  /** A refusal in words, or null. */
  readonly problem: string | null
}

export interface ReviewAskActions {
  readonly onWhy: (text: string) => void
  readonly onSend: () => void
  readonly onRetryImpact?: () => void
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
export function ReviewAskBody({ model, actions }: { model: ReviewAskModel; actions: Pick<ReviewAskActions, 'onWhy' | 'onRetryImpact'> }) {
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
      {model.impact ? <AskImpact model={model.impact} onRetry={actions.onRetryImpact} /> : null}
      {model.adds ? <Banner tone="info">{model.adds}</Banner> : null}
      {model.why !== null ? (
        <Field label={page('review.why')}>
          <Input value={model.why} maxLength={WHY_MAX} placeholder={page('review.whyPh')} disabled={model.busy} onChange={(event) => actions.onWhy(event.target.value)} />
        </Field>
      ) : null}
      <p className="fw-prv-note" role="note">
        <Info size={16} aria-hidden />
        <span>
          <b>{page('review.noteLead')}</b> {model.note}
        </span>
      </p>
    </div>
  )
}

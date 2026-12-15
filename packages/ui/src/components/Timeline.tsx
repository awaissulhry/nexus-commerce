'use client'

import type { ReactNode } from 'react'
import type { Tone } from '../primitives/tone'
import { AsOf } from './AsOf'
import { mergeLabels } from '../lib/labels'
import { TIMELINE_LABELS, type TimelineLabels } from './TimelineLabels'

export interface TimelineStep {
  key: string
  /** What happened, in words that carry the outcome on their own: "Channel refused 2 of 23", not "Processed". */
  label: ReactNode
  tone: Tone
  /**
   * When it happened (ISO). `null` = this step has not happened yet ("not yet"). Omit when the step has no time of its
   * own.
   */
  at?: string | null
  /** A muted line under the label: a reference, a count, the channel's sentence. */
  detail?: ReactNode
  /** A control at the end of the step's head line (2026-10-26): an Undo button. Name it for its step ("Undo Added"). */
  action?: ReactNode
  /**
   * The time in the host's own words, in place of the "2 min ago" words (FBA v3 board X02: "16:05", "~30 Dec",
   * "Fri 18 Dec"). With `at: null` the step is still "not yet" (a hollow ring) and says these words instead of "not yet".
   */
  when?: ReactNode
  /** A small tag after the time (board X02: the page that did it, "Inbound"). */
  tag?: ReactNode
}

export interface TimelineProps {
  steps: readonly TimelineStep[]
  /** The list's accessible name: "Publish steps". */
  label: string
  /** The read's clock, for "2 min ago". Default: now. */
  now?: number
  className?: string
  /** Its words in the person's language (B-W2b-04): the tone words, "not yet" and each time's words. Default English. */
  labels?: Partial<TimelineLabels>
}

/** Read by a screen reader before the label, so a warning or a failure is never told by colour alone. */
const toneWords = (words: TimelineLabels): Partial<Record<Tone, string>> => ({ warning: words.needsAttention, danger: words.problem })

/**
 * Timeline — a read-only record of what happened, in order (sheet publish parity, 2026-10-02).
 *
 * Not `Stepper`: a stepper is wizard navigation (a current step, clickable finished steps); this records events that
 * already happened and offers no action. Each step is a tone dot (decorative), a label, a time and a muted detail. The
 * dot is filled with the tone's TEXT colour, so it clears 3:1 on the surface (WCAG 1.4.11) in both themes; a step
 * that has not happened is a hollow ring.
 */
export function Timeline({ steps, label, now, className, labels }: TimelineProps) {
  const words = mergeLabels(TIMELINE_LABELS, labels)
  const TONE_WORD = toneWords(words)
  return (
    <ol className={`nds-timeline${className ? ` ${className}` : ''}`} aria-label={label}>
      {steps.map(step => (
        <li key={step.key} className={`nds-timeline-step tone-${step.tone}${step.at === null ? ' is-pending' : ''}${step.action != null ? ' has-action' : ''}`}>
          <span className="nds-timeline-dot" aria-hidden="true" />
          <span className="nds-timeline-body">
            <span className="nds-timeline-head">
              <span className="nds-timeline-label">
                {TONE_WORD[step.tone] && <span className="nds-vh">{TONE_WORD[step.tone]}</span>}
                {step.label}
              </span>
              {step.when != null
                ? <span className="nds-as-of">{step.when}</span>
                : step.at === null
                  ? <span className="nds-as-of">{words.notYet}</span>
                  : step.at !== undefined && <AsOf at={step.at} kind="event" now={now} labels={words.asOf} />}
              {step.tag != null && step.tag}
              {step.action != null && <span className="nds-timeline-action">{step.action}</span>}
            </span>
            {step.detail != null && <span className="nds-timeline-detail">{step.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  )
}

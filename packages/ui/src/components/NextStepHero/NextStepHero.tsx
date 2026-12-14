'use client'

/**
 * NextStepHero — a record's ONE next step at the top of its detail (Outbound order window, boards O07–O10, plan §9):
 * one sentence (the verdict), a line of why and how, an optional due line (a DueCell bar), and ONE action.
 *
 *   <NextStepHero tone="danger" icon="alert" title="Late 21 h · Ready to ship"
 *                 description="Stock covers both lines. The carrier rates show once the shipment exists."
 *                 due={<DueCell variant="bar" … />} action={<Button variant="primary">Create shipment</Button>} />
 *
 * - A tinted surface with a hairline border all round — not a Banner (no left accent bar, no dismiss): it is the state
 *   of the record, not a message about an event.
 * - Never colour alone: an icon per tone and the words. `aria-live="polite"`, so a new step is read out after a change.
 * - `loading`: a spinner, "Reading…" and a skeleton where the action will be; the due line stays when given, so the
 *   hero keeps its height when the read lands.
 * - Phone (≤ 760 px): the action takes the full width on its own line, a 44 px target.
 */
import { createElement, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, CircleArrowRight, PauseCircle } from 'lucide-react'

import { mergeLabels } from '../../lib/labels'
import { NEXT_STEP_HERO_LABELS, type NextStepHeroLabels } from './NextStepHeroLabels'
import { nextStepView, type NextStepIcon, type NextStepTone } from './nextStepHeroModel'
import './nextStepHero.css'

export interface NextStepHeroProps {
  /** The surface tint. Default `neutral`. */
  tone?: NextStepTone
  /** The glyph; default by tone (`nextStepIcon`). */
  icon?: NextStepIcon
  /** The verdict, one line. */
  title?: ReactNode
  /** Why, and what the action does. */
  description?: ReactNode
  /** The due line under the words (a DueCell `variant="bar"`). */
  due?: ReactNode
  /** The ONE action (a primary Button or link). */
  action?: ReactNode
  loading?: boolean
  className?: string
  labels?: Partial<NextStepHeroLabels>
}

const ICON = { alert: AlertTriangle, pause: PauseCircle, go: CircleArrowRight, ok: CheckCircle2 } as const

export function NextStepHero({ tone, icon, title, description, due, action, loading = false, className, labels }: NextStepHeroProps) {
  const words = mergeLabels(NEXT_STEP_HERO_LABELS, labels)
  const v = nextStepView({ tone, icon, loading, hasTitle: title != null, hasDescription: description != null, hasDue: due != null, hasAction: action != null })
  return (
    <section className={['nds-nextstep', className ?? ''].filter(Boolean).join(' ')} data-tone={v.tone} aria-label={words.region} aria-live="polite" aria-busy={v.loading || undefined}>
      <span className="nds-nextstep-ic" aria-hidden="true">
        {v.loading ? <span className="nds-spinner nds-nextstep-spin" /> : createElement(ICON[v.icon!], { size: 20 })}
      </span>
      <div className="nds-nextstep-main">
        {v.loading && (
          <>
            <p className="nds-nextstep-t" role="status">{words.reading}</p>
            <span className="nds-skeleton nds-nextstep-skel" aria-hidden="true" />
          </>
        )}
        {v.showTitle && <p className="nds-nextstep-t">{title}</p>}
        {v.showDescription && <p className="nds-nextstep-d">{description}</p>}
        {v.showDue && <div className="nds-nextstep-due">{due}</div>}
      </div>
      {v.action === 'button' && <div className="nds-nextstep-act">{action}</div>}
      {v.action === 'skeleton' && <div className="nds-nextstep-act"><span className="nds-skeleton nds-nextstep-skelbtn" aria-hidden="true" /></div>}
    </section>
  )
}

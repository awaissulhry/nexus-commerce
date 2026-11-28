'use client'

import { Check, Hand } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../../lib/people-picture/view/PeoplePicture'
import { Section } from '../../../../../lib/record-sections/Kit'
import type { TeamAsk } from '../../api'
import { BASKETS_NAMESPACE } from '../../model'
import { teamPictureSourceOf } from './model'
import '../../baskets.css'

/**
 * owb-fl-lm4 (design prototype teams.js teamsPage: `sec({ title: 'Asked by a team leader…', icon: 'hand', tone: 'yellow', n })` with one
 * `.reqrow` per open ask) — on the DS section kit: the yellow hand mark, the title, the count; a row per ask: the team's badge,
 * "<b>Team</b> asks: more people today · 10:42", and Done (only for a reader who may say it). A failed Done says so under the rows.
 * View only.
 */

export interface TeamAsksViewModel {
  readonly asks: readonly TeamAsk[]
  /** The ask whose Done is on its way (its button waits). */
  readonly busy: string | null
  /** Why the last Done did not go, in words; null: nothing to say. */
  readonly problem: string | null
}

export interface TeamAsksViewActions {
  readonly onDone: (ask: TeamAsk) => void
}

export function TeamAsksView({ model, actions }: { readonly model: TeamAsksViewModel; readonly actions: TeamAsksViewActions }) {
  const t = useT(BASKETS_NAMESPACE)
  const locale = useLocale()
  return (
    <Section id="team-asks" title={t('teamAsks.title')} icon={<Hand size={16} />} tone="yellow" count={model.asks.length}>
      <ul className="fw-tka">
        {model.asks.map((ask) => (
          <li key={ask.callId} className="fw-tka-row">
            <PeoplePicture source={teamPictureSourceOf(ask.team)} size="sm" nameBeside />
            <span className="fw-tka-words">
              <b>{ask.team.name}</b> {t('teamAsks.asks', { kind: t(`teamAsks.kind.${ask.kind}`) })} <small className="fw-tka-at">· {formatTime(ask.at, { locale })}</small>
            </span>
            {ask.canDone ? (
              <Button size="sm" className="fw-tka-done" heldReason={model.busy !== null ? t('window.busy') : null} aria-label={t('teamAsks.doneLabel', { team: ask.team.name })} onClick={() => actions.onDone(ask)}>
                <Check size={14} aria-hidden /> {t('teamAsks.done')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
    </Section>
  )
}

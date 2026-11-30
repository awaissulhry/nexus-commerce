'use client'

import type { ReactElement } from 'react'
import { AlertTriangle, Check, Clock, Pause, type LucideIcon } from 'lucide-react'
import { Tag } from '@nexus/ui/primitives'
import { chipClassOf } from '../../../_shared/record-frame/band-chip'
import { useT } from '../../../../lib/i18n/provider'
import { factMarksOf, markToneOf, markWordsOf, ORDER_TEAMS_NS, type MarkCode, type RowFacts } from '../model'

/**
 * owb-ss7 (7.2; design § 5zd "each row says: the leader, the people, the baskets in work (and its limit), worked for this brand, takes
 * no new order, over its limit, missing today, late") — what the person in charge must know of a team before the yes, in one line
 * and its marks. A team's figures only; a small team (the API sent null) says so instead of a number.
 * owr-s3-15 (D12; prototype teams.js:84 `<span class="flag t-emerald">${ic('check')}worked for this customer</span>`, v2.css:77-78
 * `.flag`): "worked for this customer" is the design's emerald flag with its check.
 * owr-s3-16 (teams.js:84): EVERY mark is the design's flag, with its icon and in small letters — worked for this customer (emerald,
 * check) · takes no new order (slate, pause) · over its limit (red, alert) · n missing today (yellow, alert) · n late (red, clock). The
 * flag is the base's band chip (areas/_shared/record-frame/band-chip: a DS Tag + `chipClassOf(tone)`), the ONE drawing of the design's
 * `.flag`; no flag look of its own stays in teams.css.
 */

/** teams.js:84: the icon of each mark's flag. */
const MARK_ICON: Readonly<Record<MarkCode, LucideIcon>> = { NO_NEW_ORDERS: Pause, OVER_LIMIT: AlertTriangle, MISSING_TODAY: AlertTriangle, LATE: Clock }

export function TeamFactsLine({ facts }: { facts: RowFacts }): ReactElement {
  const t = useT(ORDER_TEAMS_NS)
  const { worked, marks } = factMarksOf(facts)
  const load = facts.load
  const parts = [
    facts.leaderName ? t('facts.leader', { name: facts.leaderName }) : t('facts.noLeader'),
    facts.people !== null ? t('facts.people', { count: facts.people }) : null,
    load.kind === 'small' ? t('facts.small') : load.kind === 'of' ? t('facts.loadOf', { count: load.inWork, max: load.max }) : t('facts.load', { count: load.inWork }),
  ].filter((part): part is string => part !== null)
  return (
    <span className="fw-tm-facts">
      <span className="fw-tm-facts-l">{parts.join(' · ')}</span>
      {worked || marks.length > 0 ? (
        <span className="fw-tm-marks">
          {worked ? (
            <Tag tone="success" className={chipClassOf('success')}>
              <Check size={12} aria-hidden />
              {t('give.worked')}
            </Tag>
          ) : null}
          {marks.map((mark) => {
            const said = markWordsOf(mark)
            const tone = markToneOf(mark.code)
            const Icon = MARK_ICON[mark.code]
            return (
              <Tag key={mark.code} tone={tone} className={chipClassOf(tone)}>
                <Icon size={12} aria-hidden />
                {t(said.key, said.params)}
              </Tag>
            )
          })}
        </span>
      ) : null}
    </span>
  )
}

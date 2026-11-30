'use client'

import type { ReactElement } from 'react'
import { AnswerLine } from '../../../../../../lib/record-sections/Kit' // owb-of-lm8: the design's answer line
import { CalendarClock, CircleAlert, Clock, FileText, Hourglass, ShieldAlert, Users } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { FilterChip, Skeleton } from '@nexus/ui/primitives'
import { useLocale } from '../../../../../../lib/i18n/provider'
import type { PeopleAnswer as Answer, PeopleChip } from '../../people/answer'
import { PEOPLE_FACTS_ID, said } from '../../people/model'
import { sentenceOf, usePeopleSay } from './say'

/**
 * F-CA-109 (customer page › PEOPLE & ADDRESSES tab, lane ca-; 10-design §4; 18-lead-settles Z5) — the tab's answer line: ONE sentence (a
 * DS Banner, a warning when something waits on us) and the chips of what waits on us (DS FilterChips; pressed = its filter is on). A chip
 * is a door to EXACTLY its rows: its section shows only those, with "Show all" to leave. Draws its model; reads nothing.
 * owr-s2-18 (look round 2, S2-23 / C-O12): no longer the tab's top line — the design's sentence is (PeopleLine); these facts and chips are
 * the first thing in the People section's "More" (PEOPLE_FACTS_ID), a door still to exactly its rows.
 */

const ICON: Readonly<Record<PeopleChip, ReactElement>> = {
  check: <Clock size={13} aria-hidden />,
  basis: <ShieldAlert size={13} aria-hidden />,
  expired: <Hourglass size={13} aria-hidden />,
  ends: <CalendarClock size={13} aria-hidden />,
  seats: <Users size={13} aria-hidden />,
  noQuotes: <CircleAlert size={13} aria-hidden />,
  noInvoices: <CircleAlert size={13} aria-hidden />,
  registered: <FileText size={13} aria-hidden />,
  noRegistered: <CircleAlert size={13} aria-hidden />,
}

export function PeopleAnswer({ answer, filter, reading, onChip }: { answer: Answer | null; filter: PeopleChip | null; reading?: boolean; onChip?: (chip: PeopleChip | null) => void }) {
  const say = usePeopleSay()
  const locale = useLocale()
  if (reading || !answer)
    return (
      <div id={PEOPLE_FACTS_ID} className="fw-ca-ans">
        <Banner tone="info" title={<Skeleton height={16} width="60%" />} />
      </div>
    )
  return (
    <div id={PEOPLE_FACTS_ID} className="fw-ca-ans">
      {/* owb-of-lm8 (LOOK MATCH; prototype rec.js answerLine): the tab's ONE tinted answer line (blue, or yellow while something waits on
          us), its chips at its end. */}
      <AnswerLine
        icon={answer.tone === 'warning' ? <Clock aria-hidden /> : <Users aria-hidden />}
        tone={answer.tone === 'warning' ? 'yellow' : 'blue'}
        doors={
          answer.chips.length > 0 ? (
            <span className="fw-ca-chips" role="group" aria-label={say(said('answer.chipsLabel'))}>
              {answer.chips.map((chip) => (
                <FilterChip key={chip.id} className={`is-${chip.tone}`} pressed={filter === chip.id} onClick={() => onChip?.(filter === chip.id ? null : chip.id)}>
                  {ICON[chip.id]}
                  {say(chip.label)}
                </FilterChip>
              ))}
            </span>
          ) : undefined
        }
      >
        {sentenceOf(answer.words.map(say), locale)}
      </AnswerLine>
    </div>
  )
}

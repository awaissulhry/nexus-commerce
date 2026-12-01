'use client'

import type { ReactElement, ReactNode } from 'react'
import { Ban, CircleAlert, Clock, Hourglass, Info } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { FilterChip } from '@nexus/ui/primitives'
import { useLocale } from '../../../../../../lib/i18n/provider'
import type { TermsAnswer as Answer, TermsChipId } from '../../terms/answer'
import { said, sentenceOf, TERMS_ANSWER_ID } from '../../terms/model'
import { useTermsSay } from './say'

/**
 * F-CT-302 (customer page › TERMS & REQUIREMENTS tab, lane ct-; 10-design §4; 18-lead-settles Z27, Z28) — the tab's answer line: ONE
 * sentence for the company the reader works in (a DS Banner: danger when a danger chip shows, warning when a warning one does) and the
 * chips of what waits on us (DS FilterChips, People's pattern; pressed = its rows are marked). A chip opens its section and marks
 * EXACTLY its rows; a door chip leaves for Quotes › Order waits. No tab count. Draws its model; reads nothing.
 */

const ICON: Readonly<Record<TermsChipId, ReactElement>> = {
  hold: <Ban size={13} aria-hidden />,
  waitHold: <Clock size={13} aria-hidden />,
  waitPo: <Clock size={13} aria-hidden />,
  waitOrder: <Clock size={13} aria-hidden />,
  noIdentity: <CircleAlert size={13} aria-hidden />,
  noSdi: <CircleAlert size={13} aria-hidden />,
  viesEnds: <Hourglass size={13} aria-hidden />,
  viesInvalid: <CircleAlert size={13} aria-hidden />,
  viesUnchecked: <CircleAlert size={13} aria-hidden />,
}

/*
 * owr-s2-39b step 5 (look round 7 C-O10d: "the blue banner 'With Seed A: …' above Hold"; prototype rec.js:238-243 Terms: the Hold card
 * first, no answer line): the banner is drawn ONLY while something waits on us (a chip: a hold, a quote that waits, a missing identity or
 * SDI code, VIES) — those doors have no place in the design, and they are never dropped (D12). Nothing waits: no banner, as the design
 * (its sentence is in the sections below: Hold, Commercial terms, Requirements, Tax identity). Still read: nothing.
 */
export function TermsAnswer({ answer, chip, reading, onChip }: { answer: Answer | null; chip: TermsChipId | null; reading?: boolean; onChip?: (chip: TermsChipId | null) => void }) {
  const say = useTermsSay()
  const locale = useLocale()
  if (reading || !answer || answer.chips.length === 0) return null
  const icon = answer.tone === 'danger' ? <Ban size={18} aria-hidden /> : answer.tone === 'warning' ? <Clock size={18} aria-hidden /> : <Info size={18} aria-hidden />
  const words = sentenceOf(answer.words.map(say), locale)
  return (
    <div id={TERMS_ANSWER_ID} className="fw-ctr-ans">
      <Banner
        tone={answer.tone}
        icon={icon}
        title={
          <span className="fw-ctr-ans-t">
            <span>{answer.lead ? `${say(answer.lead)} ${words}` : words}</span>
            {answer.fallback ? <span className="fw-ctr-sub">{say(answer.fallback)}</span> : null}
          </span>
        }
      >
        {answer.chips.length > 0 ? (
          <div className="fw-ctr-chips" role="group" aria-label={say(said('ct.answer.chipsLabel'))}>
            {answer.chips.map((item) => (
              <FilterChip key={item.id} className={`is-${item.tone}`} pressed={item.door ? undefined : chip === item.id} onClick={() => onChip?.(chip === item.id ? null : item.id)}>
                {ICON[item.id]}
                {say(item.label)}
              </FilterChip>
            ))}
          </div>
        ) : null}
      </Banner>
    </div>
  )
}

/** ct-fx3 G-W09 (walk W-09): a section's answer line, marked when a chip with no rows of its own points at the section. */
export function SectionAnswer({ marked, children }: { marked: boolean; children: ReactNode }): ReactElement {
  return <span className={`fw-ctr-sa${marked ? ' is-mark' : ''}`}>{children}</span>
}

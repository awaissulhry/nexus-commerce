'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { Check, Info, PackageCheck, TriangleAlert } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import { floorTime } from '../../format'
import { useFloorFormatLocale } from '../../use-floor-locale'
import type { ReleaseWaitRead, StandingCheck } from '../api'
import { BASKET_NS } from '../parts'
import { nameOf, plainWaitsOf, waitWordsOf } from './model'
import './check.css'

/**
 * A basket whose check is signed and whose release waits, first on its page: that it is passed and not released yet, what is kept, what is missing and who adds it, or that a second person must
 * release it and who can now. Whoever may release it presses "Release" here, with their own PIN. Every line is what the office read a
 * moment ago (a paper added since is gone from it); "told at" stands only when the message to the office went. View only.
 */
export function CheckCard({ standing, busy, fresh = false, onRelease }: { readonly standing: StandingCheck; readonly busy: boolean; /** Signed a moment ago on this page: the answer to that PIN. */ readonly fresh?: boolean; readonly onRelease: () => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const locale = useFloorFormatLocale()
  const time = (at: string) => floorTime(at, { locale })
  const waits = plainWaitsOf(standing)
  const second = standing.secondPerson
  // The answer to a PIN stands where the person looks: the page was scrolled down to the last tile when they pressed.
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!fresh) return
    card.current?.focus({ preventScroll: true })
    card.current?.scrollIntoView({ block: 'center' })
  }, [fresh])
  const adds = waits.length > 0 ? nameOf(waits.flatMap((wait) => wait.people)) : null
  return (
    <>
      <div className="fw-bk-card fw-ck-card" role="status" ref={card} tabIndex={-1}>
        <Line tone="success" icon={<Check />} title={tb('check.passedWaits')} text={tb(standing.mine ? 'check.passedByYou' : 'check.passedAt', { time: time(standing.passedAt) })} />
        {waits.map((wait) => {
          const name = nameOf(wait.people)
          const who = wait.paper ? (name ? tb('check.adds', { name }) : tb('check.officeAdds')) : tb('check.officeClears')
          return <Line key={wait.code} tone="warning" icon={<TriangleAlert />} title={tb(`check.wait.${waitWordsOf(wait.code)}`)} text={[who, ...(wait.toldAt ? [tb('check.toldAt', { time: time(wait.toldAt) })] : [])].join(' ')} />
        })}
        {second ? (
          <Line
            tone="warning"
            icon={<TriangleAlert />}
            title={tb('check.second')}
            text={[standing.faults ? tb('check.secondFault', { words: standing.faults }) : tb('check.secondRule'), ...(second.toldAt ? [tb('check.toldAt', { time: time(second.toldAt) })] : [])].join(' ')}
          />
        ) : null}
      </div>
      {waits.length > 0 ? (
        <div className="fw-ck-kept">
          <Info aria-hidden="true" />
          <span>
            <b>{tb(standing.mine ? 'check.keptYours' : 'check.kept')}</b>
            <span>{adds ? tb('check.keptAdds', { name: adds }) : tb('check.keptOffice')}</span>
          </span>
        </div>
      ) : null}
      {second && !standing.mayRelease && second.people.length > 0 ? (
        <section aria-labelledby="fw-ck-who">
          <h2 id="fw-ck-who" className="fw-ck-head">
            {fw('check.whoNow')}
          </h2>
          <ul className="fw-bk-card fw-ck-people">
            {second.people.map((person, index) => (
              <li key={`${person.name ?? ''}-${index}`} className="fw-ck-person">
                <PeoplePicture source={{ name: person.name ?? tb('check.anInspector') }} size="md" nameBeside />
                <span>
                  <b>
                    <bdi>{person.name ?? tb('check.anInspector')}</bdi>
                  </b>
                  <span className="fw-ck-sub">{tb(`check.where.${person.where}`)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {standing.mayRelease ? (
        <FloorButton size="lg" variant="success" block icon={<PackageCheck />} heldReason={busy ? tb('homePage.loading') : null} onClick={onRelease}>
          {fw('check.release')}
        </FloorButton>
      ) : null}
    </>
  )
}

/**
 * Before the check: what its release would wait for, and who adds it, so that the paper can be on its way while the garment is looked at.
 * The check can be done now; nobody reads of a missing paper for the first time after the PIN.
 */
export function AheadCard({ waits }: { readonly waits: readonly ReleaseWaitRead[] }) {
  const tb = useT(BASKET_NS)
  return (
    <div className="fw-bk-card fw-ck-card" role="note">
      {waits.map((wait) => {
        const name = nameOf(wait.people)
        return <Line key={wait.code} tone="warning" icon={<TriangleAlert />} title={tb(`check.wait.${waitWordsOf(wait.code)}`)} text={wait.paper ? (name ? tb('check.adds', { name }) : tb('check.officeAdds')) : tb('check.officeClears')} />
      })}
      <p className="fw-ck-aheadnote">{tb('check.ahead')}</p>
    </div>
  )
}

function Line({ tone, icon, title, text }: { readonly tone: 'success' | 'warning'; readonly icon: ReactNode; readonly title: string; readonly text: string | null }) {
  return (
    <div className="fw-ck-line">
      <span className="fw-ck-dot" data-tone={tone} aria-hidden="true">
        {icon}
      </span>
      <span>
        <b>{title}</b>
        {text ? <span className="fw-ck-sub">{text}</span> : null}
      </span>
    </div>
  )
}

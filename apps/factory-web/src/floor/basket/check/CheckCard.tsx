'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { Check, Info, PackageCheck, Tag, TriangleAlert } from 'lucide-react'
import { LABEL_WAITS, labelReasonWords } from '@nexus/factory-domain/quality/release/basket'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import type { Translate } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import { floorTime } from '../../format'
import { useFloorFormatLocale } from '../../use-floor-locale'
import type { ReleaseWaitRead, StandingCheck } from '../api'
import { BASKET_NS } from '../parts'
import { labelFactsOf, mayGoWithout, nameOf, plainWaitsOf, stillWaits, waitWordsOf } from './model'
import './check.css'

/**
 * A basket whose check is signed and whose release waits, first on its page: that it is passed and not released yet, what is kept, what is missing and who adds it, or that a second person must
 * release it and who can now. Whoever may release it presses "Release" here, with their own PIN. Every line is what the office read a
 * moment ago (a paper added since is gone from it); "told at" stands only when the message to the office went. View only.
 */
export function CheckCard({ standing, busy, fresh = false, labelReason = null, language = 'en', onRelease, onWithoutLabel, fibresAct = null }: { readonly standing: StandingCheck; readonly busy: boolean; /** Signed a moment ago on this page: the answer to that PIN. */ readonly fresh?: boolean; readonly onRelease: () => void } & WithoutLabel) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const locale = useFloorFormatLocale()
  const time = (at: string) => floorTime(at, { locale })
  const all = plainWaitsOf(standing)
  const waits = stillWaits(all, labelReason)
  const second = standing.secondPerson
  // The answer to a PIN stands where the person looks: the page was scrolled down to the last tile when they pressed.
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!fresh) return
    card.current?.focus({ preventScroll: true })
    card.current?.scrollIntoView({ block: 'center' })
  }, [fresh])
  // What a reason does not pass: the paper somebody adds. A label alone holds nobody who may release the basket.
  const stops = waits.filter((wait) => !mayGoWithout(wait))
  const asks = waits.some(mayGoWithout)
  const adds = stops.length > 0 ? nameOf(stops.flatMap((wait) => wait.people)) : null
  return (
    <>
      <div className="fw-bk-card fw-ck-card" role="status" ref={card} tabIndex={-1}>
        <Line tone="success" icon={<Check />} title={tb('check.passedWaits')} text={tb(standing.mine ? 'check.passedByYou' : 'check.passedAt', { time: time(standing.passedAt) })} />
        {waits.map((wait) => {
          const name = nameOf(wait.people)
          const who = wait.label ? labelLine(tb, wait, language) : wait.paper ? (name ? tb('check.adds', { name }) : tb('check.officeAdds')) : tb('check.officeClears')
          return <Line key={wait.code} tone="warning" icon={<TriangleAlert />} title={tb(`check.wait.${waitWordsOf(wait.code)}`)} text={[who, ...(wait.toldAt ? [tb('check.toldAt', { time: time(wait.toldAt) })] : [])].join(' ')} />
        })}
        {waits.some((wait) => wait.label === 'NO_FIBRES') ? fibresAct : null}
        <WithoutLabelPart waits={all} labelReason={labelReason} language={language} change onWithoutLabel={onWithoutLabel} />
        {second ? (
          <Line
            tone="warning"
            icon={<TriangleAlert />}
            title={tb('check.second')}
            text={[standing.faults ? tb('check.secondFault', { words: standing.faults }) : tb('check.secondRule'), ...(second.toldAt ? [tb('check.toldAt', { time: time(second.toldAt) })] : [])].join(' ')}
          />
        ) : null}
      </div>
      {stops.length > 0 ? (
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
        <FloorButton size="lg" variant="success" block icon={<PackageCheck />} heldReason={busy ? tb('homePage.loading') : null} {...(asks ? { 'aria-haspopup': 'dialog' as const } : {})} onClick={asks && onWithoutLabel ? onWithoutLabel : onRelease}>
          {asks ? tb('check.withoutLabel') : fw('check.release')}
        </FloorButton>
      ) : null}
    </>
  )
}

/**
 * Before the check: what its release would wait for, and who adds it, so that the paper can be on its way while the garment is looked at.
 * The check can be done now; nobody reads of a missing paper for the first time after the PIN.
 */
export function AheadCard({ waits, labelReason = null, language = 'en', onWithoutLabel, fibresAct = null }: { readonly waits: readonly ReleaseWaitRead[] } & WithoutLabel) {
  const tb = useT(BASKET_NS)
  const open = stillWaits(waits, labelReason)
  return (
    <div className="fw-bk-card fw-ck-card" role="note">
      {open.map((wait) => {
        const name = nameOf(wait.people)
        return <Line key={wait.code} tone="warning" icon={<TriangleAlert />} title={tb(`check.wait.${waitWordsOf(wait.code)}`)} text={wait.label ? labelLine(tb, wait, language) : wait.paper ? (name ? tb('check.adds', { name }) : tb('check.officeAdds')) : tb('check.officeClears')} />
      })}
      {open.some((wait) => wait.label === 'NO_FIBRES') ? fibresAct : null}
      <WithoutLabelPart waits={waits} labelReason={labelReason} language={language} onWithoutLabel={onWithoutLabel} />
      {open.some((wait) => !mayGoWithout(wait)) ? <p className="fw-ck-aheadnote">{tb('check.ahead')}</p> : null}
    </div>
  )
}

interface WithoutLabel {
  /** Why it goes without a garment label, as it was said on this phone; null: not said. */
  readonly labelReason?: string | null
  readonly language?: string
  /** Opens "Without the label: why?". */
  readonly onWithoutLabel?: (() => void) | undefined
  /** "Print without them": the label names no fibres for a textile part. */
  readonly fibresAct?: ReactNode
}

/** The reason given, and the button to give it (or another one). `change`: a checked basket has its own big button for the first time. */
function WithoutLabelPart({ waits, labelReason, language = 'en', change = false, onWithoutLabel }: { readonly waits: readonly ReleaseWaitRead[]; readonly change?: boolean } & WithoutLabel) {
  const tb = useT(BASKET_NS)
  if (!waits.some(mayGoWithout) || !onWithoutLabel || (change && !labelReason)) return null
  return (
    <>
      {labelReason ? <Line tone="success" icon={<Check />} title={tb('check.goesWithout')} text={labelReasonWords(labelReason, language)} /> : null}
      <div className="fw-ck-aheadact">
        <FloorButton size="md" variant="secondary" block icon={<Tag />} aria-haspopup="dialog" onClick={onWithoutLabel}>
          {tb(labelReason ? 'check.withoutChange' : 'check.withoutLabel')}
        </FloorButton>
      </div>
    </>
  )
}

/** Why there is no label, and that whoever may release the basket says why it goes without. */
const labelLine = (tb: Translate, wait: Pick<ReleaseWaitRead, 'label' | 'labelWhy' | 'pass' | 'mine'>, locale: string): string => [tb(`check.label.${LABEL_WAITS.find((key) => key === wait.label) ?? 'NOT_PRINTABLE'}`, labelFactsOf(wait.labelWhy, new Intl.ListFormat(locale, { type: 'conjunction' }).format((wait.labelWhy?.parts ?? []).map((part) => tb(`check.part.${part}`))))), tb(mayGoWithout(wait) ? 'check.withoutMay' : 'check.officeClears')].join(' ')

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

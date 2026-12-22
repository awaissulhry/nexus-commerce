'use client'

import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import type { Person, Wait } from '../api'
import { CHECK_NS, knownWait, type Outcome } from '../model'

/** "Otto Owner (in the office)": who can clear it; a person whose name this reader may not see is "an inspector". */
export function usePeopleWords(): (people: readonly Person[]) => string {
  const t = useT(CHECK_NS)
  return (people) => people.map((person) => t(`where.${person.where}`, { name: person.name ?? t('anInspector') })).join(', ')
}

/** One thing a release waits for: what, who clears it, and when they were told (only when they were). */
export function WaitLine({ wait }: { readonly wait: Pick<Wait, 'code' | 'message' | 'fix' | 'people' | 'toldAt'> }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  const people = usePeopleWords()
  return (
    <li>
      {knownWait(wait.code) ? t(`wait.${wait.code}`) : `${wait.message} ${wait.fix}`}
      {wait.people.length > 0 ? ` ${t('whoCan', { people: people(wait.people) })}` : ''}
      {wait.toldAt ? ` ${t('toldAt', { time: formatTime(wait.toldAt, { locale }) })}` : ''}
    </li>
  )
}

/** What the last press could not finish: passed but still waiting, refused, or a label that is not on the printer. The rest is in the toast. */
export function OutcomeLines({ outcome, onDismiss }: { readonly outcome: Outcome; readonly onDismiss: () => void }) {
  const t = useT(CHECK_NS)
  const close = (
    <Button size="sm" variant="quiet" onClick={onDismiss}>
      {t('dismiss')}
    </Button>
  )
  return (
    <>
      {outcome.waits.map((row) => (
        <Banner key={row.bundleId} tone="info" title={t('outcome.waits', { piece: basketNameOf(row.code) })} action={close}>
          <ul className="fw-q-lines">
            {row.waits.map((wait) => (
              <WaitLine key={wait.code} wait={wait} />
            ))}
          </ul>
        </Banner>
      ))}
      {outcome.problems.map((row) => (
        <Banner key={row.bundleId} tone="warning" title={t('outcome.problem', { piece: basketNameOf(row.code) })} action={close}>
          {[row.message, row.fix].filter(Boolean).join(' ')}
        </Banner>
      ))}
      {outcome.labels.map((row) => (
        <Banner key={row.code} tone="warning" title={t('outcome.label', { piece: basketNameOf(row.code) })} action={close}>
          {t('outcome.labelBody')}
        </Banner>
      ))}
    </>
  )
}

'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import type { Person, Wait } from '../api'
import { CHECK_NS, knownWait, mayGoWithout, waitWords, wayTo, type Outcome } from '../model'

/** "Otto Owner (in the office)": who can clear it; a person whose name this reader may not see is "an inspector". */
export function usePeopleWords(): (people: readonly Person[]) => string {
  const t = useT(CHECK_NS)
  return (people) => people.map((person) => t(`where.${person.where}`, { name: person.name ?? t('anInspector') })).join(', ')
}

/**
 * One thing a release waits for: what, who clears it, and when they were told (only when they were). A reader whose own role clears it is
 * not named to themselves: they get the button that opens the place to do it (a missing label: the one that makes it, here). `sizes`: only these of the pieces chosen wait for it.
 */
export function WaitLine({ wait, prefix, sizes = null, labelAct, paperAct }: { readonly wait: Wait; readonly prefix: string; readonly sizes?: string | null; /** "Make the standard label" of the product. */ readonly labelAct?: ((styleId: string) => ReactNode) | undefined; /** "Add the paper…" of the product, for who keeps the declarations. */ readonly paperAct?: ((styleId: string) => ReactNode) | undefined }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  const people = usePeopleWords()
  // A signed paper is added here, in a window over the page; everything else opens its own page.
  const paper = wait.code === 'DOCUMENTS' && wait.mine && wait.styleId && paperAct ? paperAct(wait.styleId) : null
  const way = paper ? null : wayTo(wait, prefix)
  return (
    <li className="fw-qc-wait">
      <span>
        {sizes ? `${t('forSizes', { sizes })} ` : ''}
        {knownWait(wait.code) ? t(waitWords(wait)) : `${wait.message} ${wait.fix}`}
        {way || paper ? ` ${t('youCan')}` : mayGoWithout(wait) ? ` ${t('without.may')}` : wait.code === 'LABELS' && wait.label === 'NO_TEMPLATE' ? ` ${t('without.number')}` : wait.people.length > 0 ? ` ${t('whoCan', { people: people(wait.people) })}` : ''}
        {!way && !paper && !mayGoWithout(wait) && wait.toldAt ? ` ${t('toldAt', { time: formatTime(wait.toldAt, { locale }) })}` : ''}
      </span>
      {paper}
      {way ? (
        <Button size="sm" asChild>
          <Link href={way.href}>{t(`do.${way.key}`)}</Link>
        </Button>
      ) : null}
      {wait.code === 'LABELS' && wait.label === 'NO_TEMPLATE' && wait.styleId && labelAct ? labelAct(wait.styleId) : null}
    </li>
  )
}

/** What the last press could not finish: passed but still waiting, refused, or a label that is not on the printer. The rest is in the toast. */
export function OutcomeLines({ outcome, prefix, labelAct, paperAct, onDismiss }: { readonly outcome: Outcome; readonly prefix: string; readonly labelAct?: ((styleId: string) => ReactNode) | undefined; readonly paperAct?: ((styleId: string) => ReactNode) | undefined; readonly onDismiss: () => void }) {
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
              <WaitLine key={wait.code} wait={wait} prefix={prefix} labelAct={labelAct} paperAct={paperAct} />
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

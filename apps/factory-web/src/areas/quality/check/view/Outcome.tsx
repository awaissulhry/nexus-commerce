'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatDate, formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import type { Person, Wait } from '../api'
import { languageName } from '../../../../lib/language-name'
import { CHECK_NS, eachPaper, knownWait, mayGoWithout, MEASURE_POINTS, waitFacts, waitWords, wayTo, wayToLabel, type LabelRights, type Outcome } from '../model'

/** "Otto Owner (in the office)": who can clear it; a person whose name this reader may not see is "an inspector". */
export function usePeopleWords(): (people: readonly Person[]) => string {
  const t = useT(CHECK_NS)
  return (people) => people.map((person) => t(`where.${person.where}`, { name: person.name ?? t('anInspector') })).join(', ')
}

const NOBODY: LabelRights = { printers: false, sizes: false, labels: false, certificates: false, personRecord: false, personReview: false }

/**
 * One thing a release waits for: what, who clears it, and when they were told (only when they were). A reader whose own role clears it is
 * not named to themselves: they get the button that opens the place to do it (a missing label: the one that makes it, here). `sizes`: only these of the pieces chosen wait for it.
 */
export function WaitLine({ wait, prefix, sizes = null, labelAct, paperAct, fibresAct, may = NOBODY }: { /** A textile part without fibres: its own words and its two ways. */ readonly fibresAct?: ((wait: Wait) => ReactNode) | undefined; readonly paperAct?: ((styleId: string) => ReactNode) | undefined; readonly wait: Wait; readonly prefix: string; /** What this reader may put right for a label. */ readonly may?: LabelRights | undefined; readonly sizes?: string | null; /** "Make the standard label" of the product. */ readonly labelAct?: ((styleId: string, line: ReactNode) => ReactNode) | undefined }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  const people = usePeopleWords()
  // The papers are added here, in one window over the page; everything else opens its own page.
  const paper = wait.code === 'DOCUMENTS' && wait.mine && wait.styleId && paperAct ? paperAct(wait.styleId) : null
  const way = paper ? null : wayTo(wait, prefix)
  const label = wayToLabel(wait, prefix, may)
  const factsOf = (one: Wait) => waitFacts(one, { language: (code) => languageName(code, locale), point: (code) => ((MEASURE_POINTS as readonly string[]).includes(code) ? t(`bodyPoint.${code}`) : code.replaceAll('_', ' ')), day: (date) => formatDate(date, { locale }), list: (names) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names) })
  // Something on the label this page has no words for: the server's own sentence stands beside ours, so nobody has to guess.
  const more = wait.code === 'LABELS' && (wait.label === 'NOT_PRINTABLE' || wait.label === 'RULE') ? ` ${wait.message}` : ''
  const line = (
    <span>
      {sizes ? `${t('forSizes', { sizes })} ` : ''}
      {knownWait(wait.code) ? `${eachPaper(wait).map((one) => t(waitWords(one), factsOf(one))).join(' ')}${more}` : `${wait.message} ${wait.fix}`}
      {way || paper || mayGoWithout(wait) ? '' : wait.code === 'LABELS' && wait.label === 'NO_TEMPLATE' ? ` ${t('without.number')}` : wait.people.length > 0 ? ` ${t('whoCan', { people: people(wait.people) })}` : ''}
      {!way && !paper && !mayGoWithout(wait) && wait.toldAt ? ` ${t('toldAt', { time: formatTime(wait.toldAt, { locale }) })}` : ''}
    </span>
  )
  // The label is made right here: what its print asks beside it stands in the same list.
  if (wait.code === 'LABELS' && wait.label === 'NO_TEMPLATE' && wait.styleId && labelAct) return labelAct(wait.styleId, line)
  if (wait.code === 'LABELS' && wait.label === 'NO_FIBRES' && fibresAct)
    return (
      <li className="fw-qc-wait">
        <span>
          {sizes ? `${t('forSizes', { sizes })} ` : ''}
          {fibresAct(wait)}
        </span>
      </li>
    )
  const act = way ?? label
  return (
    <li className="fw-qc-wait">
      {line}
      {paper}
      {act ? (
        <Button size="sm" asChild>
          <Link href={act.href}>{t(`do.${act.key}`)}</Link>
        </Button>
      ) : null}
    </li>
  )
}

/** What the last press could not finish: passed but still waiting, refused, or a label that is not on the printer. The rest is in the toast. */
export function OutcomeLines({ outcome, prefix, labelAct, paperAct, may, onDismiss }: { readonly paperAct?: ((styleId: string) => ReactNode) | undefined; readonly outcome: Outcome; readonly prefix: string; readonly may?: LabelRights | undefined; readonly labelAct?: ((styleId: string, line: ReactNode) => ReactNode) | undefined; readonly onDismiss: () => void }) {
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
          <ul className="fw-qc-things">
            {row.waits.map((wait) => (
              <WaitLine key={wait.code} wait={wait} prefix={prefix} labelAct={labelAct} paperAct={paperAct} may={may} />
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

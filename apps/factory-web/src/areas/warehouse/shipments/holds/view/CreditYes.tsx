'use client'

import type { ReactElement } from 'react'
import Link from 'next/link'
import { Check, Send } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { money } from '../../../../finance/_shared/model'
import { inOwn } from '../../../leaving/model'
import type { CreditYes } from '../api'
import '../credit-yes.css'

/** The words of the yes to goods held for the customer's credit. */
export const CREDIT_NS = 'shipment-credit'

/** What the press can do now, and what it waits for. */
export interface CreditYesState {
  readonly busy: boolean
  /** It is still being read, or it came a moment ago: a key that is held, or a second click, says no yes (lib/read-first). */
  readonly waits: boolean
  /** The last press was refused, in words. */
  readonly problem: string | null
  /** Whoever sends goods may ask for the yes. */
  readonly mayAsk: boolean
  /** What is open to somebody who is alone, each only with its right: the customer's limit, and the window for one more person. */
  readonly ways: { readonly limit: string | null; readonly second: string | null }
}
export interface CreditYesActions {
  readonly onYes?: () => void
  /** Asks at once; after a no it opens the window that wants a word. */
  readonly onAsk?: () => void
}

/** What is open and since when (for who may see it); who asked and their word, or who said no and why; then who says yes. The words of every place where such a hold stands. */
export function useCreditLines(yes: CreditYes | null): string[] {
  const t = useT(CREDIT_NS)
  const locale = useLocale()
  if (!yes) return []
  const people = new Intl.ListFormat(locale, { type: 'disjunction' }).format(yes.people)
  const when = yes.asked ? formatDateTime(yes.asked.at, { locale }) : ''
  const first = yes.no ? inOwn(yes.no, locale) : !yes.asked ? t('nobody') : yes.asked.by ? t('asked', { name: yes.asked.by, when }) : t('askedSome', { when })
  const m = yes.money
  // The sign of the money never stands alone at the end of a line.
  const sum = (minor: number): string => money(minor, m!.currency, locale).replaceAll(' ', '\u00a0')
  const amounts = m
    ? [
        m.limit == null || m.open === undefined || m.overBy === undefined ? null : t(m.overBy > 0 ? 'money.over' : 'money.open', { open: sum(m.open), over: sum(m.overBy), limit: sum(m.limit) }),
        m.notPaid !== undefined && m.notPaid > 0 && m.since ? t(m.late ? 'money.late' : 'money.notPaid', { amount: sum(m.notPaid), day: formatDate(m.since, { locale }) }) : null,
      ].filter((line) => line !== null)
    : []
  const who = yes.may ? null : yes.alone ? t('alone') : yes.askFirst ? t('askFirst') : yes.people.length === 0 ? t('noOther') : t(yes.own ? 'own' : 'who', { people })
  const added = yes.added === null ? [] : [t('added', { count: yes.added })]
  return [...added, ...amounts, first, ...(yes.asked?.note ? [`“${yes.asked.note}”`] : []), ...(who ? [who] : [])]
}

/** "Yes, let it go" for who may say it; "Ask for a yes" for who sends the goods, until it is asked. */
export function CreditYesPress({ yes, state, actions }: { readonly yes: CreditYes; readonly state: CreditYesState; readonly actions?: CreditYesActions | undefined }): ReactElement | null {
  const t = useT(CREDIT_NS)
  if (yes.may)
    return (
      <Button size="sm" variant="primary" disabled={state.busy} heldReason={state.waits ? t('reading') : null} onClick={() => actions?.onYes?.()}>
        <Check size={14} aria-hidden /> {t('yes')}
      </Button>
    )
  if (yes.alone && (state.ways.limit || state.ways.second))
    return (
      <span className="fw-cy-ways">
        {state.ways.limit ? (
          <Link className="nds-btn sm" href={state.ways.limit}>
            {t('raise')}
          </Link>
        ) : null}
        {state.ways.second ? (
          <Link className="nds-btn quiet sm" href={state.ways.second}>
            {t('second')}
          </Link>
        ) : null}
      </span>
    )
  if (yes.asked || yes.askFirst || !state.mayAsk || yes.people.length === 0) return null
  return (
    <Button size="sm" disabled={state.busy} onClick={() => actions?.onAsk?.()}>
      <Send size={14} aria-hidden /> {t(yes.no ? 'again' : 'ask')}
    </Button>
  )
}

/** Why the goods are held, as the first words of the note; who may not know how the customer pays reads that Finance holds them. */
export const leadOf = (yes: CreditYes): string => `lead.${yes.why ?? 'held'}`

/** The lines and the press, one below the other. */
export function CreditYesPart({ yes, state, actions }: { readonly yes: CreditYes; readonly state: CreditYesState; readonly actions?: CreditYesActions | undefined }): ReactElement {
  const lines = useCreditLines(yes)
  return (
    <span className="fw-cy">
      <span className="fw-cy-lines">
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </span>
      {state.problem ? <span className="fw-cy-problem" role="alert">{state.problem}</span> : null}
      <CreditYesPress yes={yes} state={state} actions={actions} />
    </span>
  )
}

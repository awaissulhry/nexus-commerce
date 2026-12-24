'use client'

import Link from 'next/link'
import { Check, ExternalLink } from 'lucide-react'
import { Button, Spinner } from '@nexus/ui/primitives'
import { formatDateTime, formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { ReadState } from '../../_shared/parts'
import type { WaitingRow } from '../api'
import { CHECK_NS, mayGoWithout, releaseHeldBy } from '../model'
import { PaneHead, PaneMenu } from './CheckPane'
import type { OnAction, QualityCheckModel } from './model'
import { usePeopleWords, WaitLine } from './Outcome'
import { WithoutLabel } from './WithoutLabel'

/**
 * Baskets whose check is signed: when and with which words, what the release waits for and who clears it, and one Release for the ones
 * this reader may release. The signed check itself opens with a press (what was looked at, by whom).
 */
export function ReleasePane({ model, rows, onAction }: { readonly model: QualityCheckModel; readonly rows: readonly WaitingRow[]; readonly onAction: OnAction }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  const people = usePeopleWords()
  const baskets = model.baskets.value
  if (model.baskets.problem) return <ReadState problem={model.baskets.problem} loading={false} onRetry={() => onAction({ type: 'retry' })} />
  const standingOf = (row: WaitingRow) => baskets?.find((basket) => basket.basket.id === row.bundleId)?.check?.standing ?? null
  const asksLabel = rows.some((row) => standingOf(row)?.mayRelease && standingOf(row)!.waits.some(mayGoWithout))
  const stop = baskets === null ? { key: 'held.reading' } : releaseHeldBy(rows, baskets, model.labelReason)
  const held = model.busy ? t('held.busy') : stop ? t(stop.key) : null
  return (
    <>
      <PaneHead model={model} rows={rows} />
      {baskets === null ? (
        <p className="fw-q-loading" role="status">
          <Spinner size={14} /> {t('reading')}
        </p>
      ) : (
        <ul className="fw-qc-groups">
          {rows.map((row) => {
            const standing = standingOf(row)
            if (!standing) return null
            const waits = standing.waits.filter((wait) => wait.code !== 'SECOND_PERSON')
            return (
              <li key={row.bundleId} className="fw-qc-group-card" data-state="done">
                <span className="fw-qc-group-icon">
                  <Check size={18} aria-hidden />
                </span>
                <span className="fw-qc-text">
                  <b>{t(standing.mine ? 'passedByYou' : 'passed', { piece: basketNameOf(row.code), time: formatDateTime(standing.passedAt, { locale }) })}</b>
                  {standing.faults ? <span>{t('passedOver', { words: standing.faults })}</span> : null}
                  {waits.length > 0 || standing.secondPerson ? (
                    <ul className="fw-qc-things">
                      {waits.map((wait) => (
                        <WaitLine key={wait.code} wait={wait} prefix={model.prefix} labelAct={model.labelAct} paperAct={model.paperAct} fibresAct={model.fibresAct} may={model.mayLabel} />
                      ))}
                      {standing.secondPerson ? (
                        <li>
                          {t('wait.SECOND_PERSON')}
                          {standing.secondPerson.people.length > 0 ? ` ${t('whoCan', { people: people(standing.secondPerson.people) })}` : ''}
                          {standing.secondPerson.toldAt ? ` ${t('toldAt', { time: formatTime(standing.secondPerson.toldAt, { locale }) })}` : ''}
                        </li>
                      ) : null}
                    </ul>
                  ) : null}
                </span>
                <Button size="sm" variant="link" asChild>
                  <Link href={`${model.prefix}/quality/inspections/${encodeURIComponent(standing.inspectionId)}`}>{t('openCheck')}</Link>
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {asksLabel ? <WithoutLabel reason={model.labelReason} busy={model.busy} onReason={(reason) => onAction({ type: 'labelReason', reason })} /> : null}
      <div className="fw-qc-foot">
        <Button variant="primary" heldReason={held} onClick={() => onAction({ type: 'press' })}>
          {model.busy ? <Spinner size={14} /> : <Check size={16} aria-hidden />} {rows.length === 1 ? t('press.only') : t('press.onlyMany', { count: rows.length })}
        </Button>
        <PaneMenu model={model} rows={rows} />
      </div>
      <p className="fw-q-hint">{t('signedAs', { name: model.signer })}</p>
    </>
  )
}

/** A basket whose check runs on a page of its own: why, and the way there. */
export function PagePane({ model, row }: { readonly model: QualityCheckModel; readonly row: WaitingRow }) {
  const t = useT(CHECK_NS)
  const why = row.way.why === 'OPEN_CHECK' || row.way.why === 'PASSED_CHECK' || row.way.why === 'OLD_RELEASE' || row.way.why === 'PART' ? row.way.why : 'PLAN'
  const href = row.way.inspectionId ? `${model.prefix}/quality/inspections/${encodeURIComponent(row.way.inspectionId)}` : `${model.prefix}/quality/inspections?new=1&workOrder=${encodeURIComponent(row.workOrderId)}`
  return (
    <>
      <PaneHead model={model} rows={[row]} />
      <p>{t(`page.${why}`)}</p>
      <div className="fw-qc-foot">
        {why === 'PART' ? null : (
          <Button variant="primary" asChild>
            <Link href={href}>
              <ExternalLink size={14} aria-hidden /> {t(row.way.inspectionId ? 'page.open' : 'page.start')}
            </Link>
          </Button>
        )}
        <PaneMenu model={model} rows={[row]} />
      </div>
    </>
  )
}

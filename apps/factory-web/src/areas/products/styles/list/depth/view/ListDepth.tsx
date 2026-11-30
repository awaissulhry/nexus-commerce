'use client'

import type { ReactNode } from 'react'
import { ProgressBar } from '@nexus/ui/components'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { StyleRow } from '../../../api'
import type { GateSummaryRow } from '../../../record/overview/api'
import { completenessTone, gateItemKey, gateStateKey, pctNumber, pctText } from '../../../record/overview/model'
import type { ListGate } from '../model'

const NS = 'products-styles-depth'

/**
 * SCR-343 — the Styles list in depth (design products.styles sec:styles.grid "Release blockers (count; completeness % W2b)"):
 * the release column of a row (the completeness meter of its newest draft, else its score at release, with what is open and the
 * first item). owr-s4-11 (look SP-2): Set season left the list's bar (the design's bar = Export the list + Archive).
 */
export function ReleaseCell({ row, gate, fallback }: { row: Pick<StyleRow, 'id'>; gate: ListGate | undefined; fallback: ReactNode }) {
  const t = useT(NS)
  const locale = useLocale()
  const summary: GateSummaryRow | undefined = gate?.byStyle[row.id]
  if (!summary) return gate?.state === 'loading' ? <span className="fw-st-hint">…</span> : <>{fallback}</>
  if (!summary.revision) return <span className="fw-st-hint">{t('column.release.noRevision')}</span>
  const sub = !summary.checked
    ? t('column.release.atRelease', { revision: summary.revision.revision })
    : summary.open === 0
      ? t('column.release.nothingOpen')
      : summary.first
        ? t('column.release.firstOpen', { count: summary.open, item: t(gateItemKey(summary.first.code)) })
        : t('score.open', { count: summary.open, blockers: summary.blockers })
  return (
    <span className="fw-st-cell" title={summary.first ? `${t(gateItemKey(summary.first.code))}: ${t(gateStateKey(summary.first.state))}` : undefined}>
      <ProgressBar ariaLabel={t('score.completenessOf', { value: pctText(summary.completenessPct, locale) })} value={pctNumber(summary.completenessPct)} tone={completenessTone(summary)} showValue height={5} />
      <span className={summary.blockers > 0 ? 'fw-st-row-sub fw-st-warn' : 'fw-st-row-sub'}>{sub}</span>
    </span>
  )
}

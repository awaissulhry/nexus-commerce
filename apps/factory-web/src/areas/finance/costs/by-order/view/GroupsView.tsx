'use client'

import type { ReactNode } from 'react'
import { Banner, Card, EmptyState, MetricStrip, type Metric } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { Margins } from '../../../margins/api'
import { barsOf, moneyText, pctText, type MarginsCan, type PickedField } from '../../../margins/model'
import { BarList } from '../../../margins/view/parts'
import '../../../_shared/finance.css'
import '../../../margins/margins.css'
import '../costs.css'

/** Costs & margins › By customer or product: what is left of each; a bar opens its orders. Fetches nothing. */
export function GroupsView(props: { readonly can: MarginsCan; readonly margins: Margins | null; readonly problem: string | null; readonly top?: ReactNode; readonly onPick?: (field: PickedField, value: string) => void; readonly onRetry?: () => void }) {
  return (
    <WithMessages namespaces={['finance-costs', 'finance-margins']}>
      <Page {...props} />
    </WithMessages>
  )
}

function Page({ can, margins, problem, top, onPick, onRetry }: Parameters<typeof GroupsView>[0]) {
  const t = useT('finance-costs')
  const m = useT('finance-margins')
  const locale = useLocale()
  if (!can.view || !can.margin) return <div className="fw-fin">{top}<EmptyState title={t(can.view ? 'group.noRight' : 'noRight')} /></div>
  const tiles = margins?.tiles ?? null
  const metrics: Metric[] = tiles
    ? [
        { label: t('group.average'), value: pctText(tiles.averageMarginPct ?? null, locale), hint: tiles.unknown > 0 ? t('group.unknown', { count: tiles.unknown }) : t('group.averageHint') },
        { label: t('show.goal'), value: typeof tiles.belowFloor === 'number' ? String(tiles.belowFloor) : '—', onClick: () => onPick?.('floor', 'yes') },
        ...(can.cost ? [{ label: t('group.lost'), value: moneyText(tiles.marginLostSinceQuote ?? null, tiles.currency, locale), hint: t('group.lostHint') } satisfies Metric] : []),
        { label: t('group.orders'), value: String(tiles.orders) },
      ]
    : []
  return (
    <div className="fw-fin fw-cst">
      {top}
      {problem && <Banner tone="danger" title={m(problem)} action={<Button size="sm" onClick={onRetry}>{t('again')}</Button>} />}
      {!margins && !problem && (
        <p className="fw-fin-hint" role="status">
          <Spinner size={14} /> {t('reading')}
        </p>
      )}
      {margins && margins.tiles.orders === 0 && <EmptyState title={t('empty.title')} description={t('empty.body')} />}
      {margins && margins.tiles.orders > 0 && (
        <>
          <MetricStrip metrics={metrics} minTileWidth={180} />
          <div className="fw-cst-pair">
            <Card padded>
              <h2 className="fw-cst-h">{t('group.customer')}</h2>
              <BarList bars={barsOf(margins.byCustomer)} label={t('group.customer')} active={null} onPick={(id) => onPick?.('customer', id)} />
            </Card>
            <Card padded>
              <h2 className="fw-cst-h">{t('group.product')}</h2>
              <BarList bars={barsOf(margins.byStyle)} label={t('group.product')} active={null} onPick={(id) => onPick?.('product', id)} />
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

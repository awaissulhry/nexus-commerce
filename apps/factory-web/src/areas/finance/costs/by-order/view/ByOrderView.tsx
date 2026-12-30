'use client'

import type { ReactNode } from 'react'
import { Download, MoreHorizontal, Search } from 'lucide-react'
import { Banner, Card, EmptyState, Menu } from '@nexus/ui/components'
import { Button, FilterChip, Input, Pill, Spinner } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { SplitPane } from '../../../../../lib/split-pane/SplitPane'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { OrderMarginRow } from '../../../margins/api'
import { moneyText, pctText, type MarginsCan } from '../../../margins/model'
import { costUnknown, earnTone, isShown, showsFor, toggled, type Show } from '../model'
import '../../../_shared/finance.css'
import '../costs.css'

export interface ByOrderModel {
  readonly can: MarginsCan
  readonly today: string
  readonly term: string
  readonly query: string
  readonly open: string | null
  readonly rows: readonly OrderMarginRow[] | null
  readonly more: boolean
  readonly problem: string | null
  readonly updates: number
}
export interface ByOrderActions {
  onTerm?: (term: string) => void
  onQuery?: (query: string) => void
  onOpen?: (id: string | null) => void
  onMore?: () => void
  onUpdates?: () => void
  onRetry?: () => void
  onExport?: () => void
  onTable?: () => void
}

/** Costs & margins › By order: price, cost, what we earn; one order opens beside the list. Fetches nothing. */
export function ByOrderView(props: { readonly model: ByOrderModel; readonly actions?: ByOrderActions; readonly top?: ReactNode; readonly side?: ReactNode | null }) {
  return (
    <WithMessages namespaces={['finance-costs', 'finance-margins']}>
      <Page {...props} />
    </WithMessages>
  )
}

function Page({ model, actions, top, side }: { readonly model: ByOrderModel; readonly actions?: ByOrderActions; readonly top?: ReactNode; readonly side?: ReactNode | null }) {
  const t = useT('finance-costs')
  const m = useT('finance-margins')
  const { can, rows } = model
  if (!can.view) return <div className="fw-fin">{top}<EmptyState title={t('noRight')} /></div>
  const list = (
    <div className="fw-cst-list">
      <div className="fw-cst-tools">
        <span className="fw-cst-show" role="group" aria-label={t('show.label')}>
          {showsFor(can).map((show: Show) => (
            <FilterChip key={show} pressed={isShown(model.term, show, model.today)} onClick={() => actions?.onTerm?.(toggled(model.term, show, model.today))}>
              {t(`show.${show}`)}
            </FilterChip>
          ))}
        </span>
        <Input size="sm" fieldClassName="fw-cst-find" prefix={<Search size={14} aria-hidden />} value={model.query} placeholder={t('find')} aria-label={t('find')} onChange={(event) => actions?.onQuery?.(event.target.value)} />
        <Button size="sm" heldReason={rows && rows.length > 0 ? null : t('export.none')} onClick={actions?.onExport}>
          <Download size={14} aria-hidden /> {t('export.label')}
        </Button>
        <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('more.label') }} items={[{ id: 'table', label: t('more.table'), description: t('more.tableNote'), onSelect: () => actions?.onTable?.() }]} />
      </div>
      {model.updates > 0 && (
        <p className="fw-cst-pad fw-cst-news">
          <Button size="sm" variant="link" onClick={actions?.onUpdates}>
            {t('updates', { count: model.updates })}
          </Button>
        </p>
      )}
      {model.problem && <Banner tone="danger" title={m(model.problem)} action={<Button size="sm" onClick={actions?.onRetry}>{t('again')}</Button>} />}
      {!rows && !model.problem && (
        <p className="fw-fin-hint fw-cst-pad" role="status">
          <Spinner size={14} /> {t('reading')}
        </p>
      )}
      {rows && rows.length === 0 && (model.term || model.query ? <EmptyState title={t('empty.filtered')} /> : <EmptyState title={t('empty.title')} description={t('empty.body')} />)}
      {rows && rows.length > 0 && (
        <>
          <div className="fw-cst-head" aria-hidden data-money={shapeOf(can)}>
            <span>{t('col.order')}</span>
            {can.price && <span>{t('col.price')}</span>}
            {can.cost && <span>{t('col.cost')}</span>}
            {can.margin && can.cost && <span>{t('col.earn')}</span>}
            {can.margin && <span>%</span>}
          </div>
          <ul className="fw-cst-rows">
            {rows.map((row) => (
              <Row key={row.order.id} row={row} can={can} open={model.open === row.order.id} onOpen={() => actions?.onOpen?.(row.order.id)} />
            ))}
          </ul>
        </>
      )}
      {model.more && (
        <p className="fw-cst-pad">
          <Button size="sm" onClick={actions?.onMore}>
            {t('more.rows')}
          </Button>
        </p>
      )}
    </div>
  )
  return (
    <div className="fw-fin fw-cst">
      {top}
      <Card padded={false} className="fw-cst-card">
        <SplitPane list={list} pane={side ?? null} labels={{ pane: t('pane.label'), close: t('pane.back') }} onClose={() => actions?.onOpen?.(null)} />
      </Card>
    </div>
  )
}

/** Which money columns the reader has: the grid of the rows follows. */
const shapeOf = (can: Pick<MarginsCan, 'price' | 'cost' | 'margin'>): number => Number(can.price) + Number(can.cost) + Number(can.margin && can.cost)

function Row({ row, can, open, onOpen }: { readonly row: OrderMarginRow; readonly can: MarginsCan; readonly open: boolean; readonly onOpen: () => void }) {
  const t = useT('finance-costs')
  const m = useT('finance-margins')
  const locale = useLocale()
  const unknown = costUnknown(row)
  return (
    <li className={open ? 'fw-cst-row is-open' : 'fw-cst-row'} data-money={shapeOf(can)}>
      <span className="fw-cst-who">
        <button type="button" className="fw-cst-open" aria-expanded={open} onClick={onOpen}>
          {row.order.number}
        </button>
        <span className="fw-cst-sub">
          <span className="fw-fin-hint fw-fin-ellipsis" title={[row.order.party.name, m(`status.${row.order.status}`)].join(' · ')}>
            {[row.order.party.name, m(`status.${row.order.status}`)].join(' · ')}
          </span>
          {row.belowFloor === true && <Pill tone="warning">{t('row.belowGoal')}</Pill>}
        </span>
      </span>
      {can.price && (
        <span className="is-num">
          <span className="fw-cst-lab">{t('col.price')}</span>
          {moneyText(row.value ?? null, row.currency, locale)}
        </span>
      )}
      {can.cost && (
        <span className={unknown ? 'is-num fw-fin-hint' : 'is-num'}>
          <span className="fw-cst-lab">{t('col.cost')}</span>
          {unknown ? t('row.notAll') : moneyText(row.estimateCost ?? null, row.currency, locale)}
          {row.fromProduct && !unknown ? <span className="fw-fin-hint fw-cst-today">{t('row.ofToday')}</span> : null}
        </span>
      )}
      {can.margin && can.cost && (
        <b className={`is-num fw-cst-tone is-${earnTone(row.estimateMargin)}`}>
          <span className="fw-cst-lab">{t('col.earn')}</span>
          {unknown ? '—' : moneyText(row.estimateMargin ?? null, row.currency, locale)}
        </b>
      )}
      {can.margin && <span className={`is-num fw-cst-pct fw-cst-tone is-${earnTone(row.estimateMarginPct)}`}>{pctText(row.estimateMarginPct ?? null, locale)}</span>}
    </li>
  )
}

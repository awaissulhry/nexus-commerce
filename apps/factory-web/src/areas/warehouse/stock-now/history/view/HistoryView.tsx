'use client'

import { History, MoreHorizontal, Search, X } from 'lucide-react'
import { Banner, Card, EmptyState, Menu } from '@nexus/ui/components'
import { Button, FilterChip, Input, Skeleton } from '@nexus/ui/primitives'
import type { StockCounts } from '../../deliveries/api'
import type { Act } from '../../now/api'
import { actSaid } from '../../now/model'
import type { Say } from '../../now/say'
import { ActBackButton, actUnder } from '../../now/view/Acts'
import { StockTabs } from '../../view/StockTabs'

export const HISTORY_SHOWS = ['all', 'given', 'moved', 'counted', 'came'] as const
export type HistoryShow = (typeof HISTORY_SHOWS)[number]
export interface HistoryModel {
  readonly prefix: string
  readonly permissions: readonly string[]
  readonly counts: StockCounts | null
  readonly acts: readonly Act[] | null
  readonly more: boolean
  readonly busy: boolean
  readonly failed: boolean
  readonly q: string
  readonly show: HistoryShow
  /** Only what happened to one material: opened from its panel. */
  readonly oneThing: boolean
  readonly undoing: string | null
}
export type HistoryAction =
  | { readonly type: 'find'; readonly q: string }
  | { readonly type: 'show'; readonly show: HistoryShow }
  | { readonly type: 'everything' }
  | { readonly type: 'undo'; readonly act: Act }
  | { readonly type: 'takeBack'; readonly act: Act }
  | { readonly type: 'more' }
  | { readonly type: 'retry' }

/** Stock › History: what people did, newest first, one line each with its way back. View only. */
export function HistoryView({ model, say, onAction }: { readonly model: HistoryModel; readonly say: Say; readonly onAction: (action: HistoryAction) => void }) {
  const { t } = say
  const { acts } = model
  return (
    <div className="fw-bn">
      {acts && model.failed ? <Banner tone="warning" title={t('readFailed')} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('again')}</Button>} /> : null}
      <Card>
        <StockTabs on="history" prefix={model.prefix} permissions={model.permissions} counts={model.counts} actions={<Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('more') }} items={[{ id: 'all', label: t('history.longList'), href: `${model.prefix}/warehouse/moves?list=all` }]} />} />
        <div className="fw-bn-bar">
          <div className="fw-bn-chips" role="group" aria-label={t('show')}>
            <span className="fw-bn-hint">{t('show')}</span>
            {HISTORY_SHOWS.map((show) => (
              <FilterChip key={show} size="md" pressed={model.show === show} onClick={() => onAction({ type: 'show', show })}>
                {t(`history.show.${show}`)}
              </FilterChip>
            ))}
            {model.oneThing ? (
              <Button size="sm" variant="quiet" onClick={() => onAction({ type: 'everything' })}>
                <X size={13} aria-hidden /> {t('history.oneThing')}
              </Button>
            ) : null}
          </div>
          <Input size="sm" type="search" className="fw-sn-find" leadingIcon={<Search size={13} aria-hidden />} aria-label={t('history.find')} placeholder={t('history.find')} value={model.q} onChange={(event) => onAction({ type: 'find', q: event.target.value })} />
        </div>
        {acts === null ? (
          <div className="fw-bn-pad">{model.failed ? <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('again')}</Button>} /> : <Skeleton height={220} />}</div>
        ) : acts.length === 0 ? (
          <EmptyState icon={<History size={24} aria-hidden />} title={t(model.q === '' && model.show === 'all' ? 'history.nothing' : 'noMatch')} />
        ) : (
          <div className="fw-bn-list">
            <table className="fw-bn-table fw-bn-rows">
              <thead>
                <tr>
                  <th scope="col">{t('history.what')}</th>
                  <th scope="col" className="fw-bn-num">
                    {t('howMany')}
                  </th>
                  <th scope="col" aria-label={t('acts')} />
                </tr>
              </thead>
              <tbody>
                {acts.map((act) => (
                  <ActRow key={act.id} act={act} model={model} say={say} onAction={onAction} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {model.more ? (
          <div className="fw-bn-after">
            <Button size="sm" disabled={model.busy} onClick={() => onAction({ type: 'more' })}>
              {t('history.more')}
            </Button>
          </div>
        ) : null}
      </Card>
    </div>
  )
}

function ActRow({ act, model, say, onAction }: { readonly act: Act; readonly model: HistoryModel; readonly say: Say; readonly onAction: (action: HistoryAction) => void }) {
  const { t } = say
  const what = actSaid(act)
  const one = act.things.length === 1 ? act.things[0]! : null
  const names = act.things.slice(0, 2).map((thing) => [thing.name, thing.colour].filter(Boolean).join(', ')).join(' · ')
  const others = act.things.length - Math.min(2, act.things.length) + act.moreThings
  const hides = act.things.reduce((sum, thing) => sum + (thing.hides ?? 0), 0)
  return (
    <tr>
      <td>
        <b>{names}</b> {others > 0 ? <span>{t('andMore', { count: others })}</span> : null}
        <span>
          {' · '}
          {t(what.key, what.params)}
          {hides > 0 ? ` · ${t('hides', { count: hides })}` : ''}
        </span>
        <span className="fw-bn-hint">{[actUnder(act, say), act.note].filter(Boolean).join(' · ')}</span>
      </td>
      <td className="fw-bn-num" data-label={t('howMany')}>
        {one ? (act.kind === 'MOVED' ? say.amount(one.quantity, one.uom) : say.signed(one.quantity, one.uom)) : t('things', { count: act.things.length + act.moreThings })}
      </td>
      <td className="fw-bn-end">
        <ActBackButton act={act} prefix={model.prefix} say={say} undoing={model.undoing} onUndo={(one) => onAction({ type: 'undo', act: one })} onTakeBack={(one) => onAction({ type: 'takeBack', act: one })} />
      </td>
    </tr>
  )
}

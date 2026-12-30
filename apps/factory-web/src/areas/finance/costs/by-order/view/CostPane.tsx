'use client'

import Link from 'next/link'
import { ExternalLink, Flag, MoreHorizontal, Plus } from 'lucide-react'
import { Banner, Menu } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { MarginHandLine, OrderMargin } from '../../../margins/api'
import { bridgeOf, moneyText, orderHref, pctText, type MarginsCan } from '../../../margins/model'
import { earnTone, isOver, notBookedOf, withoutCost, withoutPrice } from '../model'

const PART_WORDS = { material: 'MATERIAL', labour: 'LABOUR', subcontract: 'SUBCONTRACT', overhead: 'OVERHEAD' } as const

export interface CostPaneProps {
  readonly prefix: string
  readonly can: MarginsCan & { readonly add: boolean; readonly goal: boolean }
  readonly detail: OrderMargin | null
  readonly problem: string | null
  readonly busy: boolean
  readonly onAdd?: () => void
  readonly onGoal?: () => void
  readonly onOff?: (line: MarginHandLine) => void
  readonly onWhole?: () => void
  readonly onRetry?: () => void
}

/** One order from its price to what we earn, each cost a row; what was added by hand can be taken off again. Fetches nothing. */
export function CostPane({ prefix, can, detail, problem, busy, onAdd, onGoal, onOff, onWhole, onRetry }: CostPaneProps) {
  const t = useT('finance-costs')
  const m = useT('finance-margins')
  const locale = useLocale()
  if (problem)
    return (
      <div className="fw-cst-pane">
        <Banner tone="danger" title={m(problem)} action={<Button size="sm" onClick={onRetry}>{t('again')}</Button>} />
      </div>
    )
  if (!detail)
    return (
      <p className="fw-fin-hint fw-cst-pad" role="status">
        <Spinner size={14} /> {t('reading')}
      </p>
    )
  const rows = bridgeOf(detail, can)
  const missing = withoutCost(detail)
  const notBooked = notBookedOf(detail)
  const noPrice = withoutPrice(detail)
  const over = isOver(detail)
  const lines = new Map((detail.handLines ?? []).map((line) => [`hand-${line.id}`, line]))
  const minus = (amount: number | null) => (amount === null ? t('pane.notKnown') : `− ${moneyText(Math.abs(amount), detail.currency, locale)}`)
  return (
    <div className="fw-cst-pane">
      <div className="fw-cst-pane-head">
        <span className="fw-cst-who">
          <h2>{detail.order.number}</h2>
          <span className="fw-fin-hint">
            {detail.order.party.name} · {m(`status.${detail.order.status}`)}
          </span>
        </span>
        {can.orders && (
          <Button size="sm" asChild>
            <Link href={orderHref(prefix, detail.order.id)}>
              <ExternalLink size={14} aria-hidden /> {t('pane.open')}
            </Link>
          </Button>
        )}
      </div>
      <div className="fw-cst-pane-body">
        {rows ? (
          <dl className="fw-cst-bridge">
            {rows
              .filter((row) => row.id === 'price' || row.kind === 'margin' || row.kind === 'hand' || (row.amount !== null ? row.amount !== 0 : row.kind === 'freight'))
              .map((row) => {
                const line = lines.get(row.id)
                return (
                  <div key={row.id} className={`is-${row.kind}`}>
                    <dt>
                      {line ? t('pane.extra', { name: line.reason }) : t(`pane.${row.kind === 'hand' ? 'hand' : row.id}`)}
                      {line && <span className="fw-fin-hint">{line.by ? t('pane.by', { name: line.by, day: formatDate(line.at, { locale }) }) : formatDate(line.at, { locale })}</span>}
                      {line && can.add && !over && (
                        <Button size="xs" variant="link" disabled={busy} onClick={() => onOff?.(line)}>
                          {t('pane.off')}
                        </Button>
                      )}
                    </dt>
                    {row.kind === 'margin' ? (
                      <dd className={`fw-cst-tone is-${earnTone(row.amount)}`}>
                        {moneyText(row.amount, detail.currency, locale)}
                        {can.margin && ` · ${pctText(detail.estimateMarginPct ?? null, locale)}`}
                      </dd>
                    ) : (
                      <dd>{row.id === 'price' ? moneyText(row.amount, detail.currency, locale) : row.kind === 'freight' && row.amount === null ? t('pane.noFreight') : minus(row.amount)}</dd>
                    )}
                  </div>
                )
              })}
          </dl>
        ) : (
          <dl className="fw-cst-bridge">
            {can.price && (
              <div>
                <dt>{t('pane.price')}</dt>
                <dd>{moneyText(detail.value ?? null, detail.currency, locale)}</dd>
              </div>
            )}
            {can.cost && (
              <div>
                <dt>{t('col.cost')}</dt>
                <dd>{detail.estimateCost === null ? t('row.notAll') : moneyText(detail.estimateCost ?? null, detail.currency, locale)}</dd>
              </div>
            )}
            {can.margin && (
              <div className="is-margin">
                <dt>{t('pane.margin')}</dt>
                <dd className={`fw-cst-tone is-${earnTone(detail.estimateMarginPct)}`}>{pctText(detail.estimateMarginPct ?? null, locale)}</dd>
              </div>
            )}
          </dl>
        )}
        {can.cost && noPrice.length > 0 && <Banner tone="info" title={t('pane.noPrice', { count: noPrice.length, numbers: noPrice.join(', ') })} />}
        {can.cost && missing.length > 0 && (
          <Banner tone="info" title={t('pane.missing', { products: missing.join(', ') })}>
            {notBooked.length > 0 && (
              <ul className="fw-fin-list">
                {notBooked.map((row) => (
                  <li key={row.number}>{t('pane.notBooked', { number: row.number, parts: row.parts.map((part) => t(`pane.${PART_WORDS[part]}`)).join(', ') })}</li>
                ))}
              </ul>
            )}
          </Banner>
        )}
        {detail.target && <p className="fw-fin-hint">{t('pane.goalIs', { pct: pctText(detail.target.pct, locale) })}</p>}
        {!detail.final && can.cost && detail.estimateCost !== null && <p className="fw-fin-hint">{t(detail.fromProduct ? 'pane.fromProduct' : 'pane.estimate')}</p>}
        {over && can.add && <p className="fw-fin-hint">{t('no.CLOSED')}</p>}
      </div>
      <div className="fw-cst-pane-foot">
        {can.add && !over && (
          <Button size="sm" variant="primary" onClick={onAdd}>
            <Plus size={14} aria-hidden /> {t('pane.add')}
          </Button>
        )}
        {/* They stay together: on a phone the three dots never stand alone in a row. */}
        <span className="fw-cst-pane-more">
          {can.goal && !over && (
            <Button size="sm" onClick={onGoal}>
              <Flag size={14} aria-hidden /> {t('pane.goal')}
            </Button>
          )}
          <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('more.label') }} items={[{ id: 'whole', label: t('pane.whole'), description: t('pane.wholeNote'), onSelect: () => onWhole?.() }]} />
        </span>
      </div>
    </div>
  )
}

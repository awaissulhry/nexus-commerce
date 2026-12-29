'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { MoreHorizontal, Search, X } from 'lucide-react'
import { Banner, Card, EmptyState, Menu } from '@nexus/ui/components'
import { GridDensityProvider } from '@nexus/ui/grid'
import { Button, Checkbox, FilterChip, Input, Pill, Spinner } from '@nexus/ui/primitives'
import { MoneyField } from '../../../../../lib/agreed-grid/view/AgreedCells'
import { formatNumber } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { euroWords } from '../../../../../lib/prices-sheet/decimal-sum'
import type { HalfTyped } from '../../../../../lib/typed-cell/field'
import { StoreThumbnail } from '../../../../../lib/store-address/StoreThumbnail'
import { WithMessages } from '../../../../../record-panels/i18n'
import { officeOrderHref } from '../../../prices-by-customer/model'
import { allEqual, countsOf, fromOf, groupOf, mayTake, partsOf, SHOWS, shownRows, type AgreeRow, type Group, type Show } from '../model'
import '../../../_shared/finance.css'
import '../agree.css'

export interface AgreeModel {
  readonly prefix: string
  /** Null: nothing read yet. */
  readonly rows: readonly AgreeRow[] | null
  readonly failed: boolean
  /** How many of each kind one read holds, when there are more. */
  readonly cut: number | null
  readonly show: Show
  readonly query: string
  readonly filtered: boolean
  readonly mayChange: boolean
  readonly picked: ReadonlySet<string>
  readonly busy: ReadonlySet<string>
  /** Many lines on their way, one after the other: which of how many. */
  readonly far?: { readonly at: number; readonly all: number } | null
}
export interface AgreeActions {
  onShow?: (show: Show) => void
  onQuery?: (query: string) => void
  onPrice?: (row: AgreeRow, text: string) => Promise<boolean>
  /** A hand is at this line's price (or its words are not written yet): the line stays where it is. */
  onHeld?: (row: AgreeRow, held: boolean) => void
  onTake?: (rows: readonly AgreeRow[]) => void
  onPick?: (keys: readonly string[], on: boolean) => void
  onRetry?: () => void
}

const TONE: Readonly<Record<Group, 'warning' | 'info' | 'success' | 'neutral'>> = Object.freeze({ neq: 'warning', open: 'info', eq: 'success', silent: 'neutral' })
/** An order that is past ready keeps its prices. */
const CHANGES = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'READY_TO_SHIP']
const frozen = (row: AgreeRow): boolean => row.order.kind === 'ORDER' && !CHANGES.includes(row.order.life)
const MOST = 100

/** "Do we agree?": every line, their price beside ours; what is not equal on top. Fetches nothing. */
export function AgreeView(props: { readonly model: AgreeModel; readonly actions?: AgreeActions; readonly top?: ReactNode }) {
  return (
    <WithMessages namespaces={['finance-prices', 'agreed-prices']}>
      <GridDensityProvider value="cozy">
        <Page {...props} />
      </GridDensityProvider>
    </WithMessages>
  )
}

function Page({ model, actions, top }: { readonly model: AgreeModel; readonly actions?: AgreeActions; readonly top?: ReactNode }) {
  const t = useT('finance-prices')
  const locale = useLocale()
  const [most, setMost] = useState(MOST)
  // Prices typed and not written: a line that goes away (another "Show", a search) and comes back has them still.
  const [typed] = useState(() => new Map<string, HalfTyped>())
  const all = model.rows ?? []
  const counts = countsOf(all)
  const rows = shownRows(all, model.show)
  const picked = all.filter((row) => model.picked.has(row.key))
  const takes = picked.filter((row) => mayTake(row) && !frozen(row))
  return (
    <div className="fw-fin fw-pra">
      {top}
      {model.failed && <Banner tone="danger" title={t('failed')} action={<Button size="sm" onClick={actions?.onRetry}>{t('again')}</Button>} />}
      {model.cut !== null && <Banner tone="warning" title={t('cut', { count: model.cut })} />}
      <Card padded={false} className="fw-pra-card">
        <div className="fw-pra-tools">
          <span className="fw-pra-show" role="group" aria-label={t('show.label')}>
            {SHOWS.filter((show) => show !== 'silent' || counts.silent > 0).map((show) => (
              <FilterChip key={show} pressed={model.show === show} onClick={() => actions?.onShow?.(show)}>
                {t(`show.${show}`)}
                {model.rows && ` · ${formatNumber(counts[show], locale)}`}
              </FilterChip>
            ))}
          </span>
          <Input size="sm" fieldClassName="fw-pra-find" prefix={<Search size={14} aria-hidden />} value={model.query} placeholder={t('find')} aria-label={t('find')} onChange={(event) => actions?.onQuery?.(event.target.value)} />
          <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('more.label') }} items={[{ id: 'orders', label: t('more.orders'), href: `${model.prefix}/finance/prices-by-customer?view=orders` }]} />
        </div>
        {!model.rows && !model.failed && (
          <p className="fw-fin-hint fw-pra-pad" role="status">
            <Spinner size={14} /> {t('reading')}
          </p>
        )}
        {model.rows && allEqual(counts) && model.show === 'all' && <p className="fw-pra-good">{t('empty.equal')}</p>}
        {model.rows && rows.length === 0 && <EmptyState title={t(all.length > 0 || model.filtered ? (model.show === 'neq' && counts.all > 0 ? 'empty.equal' : 'empty.filtered') : 'empty.none')} />}
        {rows.length > 0 && (
          <div className="fw-pra-head" aria-hidden>
            <span />
            <span>{t('col.piece')}</span>
            <span>{t('col.customer')}</span>
            <span className="is-num">{t('col.pieces')}</span>
            <span className="is-num">{t('col.theirs')}</span>
            <span className="is-num">{t('col.ours')}</span>
            <span>{t('col.state')}</span>
            <span />
          </div>
        )}
        {partsOf(rows, most).map((part) => {
          const tickable = model.mayChange ? part.rows.filter((row) => mayTake(row) && !frozen(row)) : []
          const on = tickable.filter((row) => model.picked.has(row.key)).length
          return (
            <section key={part.group} aria-label={t(`show.${part.group}`)}>
              <div className="fw-pra-part">
                <span className="fw-pra-tick">
                  {tickable.length > 0 && <Checkbox checked={on === tickable.length} ref={(box) => { if (box) box.indeterminate = on > 0 && on < tickable.length }} aria-label={t('row.tickAll', { group: t(`show.${part.group}`) })} onChange={(event) => actions?.onPick?.(tickable.map((row) => row.key), event.target.checked)} />}
                </span>
                <h2>
                  {t(`show.${part.group}`)} · {formatNumber(part.count, locale)}
                </h2>
              </div>
              <ul className="fw-pra-rows">
                {part.rows.map((row) => (
                  <Row key={row.key} row={row} model={model} actions={actions} typed={typed} />
                ))}
              </ul>
            </section>
          )
        })}
        {rows.length > most && (
          <p className="fw-pra-pad">
            <Button size="sm" onClick={() => setMost(most + MOST)}>
              {t('more.rows', { count: Math.min(MOST, rows.length - most) })}
            </Button>
          </p>
        )}
        {!model.mayChange && rows.length > 0 && <p className="fw-fin-hint fw-pra-pad">{t('readOnly')}</p>}
        {model.far ? (
          <div className="fw-pra-bar" role="status">
            <b>{t('take.going', { at: model.far.at, all: model.far.all })}</b>
            <span className="fw-pra-go">
              <Spinner size={16} />
            </span>
          </div>
        ) : picked.length > 0 ? (
          <div className="fw-pra-bar">
            <b>{t('take.picked', { count: picked.length })}</b>
            <span className="fw-pra-go">
              <Button size="sm" variant="quiet" onClick={() => actions?.onPick?.([...model.picked], false)}>
                <X size={14} aria-hidden /> {t('take.clear')}
              </Button>
              <Button size="sm" variant="primary" heldReason={takes.length === 0 ? t('take.none') : null} onClick={() => actions?.onTake?.(takes)}>
                {t('take.many', { count: takes.length })}
              </Button>
            </span>
          </div>
        ) : null}
      </Card>
    </div>
  )
}

export const pieceOf = (row: AgreeRow): string => [row.line.product, row.line.material].filter(Boolean).join(' · ')

function Row({ row, model, actions, typed }: { readonly row: AgreeRow; readonly model: AgreeModel; readonly actions?: AgreeActions; readonly typed: Map<string, HalfTyped> }) {
  const t = useT('finance-prices')
  const locale = useLocale()
  const { order, line } = row
  const from = fromOf(line)
  const piece = pieceOf(row)
  const state = groupOf(row.line)
  const busy = model.busy.has(row.key)
  const change = model.mayChange && !frozen(row)
  const take = change && mayTake(row)
  return (
    <li className={model.picked.has(row.key) ? 'fw-pra-row is-on' : 'fw-pra-row'}>
      <span className="fw-pra-tick">{take && <Checkbox checked={model.picked.has(row.key)} aria-label={t('row.tick', { piece })} onChange={(event) => actions?.onPick?.([row.key], event.target.checked)} />}</span>
      <span className="fw-pra-piece">
        <StoreThumbnail src={line.picture?.url ?? null} alt="" hoverPreview={false} />
        <span className="fw-pra-what">
          <b className="fw-fin-ellipsis">{piece}</b>
          <span className="fw-fin-hint">
            <Link className="fw-fin-link" href={officeOrderHref(model.prefix, order)}>
              {order.number.trim() || t('row.draft')}
            </Link>
            {' · '}
            {t(from.key, from.price === undefined ? undefined : { price: euroWords(from.price, locale) })}
          </span>
        </span>
      </span>
      <span className="fw-pra-who fw-fin-ellipsis">{order.customer?.name ?? '—'}</span>
      <span className="fw-pra-pcs is-num">
        <span className="fw-pra-lab">{t('col.pieces')}</span>
        {formatNumber(line.pieces, locale)}
      </span>
      <span className="fw-pra-theirs is-num">
        <span className="fw-pra-lab">{t('col.theirs')}</span>
        {line.own.price === null ? '—' : euroWords(line.own.price, locale)}
      </span>
      <span className="fw-pra-ours is-num">
        <span className="fw-pra-lab">{t('col.ours')}</span>
        {change ? (
          <span className={line.factory.price === null ? 'fw-pra-field is-empty' : 'fw-pra-field'}>
            <MoneyField typed={typed} id={row.key} value={line.factory.price} placeholder="" label={t('row.our', { piece })} busy={busy} onCommit={(text) => actions?.onPrice?.(row, text) ?? Promise.resolve(false)} onHeld={(held) => actions?.onHeld?.(row, held)} />
          </span>
        ) : line.factory.price === null ? (
          '—'
        ) : (
          euroWords(line.factory.price, locale)
        )}
      </span>
      <span className="fw-pra-state">
        <Pill tone={TONE[state]}>{t(`state.${state}`)}</Pill>
      </span>
      <span className="fw-pra-act">
        {take && (
          <Button size="sm" disabled={busy} onClick={() => actions?.onTake?.([row])}>
            {t('take.one', { price: euroWords(line.own.price, locale) })}
          </Button>
        )}
      </span>
    </li>
  )
}

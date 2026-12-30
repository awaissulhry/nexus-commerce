'use client'

import type { ClipboardEvent, ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, X } from 'lucide-react'
import { Banner, Card, EmptyState, Tabs } from '@nexus/ui/components'
import { Button, Input, Pill, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useScopedT, useT } from '../../../../../lib/i18n/provider'
import { SuggestField } from '../../../../../lib/suggest-field/SuggestField'
import { WithMessages } from '../../../../../record-panels/i18n'
import { dayInstant, money } from '../../../_shared/model'
import type { OldList, OldRow, Side } from '../api'
import { CELLS, FIRST_DAY_LIST, FIRST_DAY_NAMESPACE, isEmpty, namesLike, readRow, sumsOf, whyKey, type Cell, type Typed } from '../model'
import '../../../_shared/finance.css'
import '../first-day.css'

/** What was open on the first day: two sides, the lines somebody types or pastes, and under them what is here already. View only. */
export interface FirstDayModel {
  readonly side: Side
  /** The sides this person may see. */
  readonly sides: readonly Side[]
  readonly list: { readonly value: OldList | null; readonly problem: string | null }
  readonly rows: readonly Typed[]
  /** Pressed once: from then on every line says what it still needs. */
  readonly asked: boolean
  readonly today: string
  /** The company's own part of an address. */
  readonly prefix: string
  readonly busy: boolean
  readonly problem: string | null
}
export interface FirstDayActions {
  onSide?: (side: Side) => void
  onCell?: (key: string, cell: Cell, text: string) => void
  onPick?: (key: string, name: string) => void
  /** true: the cells of a sheet were taken in. */
  onPaste?: (key: string, text: string) => boolean
  onClear?: (key: string) => void
  onWrite?: () => void
  onOut?: (row: OldRow) => void
  onRetry?: () => void
}

export function FirstDayView(props: { readonly model: FirstDayModel; readonly actions?: FirstDayActions }): ReactElement {
  return (
    <WithMessages namespaces={[FIRST_DAY_NAMESPACE, 'finance']}>
      <Body {...props} />
    </WithMessages>
  )
}

function Body({ model, actions }: { readonly model: FirstDayModel; readonly actions?: FirstDayActions }) {
  const t = useT(FIRST_DAY_NAMESPACE)
  const f = useScopedT('finance')
  const { side, sides, list } = model
  if (!sides.includes(side)) return <div className="fw-fin"><EmptyState title={t('noRight')} /></div>
  return (
    <div className="fw-fin">
      <header className="fw-fd-top">
        <Link className="fw-fin-link" href={`${model.prefix}${FIRST_DAY_LIST[side]}`}>
          <ArrowLeft size={14} aria-hidden /> {t(`back.${side}`)}
        </Link>
        <h2>{t('title')}</h2>
        <p className="fw-fin-hint">{t('intro')}</p>
      </header>
      {sides.length > 1 && <Tabs ariaLabel={t('sides')} active={side} onChange={(id) => actions?.onSide?.(id as Side)} tabs={sides.map((one) => ({ id: one, label: t(`side.${one}`) }))} />}
      {list.problem && <Banner tone="danger" title={f(list.problem)} action={<Button size="sm" onClick={actions?.onRetry}>{f('common.retry')}</Button>} />}
      {!list.value && !list.problem && <p className="fw-fin-hint" role="status"><Spinner size={14} /> {t('reading')}</p>}
      {list.value?.may.write && <Lines model={model} list={list.value} actions={actions} />}
      {list.value && <Here list={list.value} side={side} actions={actions} busy={model.busy} />}
    </div>
  )
}

function Lines({ model, list, actions }: { readonly model: FirstDayModel; readonly list: OldList; readonly actions?: FirstDayActions | undefined }) {
  const t = useT(FIRST_DAY_NAMESPACE)
  const locale = useLocale()
  const { side, rows, busy } = model
  const full = rows.filter((row) => !isEmpty(row))
  const read = new Map(full.map((row) => [row.key, readRow(row, list, model.today)]))
  const news = new Set(full.filter((row) => read.get(row.key)!.isNew).map((row) => row.who.trim().toLocaleLowerCase('it'))).size
  return (
    <Card padded>
      <div className="fw-fd-lines">
        <p className="fw-fin-hint">{t('sheet')}</p>
        <div className="fw-fd-head" aria-hidden>
          {CELLS.map((cell) => (
            <span key={cell}>{t(cell === 'who' ? `who.${side}` : `cell.${cell}`)}</span>
          ))}
          <span />
        </div>
        <ol className="fw-fd-rows">
          {rows.map((row, at) => {
            const now = read.get(row.key) ?? null
            const why = row.said ?? (model.asked ? (now?.problem?.code ?? null) : null)
            const cellOf = row.said ? null : (now?.problem?.cell ?? null)
            const paste = (event: ClipboardEvent) => {
              if (actions?.onPaste?.(row.key, event.clipboardData.getData('text/plain'))) event.preventDefault()
            }
            const field = (cell: Exclude<Cell, 'who'>): ReactNode => (
              <label key={cell} className={['fw-fd-cell', cell === 'amount' ? 'is-sum' : '', why !== null && cellOf === cell ? 'is-wrong' : ''].filter(Boolean).join(' ')}>
                <span className="fw-fd-name">{t(`cell.${cell}`)}</span>
                <Input
                  size="sm"
                  value={row[cell]}
                  disabled={busy}
                  inputMode={cell === 'amount' ? 'decimal' : 'text'}
                  placeholder={cell === 'day' || cell === 'due' ? t('dayLike') : undefined}
                  aria-label={t('cellOf', { cell: t(`cell.${cell}`), line: at + 1 })}
                  aria-invalid={why !== null && cellOf === cell ? true : undefined}
                  autoComplete="off"
                  onChange={(event) => actions?.onCell?.(row.key, cell, event.target.value)}
                />
              </label>
            )
            return (
              <li key={row.key} className={isEmpty(row) ? 'fw-fd-row is-free' : 'fw-fd-row'} onPaste={paste}>
                <div className={why !== null && cellOf === 'who' ? 'fw-fd-cell is-wrong' : 'fw-fd-cell'}>
                  <span className="fw-fd-name">{t(`who.${side}`)}</span>
                  <SuggestField
                    value={row.who}
                    onChange={(text) => actions?.onCell?.(row.key, 'who', text)}
                    items={namesLike(list.known, row.who).map((one) => ({ id: one.id, name: one.called ?? one.name, ...(one.called && one.called !== one.name ? { desc: one.name } : {}), onSelect: () => actions?.onPick?.(row.key, one.name) }))}
                    ariaLabel={t('cellOf', { cell: t(`who.${side}`), line: at + 1 })}
                    placeholder={at === 0 ? t(`like.${side}`) : ''}
                  />
                </div>
                {CELLS.filter((cell): cell is Exclude<Cell, 'who'> => cell !== 'who').map(field)}
                <span className="fw-fd-out">
                  {!isEmpty(row) && (
                    <Button size="sm" variant="quiet" disabled={busy} aria-label={t('clear', { line: at + 1 })} onClick={() => actions?.onClear?.(row.key)}>
                      <X size={14} aria-hidden />
                    </Button>
                  )}
                </span>
                {(why !== null || now?.isNew || now?.sayCurrency) && (
                  <p className="fw-fd-word">
                    {why !== null && <span className="fw-fd-why" role="alert">{t(whyKey(why))}</span>}
                    {now?.sayCurrency && now.ask && <span>{t('inCurrency', { sum: money(now.ask.amount, now.sayCurrency, locale), code: now.sayCurrency })}</span>}
                    {now?.isNew && row.said !== 'OTHER_ROLE' && <Pill tone={list.may.newOnes ? 'info' : 'warning'}>{t(list.may.newOnes ? `new.${side}` : 'newNotYou')}</Pill>}
                  </p>
                )}
              </li>
            )
          })}
        </ol>
        {model.problem && <Banner tone="danger" title={t(model.problem)} />}
        <div className="fw-fd-foot">
          <p className="fw-fin-hint">
            {[...(news > 0 && list.may.newOnes ? [t(`newMany.${side}`, { count: news })] : []), t(`after.${side}`)].join(' ')}
          </p>
          <Button variant="primary" disabled={busy || full.length === 0} onClick={actions?.onWrite}>
            {busy && <Spinner size={14} />} {full.length === 0 ? t('writeNone') : t('write', { count: full.length })}
          </Button>
        </div>
      </div>
    </Card>
  )
}

function Here({ list, side, actions, busy }: { readonly list: OldList; readonly side: Side; readonly actions?: FirstDayActions | undefined; readonly busy: boolean }) {
  const t = useT(FIRST_DAY_NAMESPACE)
  const locale = useLocale()
  if (list.items.length === 0) return <Card><EmptyState title={t(`none.${side}`)} description={list.may.write ? t('noneHint') : undefined} /></Card>
  const sums = sumsOf(list.items)
  const day = (value: string): string => formatDate(dayInstant(value), { locale })
  return (
    <Card padded>
      <section className="fw-fd-here" aria-label={t('here')}>
        <h2>
          {t('here')} · {list.items.length}
          {sums.length > 0 && <span>{t('stillOpen', { sum: sums.map((sum) => money(sum.amount, sum.currency, locale)).join(' + ') })}</span>}
        </h2>
        <ul>
          {list.items.map((row) => (
            <li key={row.id} className="fw-fd-one">
              <span className="fw-fd-who">
                <b>{row.party.name}</b>
                <small>{t('of', { number: row.number, day: day(row.day) })}</small>
              </span>
              <span className="fw-fd-due">{row.due ? t('due', { day: day(row.due) }) : t('noDue')}</span>
              <span className="fw-fd-sum">
                {typeof row.openAmount === 'number' && (
                  <>
                    {/* All of it is paid: then its own sum, not "0,00". */}
                    <b>{money(row.state === 'DONE' && typeof row.amount === 'number' ? row.amount : row.openAmount, row.currency, locale)}</b>
                    {typeof row.amount === 'number' && row.openAmount !== row.amount && row.openAmount > 0 && <small>{t('ofAll', { sum: money(row.amount, row.currency, locale) })}</small>}
                  </>
                )}
              </span>
              <span className="fw-fd-act">
                {row.state === 'DONE' ? (
                  <Pill tone="success">{t(`done.${side}`)}</Pill>
                ) : row.mayGoOut ? (
                  <Button size="sm" variant="quiet" disabled={busy} aria-label={t('outOf', { number: row.number, name: row.party.name })} onClick={() => actions?.onOut?.(row)}>
                    {t('out')}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </Card>
  )
}

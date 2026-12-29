'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { MoreHorizontal, Send, X } from 'lucide-react'
import { Banner, Card, Menu, Tabs, type MenuItemDef } from '@nexus/ui/components'
import { Button, Input, SegmentedControl, Spinner } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { SplitPane } from '../../../../../lib/split-pane/SplitPane'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { MoneyNumbers } from '../../../_shared/numbers/api'
import { NumbersView } from '../../../_shared/numbers/NumbersView'
import type { Phrase } from '../../../_shared/model'
import type { DeskTab, Group, Row, RowKind } from '../model'
import { WorkList } from './WorkList'
import '../../../_shared/finance.css'
import '../desk.css'

export interface DeskModel {
  readonly prefix: string
  readonly numbers: MoneyNumbers | null
  readonly tab: DeskTab
  readonly byCustomer: boolean
  /** Null: read for the first time. */
  readonly groups: readonly Group[] | null
  readonly problem: string | null
  readonly waiting: number
  /** How many invoices are not paid; null: not for this reader. */
  readonly notPaid: number | null
  readonly pick: string | null
  readonly ticked: ReadonlySet<string>
  /** What the ticked rows become. */
  readonly picks: { readonly invoices: number; readonly reminders: number }
  readonly mayPrice: boolean
  readonly mayManage: boolean
  readonly remindersOff: number | null
  readonly remindHref: string | null
  readonly busy: boolean
  readonly q: string
  readonly notice: { readonly tone: 'danger' | 'warning' | 'info'; readonly words: Phrase; readonly list?: readonly string[] } | null
  readonly undoing: string | null
}
export interface DeskActions {
  onTab?: (tab: DeskTab) => void
  onBy?: (customer: boolean) => void
  onPick?: (key: string | null) => void
  onTick?: (key: string) => void
  onTickAll?: (kind: RowKind, on: boolean) => void
  onClearTicks?: () => void
  onGoTicked?: () => void
  onUndo?: (pressId: string) => void
  onSearch?: (q: string) => void
  onRetry?: () => void
  onDismiss?: () => void
  /** Send what the link to the tax office stopped to the customer only. */
  onCustomerOnly?: () => void
}

/**
 * Finance › Invoices: how the money stands, then one list with what waits, who has not paid, what is paid, and all. The side shows the picked
 * row with its one button. Several ticked rows go together from the foot of the list. Fetches nothing: the lists of all invoices, the side
 * and the papers of an order are given.
 */
export function DeskView(props: DeskProps) {
  return (
    <WithMessages namespaces={['finance-desk', 'finance']}>
      <Desk {...props} />
    </WithMessages>
  )
}

export interface DeskProps {
  readonly model: DeskModel
  readonly actions?: DeskActions
  readonly side: ReactNode | null
  readonly list: ReactNode
  readonly papers: ReactNode | null
  readonly newMenu?: ReactNode
  readonly more: readonly MenuItemDef[]
  readonly tickable: (row: Row) => boolean
  readonly banner?: ReactNode
  readonly windows?: ReactNode
}

function Desk({ model, actions, side, list, papers, newMenu, more, tickable, banner, windows }: DeskProps) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const [typed, setTyped] = useState(model.q)
  useEffect(() => setTyped(model.q), [model.q])
  const { invoices, reminders } = model.picks
  const ticks = invoices + reminders
  const work = (
    <div className="fw-ivd-list">
      {model.problem ? (
        <Banner tone="danger" title={f(model.problem)} action={<Button size="sm" onClick={actions?.onRetry}>{f('common.retry')}</Button>} />
      ) : model.groups === null ? (
        <p className="fw-fin-hint fw-ivd-more" role="status">
          <Spinner size={14} /> {t('side.reading')}
        </p>
      ) : (
        <WorkList groups={model.groups} pick={model.pick} ticked={model.ticked} tickable={tickable} mayPrice={model.mayPrice} remindersOff={model.remindersOff} remindHref={model.remindHref} onPick={actions?.onPick} onTick={actions?.onTick} onTickAll={actions?.onTickAll} onUndo={actions?.onUndo} />
      )}
      {ticks > 0 && (
        <div className="fw-ivd-bar" role="group" aria-label={t('bar.label')}>
          <Button size="sm" variant="quiet" aria-label={t('bar.clear')} onClick={actions?.onClearTicks}>
            <X size={14} aria-hidden />
          </Button>
          <span className="fw-ivd-what">
            <b>{t('bar.count', { count: model.ticked.size })}</b>
            {invoices > 0 && <span className="fw-fin-hint">{t('bar.final')}</span>}
          </span>
          <Button variant="primary" disabled={model.busy} aria-busy={model.busy || undefined} onClick={actions?.onGoTicked}>
            <Send size={14} aria-hidden /> {invoices > 0 && reminders > 0 ? t('bar.both', { invoices, reminders }) : invoices > 0 ? t('bar.invoices', { count: invoices }) : t('bar.reminders', { count: reminders })}
          </Button>
        </div>
      )}
    </div>
  )
  return (
    <div className="fw-fin fw-ivd">
      {banner}
      <NumbersView numbers={model.numbers} prefix={model.prefix} />
      {model.notice && (
        <Banner tone={model.notice.tone} title={model.notice.words.key.startsWith('finance:') ? f(model.notice.words.key.slice(8), model.notice.words.params) : t(model.notice.words.key, model.notice.words.params)} action={<Button size="sm" variant="quiet" onClick={actions?.onDismiss}>{f('common.dismiss')}</Button>}>
          {model.notice.list && model.notice.list.length > 0 && (
            <ul className="fw-fin-list">
              {model.notice.list.map((entry, at) => (
                <li key={`${at}|${entry}`}>{entry}</li>
              ))}
            </ul>
          )}
          {actions?.onCustomerOnly && (
            <Button size="sm" disabled={model.busy} onClick={actions.onCustomerOnly}>
              {t('tax.customerOnly')}
            </Button>
          )}
        </Banner>
      )}
      <Card className="fw-ivd-card">
        <div className="fw-ivd-top">
          <Tabs
            overflow="scroll"
            ariaLabel={t('tab.label')}
            active={model.q ? '' : model.tab}
            onChange={(id) => actions?.onTab?.(id as DeskTab)}
            tabs={[
              { id: 'todo', label: t('tab.todo'), count: model.groups === null ? null : model.waiting },
              // What is paid is worked out from amounts: not for a reader without prices.
              ...(model.mayPrice ? [{ id: 'unpaid', label: t('tab.unpaid'), count: model.notPaid }, { id: 'paid', label: t('tab.paid') }] : []),
              { id: 'all', label: t('tab.all') },
            ]}
          />
          <span className="fw-ivd-tools">
            {!model.q && model.tab === 'unpaid' && (
              <SegmentedControl
                size="sm"
                ariaLabel={t('by.label')}
                value={model.byCustomer ? 'customer' : 'invoice'}
                onChange={(value) => actions?.onBy?.(value === 'customer')}
                options={[
                  { value: 'invoice', label: t('by.invoice') },
                  { value: 'customer', label: t('by.customer') },
                ]}
              />
            )}
            <form
              role="search"
              onSubmit={(event) => {
                event.preventDefault()
                actions?.onSearch?.(typed.trim())
              }}
            >
              <Input
                size="sm"
                type="search"
                aria-label={t('find.label')}
                placeholder={t('find.placeholder')}
                value={typed}
                onChange={(event) => {
                  setTyped(event.target.value)
                  if (event.target.value.trim() === '') actions?.onSearch?.('')
                }}
              />
            </form>
            {newMenu}
            <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('more.label') }} items={[...more]} />
          </span>
        </div>
        {model.tab === 'unpaid' && !model.q && model.groups !== null && model.waiting === 0 && <p className="fw-fin-hint fw-ivd-more">{t('empty.title')}. {t('empty.body')}</p>}
        <div className="fw-ivd-body">{model.q ? papers : model.tab === 'todo' ? <SplitPane list={work} pane={side} labels={{ pane: t('side.title'), close: t('side.back') }} /> : list}</div>
      </Card>
      {windows}
    </div>
  )
}

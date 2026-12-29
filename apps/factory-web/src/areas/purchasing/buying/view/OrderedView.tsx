'use client'

import Link from 'next/link'
import { Check, Coins, Hand, MoreHorizontal, PackageCheck, Plus, Search, Send, Truck } from 'lucide-react'
import { Card, EmptyState, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, FilterChip, InfoTip, Input, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDateTime } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { dayAt, money, quantity } from '../../../_shared/buying/model'
import type { BuyingCounts, CameRow, Ordered, OrderedRow } from '../api'
import { cameAsks, comesToday, isLate, ORDERED_SHOWS, orderedShown, orderedTag, ordersSaid, waitsForThem, type BuyingRights, type OrderedShow } from '../model'
import type { PriceOf, PriceWaits } from '../price-after/model'
import { useBuyingWords } from '../words'
import { BuyingTabs } from './BuyingTabs'
import { Reading } from './ToBuyView'
import { counted } from '@nexus/factory-domain/product/units/words'
import { ActLine } from '../../../../lib/undo/ActLine'
import { staysOpen } from '../../../../lib/undo/stays'

/** What was done and asks something more, or cannot be taken back: it stays until the person closes it. */
const STAYS = ['late.asked', 'yes.done']

export interface OrderedModel {
  readonly prefix: string
  readonly permissions: readonly string[]
  readonly rights: BuyingRights
  readonly counts: BuyingCounts | null
  readonly list: Ordered | null
  readonly failed: boolean
  readonly q: string
  readonly show: OrderedShow
  /** "Came lately" is unfolded. */
  readonly showCame: boolean
  /** Goods that are here and wait for their price; empty for who may not write one. */
  /** `until`: only what came up to this day is shown (a month that is to be closed). */
  readonly price: { readonly until: string | null; readonly waiting: readonly PriceWaits[]; readonly more: boolean }
  /** Orders this person pressed a moment ago: they go when the Undo is over. */
  readonly going: readonly string[]
  readonly notice: { readonly tone: 'success' | 'danger' | 'warning'; readonly key: string; readonly params?: Record<string, string | number> } | null
}
export type OrderedAction =
  | { readonly type: 'find'; readonly q: string }
  | { readonly type: 'show'; readonly show: OrderedShow }
  | { readonly type: 'yes'; readonly row: OrderedRow }
  | { readonly type: 'askThem'; readonly row: OrderedRow }
  | { readonly type: 'chat'; readonly row: OrderedRow }
  | { readonly type: 'tellBuyer'; readonly row: OrderedRow }
  | { readonly type: 'send'; readonly row: OrderedRow }
  | { readonly type: 'came'; readonly row: OrderedRow }
  | { readonly type: 'price'; readonly of: PriceOf }
  | { readonly type: 'priceAgain'; readonly row: OrderedRow }
  | { readonly type: 'priceBack'; readonly row: OrderedRow }
  | { readonly type: 'typedBack'; readonly row: PriceWaits }
  | { readonly type: 'showCame'; readonly open: boolean }
  | { readonly type: 'ask' }
  | { readonly type: 'new' }
  | { readonly type: 'retry' }
  | { readonly type: 'dismiss' }

/**
 * Buying › Ordered: every order that still asks something of somebody, with what comes, when, and which of our orders wait for it. The
 * button in the row is the next step: send it, write down their yes, ask them, or take the goods in. View only.
 */
export function OrderedView({ model, onAction }: { readonly model: OrderedModel; readonly onAction: (action: OrderedAction) => void }) {
  const t = useBuyingWords()
  const { list } = model
  const rows = list ? orderedShown(list.orders, model.show, list.today) : []
  const lately = list !== null && model.show === 'all' && list.came.length > 0
  const needle = model.q.trim().toLowerCase()
  const priced = model.show === 'all' ? model.price.waiting.filter((row) => needle === '' || [row.supplier.name, row.receipt.name, row.order?.number ?? '', ...row.first.map((thing) => thing.name)].some((name) => name.toLowerCase().includes(needle))) : []
  const count: Readonly<Record<OrderedShow, number | null>> = { all: null, waits: list?.orders.filter(waitsForThem).length ?? null, late: list?.orders.filter(isLate).length ?? null, today: list ? list.orders.filter((row) => comesToday(row, list.today)).length : null }
  return (
    <div className="fw-bn">
      {model.notice ? (
        <ActLine
          said={model.notice}
          tone={model.notice.tone}
          title={t(model.notice.key, model.notice.params)}
          onSaid={staysOpen(STAYS, model.notice) ? undefined : () => onAction({ type: 'dismiss' })}
          action={
            <Button size="sm" variant="quiet" onClick={() => onAction({ type: 'dismiss' })}>
              {t('close')}
            </Button>
          }
        />
      ) : null}
      <Card>
        <BuyingTabs
          on="ordered"
          prefix={model.prefix}
          permissions={model.permissions}
          counts={model.counts}
          actions={
            <>
              {model.rights.manage ? (
                <Button size="sm" onClick={() => onAction({ type: 'new' })}>
                  <Plus size={14} aria-hidden /> {t('new')}
                </Button>
              ) : model.rights.ask ? (
                <Button size="sm" onClick={() => onAction({ type: 'ask' })}>
                  <Hand size={14} aria-hidden /> {t('ask')}
                </Button>
              ) : null}
              <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('more') }} items={[{ id: 'all', label: t('allOrders'), href: `${model.prefix}/purchasing/orders?list=all` }]} />
            </>
          }
        />
        {list === null ? (
          <Reading failed={model.failed} onRetry={() => onAction({ type: 'retry' })} />
        ) : list.orders.length === 0 && list.came.length === 0 && priced.length === 0 && model.price.until === null && model.q === '' ? (
          <EmptyState
            icon={<Truck size={24} aria-hidden />}
            title={t('ordered.nothing')}
            description={t('ordered.nothingBody')}
            action={
              model.rights.manage ? (
                <Button variant="primary" onClick={() => onAction({ type: 'new' })}>
                  <Plus size={14} aria-hidden /> {t('new')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="fw-bn-bar">
              <div className="fw-bn-chips" role="group" aria-label={t('show')}>
                <span className="fw-bn-hint">{t('show')}</span>
                {ORDERED_SHOWS.map((show) => (
                  <FilterChip key={show} size="md" pressed={model.show === show} count={count[show] ?? undefined} onClick={() => onAction({ type: 'show', show })}>
                    {t(`ordered.show.${show}`)}
                  </FilterChip>
                ))}
              </div>
              <Input size="sm" type="search" leadingIcon={<Search size={13} aria-hidden />} aria-label={t('find')} placeholder={t('find')} value={model.q} onChange={(event) => onAction({ type: 'find', q: event.target.value })} />
            </div>
            {rows.length === 0 && !lately && priced.length === 0 && model.price.until === null ? (
              <EmptyState title={t('noMatch')} />
            ) : (
              <div className="fw-bn-list">
                <table className="fw-bn-table fw-bn-rows">
                  <thead>
                    <tr>
                      <th scope="col">{t('ordered.col.order')}</th>
                      <th scope="col">
                        {t('ordered.col.comes')} <InfoTip tip={t('ordered.waitTip')} />
                      </th>
                      <th scope="col">{t('ordered.col.state')}</th>
                      <th scope="col" aria-label={t('col.acts')} />
                    </tr>
                  </thead>
                  {priced.length > 0 || model.price.until ? <PriceWaiting rows={priced} until={model.price.until} more={model.price.more} prefix={model.prefix} onAction={onAction} /> : null}
                  <tbody>
                    {rows.map((row) => (
                      <OrderedLine key={row.id} model={model} row={row} today={list.today} onAction={onAction} />
                    ))}
                    {rows.length === 0 && (priced.length === 0 && model.price.until === null || model.q === '') ? (
                      <tr>
                        <td colSpan={4}>{t(model.q === '' ? 'ordered.nothing' : 'noMatch')}</td>
                      </tr>
                    ) : null}
                  </tbody>
                  {lately ? <CameLately rows={list.came} more={list.cameMore} prefix={model.prefix} open={model.showCame || model.q !== ''} onOpen={(open) => onAction({ type: 'showCame', open })} /> : null}
                </table>
              </div>
            )}
            {list.more ? <p className="fw-bn-note">{t('ordered.moreRows')}</p> : null}
          </>
        )}
      </Card>
    </div>
  )
}

/** One order in words: "Zip black, 200 pcs", or "3 things: …". */
function thingsSaid(row: Pick<OrderedRow, 'things' | 'first'> | Pick<PriceWaits, 'things' | 'first'>, t: ReturnType<typeof useBuyingWords>, locale: 'en' | 'it'): string {
  const first = row.first[0]
  if (row.things === 1 && first) return `${[first.name, first.colour].filter(Boolean).join(', ')}, ${counted(quantity(first.quantity, locale), t(`uom.${first.uom}`))}`
  return [t('things', { count: row.things }), row.first.map((thing) => thing.name).join(', ')].filter(Boolean).join(': ')
}

/** Goods that are here and whose price nobody wrote yet: the buyer's own move, so they stand first. */
function PriceWaiting({ rows, until, more, prefix, onAction }: { readonly rows: readonly PriceWaits[]; readonly until: string | null; readonly more: boolean; readonly prefix: string; readonly onAction: (action: OrderedAction) => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  return (
    <tbody>
      <tr className="fw-bn-group">
        <th scope="rowgroup" colSpan={4}>
          {until ? t('price.groupUntil', { day: formatDate(dayAt(until), { locale }) }) : t('price.group')} · {rows.length} <InfoTip tip={t('price.groupTip')} />
          {more ? <span className="fw-bn-hint">{t('price.moreRows')}</span> : null}
          {until ? (
            <Link className="fw-bn-hint" href={`${prefix}/purchasing/orders`}>
              {t('price.showAll')}
            </Link>
          ) : null}
        </th>
      </tr>
      {rows.map((row) => (
        <tr key={`${row.why}:${row.order?.id ?? row.receipt.id}`}>
          <td>
            <Link className="fw-bn-name" href={row.order ? `${prefix}/purchasing/orders/${row.order.id}` : `${prefix}/warehouse/receipts/${row.receipt.id}`}>
              {row.supplier.name} · {row.order?.number ?? row.receipt.name}
            </Link>
            <span className="fw-bn-hint">{thingsSaid(row, t, locale)}</span>
          </td>
          <td data-label={t('ordered.col.comes')}>
            <span>{t('price.came', { day: formatDate(dayAt(row.cameOn), { locale }) })}</span>
            <span className="fw-bn-hint">{row.order ? t('price.agreed', { number: row.order.number }) : t('price.without')}</span>
          </td>
          <td data-label={t('ordered.col.state')}>
            {row.typed ? <Tag tone="neutral">{row.typed.forYes ? t(row.typed.approver ? 'price.waitsOf' : 'price.waits', { person: row.typed.approver ?? '' }) : t('price.goes')}</Tag> : <Tag tone={row.value === 'NONE' ? 'warning' : 'neutral'}>{t(`price.${row.value}`)}</Tag>}
          </td>
          <td className="fw-bn-end">
            {row.typed ? (
              <Button size="sm" onClick={() => onAction({ type: 'typedBack', row })}>
                {t('price.takeBack')}
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={() => onAction({ type: 'price', of: row.order ? { purchaseOrderId: row.order.id } : { receiptId: row.receipt.id } })}>
                <Coins size={14} aria-hidden /> {t('price.write')}
              </Button>
            )}
          </td>
        </tr>
      ))}
    </tbody>
  )
}

/** What came whole in the last two weeks, and what it still waits for: its test, the supplier's invoice. A quiet part, folded. */
function CameLately({ rows, more, prefix, open, onOpen }: { readonly rows: readonly CameRow[]; /** Older ones came too, and are not here. */ readonly more: boolean; readonly prefix: string; readonly open: boolean; readonly onOpen: (open: boolean) => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  return (
    <tbody>
      <tr className="fw-bn-group">
        <th scope="rowgroup" colSpan={4}>
          {t('ordered.lately.title')}{' '}
          <Button size="sm" variant="quiet" aria-expanded={open} onClick={() => onOpen(!open)}>
            {open ? t('ordered.lately.hide') : t(more ? 'ordered.lately.newest' : 'ordered.lately.show', { count: rows.length })}
          </Button>
          {open && more ? <span className="fw-bn-hint">{t('ordered.lately.only', { count: rows.length })}</span> : null}
        </th>
      </tr>
      {open
        ? rows.map((row) => {
            const asks = cameAsks(row)
            return (
              <tr key={row.id}>
                <td>
                  <Link className="fw-bn-name" href={`${prefix}/purchasing/orders/${row.id}`}>
                    {row.supplier.name} · {row.number}
                  </Link>
                  <span className="fw-bn-hint">{thingsSaid(row, t, locale)}</span>
                </td>
                <td data-label={t('ordered.col.comes')}>{t('ordered.lately.on', { day: formatDate(dayAt(row.cameOn), { locale }) })}</td>
                <td data-label={t('ordered.col.state')} colSpan={2}>
                  {asks.length === 0 && row.invoice ? <Tag tone="success">{t('ordered.lately.done')}</Tag> : asks.map((ask) => <Tag key={ask} tone={ask === 'TEST' ? 'warning' : 'neutral'}>{t(`ordered.lately.${ask}`)}</Tag>)}
                </td>
              </tr>
            )
          })
        : null}
    </tbody>
  )
}

function OrderedLine({ model, row, today, onAction }: { readonly model: OrderedModel; readonly row: OrderedRow; readonly today: string; readonly onAction: (action: OrderedAction) => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const goes = model.going.includes(row.id) && row.state === 'NOT_SENT'
  // Written for goods that are here: nothing of it is sent, so it has words of its own, also in the seconds in which its price is written.
  const here = row.goodsHere === true && row.state === 'NOT_SENT'
  const tag = goes ? { key: 'goes', tone: 'info' as const, params: undefined } : orderedTag(row, today)
  const href = `${model.prefix}/purchasing/orders/${row.id}`
  const one = thingsSaid(row, t, locale)
  const when = row.sentAt ? t(row.mailed ? 'ordered.mailed' : 'ordered.noted', { when: formatDateTime(row.sentAt, { locale }) }) : null
  const { named, more } = ordersSaid(row.waiting ?? [])
  const right = model.rights
  const waits = row.state === 'WAITS_THEM'
  const late = isLate(row)
  const comes = row.state === 'COMES' || waits
  const acts: MenuItemDef[] = [
    { id: 'open', label: t('ordered.open'), href },
    { id: 'supplier', label: t('ordered.supplier'), href: `${model.prefix}/purchasing/suppliers/${row.supplier.id}` },
    ...(right.order && row.chat ? [{ id: 'chat', label: t('done.openChat'), onSelect: () => onAction({ type: 'chat', row }) }] : []),
    ...(right.order && (waits || row.state === 'COMES') && !late ? [{ id: 'ask', label: t('ordered.askThem'), onSelect: () => onAction({ type: 'askThem', row }) }] : []),
    ...(right.manage && here ? [{ id: 'cancel', label: t('price.takeBack'), onSelect: () => onAction({ type: 'priceBack', row }) }] : right.manage && row.state !== 'COMES' ? [{ id: 'cancel', label: t('ordered.cancel'), href: `${href}?cancel=1` }] : []),
  ]
  return (
    <tr>
      <td>
        <Link className="fw-bn-name" href={href}>
          {row.supplier.name} · {row.number}
        </Link>
        <span className="fw-bn-hint">{[one, when, right.cost && row.netAmount !== undefined ? money(row.netAmount, row.currency, locale) : null].filter(Boolean).join(' · ')}</span>
      </td>
      <td data-label={t('ordered.col.comes')}>
        <span>{row.comes ? t(row.comes.from === 'THEY_SAID' ? 'ordered.theySaid' : 'ordered.wanted', { day: formatDate(dayAt(row.comes.day), { locale }) }) : t('ordered.noDay')}</span>
        <span className="fw-bn-hint">{named.length > 0 ? t('ordered.waits', { count: named.length + more, orders: `${named.join(', ')}${more > 0 ? ` ${t('andMore', { count: more })}` : ''}` }) : waits ? t(row.mailed ? 'ordered.noAnswer' : 'ordered.noAnswerOutside') : ''}</span>
      </td>
      <td data-label={t('ordered.col.state')}>
        {here ? <Tag tone={goes ? 'info' : 'warning'}>{t(goes ? 'price.goes' : 'price.notWritten')}</Tag> : <Tag tone={tag.tone}>{t(`ordered.tag.${tag.key}`, tag.params)}</Tag>}
      </td>
      <td className="fw-bn-end">
        {here && right.order && !goes ? (
          <Button size="sm" variant="primary" onClick={() => onAction({ type: 'priceAgain', row })}>
            <Coins size={14} aria-hidden /> {t('price.again')}
          </Button>
        ) : null}
        {row.state === 'NOT_SENT' && right.order && !goes && !here ? (
          <Button size="sm" variant="primary" onClick={() => onAction({ type: 'send', row })}>
            <Send size={14} aria-hidden /> {t('ordered.send')}
          </Button>
        ) : null}
        {row.state === 'THEY_CHANGED' || row.state === 'THEY_SAID_NO' ? (
          <Button size="sm" variant="primary" asChild>
            <Link href={`${href}?tab=answer`}>{t('ordered.readAnswer')}</Link>
          </Button>
        ) : null}
        {late ? (
          right.order ? (
            <Button size="sm" onClick={() => onAction({ type: 'askThem', row })}>
              <Send size={14} aria-hidden /> {t('ordered.askThem')}
            </Button>
          ) : right.tasks ? (
            <Button size="sm" onClick={() => onAction({ type: 'tellBuyer', row })}>
              {t('tellBuyer')}
            </Button>
          ) : null
        ) : null}
        {waits && right.order ? (
          <Button size="sm" onClick={() => onAction({ type: 'yes', row })}>
            <Check size={14} aria-hidden /> {t('ordered.yes')}
          </Button>
        ) : null}
        {comes && right.receive ? (
          <Button size="sm" onClick={() => onAction({ type: 'came', row })}>
            <PackageCheck size={14} aria-hidden /> {t('ordered.came')}
          </Button>
        ) : null}
        <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('moreOf', { thing: row.number }) }} items={acts} />
      </td>
    </tr>
  )
}

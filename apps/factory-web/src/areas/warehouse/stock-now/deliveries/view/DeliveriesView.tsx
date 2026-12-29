'use client'

import Link from 'next/link'
import { ArchiveX, MoreHorizontal, PackageCheck, Plus, Search, Send, Shirt, Undo2 } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, FilterChip, InfoTip, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale } from '../../../../../lib/i18n/provider'
import { dayAt, quantity } from '../../../../_shared/buying/model'
import type { Came, Coming, Deliveries, FromCustomer, StockCounts, Thing, DoorNote } from '../api'
import { DELIVERY_SHOWS, groupsOf, isEmptyList, nothingComes, type DeliveryShow } from '../model'
import type { StockRights } from '../../model'
import { KindTile } from '../../view/KindTile'
import { StockTabs } from '../../view/StockTabs'
import { useStockWords } from '../../words'
import { counted } from '@nexus/factory-domain/product/units/words'
import { ActLine } from '../../../../../lib/undo/ActLine'
import { staysOpen } from '../../../../../lib/undo/stays'

/** What was done and asks something more, or cannot be taken back: it stays until the person closes it. */
const STAYS = ['deliveries.asked']

export interface DeliveriesModel {
  readonly prefix: string
  readonly permissions: readonly string[]
  readonly rights: StockRights
  readonly counts: StockCounts | null
  readonly list: Deliveries | null
  /** What was written at the door and still waits. */
  readonly notes: readonly DoorNote[]
  readonly failed: boolean
  readonly q: string
  readonly show: DeliveryShow
  readonly notice: { readonly tone: 'success' | 'danger' | 'warning' | 'info'; readonly key: string; readonly params?: Record<string, string | number>; readonly href?: string; /** It is read, not only heard. */ readonly stays?: boolean } | null
}
export type DeliveriesAction =
  | { readonly type: 'find'; readonly q: string }
  | { readonly type: 'show'; readonly show: DeliveryShow }
  | { readonly type: 'came'; readonly purchaseOrderId: string }
  | { readonly type: 'cameFromCustomer'; readonly orderId: string }
  | { readonly type: 'moreComes'; readonly row: FromCustomer }
  | { readonly type: 'pick' }
  | { readonly type: 'loose' }
  | { readonly type: 'openNote'; readonly note: DoorNote }
  | { readonly type: 'notOurs'; readonly note: DoorNote }
  | { readonly type: 'noteBack'; readonly note: DoorNote }
  | { readonly type: 'askThem'; readonly row: Coming }
  | { readonly type: 'tellBuyer'; readonly row: Coming }
  | { readonly type: 'takeBack'; readonly row: Came }
  | { readonly type: 'retry' }
  | { readonly type: 'dismiss' }

type Act = (action: DeliveriesAction) => void

/**
 * Stock › Deliveries: what is late, what comes today, what comes next, and what came in the last days, one line each with the next step in
 * it. View only.
 */
export function DeliveriesView({ model, onAction }: { readonly model: DeliveriesModel; readonly onAction: Act }) {
  const t = useStockWords()
  const { list, rights } = model
  const groups = list ? groupsOf(list, model.show) : null
  const notes = model.show === 'all' && model.q.trim() === '' ? model.notes : []
  const shown = notes.length + (groups ? [groups.late, groups.today, groups.next, groups.customers, groups.waits, groups.came].reduce((sum, rows) => sum + rows.length, 0) : 0)
  const loose = rights.receive ? (
    <Button size="sm" onClick={() => onAction({ type: 'loose' })}>
      <Plus size={14} aria-hidden /> {t('deliveries.loose')}
    </Button>
  ) : null
  return (
    <div className="fw-bn">
      {model.notice ? (
        <ActLine
          said={model.notice}
          tone={model.notice.tone}
          title={t(model.notice.key, model.notice.params)}
          onSaid={model.notice.href || model.notice.stays || staysOpen(STAYS, model.notice) ? undefined : () => onAction({ type: 'dismiss' })}
          action={
            <>
              {model.notice.href ? (
                <Button size="sm" variant="secondary" asChild>
                  <Link href={model.notice.href}>{t('open')}</Link>
                </Button>
              ) : null}
              <Button size="sm" variant="quiet" onClick={() => onAction({ type: 'dismiss' })}>
                {t('close')}
              </Button>
            </>
          }
        />
      ) : null}
      <Card>
        <StockTabs
          on="deliveries"
          prefix={model.prefix}
          permissions={model.permissions}
          counts={model.counts}
          actions={
            <>
              {loose}
              {rights.receive ? (
                <Button size="sm" variant="primary" onClick={() => onAction({ type: 'pick' })}>
                  <PackageCheck size={14} aria-hidden /> {t('deliveries.goodsCame')}
                </Button>
              ) : null}
              <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('more') }} items={[{ id: 'all', label: t('deliveries.longList'), href: `${model.prefix}/warehouse/receipts?list=all` }]} />
            </>
          }
        />
        {list === null || groups === null ? (
          <Waiting failed={model.failed} onRetry={() => onAction({ type: 'retry' })} />
        ) : isEmptyList(list) && model.q === '' ? (
          <EmptyState icon={<PackageCheck size={24} aria-hidden />} title={t('deliveries.nothing')} description={t('deliveries.nothingBody')} action={loose ?? undefined} />
        ) : (
          <>
            <div className="fw-bn-bar">
              <div className="fw-bn-chips" role="group" aria-label={t('show')}>
                <span className="fw-bn-hint">{t('show')}</span>
                {DELIVERY_SHOWS.map((show) => (
                  <FilterChip key={show} size="md" pressed={model.show === show} onClick={() => onAction({ type: 'show', show })}>
                    {t(`deliveries.show.${show}`)}
                  </FilterChip>
                ))}
              </div>
              <Input size="sm" type="search" leadingIcon={<Search size={13} aria-hidden />} aria-label={t('find')} placeholder={t('find')} value={model.q} onChange={(event) => onAction({ type: 'find', q: event.target.value })} />
            </div>
            {shown === 0 ? <EmptyState title={t('noMatch')} /> : null}
            {shown > 0 ? (
              <div className="fw-bn-list">
                <table className="fw-bn-table fw-bn-rows">
                  <thead>
                    <tr>
                      <th scope="col">{t('deliveries.col.from')}</th>
                      <th scope="col">
                        {t('deliveries.col.when')} <InfoTip tip={t('deliveries.waitTip')} />
                      </th>
                      <th scope="col">{t('deliveries.col.state')}</th>
                      <th scope="col" aria-label={t('acts')} />
                    </tr>
                  </thead>
                  <NoteRows notes={notes} onAction={onAction} />
                <ComingRows title={t('deliveries.group.late', { count: groups.late.length })} rows={groups.late} model={model} onAction={onAction} />
                  <ComingRows title={t('deliveries.group.today', { count: groups.today.length })} rows={groups.today} model={model} onAction={onAction} />
                  <CustomerRows rows={groups.customers} onAction={onAction} />
                  <CameRows title={t('deliveries.group.waits', { count: groups.waits.length })} rows={groups.waits} model={model} onAction={onAction} />
                  <ComingRows title={t('deliveries.group.next', { count: groups.next.length })} rows={groups.next} model={model} onAction={onAction} />
                  <CameRows title={t('deliveries.group.came')} rows={groups.came} model={model} onAction={onAction} />
                </table>
              </div>
            ) : null}
            {model.show === 'all' && nothingComes(list) && model.q === '' ? <p className="fw-bn-note">{t('deliveries.nothing')}</p> : null}
            {list.moreComing ? <p className="fw-bn-note">{t('deliveries.moreRows')}</p> : null}
          </>
        )}
      </Card>
    </div>
  )
}

export function Waiting({ failed, onRetry }: { readonly failed: boolean; readonly onRetry: () => void }) {
  const t = useStockWords()
  return failed ? (
    <div className="fw-bn-pad">
      <Banner
        tone="danger"
        title={t('readFailed')}
        action={
          <Button size="sm" onClick={onRetry}>
            {t('again')}
          </Button>
        }
      />
    </div>
  ) : (
    <div className="fw-bn-pad fw-bn-stack" aria-busy>
      <Skeleton height={28} />
      <Skeleton height={48} />
      <Skeleton height={48} />
    </div>
  )
}

function GroupHead({ title }: { readonly title: string }) {
  return (
    <tr className="fw-bn-group">
      <th scope="rowgroup" colSpan={4}>
        {title}
      </th>
    </tr>
  )
}

function useThings(): (first: readonly Thing[], things: number) => string {
  const t = useStockWords()
  const locale = useLocale()
  return (first, things) => {
    const one = first[0]
    if (things === 1 && one) return `${[one.name, one.colour].filter(Boolean).join(', ')}, ${one.hides ? t('hides', { count: one.hides }) : `${counted(quantity(one.quantity, locale), t(`uom.${one.uom}`))}`}`
    return `${[...new Set(first.map((thing) => thing.name))].join(', ')} · ${t('things', { count: things })}`
  }
}

/** Words from the door: goods that stand here and that nobody could write down as ours. */
function NoteRows({ notes, onAction }: { readonly notes: readonly DoorNote[]; readonly onAction: Act }) {
  const t = useStockWords()
  const locale = useLocale()
  if (notes.length === 0) return null
  return (
    <tbody>
      <GroupHead title={t('notes.group', { count: notes.length })} />
      {notes.map((note) => (
        <tr key={note.id}>
          <td>
            <span className="fw-sn-what">
              <KindTile kind={note.lines[0]?.kind ?? ''} tone="yellow" />
              <span>
                <b>{note.supplier.name}</b>
                <span className="fw-bn-hint">{[note.lines.map((line) => `${line.name}, ${line.hides ? t('hides', { count: line.hides }) : `${quantity(line.quantity, locale)}${line.uom ? ` ${t(`uom.${line.uom}`)}` : ''}`}`).join(' · '), note.word].filter(Boolean).join(' · ')}</span>
              </span>
            </span>
          </td>
          <td data-label={t('deliveries.col.when')}>
            <span>{formatDateTime(note.writtenAt, { locale })}</span>
            <span className="fw-bn-hint">{note.by ?? t('notes.byWarehouse')}</span>
          </td>
          <td data-label={t('deliveries.col.state')}>
            <Tag tone="warning">{t('notes.state')}</Tag>
          </td>
          <td className="fw-bn-end">
            {note.may.close ? (
              <Button size="sm" onClick={() => onAction({ type: 'notOurs', note })}>
                {t('notes.notOurs')}
              </Button>
            ) : null}
            {note.mine && !note.may.use ? (
              <Button size="sm" onClick={() => onAction({ type: 'noteBack', note })}>
                <Undo2 size={14} aria-hidden /> {t('notes.takeBack')}
              </Button>
            ) : null}
            {note.may.use ? (
              <Button size="sm" variant="primary" onClick={() => onAction({ type: 'openNote', note })}>
                <PackageCheck size={14} aria-hidden /> {t('notes.open')}
              </Button>
            ) : null}
          </td>
        </tr>
      ))}
    </tbody>
  )
}

function ComingRows({ title, rows, model, onAction }: { readonly title: string; readonly rows: readonly Coming[]; readonly model: DeliveriesModel; readonly onAction: Act }) {
  const t = useStockWords()
  const locale = useLocale()
  const things = useThings()
  if (rows.length === 0) return null
  const today = model.list!.today
  return (
    <tbody>
      <GroupHead title={title} />
      {rows.map((row) => {
        const late = row.daysLate > 0
        const isToday = !late && row.day <= today
        const orders = row.waiting ?? []
        const waits = orders.length > 0 ? t('deliveries.waits', { count: orders.length, orders: orders.slice(0, 2).join(', ') + (orders.length > 2 ? ` ${t('andMore', { count: orders.length - 2 })}` : '') }) : null
        const wrote = row.onTheWay ? (row.onTheWay.parcels ? t('deliveries.onTheWay', { count: row.onTheWay.parcels }) : t('deliveries.onTheWayPlain')) : null
        const acts: MenuItemDef[] = [
          ...(model.rights.buyView ? [{ id: 'order', label: t('deliveries.openOrder'), href: `${model.prefix}/purchasing/orders/${row.purchaseOrderId}` }, { id: 'supplier', label: t('deliveries.openSupplier'), href: `${model.prefix}/purchasing/suppliers/${row.supplier.id}` }] : []),
          ...(!late && model.rights.send ? [{ id: 'ask', label: t('deliveries.askThem'), onSelect: () => onAction({ type: 'askThem', row }) }] : []),
        ]
        return (
          <tr key={row.purchaseOrderId}>
            <td>
              <span className="fw-sn-what">
                <KindTile kind={row.first[0]?.kind ?? ''} />
                <span>
                  <b>{row.supplier.name}</b>
                  <span className="fw-bn-hint">
                    {things(row.first, row.things)} · {t('deliveries.order', { number: row.number })}
                  </span>
                </span>
              </span>
            </td>
            <td data-label={t('deliveries.col.when')}>
              <span>{isToday ? t('deliveries.today') : t(row.dayFrom === 'THEY_SAID' ? 'deliveries.promised' : 'deliveries.wanted', { day: formatDate(dayAt(row.day), { locale }) })}</span>
              <span className="fw-bn-hint">{[waits, wrote, row.partly ? t('deliveries.partly') : null].filter(Boolean).join(' · ')}</span>
            </td>
            <td data-label={t('deliveries.col.state')}>
              <Tag tone={late ? 'danger' : isToday ? 'success' : 'neutral'}>{late ? t('deliveries.late', { count: row.daysLate }) : t(isToday ? 'deliveries.comesToday' : 'deliveries.comes')}</Tag>
            </td>
            <td className="fw-bn-end">
              {late && model.rights.send ? (
                <Button size="sm" onClick={() => onAction({ type: 'askThem', row })}>
                  <Send size={14} aria-hidden /> {t('deliveries.askThem')}
                </Button>
              ) : late && model.rights.tasks ? (
                <Button size="sm" onClick={() => onAction({ type: 'tellBuyer', row })}>
                  {t('deliveries.tellBuyer')}
                </Button>
              ) : null}
              {row.mayReceive ? (
                <Button size="sm" variant={isToday ? 'primary' : 'secondary'} onClick={() => onAction({ type: 'came', purchaseOrderId: row.purchaseOrderId })}>
                  <PackageCheck size={14} aria-hidden /> {t('deliveries.itCame')}
                </Button>
              ) : null}
              {acts.length > 0 ? <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('moreOf', { thing: row.number }) }} items={acts} /> : null}
            </td>
          </tr>
        )
      })}
    </tbody>
  )
}

function CustomerRows({ rows, onAction }: { readonly rows: readonly FromCustomer[]; readonly onAction: Act }) {
  const t = useStockWords()
  const locale = useLocale()
  const things = useThings()
  const saidOf = (said: NonNullable<FromCustomer['saidAll']>): string => t(said.by ? 'deliveries.saidAllBy' : 'deliveries.saidAll', { name: said.by ?? '', day: formatDate(said.at, { locale }) })
  if (rows.length === 0) return null
  return (
    <tbody>
      <GroupHead title={t('deliveries.group.customers', { count: rows.length })} />
      {rows.map((row) => (
        <tr key={row.orderId}>
          <td>
            <span className="fw-sn-what">
              <KindTile kind="CUSTOMER" icon={Shirt} tone="violet" />
              <span>
                <b>{t('deliveries.aCustomer', { name: row.customer.name })}</b>
                <span className="fw-bn-hint">
                  {things(row.first, row.things)} · {t('deliveries.forOrder', { number: row.number })}
                </span>
              </span>
            </span>
          </td>
          <td data-label={t('deliveries.col.when')}>
            <span>{row.saidAll && !row.waits ? saidOf(row.saidAll) : t('deliveries.noDay')}</span>
            {row.saidAll && row.waits ? <span className="fw-bn-hint">{t('deliveries.saidOfRest', { said: saidOf(row.saidAll) })}</span> : null}
            <span className="fw-bn-hint">{row.wantedBy ? t('deliveries.orderDue', { day: formatDate(dayAt(row.wantedBy), { locale }) }) : t('deliveries.freeMaterial')}</span>
          </td>
          <td data-label={t('deliveries.col.state')}>
            <Tag tone={row.waits ? 'info' : 'neutral'}>{t(row.waits ? 'deliveries.fromCustomer' : 'deliveries.nothingMore')}</Tag>
          </td>
          <td className="fw-bn-end">
            {row.mayReceive && row.waits ? (
              <Button size="sm" onClick={() => onAction({ type: 'cameFromCustomer', orderId: row.orderId })}>
                <PackageCheck size={14} aria-hidden /> {t('deliveries.itCame')}
              </Button>
            ) : null}
            {row.mayReceive && row.saidAll ? (
              <Button size="sm" variant="quiet" onClick={() => onAction({ type: 'moreComes', row })}>
                <Undo2 size={14} aria-hidden /> {t('deliveries.moreComes')}
              </Button>
            ) : null}
          </td>
        </tr>
      ))}
    </tbody>
  )
}

const STATE_TONE = { IN_STOCK: 'success', WAITS_CHECK: 'info', NOT_GOOD: 'warning', WAITS_YES: 'warning', NO_ORDER: 'warning' } as const

function CameRows({ title, rows, model, onAction }: { readonly title: string; readonly rows: readonly Came[]; readonly model: DeliveriesModel; readonly onAction: Act }) {
  const t = useStockWords()
  const locale = useLocale()
  const things = useThings()
  const mayPrice = ['purchasing.manage', 'purchasing.send'].every((right) => model.permissions.includes(right))
  if (rows.length === 0) return null
  return (
    <tbody>
      <GroupHead title={title} />
      {rows.map((row) => {
        const record = `${model.prefix}/warehouse/receipts/${row.receiptId}`
        const bad = row.badDelivery && model.rights.buyView ? `${model.prefix}/purchasing/claims/${row.badDelivery.id}` : null
        const waits = row.state === 'NO_ORDER' || row.state === 'WAITS_YES'
        const acts: MenuItemDef[] = [
          { id: 'open', label: t('deliveries.openPaper'), href: record },
          ...(!waits && row.first.some((thing) => thing.hides) ? [{ id: 'tags', label: t('deliveries.tags'), href: `${record}/tags` }] : []),
          ...(row.state === 'IN_STOCK' || row.state === 'WAITS_CHECK' ? [{ id: 'bad', label: t('deliveries.somethingBad'), href: `${record}?tab=discrepancies` }] : []),
          ...(row.mayTakeBack && row.state !== 'IN_STOCK' && !waits ? [{ id: 'back', label: t('deliveries.takeBack'), onSelect: () => onAction({ type: 'takeBack', row }) }] : []),
        ]
        return (
          <tr key={row.receiptId}>
            <td>
              <span className="fw-sn-what">
                <KindTile kind={row.first[0]?.kind ?? ''} tone={row.state === 'NOT_GOOD' ? 'red' : 'slate'} />
                <span>
                  <Link className="fw-bn-name" href={record}>
                    {row.from.name}
                  </Link>
                  <span className="fw-bn-hint">{[things(row.first, row.things), row.order ? t('deliveries.order', { number: row.order.number }) : row.fromCustomer ? null : t('deliveries.withoutOrder')].filter(Boolean).join(' · ')}</span>
                </span>
              </span>
            </td>
            <td data-label={t('deliveries.col.when')}>
              <span>{formatDateTime(row.at, { locale })}</span>
              <span className="fw-bn-hint">{[row.by, row.places.length > 0 ? t('deliveries.places', { count: row.places.length, places: row.places.join(', ') }) : null].filter(Boolean).join(' · ')}</span>
            </td>
            <td data-label={t('deliveries.col.state')}>
              <Tag tone={STATE_TONE[row.state]}>{row.state === 'NOT_GOOD' ? t('deliveries.notGood', { count: row.notGood }) : t(`deliveries.state.${row.state}`)}</Tag>
              {row.asksWorth ? <span className="fw-bn-hint">{mayPrice ? <Link href={`${model.prefix}/purchasing/orders?came=${row.receiptId}`}>{t('deliveries.noWorth')}</Link> : t('deliveries.noWorth')}</span> : null}
            </td>
            <td className="fw-bn-end">
              {row.state === 'NOT_GOOD' && bad ? (
                <Button size="sm" asChild>
                  <Link href={bad}>
                    <ArchiveX size={14} aria-hidden /> {t(row.badDelivery!.status === 'DRAFT' ? 'deliveries.tellThem' : 'deliveries.badDelivery')}
                  </Link>
                </Button>
              ) : null}
              {row.state === 'IN_STOCK' && row.mayTakeBack ? (
                <Button size="sm" onClick={() => onAction({ type: 'takeBack', row })}>
                  <Undo2 size={14} aria-hidden /> {t('deliveries.takeBack')}
                </Button>
              ) : null}
              {waits ? (
                <Button size="sm" asChild>
                  <Link href={record}>{t(row.state === 'NO_ORDER' && model.rights.decide ? 'deliveries.sayWhat' : 'open')}</Link>
                </Button>
              ) : null}
              <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('moreOf', { thing: row.number }) }} items={acts} />
            </td>
          </tr>
        )
      })}
    </tbody>
  )
}

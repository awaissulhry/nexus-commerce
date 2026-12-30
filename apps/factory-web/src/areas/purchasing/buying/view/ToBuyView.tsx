'use client'

import { Fragment, type ReactNode } from 'react'
import Link from 'next/link'
import { Hand, MoreHorizontal, Plus, Search, ShoppingCart } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox, InfoTip, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDateTime, formatTime } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { behindOf } from '../../../_shared/buying/cover'
import { dayAt, quantity } from '../../../_shared/buying/model'
import type { BuyRequest, NotCounted } from '../../requests/api'
import type { AskedRequest } from '../../requests/ask/api'
import type { BuyingCounts } from '../api'
import { alsoCounted, asTyped, canOrder, canPick, countIsOld, groupsOf, hurryOf, leftOf, lineKey, matches, ordersSaid, waitsOf, wantedAlwaysOf, type BuyGroup, type BuyingRights } from '../model'
import { useBuyingWords } from '../words'
import { BuyingTabs } from './BuyingTabs'
import { LateLines, type LateModel } from './LateLines'
import { pageDayOf } from '../../../../lib/i18n/clock'
import { counted, wordFor } from '@nexus/factory-domain/product/units/words'
import { ActLine } from '../../../../lib/undo/ActLine'
import { staysOpen } from '../../../../lib/undo/stays'
import { Doubt } from '../../../../lib/doubt/Doubt'

/** What was done and asks something more, or cannot be taken back: it stays until the person closes it. */
const STAYS = ['late.asked', 'noWindow.doneAsked', 'supplierWindow.notKept']

export interface ToBuyModel {
  readonly prefix: string
  readonly permissions: readonly string[]
  readonly rights: BuyingRights
  readonly counts: BuyingCounts | null
  readonly rows: readonly BuyRequest[] | null
  /** Asked for in words: the buyer says which material it is, then it is ordered as any other. */
  readonly words: readonly AskedRequest[]
  readonly more: boolean
  readonly failed: boolean
  readonly today: string
  readonly q: string
  readonly ticked: readonly string[]
  /** Numbers typed, by the line's key. */
  readonly typed: Readonly<Record<string, string>>
  readonly countedAt: string | null
  /** When the app looks by itself; null: only when somebody asks it; undefined: not known. */
  readonly runTime: string | null | undefined
  readonly late: LateModel
  /** What no order counts, so that nobody waits here for a request that never comes; null: not known, or not to be read. */
  readonly notCounted?: NotCounted | null
  readonly notice: { readonly tone: 'success' | 'danger' | 'warning'; readonly key: string; readonly params?: Record<string, string | number> } | null
  readonly busy: boolean
}
export type ToBuyAction =
  | { readonly type: 'find'; readonly q: string }
  | { readonly type: 'tick'; readonly ids: readonly string[]; readonly on: boolean }
  | { readonly type: 'typed'; readonly key: string; readonly text: string }
  | { readonly type: 'order'; readonly rows: readonly BuyRequest[] }
  | { readonly type: 'supplier'; readonly rows: readonly BuyRequest[] }
  | { readonly type: 'no'; readonly row: BuyRequest }
  | { readonly type: 'noWords'; readonly row: AskedRequest }
  | { readonly type: 'name'; readonly row: AskedRequest }
  | { readonly type: 'always'; readonly row: BuyRequest }
  | { readonly type: 'ask' }
  | { readonly type: 'new' }
  | { readonly type: 'count' }
  | { readonly type: 'retry' }
  | { readonly type: 'dismiss' }

/**
 * Buying › To buy: what is missing, by supplier, with the number filled in and one press for each supplier. A row says why it is there (an
 * order needs it, it fell under the number that is wanted always, somebody asked) and by when it must be ordered. View only.
 */
export function ToBuyView({ model, onAction }: { readonly model: ToBuyModel; readonly onAction: (action: ToBuyAction) => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const rows = (model.rows ?? []).filter((row) => matches(row, model.q))
  const asked = model.q.trim().toLowerCase()
  const words = model.words.filter((row) => `${row.description ?? ''} ${row.requestedBy.name} ${row.reason}`.toLowerCase().includes(asked))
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
      <LateLines model={model.late} />
      <Card>
        <BuyingTabs
          on="toBuy"
          prefix={model.prefix}
          permissions={model.permissions}
          counts={model.counts}
          actions={
            <>
              {model.rights.ask ? (
                <Button size="sm" onClick={() => onAction({ type: 'ask' })}>
                  <Hand size={14} aria-hidden /> {t('ask')}
                </Button>
              ) : null}
              {model.rights.manage ? (
                <Button size="sm" onClick={() => onAction({ type: 'new' })}>
                  <Plus size={14} aria-hidden /> {t('new')}
                </Button>
              ) : null}
              <Menu
                align="right"
                label={<MoreHorizontal size={16} aria-hidden />}
                triggerProps={{ 'aria-label': t('more') }}
                items={[
                  { id: 'list', label: t('longList'), href: `${model.prefix}/purchasing/requests?view=all` },
                  { id: 'later', label: t('setAsideList'), href: `${model.prefix}/purchasing/requests?view=setAside` },
                  ...(model.rights.count ? [{ id: 'count', label: t('countNow'), onSelect: () => onAction({ type: 'count' }) }] : []),
                ]}
              />
            </>
          }
        />
        {model.rows !== null && countIsOld(model.countedAt, model.today) ? (
          <Banner
            tone="warning"
            title={t('countOld', { when: formatDateTime(model.countedAt!, { locale }) })}
            action={
              model.rights.count ? (
                <Button size="sm" onClick={() => onAction({ type: 'count' })} heldReason={model.busy ? t('window.busy') : null}>
                  {t('countNow')}
                </Button>
              ) : undefined
            }
          />
        ) : null}
        {model.rows === null ? (
          <Reading failed={model.failed} onRetry={() => onAction({ type: 'retry' })} />
        ) : model.rows.length === 0 && model.words.length === 0 ? (
          <Nothing model={model} onAction={onAction} />
        ) : (
          <>
            <div className="fw-bn-bar">
              <Input size="sm" type="search" leadingIcon={<Search size={13} aria-hidden />} aria-label={t('find')} placeholder={t('find')} value={model.q} onChange={(event) => onAction({ type: 'find', q: event.target.value })} />
              {countIsOld(model.countedAt, model.today) ? null : <span className="fw-bn-hint">{countedWords(model, t, locale)}</span>}
            </div>
            {rows.length === 0 && words.length === 0 ? <EmptyState title={t('noMatch')} /> : <List model={model} rows={rows} words={words} onAction={onAction} />}
            {model.more ? <p className="fw-bn-note">{t('moreRows')}</p> : null}
          </>
        )}
        {model.rows === null || !model.notCounted ? null : <NotCountedNote notCounted={model.notCounted} prefix={model.prefix} />}
      </Card>
    </div>
  )
}

const NAMED = 6
/** Sewing thread and tape are counted by no order, so they are never asked for here: said, with the way to be told before one runs out. */
function NotCountedNote({ notCounted, prefix }: { readonly notCounted: NotCounted; readonly prefix: string }) {
  const t = useBuyingWords()
  const locale = useLocale()
  if (notCounted.things.length === 0) return null
  const amount = (row: NotCounted['stopped'][number]) => `${counted(quantity(row.quantity, locale), t(`uom.${row.uom}`))}`
  return (
    <div className="fw-bn-note">
      {notCounted.stopped.length > 0 ? <p>{t('notCounted.stopped', { things: notCounted.stopped.map((row) => `${row.name} ${amount(row)}`).join(', ') })}</p> : null}
      <p>
        {t('notCounted.things')}{' '}
        {notCounted.things.slice(0, NAMED).map((thing, index) => (
          <Fragment key={thing.id}>
            {index > 0 ? ', ' : null}
            <Link className="fw-bn-link" href={`${prefix}/products/materials/${thing.id}?tab=stock`}>
              {thing.name}
            </Link>
          </Fragment>
        ))}
        {notCounted.things.length > NAMED ? ` ${t('notCounted.more', { count: notCounted.things.length - NAMED })}` : null}. {t('notCounted.how')}
      </p>
    </div>
  )
}

/** "Counted today 05:00, and after each Confirm." Only what is true for the plants shown. */
function countedWords(model: ToBuyModel, t: ReturnType<typeof useBuyingWords>, locale: 'en' | 'it'): string {
  if (!model.countedAt) return ''
  const when = pageDayOf(model.countedAt) === pageDayOf(new Date()) ? t('todayAt', { time: formatTime(model.countedAt, { locale }) }) : formatDateTime(model.countedAt, { locale })
  return t(model.runTime ? 'countedAndConfirm' : 'counted', { when })
}

export function Reading({ failed, onRetry }: { readonly failed: boolean; readonly onRetry: () => void }) {
  const t = useBuyingWords()
  if (!failed)
    return (
      <div className="fw-bn-pad fw-bn-stack" aria-busy>
        <Skeleton height={32} />
        <Skeleton height={44} />
        <Skeleton height={44} />
      </div>
    )
  return <EmptyState title={t('readFailed')} action={<Button onClick={onRetry}>{t('again')}</Button>} />
}

function Nothing({ model, onAction }: { readonly model: ToBuyModel; readonly onAction: (action: ToBuyAction) => void }) {
  const t = useBuyingWords()
  const first = model.rights.manage ? (
    <Button variant="primary" onClick={() => onAction({ type: 'new' })}>
      <Plus size={14} aria-hidden /> {t('new')}
    </Button>
  ) : model.rights.ask ? (
    <Button variant="primary" onClick={() => onAction({ type: 'ask' })}>
      <Hand size={14} aria-hidden /> {t('ask')}
    </Button>
  ) : null
  if (model.runTime === null && model.rights.count) {
    return (
      <EmptyState
        icon={<ShoppingCart size={24} aria-hidden />}
        title={t('nothing')}
        description={t('nothingAlone')}
        action={
          <Button variant="primary" onClick={() => onAction({ type: 'count' })} heldReason={model.busy ? t('window.busy') : null}>
            {t('countNow')}
          </Button>
        }
      />
    )
  }
  return <EmptyState icon={<ShoppingCart size={24} aria-hidden />} title={t('nothing')} description={model.runTime ? t('nothingLooks', { time: model.runTime }) : undefined} action={first ?? undefined} />
}

// ---- the list ----
function List({ model, rows, words, onAction }: { readonly model: ToBuyModel; readonly rows: readonly BuyRequest[]; readonly words: readonly AskedRequest[]; readonly onAction: (action: ToBuyAction) => void }) {
  const t = useBuyingWords()
  const groups = groupsOf(rows, model.today)
  const sites = new Set(rows.map((row) => row.siteId)).size
  const main = groups.find((group) => group.supplier !== null)?.key
  return (
    <div className="fw-bn-list">
      <table className="fw-bn-table fw-bn-rows">
        <thead>
          <tr>
            <th scope="col" className="fw-bn-tick" aria-label={t('col.pick')} />
            <th scope="col">{t('col.what')}</th>
            <th scope="col">
              {t('col.why')} <InfoTip tip={t('whyTip')} />
            </th>
            <th scope="col" className="fw-bn-num">
              {t('col.buy')}
            </th>
            <th scope="col">{t('col.needed')}</th>
            <th scope="col" aria-label={t('col.acts')} />
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key}>
            <GroupRow model={model} group={group} named={sites > 1} main={group.key === main} onAction={onAction} />
            {group.rows.map((row) => (
              <Row key={row.id} model={model} row={row} onAction={onAction} />
            ))}
          </tbody>
        ))}
        {words.length > 0 ? (
          <tbody>
            <tr className="fw-bn-group">
              <td className="fw-bn-tick" />
              <th scope="rowgroup" colSpan={5}>
                {t('words.title')} <span className="fw-bn-hint">{t('words.hint')}</span>
              </th>
            </tr>
            {words.map((row) => (
              <WordsRow key={row.id} model={model} row={row} onAction={onAction} />
            ))}
          </tbody>
        ) : null}
      </table>
    </div>
  )
}

/** Something that is not in the list of materials yet. */
function WordsRow({ model, row, onAction }: { readonly model: ToBuyModel; readonly row: AskedRequest; readonly onAction: (action: ToBuyAction) => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  return (
    <tr>
      <td className="fw-bn-tick" />
      <td>
        <b>{row.description}</b>
        <span className="fw-bn-hint">{t('words.not')}</span>
      </td>
      <td data-label={t('col.why')}>
        <span>{t('asked', { name: row.requestedBy.name })}</span>
        <span className="fw-bn-hint">{`${t('quoted', { words: row.reason })}, ${formatDateTime(row.requestedAt, { locale })}`}</span>
      </td>
      <td className="fw-bn-num" data-label={t('col.buy')}>
        <b>{quantity(row.quantity, locale)}</b> {wordFor(quantity(row.quantity, locale), t(`uom.${row.uom}`))}
      </td>
      <td data-label={t('col.needed')}>{formatDate(dayAt(row.needDate), { locale })}</td>
      <td className="fw-bn-end">
        {model.rights.manage ? (
          <>
            <Button size="sm" onClick={() => onAction({ type: 'name', row })}>
              {t('words.which')}
            </Button>
            <Button size="sm" onClick={() => onAction({ type: 'noWords', row })}>
              {t('no')}
            </Button>
          </>
        ) : null}
      </td>
    </tr>
  )
}

function GroupRow({ model, group, named, main, onAction }: { readonly model: ToBuyModel; readonly group: BuyGroup; readonly named: boolean; readonly main: boolean; readonly onAction: (action: ToBuyAction) => void }) {
  const t = useBuyingWords()
  const bare = group.supplier === null
  const able = group.rows.filter(bare ? canPick : canOrder)
  const ticked = able.filter((row) => model.ticked.includes(row.id))
  const words = [t('things', { count: group.rows.length }), group.days !== null && !bare ? t('usually', { count: group.days }) : null, named ? group.siteName : null].filter(Boolean).join(' · ')
  return (
    <tr className="fw-bn-group">
      <td className="fw-bn-tick">{able.length > 0 && model.rights.manage ? <Checkbox aria-label={bare ? t('pickAllBare') : t('pickAll', { supplier: group.supplier!.name })} checked={ticked.length === able.length} onChange={() => onAction({ type: 'tick', ids: able.map((row) => row.id), on: ticked.length !== able.length })} /> : null}</td>
      <th scope="rowgroup" colSpan={4}>
        {bare ? (
          t('noSupplier')
        ) : (
          <Link className="fw-bn-name" href={`${model.prefix}/purchasing/suppliers/${group.supplier!.id}`}>
            {group.supplier!.name}
          </Link>
        )}{' '}
        <span className="fw-bn-hint">{words}</span>
      </th>
      <td className="fw-bn-end">
        {!model.rights.manage ? null : bare ? (
          <Button size="sm" heldReason={ticked.length === 0 ? t('tickOne') : null} onClick={() => onAction({ type: 'supplier', rows: ticked })}>
            {t('pickSupplier')}
          </Button>
        ) : able.length > 0 ? (
          <Button size="sm" variant={main ? 'primary' : undefined} heldReason={ticked.length === 0 ? t('tickOne') : null} onClick={() => onAction({ type: 'order', rows: ticked })}>
            <ShoppingCart size={14} aria-hidden /> {t('order', { count: ticked.length || able.length })}
          </Button>
        ) : null}
      </td>
    </tr>
  )
}

function Row({ model, row, onAction }: { readonly model: ToBuyModel; readonly row: BuyRequest; readonly onAction: (action: ToBuyAction) => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const comma = locale === 'it'
  const key = lineKey({ kind: row.kind, id: row.refId }, row.item.id, row.colour?.id ?? null)
  const left = leftOf(row)
  const always = wantedAlwaysOf(row)
  const unit = t(`uom.${row.baseUom}`)
  const under = [left !== null ? t('left', { quantity: quantity(left, locale), uom: unit }) : null, always ? t('always', { quantity: quantity(always, locale) }) : null].filter(Boolean).join(' · ')
  const hurry = hurryOf(row, model.today)
  const may = model.rights
  const acts: MenuItemDef[] = [
    { id: 'open', label: t('openIt'), href: `${model.prefix}/purchasing/requests?open=${encodeURIComponent(row.id)}` },
    { id: 'thing', label: t('openThing'), href: `${model.prefix}/products/materials/${row.item.id}` },
    ...(may.manage && canOrder(row) ? [{ id: 'one', label: t('orderOne'), onSelect: () => onAction({ type: 'order', rows: [row] }) }] : []),
    ...(may.manage ? [{ id: 'supplier', label: t('otherSupplier'), onSelect: () => onAction({ type: 'supplier', rows: [row] }) }] : []),
    ...(may.plan ? [{ id: 'always', label: t('alwaysAct'), onSelect: () => onAction({ type: 'always', row }) }] : []),
    ...((row.kind === 'PLAN' && may.setAside) || (row.kind === 'ASKED' && may.manage) ? [{ id: 'no', label: t(row.kind === 'PLAN' ? 'notNow' : 'no'), onSelect: () => onAction({ type: 'no', row }) }] : []),
  ]
  return (
    <tr>
      <td className="fw-bn-tick">{(canOrder(row) || canPick(row)) && may.manage ? <Checkbox aria-label={t('pick', { thing: row.item.name })} checked={model.ticked.includes(row.id)} onChange={() => onAction({ type: 'tick', ids: [row.id], on: !model.ticked.includes(row.id) })} /> : null}</td>
      <td>
        <Link className="fw-bn-name" href={`${model.prefix}/purchasing/requests?open=${encodeURIComponent(row.id)}`} scroll={false}>
          {[row.item.name, row.colour?.name].filter(Boolean).join(', ')}
        </Link>
        <span className="fw-bn-hint">{under || row.item.code}</span>
      </td>
      <td data-label={t('col.why')}>
        <Why row={row} also={alsoCounted(row, model.rows ?? [])} prefix={model.prefix} />
      </td>
      <td className="fw-bn-num" data-label={t('col.buy')}>
        <span className="fw-bn-amount">
          {may.manage && canOrder(row) ? <Input size="sm" inputMode="decimal" aria-label={t('window.howManyOf', { thing: row.item.name })} value={model.typed[key] ?? asTyped(row.quantity, comma)} onChange={(event) => onAction({ type: 'typed', key, text: event.target.value })} /> : <b>{quantity(row.quantity, locale)}</b>}
          <span className="fw-bn-hint">{t(`uom.${row.uom}`)}</span>
        </span>
        <Doubt text={model.typed[key] ?? ''} />
      </td>
      <td data-label={t('col.needed')}>
        {hurry === 'none' ? (
          t('noHurry')
        ) : (
          <>
            <span>{formatDate(dayAt(row.needDate), { locale })}</span>
            <span className="fw-bn-hint">{hurry === 'today' ? t('orderToday') : t('orderUntil', { day: formatDate(dayAt(row.orderBy.date), { locale }) })}</span>
          </>
        )}
      </td>
      <td className="fw-bn-end">
        {hurry === 'today' ? <Tag tone="danger">{t('today')}</Tag> : null}
        {row.status === 'WAITING_APPROVAL' ? <Tag tone="info">{t('waitsYes')}</Tag> : null}
        {row.kind === 'ASKED' && may.manage && row.status === 'OPEN' ? (
          <Button size="sm" onClick={() => onAction({ type: 'no', row })}>
            {t('no')}
          </Button>
        ) : null}
        <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('moreOf', { thing: row.item.name }) }} items={acts} />
      </td>
    </tr>
  )
}

/** Why it is on the list, who saw it, and what is done about it already. */
function Why({ row, also, prefix }: { readonly row: BuyRequest; readonly also: BuyRequest | null; readonly prefix: string }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const unit = t(`uom.${row.baseUom}`)
  const since = row.asked?.orderedSince ?? null
  const waits = waitsOf(row)
  let first: ReactNode
  let second: string
  if (row.kind === 'ASKED') {
    first = t('asked', { name: row.asked?.requestedBy.name ?? '' })
    second = [row.asked?.reason ? t('quoted', { words: row.asked.reason }) : null, row.asked ? formatDateTime(row.asked.requestedAt, { locale }) : null].filter(Boolean).join(', ')
  } else if (row.kind === 'REORDER') {
    first = t('underNumber')
    second = t('appSees')
  } else {
    const { named, more } = ordersSaid(row.plan?.orders.map((order) => order.number) ?? [])
    const missing = quantity(row.plan?.toBuy ?? row.plan?.netQuantity ?? row.baseQuantity, locale)
    first =
      named.length === 0 ? (
        t('missing', { quantity: missing, uom: unit })
      ) : (
        <>
          {t('missingFor', { quantity: missing, uom: unit })}{' '}
          {row.plan!.orders.slice(0, named.length).map((order, index) => (
            <span key={order.id}>
              {index > 0 ? ', ' : ''}
              <Link className="fw-bn-link" href={`${prefix}/sales/orders/${order.id}`}>
                {order.number}
              </Link>
            </span>
          ))}
          {more > 0 ? ` ${t('andMore', { count: more })}` : ''}
        </>
      )
    second = row.plan ? t('appSaw', { when: formatDateTime(row.plan.runStartedAt, { locale }) }) : ''
  }
  return (
    <>
      <span>{first}</span>
      <span className="fw-bn-hint">{second}</span>
      {row.kind !== 'REORDER' && row.cover
        ? behindOf(row.cover).filter((entry) => !(waits && entry.say === 'waits')).map((entry) => (
            <span key={entry.say} className="fw-bn-hint">
              {t(`behind.${entry.say}`, { quantity: quantity(entry.quantity, locale), uom: unit, day: entry.day ? formatDate(dayAt(entry.day), { locale }) : '', order: entry.orders })}
            </span>
          ))
        : null}
      {waits ? <span className="fw-bn-hint">{t('behind.waits', { quantity: quantity(waits, locale), uom: unit })}</span> : null}
      {row.replacement ? <span className="fw-bn-warn">{row.replacement.supplier ? t('replacement', { supplier: row.replacement.supplier }) : t('replacementHidden')}</span> : null}
      {since ? <span className="fw-bn-warn">{since.orders.length > 0 ? t('orderedSince', { orders: since.orders.map((order) => order.number).join(', ') }) : t('orderedSinceHidden')}</span> : null}
      {also ? <span className="fw-bn-warn">{t('alsoCounted', { quantity: quantity(also.quantity, locale), uom: wordFor(quantity(also.quantity, locale), t(`uom.${also.uom}`)) })}</span> : null}
      {row.hold && row.hold.code !== 'NO_SUPPLIER' ? <span className="fw-bn-warn">{t(`hold.${row.hold.code}`)}</span> : null}
    </>
  )
}

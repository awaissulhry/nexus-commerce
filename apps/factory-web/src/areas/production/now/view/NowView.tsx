'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, Hand, Package, RotateCcw, Search, TriangleAlert } from 'lucide-react'
import { Banner, Card, EmptyState } from '@nexus/ui/components'
import { Button, FilterChip, Input, Select } from '@nexus/ui/primitives'
import type { MoveReason, RouteReason } from '@nexus/factory-domain/production/baskets/moves'
import { NOW_FILTERS, type NowFilter } from '@nexus/factory-domain/production/now/rows'
import { departmentIconOf } from '../../../../lib/department/icons'
import { departmentToneClass } from '../../../../lib/department/model'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { EmptyStart } from '../../../../lib/empty/EmptyStart'
import { StoreThumbnail } from '../../../../lib/store-address/StoreThumbnail'
import { ProductionTabs } from '../../_shared/view/ProductionTabs'
import { PageBand } from '../../baskets/parts/PageBand'
import type { Now, NowBasket, NowCall, NowFirst, NowLate, NowRow, NowTeam } from '../api'
import type { FirstAnswer } from '@nexus/factory-domain/production/one-first/rules'
import { actFor, countOf, cutOf, groupsOf, NOW_NS, SHOW_ALL, type Departments, type Group, type NowRights, type Pane, type PlaceChoice, type RouteDraft, type Show } from '../model'
import { NowPanel } from './NowPanel'
import { dayOf, titleOf, underTitle, whyOf, type Say } from './words'
import '../../../../lib/department/department.css'
import '../../../../lib/dept-solid/dept-solid.css'
import '../../baskets/baskets.css'
import '../now.css'

/**
 * Production › Now: the departments on top (how much work waits there; red: some of it nobody has), the list of the orders with why each waits
 * and its one button, and the panel of the open order beside it. In a narrow room the list stands alone and a press opens the panel as a page.
 */

export interface HoldDraft {
  /** The whole order; else the ticked baskets alone. */
  readonly whole: boolean
  readonly reason: string | null
  readonly note: string
}

export interface NowModel {
  readonly prefix: string
  /** The orders, for who may read them: a page without work leads there. */
  readonly ordersHref?: string | null
  readonly now: Now | null
  readonly departments: Departments
  /** The words key of a failed read. */
  readonly problem: string | null
  readonly show: Show
  /** The rows the chips and the search keep. */
  readonly rows: readonly NowRow[]
  readonly row: NowRow | null
  /** A narrow room: the panel stands in the place of the list. */
  readonly side: boolean
  readonly ticks: readonly string[]
  readonly pane: Pane | null
  readonly route: RouteDraft
  readonly hold: HoldDraft
  readonly askText: string
  readonly busy: boolean
  /** The words of a refused act. */
  readonly said: string | null
  /** Why "Make the rest" stopped, one sentence each. */
  readonly restStops: readonly string[]
  readonly rights: NowRights
  readonly siteId: string | null
  readonly canBuy: boolean
  readonly canChat: boolean
  /** When the page was read: "since" counts to it. */
  readonly read: Date
}

export interface NowActions {
  readonly onRetry: () => void
  readonly onShow: (show: Show) => void
  readonly onOpen: (key: string) => void
  /** The row's one button: opens the row at its act. */
  readonly onAct: (row: NowRow) => void
  readonly onBack: () => void
  readonly onTicks: (ticks: readonly string[]) => void
  readonly onPane: (pane: Pane | null, words?: string) => void
  readonly onGive: (person: { readonly workerId: string; readonly name: string }) => void
  readonly onGiveTeam: (team: NowTeam) => void
  readonly onTeams: () => void
  readonly onMove: (place: PlaceChoice, reason: MoveReason | null) => void
  readonly onRoute: (draft: RouteDraft) => void
  readonly onSaveRoute: (reason: RouteReason) => void
  readonly onNormalRoute: () => void
  readonly onHold: (draft: HoldDraft) => void
  readonly onPutOnHold: () => void
  readonly onLetGo: () => void
  readonly onAnswer: (call: NowCall, how: 'on-the-way' | 'solve') => void
  readonly onDateHolds: (late: NowLate) => void
  readonly onPromise: (late: NowLate | null) => void
  readonly onStart: () => void
  /** "Make one first…" of an order that is not started. */
  readonly onOneFirst: () => void
  /** Another first piece in place of the one that is there. */
  readonly onAnotherFirst: (piece: NowFirst) => void
  /** What the customer says to the first piece; MAKING: the answer is taken back, or it is asked again. */
  /** `changed`: with a yes, this piece was changed to the version the order takes now (asked when the two are different). */
  readonly onFirstAnswer: (piece: NowFirst, answer: FirstAnswer, note: string | null, changed?: boolean) => void
  /** `withoutYes`: also what still waits for the customer's yes. */
  readonly onMakeRest: (withoutYes: boolean) => void
  readonly onChat: () => void
  readonly onAskText: (text: string) => void
  readonly onAskSales: () => void
  readonly onBuy: () => void
  readonly onFirst: (basket: NowBasket) => void
}

export function NowView({ model, actions, print = null }: { readonly model: NowModel; readonly actions: NowActions; /** The open "Print again…" (its own reads: ../parts/PrintPart). */ readonly print?: ReactNode }) {
  const t = useT(NOW_NS)
  const board = useT('production-baskets')
  const locale = useLocale()
  const { now } = model
  const say: Say = { t, board, locale, now: model.read, today: now?.today ?? '', departments: model.departments }
  const todo = now?.rows.filter((row) => row.group === 'DO').length ?? null
  return (
    <div className="fw-pn" data-side={model.side && model.row ? 'open' : undefined}>
      <PageBand
        title={t('head.title')}
        line={t('head.line')}
        info={
          <Input
            size="sm"
            type="search"
            leadingIcon={<Search size={13} aria-hidden />}
            aria-label={t('head.find')}
            placeholder={t('head.find')}
            value={model.show.find}
            onChange={(event) => actions.onShow({ ...model.show, find: event.target.value })}
          />
        }
      />
      <ProductionTabs active="now" count={todo} />
      {model.problem ? (
        <Banner
          tone="danger"
          title={t(model.problem)}
          action={
            <Button size="sm" onClick={actions.onRetry}>
              <RotateCcw size={14} aria-hidden /> {t('read.again')}
            </Button>
          }
        />
      ) : null}
      {now === null ? (
        model.problem ? null : (
          <p className="fw-bb-muted" role="status">
            {t('read.reading')}
          </p>
        )
      ) : (
        <>
          <Departments model={model} now={now} actions={actions} />
          <div className="fw-pn-split">
            <List model={model} now={now} say={say} actions={actions} />
            <NowPanel model={model} now={now} say={say} actions={actions} print={print} />
          </div>
        </>
      )}
    </div>
  )
}

/** The departments in use, in the factory's order, then the ready ones: a press keeps the orders with a basket there. */
function Departments({ model, now, actions }: { readonly model: NowModel; readonly now: Now; readonly actions: NowActions }) {
  const t = useT(NOW_NS)
  const { show } = model
  const press = (departmentId: string) => actions.onShow({ ...show, filter: null, departmentId: show.departmentId === departmentId ? null : departmentId })
  const ready = show.filter === 'READY'
  return (
    <div className="fw-pn-depts" role="group" aria-label={t('departments.label')}>
      {now.departments.map((entry) => {
        const department = model.departments.get(entry.department.id)
        if (!department) return null
        const Icon = departmentIconOf(department.icon)
        const work = entry.work ? t(`work.${entry.work.unit}`, { count: entry.work.days }) : null
        return (
          <button key={entry.department.id} type="button" className={`fw-pn-dept ${departmentToneClass(department.tone)}`} aria-pressed={show.departmentId === entry.department.id} data-nobody={entry.nobody > 0 || undefined} title={department.name} onClick={() => press(entry.department.id)}>
            <span className="fw-pn-dept-name">
              {Icon ? <Icon size={15} aria-hidden /> : null}
              <bdi>{department.shortName}</bdi>
            </span>
            <span className="fw-pn-dept-count">
              <b>{entry.baskets}</b> {t('departments.baskets', { count: entry.baskets })}
            </span>
            <span className="fw-pn-dept-work">{[work, entry.nobody > 0 ? t('departments.nobody', { count: entry.nobody }) : null].filter(Boolean).join(' · ') || ' '}</span>
          </button>
        )
      })}
      <button type="button" className={`fw-pn-dept ${departmentToneClass('emerald')}`} aria-pressed={ready} onClick={() => actions.onShow({ ...show, departmentId: null, filter: ready ? null : 'READY' })}>
        <span className="fw-pn-dept-name">
          <Package size={15} aria-hidden />
          {t('place.ready')}
        </span>
        <span className="fw-pn-dept-count">
          <b>{now.ready.baskets}</b> {t('departments.baskets', { count: now.ready.baskets })}
        </span>
        <span className="fw-pn-dept-work">{now.ready.orders > 0 ? t('departments.canGo', { count: now.ready.orders }) : ' '}</span>
      </button>
    </div>
  )
}

function List({ model, now, say, actions }: { readonly model: NowModel; readonly now: Now; readonly say: Say; readonly actions: NowActions }) {
  const { t } = say
  const { show } = model
  const [all, setAll] = useState(false)
  const filtered = show.filter !== null || show.departmentId !== null || show.find.trim() !== ''
  const groups = groupsOf(model.rows, show.by)
  const chip = (filter: NowFilter | null) => (
    <FilterChip key={filter ?? 'ALL'} pressed={filter === null ? show.filter === null && show.departmentId === null : show.filter === filter} count={filter === null ? now.rows.length : countOf(now.rows, filter)} onClick={() => actions.onShow({ ...show, filter: show.filter === filter ? null : filter, departmentId: null })}>
      {t(`filter.${filter ?? 'ALL'}`)}
    </FilterChip>
  )
  return (
    <Card className="fw-pn-list">
      <div className="fw-pn-chips">
        {[null, ...NOW_FILTERS].map(chip)}
        <Select size="sm" className="fw-pn-by" aria-label={t('by.label')} value={show.by} onChange={(event) => actions.onShow({ ...show, by: event.target.value === 'CUSTOMER' ? 'CUSTOMER' : 'ORDER' })}>
          <option value="ORDER">{t('by.ORDER')}</option>
          <option value="CUSTOMER">{t('by.CUSTOMER')}</option>
        </Select>
      </div>
      {now.more ? <Banner tone="warning" title={t('read.more')} /> : null}
      {now.rows.length === 0 ? <EmptyStart title={t('empty.title')} line={t('empty.body')} press={model.ordersHref ? { words: t('empty.orders'), href: model.ordersHref } : null} /> : null}
      {now.rows.length > 0 && model.rows.length === 0 ? (
        <EmptyState
          title={t('empty.filtered')}
          action={
            <Button size="sm" onClick={() => actions.onShow({ ...SHOW_ALL, by: show.by })}>
              {t('empty.showAll')}
            </Button>
          }
        />
      ) : null}
      {groups.map((group) => {
        const rows = cutOf(group, all, filtered)
        return (
          <section key={group.key} aria-label={groupName(group, t)}>
            <header className="fw-pn-group" data-kind={group.kind}>
              {group.kind === 'DO' ? <Hand size={14} aria-hidden /> : group.kind === 'WELL' ? <Check size={14} aria-hidden /> : null}
              <h2>{groupName(group, t)}</h2>
              <b>{group.rows.length}</b>
              {group.kind === 'CUSTOMER' ? null : <span className="fw-pn-muted">{t(`group.${group.kind}.line`)}</span>}
              {group.kind === 'WELL' && !filtered && (all || rows.length < group.rows.length) ? (
                <Button variant="link" size="sm" className="fw-pn-end" onClick={() => setAll(!all)}>
                  {t(all ? 'group.less' : 'group.all')}
                </Button>
              ) : null}
            </header>
            <ul className="fw-pn-rows">
              {rows.map((row) => (
                <Row key={row.key} row={row} open={row.key === model.row?.key} rights={model.rights} say={say} actions={actions} prefix={model.prefix} />
              ))}
            </ul>
          </section>
        )
      })}
    </Card>
  )
}

const groupName = (group: Group, t: Say['t']): string => (group.kind === 'CUSTOMER' ? (group.name ?? t('group.noCustomer')) : t(`group.${group.kind}.title`))

function Row({ row, open, rights, say, actions, prefix }: { readonly row: NowRow; readonly open: boolean; readonly rights: NowRights; readonly say: Say; readonly actions: NowActions; readonly prefix: string }) {
  const { t } = say
  const day = dayOf(row, say)
  const why = whyOf(row, say)
  const title = titleOf(row, say)
  const act = actFor(row, rights)
  const ship = row.act === 'SHIP' && !row.repair
  return (
    <li className="fw-pn-row" data-on={open || undefined} data-late={row.late?.why === 'DAY_OVER' || undefined}>
      {row.kind === 'CALL' ? (
        <span className="fw-pn-alarm" aria-hidden>
          <TriangleAlert size={18} />
        </span>
      ) : (
        <StoreThumbnail src={row.picture?.src ?? null} alt="" size="lg" />
      )}
      <span className="fw-pn-what">
        {/* The whole row opens it; the title is the button the keyboard and a screen reader press. */}
        <button type="button" className="fw-pn-name" aria-current={open || undefined} onClick={() => actions.onOpen(row.key)}>
          <bdi>{title}</bdi>
        </button>
        <span className="fw-pn-muted">{underTitle(row, say)}</span>
      </span>
      <span className="fw-pn-day" data-tone={day.tone}>
        <b>{day.day}</b>
        <span>{day.words}</span>
      </span>
      <span className="fw-pn-places">
        {row.places.length === 0 && row.reason === 'TO_START' ? <span className="fw-pn-muted">{t('place.notStarted')}</span> : null}
        {row.places.map((place) => {
          const department = place.departmentId ? say.departments.get(place.departmentId) : null
          const Icon = place.departmentId ? departmentIconOf(department?.icon) : Package
          return (
            <span key={place.departmentId ?? 'READY'} className={`fw-pn-place ${departmentToneClass(place.departmentId ? (department?.tone ?? 'slate') : 'emerald')}`} title={place.departmentId ? department?.shortName : t('place.ready')}>
              {Icon ? <Icon size={12} aria-hidden /> : null}
              <b>{place.baskets}</b>
              <span className="nds-vh">{place.departmentId ? (department?.shortName ?? t('place.unknown')) : t('place.ready')}</span>
            </span>
          )
        })}
      </span>
      <span className="fw-pn-why">
        <b>{why.title}</b>
        {why.line ? <span className="fw-pn-muted">{why.line}</span> : null}
        {row.leftOut > 0 ? <span className="fw-pn-left">{t('why.leftOut', { count: row.leftOut })}</span> : null}
      </span>
      {ship && !rights.ship ? (
        <span className="fw-pn-act fw-pn-muted">{t('act.warehouse')}</span>
      ) : row.repair && row.reason === 'READY' && row.workOrders[0] ? (
        <Button asChild className="fw-pn-act">
          <Link href={`${prefix}/production/work-orders/${encodeURIComponent(row.workOrders[0].id)}`} aria-label={t('act.of', { act: t('panel.openWork'), name: title })}>
            {t('panel.openWork')}
          </Link>
        </Button>
      ) : ship && row.orderId ? (
        <Button asChild className="fw-pn-act">
          <Link href={`${prefix}/sales/orders/${encodeURIComponent(row.orderId)}?tab=shipments`} aria-label={t('act.of', { act: t('act.SHIP'), name: title })}>
            {t('act.SHIP')}
          </Link>
        </Button>
      ) : (
        <Button className="fw-pn-act" variant={act === 'LOOK' ? 'secondary' : 'primary'} aria-label={t('act.of', { act: t(`act.${act}`), name: title })} onClick={() => actions.onAct(row)}>
          {t(`act.${act}`)}
        </Button>
      )}
    </li>
  )
}

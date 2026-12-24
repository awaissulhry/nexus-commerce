'use client'

import { Fragment } from 'react'
import Link from 'next/link'
import { Check, CheckCheck, ChevronRight, CircleAlert, CircleDashed, Clock, Flag, Power } from 'lucide-react'
import { ProgressBar } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { Section } from '../../../../lib/record-sections/Kit'
import type { EmergencySite } from '../../shared/emergency/emergency'
import { partsOf, type FillPlan } from '../fill'
import { doneCount, type PackagesOf, type Point, type PointState, type ReadyLists } from '../model'

/**
 * "Get the factory ready" (Admin › All settings): the progress, "Fill in the usual things" while something can be made, and two short
 * lists of points; what nobody of the office can do stands apart, uncounted ("Done at going live"). A point's state is a real check, said by its icon and in words for a reader of the page; its name opens the page
 * where it lives. Draws its model; fetches nothing.
 */

const ICON: Readonly<Record<PointState, typeof Check>> = { done: Check, open: ChevronRight, waiting: Clock, blocked: CircleAlert, unknown: CircleDashed, failed: CircleAlert, checking: CircleDashed, off: Power }

/** What a press on a point does here, on this page. */
interface PointActions {
  onRetry?: (point: Point) => void
  onNumberRight?: (site: EmergencySite) => void
  onNumberChange?: (site: EmergencySite) => void
  onPackages?: (company: PackagesOf, on: boolean) => void
  /** The button of a point was pressed: its page opens. */
  onGo?: (point: Point) => void
}

export function ReadyCard({ lists, plan, orderHref = null, onFill, ...actions }: { lists: ReadyLists; plan: FillPlan | null; /** A new order, for who may write one: offered when all is ready for it. */ orderHref?: string | null; onFill?: () => void } & PointActions) {
  const t = useT('factory-setup')
  const { done, total } = doneCount(lists)
  const canOrder = orderHref !== null && lists.order.every((point) => point.state === 'done' || point.state === 'off')
  return (
    <Section id="ready" title={t('title')} icon={<Flag size={16} aria-hidden />} tone="blue" more={<span className="fw-setup-count">{t('count', { done, total })}</span>}>
      <ProgressBar ariaLabel={t('progress')} value={(done / total) * 100} />
      {plan && partsOf(plan).length > 0 && (
        <div className="fw-setup-band">
          <div className="fw-setup-band-text">
            <strong>{t('fill.title')}</strong>
            <span>
              <PlanWords plan={plan} /> {t('fill.listFirst')}
            </span>
          </div>
          <Button variant="primary" onClick={onFill}>
            <CheckCheck size={15} aria-hidden /> {t('fill.go')}
          </Button>
        </div>
      )}
      {canOrder && (
        <div className="fw-setup-band">
          <div className="fw-setup-band-text">
            <strong>{t('orderNow.title')}</strong>
            <span>{t('orderNow.line')}</span>
          </div>
          <Button variant="primary" asChild>
            <Link href={orderHref}>{t('orderNow.press')}</Link>
          </Button>
        </div>
      )}
      <div className="fw-setup-lists">
        <PointList id="order" title={t('lists.order')} points={lists.order} {...actions} />
        <PointList id="floor" title={t('lists.floor')} points={lists.floor} {...actions} />
        {lists.later.length > 0 && <PointList id="later" title={t('lists.later')} points={lists.later} {...actions} />}
      </div>
    </Section>
  )
}

/** "Numbers for 18 papers · sizes 44 to 60 and S to XXL · 6 departments · …": what a press makes now. */
function PlanWords({ plan }: { plan: FillPlan }) {
  const t = useT('factory-setup')
  const locale = useLocale()
  const papers = new Set(plan.numbers.flatMap((company) => company.missing.map((row) => row.kind))).size
  const words = partsOf(plan).map((part) => {
    switch (part) {
      case 'numbers':
        return t('fill.short.numbers', { count: papers })
      case 'sizes':
        return t('fill.short.sizes', { names: new Intl.ListFormat(locale, { type: 'conjunction' }).format(plan.sizes.map((scale) => t(`size.${scale.code}`))) })
      case 'departments':
        return t('fill.short.departments', { count: plan.departments.length })
      default:
        return t(`fill.short.${part}`)
    }
  })
  return <>{words.join(' · ')}.</>
}

function PointList({ id, title, points, ...actions }: { id: string; title: string; points: readonly Point[] } & PointActions) {
  return (
    <div className="fw-setup-list">
      <h3 id={`fw-setup-${id}`} className="fw-setup-h3">
        {title}
      </h3>
      <ul aria-labelledby={`fw-setup-${id}`}>
        {points.map((point) => (
          <PointRow key={point.id} point={point} {...actions} />
        ))}
      </ul>
    </div>
  )
}

/** "Italian, English and Urdu", in the page's language. */
function languageNames(codes: readonly string[], locale: string): string {
  const names = new Intl.DisplayNames([locale], { type: 'language' })
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(codes.map((code) => names.of(code) ?? code))
}

function PointRow({ point, onRetry, onNumberRight, onNumberChange, onPackages, onGo }: { point: Point } & PointActions) {
  const t = useT('factory-setup')
  const ta = useT('admin')
  const Icon = ICON[point.state]
  const name = t(`point.${point.id}`)
  const locale = useLocale()
  const { key, params, problem, languages, fields } = point.detail
  const words = { ...params, ...(problem ? { problem: ta(problem) } : {}), ...(languages ? { languages: languageNames(languages, locale) } : {}) }
  return (
    <li className={`fw-setup-point is-${point.state}`}>
      <Icon size={18} aria-hidden className="fw-setup-point-icon" />
      <span className="fw-setup-point-body">
        <span className="fw-setup-point-name">
          {point.href ? <Link href={point.href}>{name}</Link> : name}
          <span className="nds-vh"> {t(`state.${point.state}`)}</span>
        </span>
        <span className="fw-setup-point-detail">
          {t(key, words)}
          {fields?.map(({ key: field, href }, index) => (
            <Fragment key={field}>
              {index === 0 ? ' ' : ', '}
              {href ? <Link href={href}>{t(`field.${field}`)}</Link> : t(`field.${field}`)}
            </Fragment>
          ))}
        </span>
      </span>
      {point.state === 'failed' ? (
        <Button size="sm" onClick={() => onRetry?.(point)}>
          {ta('common.retry')}
        </Button>
      ) : point.emergency ? (
        <EmergencyAnswer site={point.emergency} onRight={onNumberRight} onChange={onNumberChange} />
      ) : point.switchOn ? (
        <Button size="sm" onClick={() => onPackages?.(point.switchOn!, true)}>
          {t('act.switchOn')}
          <span className="nds-vh"> {name}</span>
        </Button>
      ) : point.action ? (
        <Button size="sm" asChild>
          <Link href={point.action.href} onClick={() => onGo?.(point)}>
            {t(`act.${point.action.label}`)}
            <span className="nds-vh"> {name}</span>
          </Link>
        </Button>
      ) : null}
    </li>
  )
}

/** "Is this number right?": yes, in one press, or another number. A number somebody said yes to keeps only "Change". */
function EmergencyAnswer({ site, onRight, onChange }: { site: EmergencySite; onRight?: (site: EmergencySite) => void; onChange?: (site: EmergencySite) => void }) {
  const t = useT('factory-setup')
  return (
    <span className="fw-setup-answer">
      {!site.confirmed && (
        <Button size="sm" variant="primary" onClick={() => onRight?.(site)}>
          {t('emergency.right')}
        </Button>
      )}
      <Button size="sm" onClick={() => onChange?.(site)}>
        {t('emergency.change')}
        <span className="nds-vh"> {t('point.emergency')}</span>
      </Button>
    </span>
  )
}

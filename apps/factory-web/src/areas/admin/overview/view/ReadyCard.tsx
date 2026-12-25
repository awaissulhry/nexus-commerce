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
import { doneCount, roadOpen, type PackagesOf, type Point, type PointState, type ReadyLists } from '../model'

/**
 * "Get the factory ready" (Admin › All settings): the progress, "Fill in the usual things" while something can be made, and two short
 * lists of points; what nobody of the office can do stands apart, uncounted ("Done at going live"). A point's state is a real check, said by its icon and in words for a reader of the page; its name opens the page
 * where it lives. Draws its model; fetches nothing.
 */

const ICON: Readonly<Record<PointState, typeof Check>> = { done: Check, open: ChevronRight, waiting: Clock, blocked: CircleAlert, unknown: CircleDashed, failed: CircleAlert, checking: CircleDashed, off: Power }

/** What may be put on Later: what is still to do. */
const CAN_WAIT: readonly PointState[] = ['open', 'waiting', 'blocked']

/** What a press on a point does here, on this page. */
interface PointActions {
  onRetry?: (point: Point) => void
  onNumberRight?: (site: EmergencySite) => void
  onNumberChange?: (site: EmergencySite) => void
  onPackages?: (company: PackagesOf, on: boolean) => void
  /** The button of a point was pressed: its page opens. */
  onGo?: (point: Point) => void
  /** Puts a point on Later, or back; absent: the person keeps no such choice. */
  onLater?: ((point: Point, on: boolean) => void) | undefined
}

export function ReadyCard({ lists, plan, onFill, ...actions }: { lists: ReadyLists; plan: FillPlan | null; onFill?: () => void } & PointActions) {
  const t = useT('factory-setup')
  const { done, total } = doneCount(lists)
  const road = roadOpen(lists)
  return (
    <Section id="ready" title={t(road ? 'then' : 'title')} icon={<Flag size={16} aria-hidden />} tone="blue" more={<span className="fw-setup-count">{t('count', { done, total })}</span>}>
      <ProgressBar ariaLabel={t('progress')} value={(done / total) * 100} />
      {plan && !road && partsOf(plan).length > 0 && (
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
      <div className="fw-setup-lists">
        <PointList id="order" title={t('lists.order')} points={lists.order} {...actions} />
        <PointList id="floor" title={t('lists.floor')} points={lists.floor} {...actions} />
        {lists.aside.length > 0 && <PointList id="aside" title={t('lists.aside')} points={lists.aside} {...actions} back />}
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

function PointList({ id, title, points, ...actions }: { id: string; title: string; points: readonly Point[]; /** What was put on Later: its one press brings it back. */ back?: boolean } & PointActions) {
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

function PointRow({ point, back = false, onRetry, onNumberRight, onNumberChange, onPackages, onGo, onLater }: { point: Point; back?: boolean } & PointActions) {
  const t = useT('factory-setup')
  const ta = useT('admin')
  const Icon = ICON[point.state]
  const name = t(`point.${point.id}`)
  const locale = useLocale()
  const { key, params, problem, languages, fields } = point.detail
  const words = { ...params, ...(problem ? { problem: ta(problem) } : {}), ...(languages ? { languages: languageNames(languages, locale) } : {}) }
  if (back)
    return (
      <li className="fw-setup-point is-aside">
        <Clock size={18} aria-hidden className="fw-setup-point-icon" />
        <span className="fw-setup-point-body">
          <span className="fw-setup-point-name">{point.href ? <Link href={point.href}>{name}</Link> : name}</span>
        </span>
        <Button size="sm" variant="quiet" onClick={() => onLater?.(point, false)}>
          {t('act.back')}
          <span className="nds-vh"> {name}</span>
        </Button>
      </li>
    )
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
      <span className="fw-setup-acts">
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
        {onLater && CAN_WAIT.includes(point.state) && point.later !== true && (
          <Button size="sm" variant="quiet" onClick={() => onLater(point, true)}>
            {t('act.later')}
            <span className="nds-vh"> {name}</span>
          </Button>
        )}
      </span>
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

'use client'

import { Fragment } from 'react'
import Link from 'next/link'
import { Check, CheckCheck, ChevronRight, CircleAlert, CircleDashed, Clock, Flag, PartyPopper, Power } from 'lucide-react'
import { Banner, ProgressBar } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { Section } from '../../../../lib/record-sections/Kit'
import { partsOf, type FillPlan } from '../fill'
import { doneCount, type PackagesOf, type Point, type PointState, type ReadyLists } from '../model'

/**
 * "Get the factory ready" (Admin › All settings): the progress, "Fill in the usual things" while something can be made, and two short
 * lists of points. A point's state is a real check, said by its icon and in words for a reader of the page; its name opens the page
 * where it lives. When every point is done the two lists fold to one line. Draws its model; fetches nothing.
 */

const ICON: Readonly<Record<PointState, typeof Check>> = { done: Check, open: ChevronRight, waiting: Clock, blocked: CircleAlert, unknown: CircleDashed, failed: CircleAlert, checking: CircleDashed, off: Power }

/** What a press on a point does here, on this page. */
interface PressProps {
  onRetry?: (point: Point) => void
  onPackages?: (company: PackagesOf, on: boolean) => void
}

export function ReadyCard({ lists, plan, open, onShow, onFill, ...press }: { lists: ReadyLists; plan: FillPlan | null; open: boolean; onShow: (open: boolean) => void; onFill?: () => void } & PressProps) {
  const t = useT('factory-setup')
  const { done, total } = doneCount(lists)
  const allDone = done === total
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
      {allDone && (
        <Banner
          tone="success"
          icon={<PartyPopper size={16} aria-hidden />}
          title={t('ready')}
          action={
            <Button size="sm" variant="quiet" aria-expanded={open} onClick={() => onShow(!open)}>
              {t(open ? 'hide' : 'show')}
            </Button>
          }
        />
      )}
      {(open || !allDone) && (
        <div className="fw-setup-lists">
          <PointList id="order" title={t('lists.order')} points={lists.order} {...press} />
          <PointList id="floor" title={t('lists.floor')} points={lists.floor} {...press} />
        </div>
      )}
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

function PointList({ id, title, points, ...press }: { id: string; title: string; points: readonly Point[] } & PressProps) {
  return (
    <div className="fw-setup-list">
      <h3 id={`fw-setup-${id}`} className="fw-setup-h3">
        {title}
      </h3>
      <ul aria-labelledby={`fw-setup-${id}`}>
        {points.map((point) => (
          <PointRow key={point.id} point={point} {...press} />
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

function PointRow({ point, onRetry, onPackages }: { point: Point } & PressProps) {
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
      ) : point.switchOn ? (
        <Button size="sm" onClick={() => onPackages?.(point.switchOn!, true)}>
          {t('act.switchOn')}
          <span className="nds-vh"> {name}</span>
        </Button>
      ) : point.action ? (
        <Button size="sm" asChild>
          <Link href={point.action.href}>
            {t(`act.${point.action.label}`)}
            <span className="nds-vh"> {name}</span>
          </Link>
        </Button>
      ) : null}
    </li>
  )
}

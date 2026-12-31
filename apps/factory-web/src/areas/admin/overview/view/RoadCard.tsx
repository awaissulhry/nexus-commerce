import { Fragment } from 'react'
import Link from 'next/link'
import { Check, Printer, Users } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { Section } from '../../../../lib/record-sections/Kit'
import { roadStep, type Point, type ReadyLists } from '../model'
import './road.css'

/**
 * "Your first basket": the six steps from an empty factory to a printed basket, in one line, and the ONE press of the step that is next. The same
 * card on Today and on "Get the factory ready", until the basket is printed. Draws; fetches nothing.
 */
export function RoadCard({ road, needsTwo, onFill, onGo }: { readonly road: readonly Point[]; readonly needsTwo?: ReadyLists['needsTwo']; /** "Fill in" opens on this page; absent: its link does. */ onFill?: () => void; onGo?: (point: Point) => void }) {
  const t = useT('factory-setup')
  const done = road.filter((point) => point.state === 'done').length
  return (
    <Section id="first-basket" title={t('road.title')} icon={<Printer size={16} aria-hidden />} tone="blue" more={<span className="fw-setup-count">{t('road.count', { done, total: road.length })}</span>}>
      <Road road={road} needsTwo={needsTwo} {...(onFill ? { onFill } : {})} {...(onGo ? { onGo } : {})} />
    </Section>
  )
}

/** The steps and the press, without the card around them (a row of Today has its own). */
export function Road({ road, needsTwo, onFill, onGo }: Parameters<typeof RoadCard>[0]) {
  const t = useT('factory-setup')
  const next = roadStep({ road })
  return (
    <div className="fw-road">
      <ol className="fw-road-steps">
        {road.map((point, index) => (
          <li key={point.id} className={`fw-road-step${point.state === 'done' ? ' is-done' : point === next ? ' is-next' : ''}`} aria-current={point === next ? 'step' : undefined}>
            <span className="fw-road-mark" aria-hidden>
              {point.state === 'done' ? <Check size={13} /> : index + 1}
            </span>
            {t(`road.step.${point.id}`)}
            {point.state === 'done' && <span className="nds-vh"> {t('state.done')}</span>}
          </li>
        ))}
      </ol>
      {needsTwo && (
        <p className="fw-road-two">
          <Users size={14} aria-hidden />
          <span>
            {t(needsTwo.alone ? 'road.twoAlone' : 'road.two')} {needsTwo.href && <Link href={needsTwo.href}>{t('road.twoAdd')}</Link>}
          </span>
        </p>
      )}
      {next && (
        <div className="fw-road-next">
          <p className="fw-road-words">
            {t(next.detail.key, next.detail.params)}
            {next.detail.fields?.map(({ key, href }, index) => (
              <Fragment key={key}>
                {index === 0 ? ' ' : ', '}
                {href ? <Link href={href}>{t(`field.${key}`)}</Link> : t(`field.${key}`)}
              </Fragment>
            ))}
          </p>
          {next.instead && (
            <Button asChild>
              <Link href={next.instead.href} onClick={() => onGo?.({ ...road.find((point) => point.id === next.instead!.id)! })}>
                {t(next.instead.id === 'print' ? 'road.press.printFirst' : 'road.press.orderFirst')}
              </Link>
            </Button>
          )}
          {next.action?.label === 'fill' && onFill ? (
            <Button variant="primary" onClick={onFill}>
              {t('road.press.fill')}
            </Button>
          ) : next.action ? (
            <Button variant="primary" asChild>
              <Link href={next.action.href} onClick={() => onGo?.(next)}>
                {t(next.action.label === 'add' ? `road.press.${next.id}` : `road.press.${next.action.label}`)}
              </Link>
            </Button>
          ) : null}
        </div>
      )}
    </div>
  )
}

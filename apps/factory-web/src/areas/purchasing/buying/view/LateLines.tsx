'use client'

import { CalendarClock, Clock3, Send } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { dayAt } from '../../../_shared/buying/model'
import { useBuyingWords } from '../words'

/** A thing on order that comes after the day our orders need it. */
export interface LateLine {
  readonly id: string
  readonly thing: string
  readonly order: { readonly id: string; readonly number: string }
  readonly supplier: string
  readonly companyId: string
  readonly siteId: string
  /** The supplier's day; null: it is past its day and has no new one. */
  readonly comes: string | null
  readonly needed: string | null
  /** Our orders that wait for it. */
  readonly waits: readonly { readonly id: string; readonly number: string; readonly orderLineId: string }[]
}
export interface LateModel {
  readonly lines: readonly LateLine[]
  readonly all: boolean
  /** Asks the supplier itself, or asks a buyer to. */
  readonly maySend: boolean
  /** Gives our customer another day, or asks Sales to. */
  readonly mayPromise: boolean
  readonly mayAsk: boolean
  readonly onAskThem: (line: LateLine) => void
  readonly onAskBuyer: (line: LateLine) => void
  readonly onOurDay: (line: LateLine) => void
  readonly onAskSales: (line: LateLine) => void
  readonly onAll: () => void
}

/**
 * "Comes too late": one yellow line for a thing that arrives after our orders need it, with the two ways out: ask the supplier again, or
 * give our customer another day. Who may not do one of them asks the person who may. The worst stands first; more of them on a press.
 */
export function LateLines({ model }: { readonly model: LateModel }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const shown = model.all ? model.lines : model.lines.slice(0, 1)
  if (shown.length === 0) return null
  const day = (value: string) => formatDate(dayAt(value), { locale })
  return (
    <>
      {shown.map((line) => (
        <Banner
          key={line.id}
          tone="warning"
          icon={<Clock3 size={16} aria-hidden />}
          title={t('late.title', { thing: line.thing })}
          action={
            <span className="fw-bn-acts">
              {model.maySend ? (
                <Button size="sm" onClick={() => model.onAskThem(line)}>
                  <Send size={14} aria-hidden /> {t('late.askThem')}
                </Button>
              ) : model.mayAsk ? (
                <Button size="sm" onClick={() => model.onAskBuyer(line)}>
                  {t('tellBuyer')}
                </Button>
              ) : null}
              {line.waits.length === 0 ? null : model.mayPromise ? (
                <Button size="sm" onClick={() => model.onOurDay(line)}>
                  <CalendarClock size={14} aria-hidden /> {t('late.ourDay')}
                </Button>
              ) : model.mayAsk ? (
                <Button size="sm" onClick={() => model.onAskSales(line)}>
                  {t('askSales')}
                </Button>
              ) : null}
            </span>
          }
        >
          {line.comes ? t('late.comes', { supplier: line.supplier, day: day(line.comes) }) : t('late.noDay', { supplier: line.supplier })}{' '}
          {line.needed && line.waits.length > 0 ? t('late.needed', { count: line.waits.length, orders: line.waits.map((order) => order.number).join(', '), day: day(line.needed) }) : null}
        </Banner>
      ))}
      {model.lines.length > 1 && !model.all ? (
        <Button size="sm" variant="link" onClick={model.onAll}>
          {t('late.more', { count: model.lines.length - 1 })}
        </Button>
      ) : null}
    </>
  )
}

'use client'

import { Check, Eye, FilePlus2 } from 'lucide-react'
import { Banner, Menu } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { NO_REPORT_REASONS, type NoReportReason } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import type { Translate } from '../../../../lib/i18n/messages'
import { useWhen, useWords } from '../view/parts'
import type { HurtCall } from './api'
import './hurt-calls.css'

export interface HurtCallsModel {
  readonly calls: readonly HurtCall[]
  readonly more: boolean
  /** The call one of its buttons works on; the others wait. */
  readonly busy: string | null
  readonly problem: string | null
  readonly now: string
}
export interface HurtCallsActions {
  readonly onOpen: (call: HurtCall) => void
  readonly onReport: (call: HurtCall) => void
  readonly onClose: (call: HurtCall) => void
  readonly onNoReport: (call: HurtCall, reason: NoReportReason) => void
  readonly onIsReport: (call: HurtCall, report: HurtCall['reports'][number]) => void
}

/** "Sara 09:45 (there 09:47), somebody 09:46": who came, for the row and for the draft of the report. */
export function cameWords(came: HurtCall['came'], t: Translate, time: (iso: string) => string): string {
  return came
    .filter((one) => !one.withdrew)
    .map((one) => {
      const name = one.name ?? t(one.office ? 'hurtCall.officePerson' : 'hurtCall.floorPerson')
      return one.here ? t('hurtCall.cameThere', { name, at: time(one.at), there: time(one.here) }) : t('hurtCall.cameAt', { name, at: time(one.at) })
    })
    .join(', ')
}

/** A call said to be a mistake while somebody stood there: they know what happened, so they are asked first. Only who has a name here (the site may keep none). */
export const whoToAsk = (call: Pick<HurtCall, 'mistake' | 'came'>): string[] => (call.mistake ? [...new Set(call.came.flatMap((one) => (!one.withdrew && one.here !== null && one.name !== null ? [one.name] : [])))] : [])

const placeWords = (call: HurtCall): string | null => call.station?.name ?? call.place

/**
 * Above the list: somebody called for a person who was hurt, the call is over, and there is no report of it. One that nobody closed in a whole shift
 * stands here too: one press closes it, then it asks as the others. Three ways on: make it (the
 * time and the place are filled in), say which report it is already, or say why there is none. Nobody's name stands here:
 * who called and what was said opens in its own window, for who may read it.
 */
export function HurtCallsView({ model, actions }: { model: HurtCallsModel; actions?: HurtCallsActions | undefined }) {
  const t = useWords()
  const when = useWhen()
  if (model.calls.length === 0) return null
  return (
    <Banner tone="danger" title={t('hurtCall.title', { count: model.calls.length })}>
      {model.problem && <p role="alert">{t(model.problem)}</p>}
      <ul className="fw-hurtcalls">
        {model.calls.map((call) => {
          const late = call.dueAt <= model.now
          const place = placeWords(call)
          const waits = model.busy !== null ? t('held.saving') : null
          const asks = whoToAsk(call)
          return (
            <li key={call.id}>
              <span className="fw-hurtcalls-what">
                <b>{t(place ? 'hurtCall.calledAt' : 'hurtCall.called', { at: when.at(call.calledAt), place: place ?? '' })}</b>
                <span>{call.site.name}</span>
                {call.stillOpen ? <Tag tone="danger">{t('hurtCall.stillOpen')}</Tag> : null}
                {call.calledTwice ? <Tag tone="warning">{t('hurtCall.calledTwice')}</Tag> : null}
                {call.calledOff ? <Tag tone="warning">{t(call.mistake ? 'hurtCall.calledOffHere' : 'hurtCall.calledOff')}</Tag> : null}
                {call.takenBack ? <Tag tone="warning">{t('hurtCall.takenBack')}</Tag> : null}
                {asks.length > 0 ? <b>{t('hurtCall.ask', { count: asks.length, people: asks.join(', ') })}</b> : null}
                {call.came.length > 0 ? <span>{t('hurtCall.came', { people: cameWords(call.came, t, when.time) })}</span> : null}
                <span>
                  {late ? <Tag tone="danger">{t('hurtCall.late')}</Tag> : null} {t(call.law ? 'hurtCall.dueLaw' : 'hurtCall.dueOwn', { at: when.at(call.dueAt), law: call.law ?? '' })}
                </span>
              </span>
              <span className="fw-hurtcalls-acts">
                {call.canOpen ? (
                  <Button size="sm" variant="quiet" onClick={() => actions?.onOpen(call)}>
                    <Eye size={14} aria-hidden /> {t('hurtCall.open')}
                  </Button>
                ) : null}
                {call.stillOpen && call.canAnswer ? (
                  <Button size="sm" variant="primary" heldReason={waits} onClick={() => actions?.onClose(call)}>
                    <Check size={14} aria-hidden /> {t('hurtCall.closeIt')}
                  </Button>
                ) : null}
                {call.mistake && call.canAnswer ? (
                  <Button size="sm" variant="primary" heldReason={waits} onClick={() => actions?.onNoReport(call, 'BY_MISTAKE')}>
                    <Check size={14} aria-hidden /> {t('hurtCall.mistake')}
                  </Button>
                ) : null}
                {call.canReport && !call.stillOpen ? (
                  <Button size="sm" variant={call.mistake ? 'secondary' : 'primary'} heldReason={waits} onClick={() => actions?.onReport(call)}>
                    <FilePlus2 size={14} aria-hidden /> {t('hurtCall.make')}
                  </Button>
                ) : null}
                {call.canAnswer && !call.stillOpen
                  ? call.reports.map((report) => (
                      <Button key={report.id} size="sm" heldReason={waits} onClick={() => actions?.onIsReport(call, report)}>
                        {t('hurtCall.is', { number: report.number })}
                      </Button>
                    ))
                  : null}
                {call.canAnswer && !call.stillOpen ? (
                  <Menu
                    label={t('hurtCall.none')}
                    align="right"
                    triggerProps={{ 'aria-label': t('hurtCall.noneOf', { at: when.at(call.calledAt) }) }}
                    items={NO_REPORT_REASONS.map((reason) => ({ id: reason, label: t(`hurtCall.reason.${reason}`), disabled: model.busy !== null, onSelect: () => actions?.onNoReport(call, reason) }))}
                  />
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>
      {model.more ? <p>{t('hurtCall.more')}</p> : null}
    </Banner>
  )
}

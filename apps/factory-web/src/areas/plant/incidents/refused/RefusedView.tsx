'use client'

import { Eye, FilePlus2 } from 'lucide-react'
import { Banner, KeyValue, Menu } from '@nexus/ui/components'
import { Button, Spinner, Tag } from '@nexus/ui/primitives'
import { REFUSED_AWAY_REASONS, type RefusedAwayReason } from '@nexus/factory-domain/safety/incidents/refused-reports'
import '../hurt-calls/hurt-calls.css'
import { PeopleLaw, useWhen, useWords } from '../view/parts'
import type { OpenedRefused, RefusedReport } from './api'

export interface RefusedModel {
  readonly reports: readonly RefusedReport[]
  readonly more: boolean
  /** The one whose button works; the others wait. */
  readonly busy: string | null
  readonly problem: string | null
}
export interface RefusedActions {
  readonly onOpen: (report: RefusedReport) => void
  readonly onReport: (report: RefusedReport) => void
  readonly onAway: (report: RefusedReport, reason: RefusedAwayReason) => void
}

/** The two ways on, in the list and in the window: make the report, or say why there is none. */
export function RefusedActs({ report, busy, actions }: { report: RefusedReport; busy: boolean; actions?: RefusedActions | undefined }) {
  const t = useWords()
  const when = useWhen()
  return (
    <>
      {report.canReport ? (
        <Button size="sm" variant="primary" heldReason={busy ? t('held.saving') : null} onClick={() => actions?.onReport(report)}>
          <FilePlus2 size={14} aria-hidden /> {t('refused.make')}
        </Button>
      ) : null}
      <Menu
        label={t('hurtCall.none')}
        align="right"
        triggerProps={{ 'aria-label': t('refused.noneOf', { at: when.at(report.sentAt) }) }}
        items={REFUSED_AWAY_REASONS.map((reason) => ({ id: reason, label: t(`refused.reason.${reason}`), disabled: busy, onSelect: () => actions?.onAway(report, reason) }))}
      />
    </>
  )
}

/**
 * Above the list: somebody reported an accident on a tablet or a phone and the server did not take it. On the floor nobody can repair that; here
 * one press makes the report of it. Nobody's name stands here: who was hurt opens in its own window, and each opening is recorded.
 */
export function RefusedView({ model, actions }: { model: RefusedModel; actions?: RefusedActions | undefined }) {
  const t = useWords()
  const when = useWhen()
  if (model.reports.length === 0) return null
  return (
    <Banner tone="danger" title={t('refused.title', { count: model.reports.length })}>
      {model.problem ? <p role="alert">{t(model.problem)}</p> : null}
      <ul className="fw-hurtcalls">
        {model.reports.map((report) => (
          <li key={report.id}>
            <span className="fw-hurtcalls-what">
              <b>{t('refused.sentAt', { at: when.at(report.sentAt) })}</b>
              <span>{report.site.name}</span>
              <span>{t(`kind.${report.kind}`)}</span>
              {report.hurt ? <Tag tone="danger">{t('refused.hurt')}</Tag> : null}
              {report.thrownAway ? <Tag tone="warning">{t('refused.thrownAway')}</Tag> : null}
              <span>{t(report.fromOwnPhone ? 'what.ownPhone' : 'refused.fromTablet')}</span>
            </span>
            <span className="fw-hurtcalls-acts">
              <Button size="sm" variant="quiet" onClick={() => actions?.onOpen(report)}>
                <Eye size={14} aria-hidden /> {t('refused.open')}
              </Button>
              <RefusedActs report={report} busy={model.busy !== null} actions={actions} />
            </span>
          </li>
        ))}
      </ul>
      {model.more ? <p>{t('hurtCall.more')}</p> : null}
    </Banner>
  )
}

export type RefusedOpened = { readonly state: 'reading' } | { readonly state: 'error'; readonly problem: string } | { readonly state: 'open'; readonly value: OpenedRefused }

/** What the device sent: when, who, where, the words, the people, and why the server did not take it. */
export function RefusedOpenedView({ opened }: { opened: RefusedOpened }) {
  const t = useWords()
  const when = useWhen()
  if (opened.state === 'reading') {
    return (
      <p role="status">
        <Spinner /> {t('hurtCall.reading')}
      </p>
    )
  }
  if (opened.state === 'error') return <Banner tone="danger" title={t(opened.problem)} />
  const { value } = opened
  return (
    <div className="fw-hurtcalls-open">
      <KeyValue
        columns={1}
        labelCase="sentence"
        items={[
          { label: t('what.kind'), value: t(`kind.${value.kind}`) },
          { label: t('what.when'), value: when.at(value.sentAt) },
          { label: t('refused.sender'), value: value.sender ?? '—' },
          { label: t('what.where'), value: value.where || '—' },
          { label: t('what.what'), value: value.what ?? '—' },
          {
            label: t('people.title'),
            value:
              value.people.length === 0 ? (
                '—'
              ) : (
                <ul className="fw-inc-list fw-inc-protected">
                  {value.people.map((person, index) => (
                    <li key={index}>
                      <b>{person.unnamed ? t('person.unnamed') : person.name}</b> · {t(`involvement.${person.involvement}`)}
                      {person.fromOutside ? ` · ${t('person.outside')}` : ''}
                    </li>
                  ))}
                </ul>
              ),
          },
          { label: t('refused.why'), value: value.why },
        ]}
      />
      <p>
        {t('hurtCall.recorded')} <PeopleLaw />
      </p>
    </div>
  )
}

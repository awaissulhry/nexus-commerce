'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { Check, CheckCheck, Eye, Footprints, MapPinCheck, Undo2, Wrench, X } from 'lucide-react'
import { isPerPersonCode } from '@nexus/factory-domain/production/calls/place'
import { HURT_RESOLUTIONS } from '@nexus/factory-domain/production/calls/rules'
import { Banner, KeyValue, type TimelineStep } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { DetailModal, Timeline } from '../../../../lib/i18n/ds-parts'
import { formatDateTime, formatTime } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { recordAddress } from '../../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import type { CallRecord } from '../api'
import { callAskWords } from '../../../../lib/line-board/model'
import { ackHeld, callTitleParts, closeHeld, comeHeld, isMoved, jobHeld, offersJob, personPhrase, RESOLUTIONS, type StepState } from '../model'
import type { CallsActions, CallsModel } from './CallsView'
import { Duration, say, StatusPill, TypeCell, useCallsT, WaitingTag } from './parts'
import { Kbd } from '../../../../lib/keys/keys'

const STEP_TONE = { SENT: 'neutral', SEEN: 'info', ON_THE_WAY: 'info', SOLVED: 'success', CANCELLED: 'neutral' } as const

/**
 * The call's detail (design production.calls/pop:cl-item "Machine call · Line 2 · Station 4", a centred DetailModal opened
 * by a row or `?open=<call>`): the timeline of the call (sent, seen, on the way, solved or cancelled — when, and who where
 * the API names them), where it came from, the team called and who is coming, the station's words, the times (response,
 * on the way, resolve: the call's), how it was solved, what it led to (a maintenance job, an NCR, a task: its link), and
 * the waiting booked to off-standard time (MES-148). Keys: A acknowledge, D done (solved, with a resolution code; neither for a person hurt),
 * J / K the previous and next call of the list. A machine call opens a maintenance job (plant.jobs) linked as its outcome. Each
 * step held with its reason. The caller is named only here, and only where the site's floor records name workers.
 */
export function CallDetail({ model, actions, ids }: { model: CallsModel; actions?: CallsActions; ids: readonly string[] }) {
  const t = useCallsT()
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  const detail = model.detail!
  const loaded = detail.loaded
  const record = loaded.status === 'ready' ? loaded.value : null
  const call = record?.call ?? null
  const state: StepState = { canAnswer: model.can.answer && (record?.canAnswer ?? true), busy: model.busy }
  const ack = call ? ackHeld(call, state) : 'held.loading'
  const come = call ? comeHeld(call, state) : 'held.loading'
  const close = call ? closeHeld(call, state) : 'held.loading'
  /** The letters A and D: never for a person hurt. */
  const letters = call !== null && !isPerPersonCode(call.type.code)
  /** A person hurt: the reader said that they come. */
  const mine = call?.open ? call.comers?.find((comer) => comer.me) : undefined
  const job = record && call ? jobHeld(call, record.canNameOutcome, model.can, model.busy) : 'held.loading'
  const navIds = ids.includes(detail.id) ? ids : [detail.id]

  const latest = useRef({ actions, ack, close, call })
  latest.current = { actions, ack, close, call }
  const quiet = model.dialog !== null
  useEffect(() => {
    if (quiet) return
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="menu"]') || target.isContentEditable)) return
      const now = latest.current
      // A person hurt is answered with a button only: a letter typed for something else would silence every phone, or end the call.
      if (now.call && isPerPersonCode(now.call.type.code)) return
      const key = event.key.toLowerCase()
      if (key === 'a' && !now.ack && now.call) {
        event.preventDefault()
        now.actions?.onAcknowledge?.([now.call.id])
      } else if (key === 'd' && !now.close && now.call) {
        event.preventDefault()
        now.actions?.onSolveOpen?.([now.call.id])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [quiet])

  const parts = call ? callTitleParts(call, locale) : null
  const title = parts ? (parts.line ? t('detail.title', parts as { type: string; line: string; station: string }) : t('detail.titleNoLine', { type: parts.type, station: parts.station })) : t('detail.titleLoading')

  return (
    <DetailModal
      open
      onClose={() => actions?.onAddress?.({ open: null })}
      title={title}
      subtitle={call ? `${call.station.name}${call.line ? ` · ${call.line.name}` : ''}` : undefined}
      meta={
        call ? (
          <>
            <StatusPill status={call.status} lapsed={call.lapsed} moved={isMoved(call)} />
            {call.waitingBooked && <WaitingTag />}
          </>
        ) : undefined
      }
      nav={{ ids: navIds, current: detail.id, onGo: (id) => actions?.onAddress?.({ open: id }), noun: t('detail.noun') }}
      loading={loaded.status === 'loading'}
      error={loaded.status === 'error' ? t(loaded.problem) : loaded.status === 'notFound' ? t('detail.notFound') : undefined}
      onRetry={() => actions?.onRetryDetail?.()}
      actions={
        call ? (
          <>
            {offersJob(call) && (
              <Button size="sm" heldReason={job ? t(job) : null} onClick={() => actions?.onJobOpen?.(call.id)}>
                <Wrench size={14} aria-hidden /> {t('detail.job')}
              </Button>
            )}
            <Button size="sm" variant="danger-outline" heldReason={close ? t(close) : null} onClick={() => actions?.onDialog?.({ kind: 'cancel', id: call.id, reason: '', problem: null })}>
              <X size={14} aria-hidden /> {t('detail.cancel')}
            </Button>
            {mine ? (
              <>
                {mine.here ? null : (
                  <Button size="sm" heldReason={come ? t(come) : null} onClick={() => actions?.onDialog?.({ kind: 'here', id: call.id })}>
                    <MapPinCheck size={14} aria-hidden /> {t('detail.here')}
                  </Button>
                )}
                <Button size="sm" heldReason={come ? t(come) : null} onClick={() => actions?.onCannotCome?.(call.id)}>
                  <Undo2 size={14} aria-hidden /> {t('detail.cannotCome')}
                </Button>
              </>
            ) : (
              <Button size="sm" heldReason={come ? t(come) : null} onClick={() => actions?.onComing?.(call.id)}>
                <Footprints size={14} aria-hidden /> {t('detail.coming')}
              </Button>
            )}
            <Button size="sm" heldReason={ack ? t(ack) : null} onClick={() => actions?.onAcknowledge?.([call.id])} aria-keyshortcuts={letters ? 'a' : undefined}>
              <Check size={14} aria-hidden /> {t('detail.ack')} {letters ? <Kbd>A</Kbd> : null}
            </Button>
            <Button size="sm" variant="primary" heldReason={close ? t(close) : null} onClick={() => actions?.onSolveOpen?.([call.id])} aria-keyshortcuts={letters ? 'd' : undefined}>
              <CheckCheck size={14} aria-hidden /> {t('detail.done')} {letters ? <Kbd>D</Kbd> : null}
            </Button>
          </>
        ) : undefined
      }
    >
      {record && call && <CallDetailBody model={model} actions={actions} call={call} place={place} />}
    </DetailModal>
  )
}

export function CallDetailBody({ model, actions, call, place }: { model: CallsModel; actions?: CallsActions | undefined; call: CallRecord; place: { locale: ReturnType<typeof useLocale>; timeZone: string } }) {
  const t = useCallsT()
  const who = (person: CallRecord['caller']) => say(t, personPhrase(person, true))
  const steps: TimelineStep[] = call.timeline.map((entry, index) => ({
    key: `${entry.step}:${index}`,
    label: t(`step.${entry.step}`),
    tone: STEP_TONE[entry.step],
    at: entry.at,
    detail:
      entry.step === 'SENT'
        ? call.caller
          ? call.saidPlace
            ? t('step.sentByPlace', { who: who(call.caller), place: call.station.code })
            : t('step.sentBy', { who: who(call.caller), station: call.station.code })
          : call.saidPlace
            ? t('step.sentPlace', { place: call.station.code })
            : t('step.sentFrom', { station: call.station.code })
        : entry.by
          ? who(entry.by)
          : undefined,
  }))
  if (call.open) {
    const done = new Set(call.timeline.map((entry) => entry.step))
    if (!done.has('SEEN')) steps.push({ key: 'SEEN:next', label: t('step.SEEN'), tone: 'neutral', at: null })
    if (!done.has('ON_THE_WAY')) steps.push({ key: 'ON_THE_WAY:next', label: t('step.ON_THE_WAY'), tone: 'neutral', at: null })
    steps.push({ key: 'SOLVED:next', label: t('step.SOLVED'), tone: 'neutral', at: null })
  }
  const asks = callAskWords(call, place.locale)
  const resolution = call.resolutionCode ? (([...RESOLUTIONS, ...HURT_RESOLUTIONS] as readonly string[]).includes(call.resolutionCode) ? t(`resolution.${call.resolutionCode}`) : call.resolutionCode) : null
  const outcomeHref = call.outcome ? `${model.prefix}${recordAddress({ type: call.outcome.recordType, id: call.outcome.recordId }, OFFICE_PAGES)}` : null

  return (
    <div className="fw-prodcall-detail">
      {call.waitingBooked && (
        <Banner tone="info" title={t('waiting.tag')}>
          {call.waiting ? t('waiting.banner', { code: call.waiting.code, status: t(`waiting.status.${call.waiting.status}`) }) : t('waiting.hint')}
        </Banner>
      )}
      <div className="fw-prodcall-detail-grid">
        <section className="fw-prodcall-section" aria-label={t('detail.timeline')}>
          <h3 className="fw-prodcall-h3">{t('detail.timeline')}</h3>
          <Timeline steps={steps} label={t('detail.timeline')} now={model.now} />
        </section>
        <section className="fw-prodcall-section" aria-label={t('detail.facts')}>
          <h3 className="fw-prodcall-h3">{t('detail.facts')}</h3>
          <KeyValue
            columns={2}
            labelCase="sentence"
            items={[
              { label: t('detail.type'), value: <TypeCell type={call.type} /> },
              { label: t('detail.where'), value: call.line ? t('detail.whereValue', { station: call.station.code, line: call.line.code }) : call.station.code, hint: call.station.name },
              {
                label: t('detail.work'),
                value: call.workOrder ? (
                  model.can.workOrders ? (
                    <Link className="fw-prodcall-link" href={`${model.prefix}/production/work-orders/${call.workOrder.id}`}>
                      {call.workOrder.number}
                    </Link>
                  ) : (
                    call.workOrder.number
                  )
                ) : (
                  '—'
                ),
                hint: call.bundle ? t('detail.bundle', { code: call.bundle.code }) : undefined,
              },
              { label: t('detail.team'), value: call.responderTeam ? call.responderTeam.name : t('routing.leaders') },
              // Over: everybody who came, with their times; also who said it and could not.
              ...(!call.open && (call.came ?? []).length > 0
                ? call.came!.map((one) => ({ label: t('detail.came'), value: who(one.by), hint: one.ended === 'WITHDREW' ? t('detail.cameNot', { time: formatTime(one.at, place) }) : one.here ? t('detail.cameThere', { time: formatTime(one.at, place), there: formatTime(one.here, place) }) : t('detail.cameOnly', { time: formatTime(one.at, place) }) }))
                : (call.comers ?? []).length > 0
                ? call.comers!.map((comer) => ({ label: t('detail.comingLabel'), value: who(comer.by), hint: comer.here ? t('detail.thereSince', { time: formatTime(comer.here, place) }) : t('detail.comesSince', { time: formatTime(comer.at, place) }) }))
                : call.coming ? [{ label: t('detail.comingLabel'), value: t(`coming.${call.coming.step}`, { who: who(call.coming.by), team: call.coming.team?.name ?? t('routing.leaders') }) }] : []),
              ...(call.caller ? [{ label: t('detail.caller'), value: who(call.caller), hint: t('detail.callerHint') }] : []),
              { label: t('detail.sent'), value: formatDateTime(call.sentAt, place) },
              { label: t('detail.response'), value: <Duration seconds={call.times.responseSeconds} empty={call.open ? t('list.notYet') : '—'} /> },
              { label: t('detail.onTheWay'), value: <Duration seconds={call.times.onTheWaySeconds} empty={call.open ? t('list.notYet') : '—'} /> },
              { label: t('detail.resolve'), value: <Duration seconds={call.times.resolveSeconds} empty={call.open ? t('list.notYet') : '—'} /> },
              ...(asks ? [{ label: t('detail.asks'), value: asks }] : []),
              ...(call.note ? [{ label: t('detail.note'), value: call.note }] : call.healthHidden
                ? [
                    {
                      label: t('detail.note'),
                      value: call.healthOpens ? (
                        <Button size="sm" onClick={() => actions?.onOpenHealth?.(call.id)}>
                          <Eye size={13} aria-hidden /> {t('detail.openHealth')}
                        </Button>
                      ) : (
                        t('detail.healthHidden')
                      ),
                      hint: call.healthOpens ? t('detail.openHealthHint') : undefined,
                    },
                  ]
                : []),
              ...(resolution || call.resolutionNote ? [{ label: t('detail.resolution'), value: resolution ?? '—', hint: call.resolutionNote ?? undefined }] : []),
              {
                label: t('detail.outcome'),
                value: call.report ? (
                  <Link className="fw-prodcall-link" href={`${model.prefix}/plant/incidents/${encodeURIComponent(call.report.id)}`}>
                    {t('detail.report', { number: call.report.number })}
                  </Link>
                ) : call.outcome && outcomeHref ? (
                  <Link className="fw-prodcall-link" href={outcomeHref}>
                    {t(`outcome.${call.outcome.recordType}`)}
                  </Link>
                ) : (
                  t('detail.noOutcome')
                ),
              },
            ]}
          />
        </section>
      </div>
      <p className="fw-prodcall-hint">{t('detail.legal')}</p>
    </div>
  )
}

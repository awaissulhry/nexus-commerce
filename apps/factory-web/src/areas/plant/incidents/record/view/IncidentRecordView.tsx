'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { Ban, CheckCheck, FileSignature, RotateCcw } from 'lucide-react'
import { Banner, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../../record-panels/i18n'
import { PLANT_WAITING, useWords as usePlantWords } from '../../../_shared/parts'
import { actionsOpen, cancelHeld, closeHeld, filingHeld, filingsWaiting, INCIDENTS_PATH, reopenHeld } from '../../model'
import { RECORD_TABS, type IncidentRecordActions, type IncidentRecordModel } from '../../view-model'
import '../../incidents.css'
import { INCIDENT_NAMESPACES, RECORD_KEYS, SeverityTag, StatusTag, useWhen, useWords } from '../../view/parts'
import { ActionsTab } from './ActionsTab'
import { AuthorityTab } from './AuthorityTab'
import { RecordDialogs } from './RecordDialogs'
import { ReportTab } from './ReportTab'
// ---- owr-b-6c (plan § 3 D12, pattern M): the incident on the shared record frame (the design band in the shell's band row) ----
import { RecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame'
import { FrameDoors, RecordWaiting, waitingOf } from '../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import { rightRef } from '../../../../../lib/i18n/rights'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'

export type { IncidentRecordActions, IncidentRecordModel } from '../../view-model'

/**
 * SCR-210-record — an incident (design plant.incidents "Record: Incident", a record page; tab:record — ⌘-click a number opens
 * it in a new tab): the band (‹ Incidents, "<number> · kind", its status, severity, "seen by safety", the live line; the
 * primary Record INAIL filing, `f`, held with its reason; ⋯ Close incident (held while an action is open or a filing waits),
 * Reopen, Cancel the report, the print) and the tabs Report (what happened, edited by the safety roles with the EditModeBar;
 * the photos; the people involved — protected: the count for everyone, the names and injuries only after the recorded open),
 * Actions (each made into a maintenance job or a measure of the improvement plan in one step) and Authority notice (what the
 * law asks, the deadlines with their countdown, the filings after the recorded open, the INAIL portal). Investigation and
 * lost days stay W3 / Later. One view model, nothing fetched.
 */
export function IncidentRecordView({ model, actions }: { model: IncidentRecordModel; actions?: IncidentRecordActions }) {
  return (
    <WithMessages namespaces={INCIDENT_NAMESPACES}>
      <RecordBody model={model} actions={actions} />
    </WithMessages>
  )
}

function RecordBody({ model, actions }: { model: IncidentRecordModel; actions?: IncidentRecordActions | undefined }) {
  const t = useWords()
  const plant = usePlantWords()
  const when = useWhen()
  // owr-b-6c (pattern M): the shared frame's doors — `?` and the Actions tab's help open the frame's ONE Keyboard window.
  const frameDoors = useRef<RecordFrameState | null>(null)
  const listHref = `${model.prefix}${INCIDENTS_PATH}`
  const value = model.loaded.status === 'ready' ? model.loaded.value : null
  const incident = value?.incident ?? null
  const base = incident ? `${listHref}/${encodeURIComponent(incident.id)}` : listHref
  const tabs: TabItem[] = RECORD_TABS.map((tab) => ({
    id: tab,
    href: tab === 'report' ? base : `${base}?tab=${tab}`,
    label: t(`tab.${tab}`),
    count: incident ? (tab === 'actions' ? actionsOpen(incident) || null : tab === 'authority' ? filingsWaiting(incident) || null : null) : null,
  }))
  const fHeld = incident ? filingHeld(incident) : 'held.reading'

  // f: Record INAIL filing; ?: the keys (the frame's Keyboard window) — never while typing, in a menu or a dialog.
  const latest = useRef({ actions, fHeld, base })
  latest.current = { actions, fHeld, base }
  const quiet = model.dialog !== null || model.edit !== null
  useEffect(() => {
    if (quiet || !incident) return
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]') || target.isContentEditable)) return
      const now = latest.current
      if (event.key === 'f' && !now.fHeld) {
        event.preventDefault()
        now.actions?.onDialog?.({ kind: 'peopleNote', then: 'filings' })
      } else if (event.key === '?') {
        event.preventDefault()
        frameDoors.current?.openKeys?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [quiet, incident])

  // owr-b-6c (plan § 3 D12, pattern M; brief owr-b-6 § 5 row 33): the incident moves onto the shared record frame — its band in the
  // shell's band row (the design band, prototype ui.js:164-168 bandHTML), its tabs and body below. The states before the read draw the
  // same design band with today's state card (no jump once it is read).
  if (!incident || !value) {
    return <RecordWaiting look={PLANT_WAITING} recordType="Incident" back={{ href: listHref, label: t('record.back') }} {...waitingOf(model.loaded)} title={t('record.noun')} forbidden={plant('problem.noPermission', { right: rightRef('safety.incidents.view') })} onRetry={actions?.onRetry} />
  }

  const close = closeHeld(incident)
  const reopen = reopenHeld(incident)
  const cancel = cancelHeld(incident)
  // ONE main: Record INAIL filing (the primary, `f`, held with its reason in its own tooltip). Close incident │ Reopen — the other button
  // of today's band — is the ⋯'s TOP line (held with its reason as its description), then today's lines: Cancel the report, the
  // machine, the machine request, the anonymised list's print (another paper than the shell's Print of the record: it stays). The page's
  // own keys line left: its keys are `band.keys` (the frame's ONE Keyboard line lists them first).
  const more: MenuItemDef[] = [
    incident.status === 'CLOSED'
      ? { id: 'reopen', label: t('record.reopen'), icon: <RotateCcw size={14} aria-hidden />, disabled: reopen !== null, ...(reopen ? { description: t(reopen) } : {}), onSelect: () => actions?.onDialog?.({ kind: 'reopen', busy: false, problem: null }) }
      : { id: 'close', label: t('record.close'), icon: <CheckCheck size={14} aria-hidden />, disabled: close !== null, ...(close ? { description: t(close) } : {}), onSelect: () => actions?.onDialog?.({ kind: 'close', busy: false, problem: null }) },
    { id: 'cancel', label: t('record.cancel'), icon: <Ban size={14} aria-hidden />, disabled: cancel !== null, description: cancel ? t(cancel) : t('record.cancelHint'), onSelect: () => actions?.onDialog?.({ kind: 'cancel', reason: '', busy: false, problem: null }) },
    ...(incident.machine ? [{ id: 'machine', label: t('record.machine', { asset: incident.machine.assetNumber }), href: `${model.prefix}/plant/machines/${encodeURIComponent(incident.machine.id)}`, target: '_blank' as const }] : []),
    ...(incident.maintenanceRequest ? [{ id: 'request', label: t('record.request'), href: `${model.prefix}/plant/requests?open=${encodeURIComponent(incident.maintenanceRequest.id)}` }] : []),
    { id: 'print', label: t('band.print'), description: t('band.printHint'), href: `${listHref}/print`, target: '_blank' as const },
  ]

  return (
    <RecordFrame
      recordType="Incident"
      personId={null}
      thread={null /* an incident has no conversation of its own */}
      threadLabel={t('record.noun')}
      band={{
        back: <Link href={listHref}>{t('record.back')}</Link>,
        // ‹ Incidents · the number · its kind in plain words (was "· kind" in the title and a kind chip) · ONE pill (its status, today a
        // chip, R3) · the flags, each the design's flag in its own tone · Record INAIL filing · ⋯ (the shell's Print INSIDE it, the
        // Keyboard line). No Live line (W12).
        // owr-b-22b (B2/B3): at most 2 STATE flags, only while true: an injury's severity (first aid │ lost days: the problem) and Not seen
        // (an open report that waits on safety). The site, a severity that is no injury (none │ unknown) and "Seen by safety <when>" left
        // the band: the Report tab's facts show them (Where — the site as its hint —, Severity, Seen by safety).
        title: incident.number,
        ref: t(`kind.${incident.kind}`),
        status: <StatusTag status={incident.status} flag />,
        meta:
          injured(incident.severity) || notSeen(incident) ? (
            <>
              {injured(incident.severity) && <SeverityTag severity={incident.severity} flag />}
              {notSeen(incident) && (
                <Tag tone="warning" className={chipClassOf('warning')}>
                  {t('record.notSeen')}
                </Tag>
              )}
            </>
          ) : undefined,
        primary: (
          <Button size="sm" variant="primary" aria-keyshortcuts="f" heldReason={fHeld ? t(fHeld) : null} onClick={() => actions?.onDialog?.({ kind: 'peopleNote', then: 'filings' })}>
            <FileSignature size={14} aria-hidden /> {t('record.filing')}
          </Button>
        ),
        more,
        moreLabel: t('record.more'),
        keys: RECORD_KEYS(t),
        design: true,
      }}
    >
      <FrameDoors into={frameDoors} />
      <div className="fw-pl">
        <Tabs ariaLabel={plant('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />
        {model.notice && (
          <Banner tone={model.notice.tone} title={t(model.notice.key, model.notice.params)} onDismiss={() => actions?.onDismissNotice?.()}>
            {model.notice.refused && model.notice.refused.length > 0 ? (
              <ul className="fw-inc-list">
                {model.notice.refused.map((entry, index) => (
                  <li key={`${index}-${entry.label}`}>{t('notice.refusedRow', { label: entry.label, why: t(entry.key) })}</li>
                ))}
              </ul>
            ) : null}
          </Banner>
        )}
        {incident.status === 'CANCELLED' && incident.cancelled && <Banner tone="info" title={t('record.cancelledAt', { at: when.at(incident.cancelled.at), by: incident.cancelled.by ?? t('record.someone') })}>{incident.cancelled.reason}</Banner>}
        {model.tab === 'report' && <ReportTab model={model} incident={value.incident} actions={actions} />}
        {model.tab === 'actions' && <ActionsTab model={model} incident={value.incident} actions={actions} onHelp={() => frameDoors.current?.openKeys?.()} />}
        {model.tab === 'authority' && <AuthorityTab model={model} incident={value.incident} actions={actions} />}
        {model.dialog && <RecordDialogs model={model} incident={value.incident} actions={actions} />}
      </div>
    </RecordFrame>
  )
}

// owr-b-22b (B2): the incident band's two STATE flags — an injury (first aid │ lost days) and an open report safety has not seen yet.
const injured = (severity: string | null): boolean => severity === 'FIRST_AID' || severity === 'LOST_DAYS' || severity === 'FATAL'
const notSeen = (incident: { readonly seen: unknown; readonly status: string }): boolean => !incident.seen && incident.status === 'OPEN'

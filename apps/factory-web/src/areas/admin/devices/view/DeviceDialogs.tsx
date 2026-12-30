'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Banner, Disclosure, Field, Stepper } from '@nexus/ui/components'
import { phraseMatches } from '@nexus/ui/components'
import { QrCode } from '@nexus/ui/components/QrCode/index'
import { Button, Input, RadioCard, Select, Spinner } from '@nexus/ui/primitives'
import { useStateOf } from '../../../../lib/use-state-of'
import { Countdown, Modal } from '../../../../lib/i18n/ds-parts'
import { useTypedForm } from '../../../../lib/typed-cell/use-typed-form'
import { useT } from '../../../../lib/i18n/provider'
import { DEVICE_KINDS, FLOOR_DEVICE_MODES, PRINTER_KINDS, PRINTER_STATUSES, type Device, type DeviceKind, type FloorDeviceMode, type Printer, type PrinterKind, type PrinterStatus } from '../../shared/api'
import { AT_WAREHOUSE, enrolProblems, nextPrinter, printerDraft, printerProblems, TECHNICAL_FIELDS, showsLine, suggestDeviceName, type EnrolDraft, type EnrolModel, type PersonChoice, type PrinterDialog, type PrinterDraft, type SiteChoice } from '../model'

/**
 * The Devices dialogs (design 02 admin.devices pop-ups): Enrol a device (a stepper: where it will work and what it is for
 * (B-W2b-67: a station's tablet, a line tablet, a line board, a person's phone, each saying what the tablet will show) →
 * scan this on the tablet, with the one-time QR code and a 15-minute countdown, waiting for the tablet live → ready),
 * Printer (add or change one, with its label stock), and Revoke (typed device name; it ends the device's session at once).
 */

const STEPS = ['where', 'scan', 'ready'] as const

export function EnrolWizard({
  prefix,
  model,
  sites,
  busy,
  problem,
  onClose,
  onCreate,
  onRenew,
  people,
  peopleHeld,
  onPeople,
}: {
  /** Where the office's pages stand (`/w/<company>`), for the way out of a warning. */
  prefix?: string
  model: EnrolModel | null | undefined
  sites: readonly SiteChoice[]
  busy: boolean
  problem: string | null
  onClose: () => void
  onCreate?: (draft: EnrolDraft) => Promise<boolean>
  onRenew?: (device: Device) => void
  people?: readonly PersonChoice[] | null
  peopleHeld?: boolean
  /** A personal phone is being set up at this site: its workers are wanted. */
  onPeople?: (siteId: string) => void
}) {
  const t = useT('admin')
  const first = model?.step === 'where' ? (model.siteId ?? sites[0]?.id ?? '') : (sites[0]?.id ?? '')
  const blank = (siteId: string, mode: FloorDeviceMode = 'STATION'): EnrolDraft => ({ siteId, stationId: '', name: '', kind: mode === 'PHONE' ? 'HANDHELD' : 'TABLET', mode, lineId: '', personalWorkerId: '' })
  const [draft, setDraft] = useState<EnrolDraft>(() => blank(first, model?.step === 'where' ? model.mode : undefined))
  const [named, setNamed] = useState(false)
  const [tried, setTried] = useState(false)
  useEffect(() => {
    if (model?.step === 'where') {
      setDraft(blank(model.siteId ?? sites[0]?.id ?? '', model.mode))
      setNamed(false)
      setTried(false)
    }
    // The dialog opens fresh for each enrolment.
  }, [model?.step])
  useEffect(() => {
    if (model?.step === 'where' && draft.mode === 'PHONE' && draft.siteId) onPeople?.(draft.siteId)
    // Asked once per site while the phone is being set up.
  }, [model?.step, draft.mode, draft.siteId])
  if (!model) return null
  const site = sites.find((item) => item.id === draft.siteId)
  const problems = enrolProblems(draft, site?.stationOnly === true)
  const ready = Object.keys(problems).length === 0
  const index = STEPS.indexOf(model.step)
  const submit = () => {
    setTried(true)
    if (ready && !busy) void onCreate?.(draft)
  }
  const deviceName = model.step === 'where' ? '' : model.device.name

  return (
    <Modal
      open
      onClose={onClose}
      title={t('devices.enrol')}
      size="md"
      busy={busy}
      footer={
        model.step === 'where' ? (
          <>
            <Button onClick={onClose}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={submit} heldReason={sites.length === 0 ? t('devices.held.noSite') : tried && !ready ? t('form.fixFirst', { count: Object.keys(problems).length }) : busy ? t('common.saving') : null}>
              {t('devices.enrolCreate')}
            </Button>
          </>
        ) : model.step === 'scan' ? (
          <>
            {(model.expired || model.enrolment === null) && (
              <Button onClick={() => onRenew?.(model.device)} heldReason={busy ? t('common.saving') : null}>
                {t('devices.newCode')}
              </Button>
            )}
            <Button onClick={onClose}>{t('devices.enrolLater')}</Button>
          </>
        ) : (
          <Button variant="primary" onClick={onClose}>
            {t('common.done')}
          </Button>
        )
      }
    >
      <div className="fw-adm-modal-body">
        <Stepper className="fw-adm-enrol-steps" steps={STEPS.map((step) => ({ key: step, label: t(`devices.step.${step}`) }))} current={index} />
        {problem && <Banner tone="danger" title={t(problem)} />}
        {model.step === 'where' && (
          <form
            className="fw-adm-modal-body"
            onSubmit={(event) => {
              event.preventDefault()
              submit()
            }}
          >
            <Field label={t('devices.field.site')} required error={tried && problems.siteId ? t(problems.siteId) : undefined}>
              <Select autoFocus value={draft.siteId} onChange={(event) => setDraft({ ...draft, siteId: event.target.value, stationId: '', lineId: '', personalWorkerId: '' })}>
                {sites.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div role="radiogroup" aria-label={t('devices.field.mode')} className="fw-adm-form">
              {FLOOR_DEVICE_MODES.map((mode) => (
                <RadioCard
                  key={mode}
                  name="device-mode"
                  title={t(`devices.deviceMode.${mode}`)}
                  description={t(`devices.deviceModeShows.${mode}`)}
                  selected={draft.mode === mode}
                  checked={draft.mode === mode}
                  onChange={() => setDraft({ ...draft, mode, stationId: '', lineId: '', personalWorkerId: '', kind: mode === 'PHONE' ? 'HANDHELD' : draft.mode === 'PHONE' ? 'TABLET' : draft.kind, name: named ? draft.name : '' })}
                />
              ))}
            </div>
            {draft.mode === 'STATION' && (
              <Field
                label={t('devices.field.station')}
                required={site?.stationOnly === true}
                error={tried && problems.stationId ? t(problems.stationId) : undefined}
                hint={site?.stationOnly ? `${t('devices.field.stationNeeded')}${site.stations.length === 0 ? ` ${t('devices.noStationsYet')}` : ''}` : t('devices.field.stationHint')}
              >
                <Select
                  value={draft.stationId}
                  onChange={(event) => {
                    const stationId = event.target.value
                    const station = site?.stations.find((item) => item.id === stationId)
                    setDraft({ ...draft, stationId, name: named ? draft.name : suggestDeviceName(t(`devices.kind.${draft.kind}`), station?.name) })
                  }}
                >
                  <option value="">{t(site?.stationOnly ? 'devices.pickStation' : 'devices.noStation')}</option>
                  {(site?.stations ?? []).map((station) => (
                    <option key={station.id} value={station.id}>
                      {station.code} · {station.name}
                    </option>
                  ))}
                  {/* A tablet of the warehouse has none: said once, and nobody asks again. */}
                  <option value={AT_WAREHOUSE}>{t(site?.stationOnly ? 'devices.atWarehouse' : 'devices.atWarehouseAny')}</option>
                </Select>
              </Field>
            )}
            {site?.stationOnly && (draft.mode === 'PHONE' || draft.mode === 'LINE') ? (
              <Banner
                tone="warning"
                title={t(`devices.stationOnly.${draft.mode}`)}
                // Whoever sees this reads the floor's rules, so the way there is theirs.
                action={
                  draft.mode === 'PHONE' && prefix ? (
                    <Button size="sm" asChild>
                      <Link href={`${prefix}/production/settings?site=${encodeURIComponent(site.id)}&card=names`}>{t('devices.stationOnly.names')}</Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : null}
            {showsLine(draft.mode) && (
              <Field label={t('devices.field.line')} required error={tried && problems.lineId ? t(problems.lineId) : undefined} hint={(site?.lines ?? []).length === 0 ? t('devices.noLines') : undefined}>
                <Select
                  value={draft.lineId}
                  onChange={(event) => {
                    const lineId = event.target.value
                    const line = site?.lines.find((item) => item.id === lineId)
                    setDraft({ ...draft, lineId, name: named ? draft.name : suggestDeviceName(t(`devices.deviceMode.${draft.mode}`), line?.name) })
                  }}
                >
                  <option value="">{t('devices.pickLine')}</option>
                  {(site?.lines ?? []).map((line) => (
                    <option key={line.id} value={line.id}>
                      {line.code} · {line.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {draft.mode === 'PHONE' && (
              <Field label={t('devices.field.person')} required error={tried && problems.personalWorkerId ? t(problems.personalWorkerId) : undefined} hint={peopleHeld ? t('devices.peopleHeld') : t('devices.field.personHint')}>
                <Select
                  value={draft.personalWorkerId}
                  onChange={(event) => {
                    const personalWorkerId = event.target.value
                    const person = people?.find((item) => item.id === personalWorkerId)
                    setDraft({ ...draft, personalWorkerId, name: named ? draft.name : suggestDeviceName(t('devices.deviceMode.PHONE'), person?.name) })
                  }}
                >
                  <option value="">{t('devices.pickPerson')}</option>
                  {(people ?? []).map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <div className="fw-adm-form">
              <Field label={t('devices.field.name')} required error={tried && problems.name ? t(problems.name) : undefined}>
                <Input
                  value={draft.name}
                  onChange={(event) => {
                    setNamed(true)
                    setDraft({ ...draft, name: event.target.value })
                  }}
                />
              </Field>
              <Field label={t('devices.field.kind')} error={tried && problems.kind ? t(problems.kind) : undefined}>
                <Select value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as DeviceKind })}>
                  {DEVICE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`devices.kind.${kind}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </form>
        )}
        {model.step === 'scan' && (
          <>
            {model.enrolment === null ? (
              <Banner tone="warning" title={t('devices.codeRepeat')} />
            ) : model.expired ? (
              <Banner tone="warning" title={t('devices.codeExpired')} />
            ) : (
              <>
                <p className="fw-adm-intro">{t('devices.scanBody', { name: deviceName })}</p>
                <QrCode
                  value={model.enrolment.url}
                  code={model.enrolment.url}
                  label={t('devices.qrLabel', { name: deviceName })}
                  size={200}
                  labels={{ copy: t('reveal.copy'), copied: t('reveal.copied'), copyFailed: t('reveal.copyFailed'), loading: t('reveal.drawing'), tooLong: t('reveal.tooLong') }}
                />
                <p className="fw-adm-cell-row">
                  <Countdown to={model.enrolment.expiresAt} label={(left) => t('devices.expiresIn', { left })} doneLabel={t('devices.codeExpired')} />
                </p>
                <p className="fw-adm-loading" role="status">
                  <Spinner size={14} /> {t('devices.waiting')}
                </p>
              </>
            )}
          </>
        )}
        {model.step === 'ready' && (
          <Banner tone="success" title={t('devices.ready', { name: model.device.name })}>
            {model.device.mode === 'PHONE' ? (
              <p className="fw-adm-hint">{t('devices.readyPhone')}</p>
            ) : (
              <ul className="fw-adm-guards">
                <li>{t('devices.readyKiosk')}</li>
                <li>{t('devices.readyCharge')}</li>
                <li>{t(model.device.mode === 'DISPLAY' ? 'devices.readyDisplay' : 'devices.readyWorkers')}</li>
              </ul>
            )}
          </Banner>
        )}
      </div>
    </Modal>
  )
}

export function PrinterModal({
  dialog,
  printers,
  sites,
  busy,
  problem,
  onClose,
  onSave,
}: {
  dialog: PrinterDialog | null | undefined
  printers: readonly Printer[]
  sites: readonly SiteChoice[]
  busy: boolean
  problem: string | null
  onClose: () => void
  onSave?: (draft: PrinterDraft, printer: Printer | null) => Promise<boolean>
}) {
  const t = useT('admin')
  const printer = dialog?.kind === 'edit' ? (printers.find((item) => item.id === dialog.printerId) ?? null) : null
  const site = (dialog?.kind === 'new' ? dialog.siteId : null) ?? sites[0]?.id ?? ''
  const [fresh, setFresh] = useState(site)
  const form = useTypedForm<PrinterDraft>({
    read: printerDraft(printer, fresh),
    of: dialog ? `${dialog.kind}:${printer?.id ?? ''}` : '',
    named: (field, says) => [
      t({ siteId: 'devices.field.site', code: 'org.field.code', name: 'devices.field.name', kind: 'printers.form.prints', relayTarget: 'printers.form.target', dpi: 'printers.form.dpiLabel', labelWidthMm: 'printers.form.width', labelHeightMm: 'printers.form.height', status: 'org.col.status' }[field]),
      says[field],
    ],
    onSave: (now) => onSave?.({ ...now, code: now.code.trim().toUpperCase() }, printer),
  })
  const draft = form.draft ?? printerDraft(printer, fresh)
  const setDraft = form.setDraft
  // What was typed for a new printer; not typed: the app's own code and name stand there.
  const [typed, setTyped] = useState<{ readonly code?: string; readonly name?: string }>({})
  const [tried, setTried] = useState(false)
  useEffect(() => {
    setFresh(site)
    setTyped({})
    setTried(false)
  }, [dialog])
  if (!dialog) return null
  const creating = dialog.kind === 'new'
  const taken = printers.filter((item) => item.siteId === draft.siteId).map((item) => item.code)
  const next = nextPrinter(draft.kind, taken)
  const now: PrinterDraft = creating ? { ...draft, code: typed.code ?? next.code, name: typed.name ?? t(`printers.form.new.${draft.kind}`, { n: next.number }) } : draft
  const problems = printerProblems(now, taken, creating)
  const ready = Object.keys(problems).length === 0
  const shown = (field: string) => (tried && problems[field] ? t(problems[field]!) : undefined)
  const submit = () => {
    setTried(true)
    if (!ready || busy) return
    if (creating) void onSave?.({ ...now, code: now.code.trim().toUpperCase() }, printer)
    else form.save()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={creating ? t('printers.add') : t('printers.editTitle', { code: printer?.code ?? '' })}
      size="md"
      busy={busy}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} heldReason={sites.length === 0 ? t('devices.held.noSite') : tried && !ready ? t('form.fixFirst', { count: Object.keys(problems).length }) : busy ? t('common.saving') : null}>
            {t('printers.save')}
          </Button>
        </>
      }
    >
      <form
        className="fw-adm-modal-body"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault()
            submit()
          }
        }}
      >
        {problem && <Banner tone="danger" title={t(problem)} />}
        <div className="fw-adm-form">
          <Field label={t('devices.field.site')} required error={shown('siteId')}>
            <Select value={now.siteId} disabled={!creating} onChange={(event) => setDraft({ ...draft, siteId: event.target.value })}>
              {sites.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('printers.form.prints')} hint={creating ? undefined : t('printers.form.kindFixed')}>
            <Select value={now.kind} disabled={!creating} onChange={(event) => setDraft({ ...draft, kind: event.target.value as PrinterKind })}>
              {PRINTER_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`printers.kind.${kind}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('org.col.name')} required error={shown('name')}>
            <Input autoFocus value={now.name} onChange={(event) => (creating ? setTyped({ ...typed, name: event.target.value }) : setDraft({ ...draft, name: event.target.value }))} />
          </Field>
          {now.kind === 'LABEL_ZPL' && (
            <>
              <Field label={t('printers.form.width')} hint={t('printers.form.sizeHint')} error={shown('labelWidthMm')}>
                <Input inputMode="numeric" value={now.labelWidthMm} suffix="mm" onChange={(event) => setDraft({ ...draft, labelWidthMm: event.target.value })} />
              </Field>
              <Field label={t('printers.form.height')} error={shown('labelHeightMm')}>
                <Input inputMode="numeric" value={now.labelHeightMm} suffix="mm" onChange={(event) => setDraft({ ...draft, labelHeightMm: event.target.value })} />
              </Field>
            </>
          )}
          {!creating && (
            <Field label={t('org.col.status')} hint={t('printers.form.statusHint')}>
              <Select value={now.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as PrinterStatus })}>
                {PRINTER_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(`printers.status.${status}`)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        {/* It prints nothing while only the practice connection is there: nobody waits at a printer for a label that never comes. */}
        <p className="fw-adm-hint">{t('printers.form.practice')}</p>
        <Disclosure summary={t('printers.form.technician')} {...(tried && TECHNICAL_FIELDS.some((field) => problems[field]) ? { open: true } : {})}>
          <div className="fw-adm-form">
            <Field label={t('org.field.code')} required error={shown('code')} hint={creating ? t('printers.form.codeHint') : undefined}>
              <Input className="fw-adm-code" readOnly={!creating} value={now.code} onChange={(event) => setTyped({ ...typed, code: event.target.value.toUpperCase() })} />
            </Field>
            {now.kind === 'LABEL_ZPL' && (
              <Field label={t('printers.form.dpiLabel')} error={shown('dpi')}>
                <Select value={now.dpi} onChange={(event) => setDraft({ ...draft, dpi: event.target.value })}>
                  {['203', '300', '600'].map((dpi) => (
                    <option key={dpi} value={dpi}>
                      {dpi} dpi
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label={t('printers.form.target')} hint={t('printers.form.targetHint')} error={shown('relayTarget')}>
              <Input value={now.relayTarget} placeholder="192.168.1.50" onChange={(event) => setDraft({ ...draft, relayTarget: event.target.value })} />
            </Field>
          </div>
        </Disclosure>
      </form>
    </Modal>
  )
}

export function RevokeConfirm({ device, busy, problem, onClose, onRevoke }: { device: Device | null; busy: boolean; problem: string | null; onClose: () => void; onRevoke?: (device: Device) => Promise<boolean> }) {
  const t = useT('admin')
  const [typed, setTyped] = useStateOf([device?.id], '')
  if (!device) return null
  const match = phraseMatches(typed, device.name)
  return (
    <Modal
      open
      onClose={onClose}
      title={t('devices.revoke.title', { name: device.name })}
      size="sm"
      busy={busy}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" heldReason={!match ? t('devices.revoke.typeFirst') : busy ? t('common.saving') : null} onClick={() => void onRevoke?.(device)}>
            {t('devices.revoke.go')}
          </Button>
        </>
      }
    >
      <div className="fw-adm-modal-body">
        {problem && <Banner tone="danger" title={t(problem)} />}
        <p className="fw-adm-intro">{t(device.inUse ? 'devices.revoke.bodyInUse' : 'devices.revoke.body')}</p>
        <Field label={t('devices.revoke.type', { name: device.name })} hint={typed === '' ? t('devices.revoke.hint') : match ? t('devices.revoke.matches') : t('devices.revoke.noMatch')}>
          <Input autoFocus value={typed} onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && match && void onRevoke?.(device)} />
        </Field>
      </div>
    </Modal>
  )
}

'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Building2, Factory, Plus, Trash2, Warehouse } from 'lucide-react'
import { Banner, Card, Field, KeyValue, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Input, Pill, Select, Skeleton, Toggle } from '@nexus/ui/primitives'
import { EditModeBar, Modal } from '../../../../lib/i18n/ds-parts'
import { useTypedForm } from '../../../../lib/typed-cell/use-typed-form'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { companyPrefix } from '../../../../lib/session/session'
import { countryName } from '../../../../lib/countries'
import { NumberStepper } from '../../../../lib/number-field/NumberField'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { WORK_CENTRE_KINDS, type Address, type Device, type Printer, type SiteStructure, type WorkCentre, type WorkCentreKind } from '../../shared/api'
import { EmergencyCard } from '../../shared/emergency/view/EmergencyCard'
import { siteCountryDoubt } from '../../companies/model'
import { adminHref, STATUS_TONE } from '../../shared/model'
import { AdminMessages, FrameState, ListKeysHelp, ListState, NoticeBanner, RecordProblem } from '../../shared/view/parts'
// ---- B-TH-269: the site on RecordFrame (the band in the shell's row, the docked thread — notes only —, one notice) ----
import { RecordFrame } from '../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../lib/record-frame/RecordNotices'
import { chipClassOf } from '../../../_shared/record-frame/band-chip' // owr-b-6a: the band's chips in the design's flag look (owr-b-16)
import {
  archiveUses,
  CREW_RANGE,
  floorDraft,
  floorProblems,
  IDLE_RANGE,
  partProblems,
  sameFloor,
  structureRows,
  takenCodes,
  type FloorDraft,
  type PartDraft,
  type SiteDialog,
  type SiteRecordModel,
  type StructureRow,
} from '../model'
import { centreColumns, sitePrinterColumns, structureColumns, tabletColumns } from './columns'
import { SiteAddress, SiteAddressWindow } from './SiteAddress'

export type { SiteRecordModel } from '../model'

export interface SiteRecordActions {
  onDialog?: (dialog: SiteDialog | null) => void
  onShowArchived?: (show: boolean) => void
  /** Each resolves true when done (the dialog then closes). */
  onCreate?: (kind: 'line' | 'station' | 'centre', draft: PartDraft) => Promise<boolean>
  onRename?: (target: 'line' | 'station' | 'centre', id: string, name: string) => Promise<boolean>
  onMove?: (stationId: string, lineId: string | null) => Promise<boolean>
  onArchive?: (target: 'line' | 'station' | 'centre' | 'site', id: string) => Promise<boolean>
  /** The address of the site is written or changed; the window closes when it is. */
  onAddress?: (address: Address) => void
  /** The site stands in this country (its company's): asked where the two differ. */
  onCountry?: (country: string) => Promise<boolean>
  onSaveFloor?: (draft: FloorDraft) => Promise<boolean>
  /** The number to call when someone is badly hurt: what went wrong (a key), or null. */
  onEmergency?: (number: string) => Promise<string | null>
  /** Enter on a tablet's row: open the Device record. */
  onOpen?: (href: string) => void
  onRetry?: () => void
  onDismissNotice?: () => void
}

/**
 * SCR-009 — a Site record (design 02 admin.org "Record: Site"), on RecordFrame (B-TH-269; the rule of picture 38, the tabs of 08-tabs
 * O-ADM-SITE): the band in the shell's band row (‹ its company, "<code> <name>", ONE state pill, its kind; Add station — held with why
 * — and Add line beside it; the Thread button ⌘J, the frame's; ⋯ Archive the site and its Keyboard line), the docked thread beside
 * every tab (notes only: an admin record has no party, W03; Activity's tools in its "⋯", R-ACT) and the tabs 5 → 4: Structure (lines
 * with their stations, stations standing alone), Work centres, Calendars (shift ends and the floor's idle sign-out; the Owner's F1
 * floor setting) and Devices (the site's tablets and printers). Every banner in the ONE notice of the body column. Fetches nothing
 * (SiteRecord.tsx).
 */
// B-TH-269: `thread` the docked thread (the office's OfficeRecordThread, or a design case's).
export function SiteRecordView({ model, actions, thread }: { model: SiteRecordModel; actions?: SiteRecordActions; thread?: ReactNode }) {
  return (
    <AdminMessages>
      <SiteRecord model={model} actions={actions} thread={thread} />
    </AdminMessages>
  )
}

function SiteRecord({ model, actions, thread }: { model: SiteRecordModel; actions?: SiteRecordActions; thread?: ReactNode }) {
  const t = useT('admin')
  const locale = useLocale()
  const href = (path: string) => adminHref(model.prefix, path)
  const structure = model.structure
  const [dialog, setDialog] = useState<SiteDialog | null>(model.dialog ?? null)
  useEffect(() => setDialog(model.dialog ?? null), [model.dialog])
  const open = (next: SiteDialog | null) => {
    setDialog(next)
    actions?.onDialog?.(next)
  }

  const frame = { recordType: 'Site', personId: model.personId ?? null, threadLabel: t('record.dockLabel') }

  // Not found, no right, a failed read, loading: the band and its state inside the frame, no thread yet.
  if (!structure) {
    return (
      // owr-b-6a (D12): the states before the read draw the same design band (no jump once the site is read).
      <RecordFrame {...frame} thread={null} band={{ back: <Link href={href('/companies')}>{t('nav.companies')}</Link>, title: model.problem ? t('nav.companies') : <Skeleton width={260} height={22} />, moreLabel: t('common.more'), design: true }}>
        {model.problem ? (
          <RecordProblem
            problem={model.problem}
            onRetry={actions?.onRetry}
            back={
              <Button size="sm" asChild>
                <Link href={href('/companies')}>{t('record.backTo', { name: t('nav.companies') })}</Link>
              </Button>
            }
          />
        ) : (
          <div className="fw-adm" aria-busy="true">
            <Skeleton height={28} width="60%" />
            <Skeleton height={220} />
          </div>
        )}
      </RecordFrame>
    )
  }

  const { site, company } = structure
  const archived = site.status === 'ARCHIVED'
  const doubt = archived ? null : siteCountryDoubt(site, company.country)
  const manage = model.can.manage && !archived
  const heldManage = !model.can.manage ? t('held.needs', { right: t('right.sites_manage') }) : archived ? t('site.held.archived') : null
  const tabs: TabItem[] = [
    { id: 'structure', label: t('site.tab.structure'), count: structure.stations.filter((station) => station.status === 'ACTIVE').length },
    { id: 'centres', label: t('site.tab.centres'), count: structure.workCentres.filter((centre) => centre.status === 'ACTIVE').length },
    { id: 'calendars', label: t('site.tab.calendars') },
    ...(model.can.viewDevices ? [{ id: 'devices', label: t('site.tab.devices'), count: model.devices.items ? model.devices.items.filter((device) => device.status !== 'REVOKED').length : null }] : []),
  ].map((item) => ({ ...item, href: `${href(`/companies/${company.id}/sites/${site.id}`)}?tab=${item.id}` }))
  const tab = tabs.some((item) => item.id === model.tab) ? model.tab : 'structure'
  // The band's ⋯: Archive the site (with sites.manage, while it is active); the frame adds its Keyboard line.
  // owr-b-6a (plan § 3 D12, R6): Add line was a second button beside the main (Add station): the TOP line of the ⋯, held with the same
  // reason in words.
  const more: MenuItemDef[] = [
    { id: 'line', label: t('site.addLine'), disabled: heldManage !== null, ...(heldManage ? { description: heldManage } : {}), onSelect: () => open({ kind: 'line' }) },
    ...(manage ? [{ id: 'archive', label: t('site.archive.action'), tone: 'danger' as const, onSelect: () => open({ kind: 'archive', target: 'site', id: site.id }) }] : []),
  ]

  return (
    <>
      <RecordFrame
        {...frame}
        thread={thread ?? null}
        record={thread ? { type: 'Site', id: site.id } : undefined /* owr-b-6a (D12, R8): the page names its record — its conversation lives in the office chat panel, so the band draws no Chat */}
        band={{
          back: <Link href={`${href(`/companies/${company.id}`)}?tab=sites`}>{company.legalName}</Link>,
          // owr-b-6a (plan § 3 D12; the band rule ui.js:164-168): ‹ <the company's legal name> · the site's name · its code in plain words ·
          // ONE pill · Add station · ⋯ (Add line, Archive, the shell's Print INSIDE it, Keyboard).
          // owr-b-22b (B2/B4; brief owr-b-22): the kind ("Plant") is no state flag: it left the chips and joins the code in the ONE plain
          // line ("A1 · Plant": code · what kind of place), as the company's Sites tab lists it.
          title: site.name,
          ref: [site.code, t(`org.kind.${site.kind}`)].join(' · '),
          status: <Pill tone={STATUS_TONE[site.status] ?? 'neutral'} className={chipClassOf(STATUS_TONE[site.status] ?? 'neutral')}>{t(`status.${site.status}`)}</Pill>,
          primary: (
            <Button size="sm" variant="primary" onClick={() => open({ kind: 'station' })} heldReason={heldManage ?? (structure.workCentres.some((centre) => centre.status === 'ACTIVE') ? null : t('site.held.noCentre'))}>
              {t('site.addStation')}
            </Button>
          ),
          more,
          moreLabel: t('common.moreFor', { name: site.name }),
          design: true,
        }}
      >
        <div className="fw-adm">
          <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={tab} size="sm" overflow="scroll" />
          {/* B-TH-269: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
          <RecordNotices>
            {model.notice && <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />}
            {archived && <Banner tone="info" title={t('site.archivedBanner')} />}
            {!model.can.manage && !archived && <Banner tone="info" title={t('record.readOnly')} />}
            {doubt && (
              <Banner
                tone="info"
                title={t('site.country.ask', { site: countryName(doubt.site, locale), company: countryName(doubt.company, locale) })}
                action={
                  manage ? (
                    <Button size="sm" disabled={!!model.busy} onClick={() => void actions?.onCountry?.(doubt.company)}>
                      {t('site.country.move', { country: countryName(doubt.company, locale) })}
                    </Button>
                  ) : undefined
                }
              />
            )}
          </RecordNotices>
          {!archived && <SiteAddress site={site} manage={manage} onOpen={() => open({ kind: 'address' })} />}
          {tab === 'structure' && <StructureTab model={model} structure={structure} manage={manage} open={open} actions={actions} />}
          {tab === 'centres' && <CentresTab model={model} structure={structure} manage={manage} open={open} actions={actions} />}
          {tab === 'calendars' && <CalendarsTab model={model} structure={structure} actions={actions} />}
          {tab === 'devices' && <DevicesTab model={model} structure={structure} actions={actions} />}
        </div>
      </RecordFrame>
      {dialog?.kind === 'address' && manage && (
        <SiteAddressWindow
          key={model.addressStart ? 'start' : 'own'}
          site={site}
          start={model.addressStart ?? null}
          country={company.country}
          busy={!!model.busy}
          problem={model.dialogProblem ?? null}
          onClose={() => open(null)}
          onSave={(address) => actions?.onAddress?.(address)}
        />
      )}
      <PartDialog structure={structure} dialog={dialog} busy={!!model.busy} problem={model.dialogProblem ?? null} onClose={() => open(null)} actions={actions} />
    </>
  )
}

function ShowArchived({ model, actions }: { model: SiteRecordModel; actions?: SiteRecordActions }) {
  const t = useT('admin')
  return (
    <label className="fw-adm-toggle-row">
      <Toggle size="sm" checked={model.showArchived} onChange={(next) => actions?.onShowArchived?.(next)} aria-label={t('org.showArchived')} />
      <span className="fw-adm-hint">{t('org.showArchived')}</span>
    </label>
  )
}

function StructureTab({ model, structure, manage, open, actions }: { model: SiteRecordModel; structure: SiteStructure; manage: boolean; open: (dialog: SiteDialog) => void; actions?: SiteRecordActions }) {
  const t = useT('admin')
  const [help, setHelp] = useState(false)
  const columns = useMemo(() => structureColumns({ t, structure, manage, open }), [t, structure, manage]) // `open` only sets the dialog
  const empty = structure.lines.length === 0 && structure.stations.length === 0
  const rows = structureRows(structure, model.showArchived)
  const lines = rows.filter((row) => row.kind === 'group' && row.line).length
  const stations = rows.filter((row) => row.kind === 'station').length
  return (
    <div className="fw-adm-stack">
      <ListFrame<StructureRow>
        label={t('site.structure.label', { name: structure.site.name })}
        rows={rows}
        rowId={(row) => row.id}
        columns={columns}
        count={t('org.structure', { lines, stations })}
        tools={<ShowArchived model={model} actions={actions} />}
        onHelp={() => setHelp(true)}
        state={
          empty && structure.site.kind !== 'PLANT' ? (
            // A warehouse is made of places, an office of neither: a line may still be added from the page's own menu.
            <FrameState
              empty={{
                icon: structure.site.kind === 'WAREHOUSE' ? <Warehouse size={24} aria-hidden /> : <Building2 size={24} aria-hidden />,
                title: t(`site.structure.none.${structure.site.kind}`),
                body: structure.site.kind === 'WAREHOUSE' ? t('site.structure.places') : undefined,
                action:
                  // The page of the site's own company: another one shows only its own warehouses.
                  structure.site.kind === 'WAREHOUSE' && model.can.places ? (
                    <Button variant="primary" asChild>
                      <Link href={`${companyPrefix(structure.company.code)}/warehouse/locations?site=${encodeURIComponent(structure.site.id)}`}>{t('site.structure.toPlaces')}</Link>
                    </Button>
                  ) : undefined,
              }}
            />
          ) : empty ? (
            <FrameState
              empty={{
                icon: <Factory size={24} aria-hidden />,
                title: t('site.structure.empty'),
                body: structure.workCentres.length === 0 ? t('site.structure.emptyCentres') : undefined,
                action: manage ? (
                  <>
                    {structure.workCentres.length === 0 && (
                      <Button variant="primary" asChild>
                        <Link href={`${adminHref(model.prefix, '')}?show=fill`}>{t('site.structure.fill')}</Link>
                      </Button>
                    )}
                    <Button variant={structure.workCentres.length === 0 ? undefined : 'primary'} onClick={() => open({ kind: 'line' })}>
                      {t('site.addLine')}
                    </Button>
                  </>
                ) : undefined,
              }}
            />
          ) : undefined
        }
      />
      {(structure.site.kind === 'PLANT' || !empty) && <p className="fw-adm-hint">{t('site.structure.hint')}</p>}
      <ListKeysHelp open={help} onClose={() => setHelp(false)} keys={[]} selection={false} />
    </div>
  )
}

function CentresTab({ model, structure, manage, open, actions }: { model: SiteRecordModel; structure: SiteStructure; manage: boolean; open: (dialog: SiteDialog) => void; actions?: SiteRecordActions }) {
  const t = useT('admin')
  const [help, setHelp] = useState(false)
  const columns = useMemo(() => centreColumns({ t, structure, manage, open }), [t, structure, manage]) // `open` only sets the dialog
  const centres = structure.workCentres.filter((centre) => model.showArchived || centre.status === 'ACTIVE')
  return (
    <div className="fw-adm-stack">
      <ListFrame<WorkCentre>
        label={t('site.tab.centres')}
        rows={centres}
        rowId={(centre) => centre.id}
        columns={columns}
        count={t('site.centres.count', { count: centres.length })}
        tools={
          <>
            {manage && (
              <Button size="sm" onClick={() => open({ kind: 'centre' })}>
                <Plus size={14} aria-hidden /> {t('site.addCentre')}
              </Button>
            )}
            <ShowArchived model={model} actions={actions} />
          </>
        }
        onHelp={() => setHelp(true)}
        state={centres.length === 0 ? <FrameState empty={{ title: t('site.centres.empty') }} /> : undefined}
      />
      <p className="fw-adm-hint">
        {t('site.centres.hint')} {t('site.centres.capacityLater')}
      </p>
      <ListKeysHelp open={help} onClose={() => setHelp(false)} keys={[]} selection={false} />
    </div>
  )
}

function CalendarsTab({ model, structure, actions }: { model: SiteRecordModel; structure: SiteStructure; actions?: SiteRecordActions }) {
  const t = useT('admin')
  const settings = model.floor.settings
  // By what the form holds, not by the answer: saving the emergency number beside it keeps the times somebody is still typing.
  const held = settings ? JSON.stringify(floorDraft(settings)) : null
  const read = useMemo(() => (held === null ? null : (JSON.parse(held) as FloorDraft)), [held])
  const { draft, setDraft, save, discard } = useTypedForm<FloorDraft>({
    read,
    seed: model.floorDraft,
    of: structure.site.id,
    named: (field, says) => [t({ idleMinutes: 'site.floor.idle', shiftEnds: 'site.floor.shiftEnds', badgeOnlySignIn: 'site.badge.switch', crewMaxMembers: 'site.badge.crew' }[field]), says[field]],
    onSave: (typed) => actions?.onSaveFloor?.(typed),
  })
  const editable = model.can.manageDevices && structure.site.status === 'ACTIVE'
  const problems = draft ? floorProblems(draft) : {}
  const dirty = !!draft && !!read && !sameFloor(draft, read)
  return (
    <div className="fw-adm-stack">
      {!model.can.viewDevices ? (
        <Banner tone="info" title={t('held.needs', { right: t('right.devices_view') })} />
      ) : model.floor.problem ? (
        <ListState loading={false} problem={model.floor.problem} onRetry={actions?.onRetry} />
      ) : !draft ? (
        <ListState loading />
      ) : (
        <Card header={t('site.floor.title')} description={t('site.floor.hint', { zone: structure.site.timezone })} headingLevel={2} padded>
          <div className="fw-adm-form-col">
            <Field label={t('site.floor.idle')} hint={t('site.floor.idleHint', { min: IDLE_RANGE.min, max: IDLE_RANGE.max })} error={problems.idleMinutes ? t(problems.idleMinutes, IDLE_RANGE) : undefined}>
              <NumberStepper
                value={draft.idleMinutes}
                min={IDLE_RANGE.min}
                max={IDLE_RANGE.max}
                disabled={!editable}
                suffix={t('site.floor.minutes')}
                decrementLabel={t('site.floor.less')}
                incrementLabel={t('site.floor.more')}
                onChange={(next) => setDraft({ ...draft, idleMinutes: next })}
              />
            </Field>
            <div className="fw-adm-form-cell">
              <Field label={t('site.floor.shiftEnds')} hint={t('site.floor.shiftEndsHint')} error={problems.shiftEnds ? t(problems.shiftEnds) : undefined} htmlFor="shift-end-0">
                <ul className="fw-adm-list">
                  {draft.shiftEnds.length === 0 && <li className="fw-adm-hint">{t('site.floor.noShifts')}</li>}
                  {draft.shiftEnds.map((end, index) => (
                    <li key={index} className="fw-adm-shift-row">
                      <Input
                        id={`shift-end-${index}`}
                        type="time"
                        size="sm"
                        value={end}
                        readOnly={!editable}
                        aria-label={t('site.floor.shiftEnd', { n: index + 1 })}
                        aria-invalid={problems[`shiftEnds/${index}`] ? true : undefined}
                        onChange={(event) => setDraft({ ...draft, shiftEnds: draft.shiftEnds.map((item, at) => (at === index ? event.target.value : item)) })}
                      />
                      {editable && (
                        <Button size="sm" variant="quiet" aria-label={t('site.floor.removeShift', { time: end || '—' })} onClick={() => setDraft({ ...draft, shiftEnds: draft.shiftEnds.filter((_, at) => at !== index) })}>
                          <Trash2 size={14} aria-hidden />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </Field>
              {editable && (
                <span>
                  <Button size="sm" onClick={() => setDraft({ ...draft, shiftEnds: [...draft.shiftEnds, ''] })}>
                    <Plus size={14} aria-hidden /> {t('site.floor.addShift')}
                  </Button>
                </span>
              )}
            </div>
            <KeyValue labelCase="sentence" items={[{ label: t('org.field.timezone'), value: structure.site.timezone, hint: t('site.floor.zoneHint') }]} />
          </div>
        </Card>
      )}
      {model.can.viewDevices && draft && (
        <Card header={t('site.badge.title')} description={t('site.badge.hint')} headingLevel={2} padded>
          {editable ? (
            <div className="fw-adm-toggles">
              <label className="fw-adm-toggle-row">
                <span>{t('site.badge.switch')}</span>
                <Toggle checked={draft.badgeOnlySignIn} onChange={(next) => setDraft({ ...draft, badgeOnlySignIn: next })} aria-label={t('site.badge.switch')} />
              </label>
              <p className="fw-adm-hint">{t(draft.badgeOnlySignIn ? 'site.badge.on' : 'site.badge.off')}</p>
              {/* owr-s5-ov-c3b-web (BLOCKS C23): the crew's size on a station tablet, saved with the floor times (the same EditModeBar). */}
              <Field label={t('site.badge.crew')} hint={t('site.badge.crewHint', CREW_RANGE)} error={problems.crewMaxMembers ? t(problems.crewMaxMembers, CREW_RANGE) : undefined}>
                <NumberStepper
                  value={draft.crewMaxMembers}
                  min={CREW_RANGE.min}
                  max={CREW_RANGE.max}
                  suffix={t('site.badge.people')}
                  decrementLabel={t('site.badge.crewLess')}
                  incrementLabel={t('site.badge.crewMore')}
                  onChange={(next) => setDraft({ ...draft, crewMaxMembers: next })}
                />
              </Field>
            </div>
          ) : (
            <div className="fw-adm-toggles">
              <KeyValue
                labelCase="sentence"
                items={[
                  { label: t('site.badge.switch'), value: t(draft.badgeOnlySignIn ? 'site.badge.stateOn' : 'site.badge.stateOff'), hint: t(draft.badgeOnlySignIn ? 'site.badge.on' : 'site.badge.off') },
                  { label: t('site.badge.crew'), value: t('site.badge.crewValue', { count: draft.crewMaxMembers }), hint: t('site.badge.crewHint', CREW_RANGE) },
                ]}
              />
              <p className="fw-adm-hint">{structure.site.status === 'ACTIVE' ? t('held.needs', { right: t('right.devices_manage') }) : t('site.held.archived')}</p>
            </div>
          )}
        </Card>
      )}
      {model.can.viewDevices && settings?.emergency && <EmergencyCard emergency={settings.emergency} name={structure.site.name} editable={editable} onChange={actions?.onEmergency} />}
      <p className="fw-adm-hint">{t('site.floor.holidaysLater')}</p>
      {editable && dirty && draft && (
        <EditModeBar
          count={1}
          message={t('form.unsaved', { count: 1 })}
          applyLabel={t('common.save')}
          busy={model.busy}
          saveShortcut
          applyHeldReason={Object.keys(problems).length > 0 ? t('form.fixFirst', { count: Object.keys(problems).length }) : null}
          onDiscard={discard}
          onApply={save}
        />
      )}
    </div>
  )
}

function DevicesTab({ model, structure, actions }: { model: SiteRecordModel; structure: SiteStructure; actions?: SiteRecordActions }) {
  const t = useT('admin')
  const locale = useLocale()
  const [help, setHelp] = useState(false)
  const href = (path: string) => adminHref(model.prefix, path)
  const { site } = structure
  const devices = model.devices.items
  const printers = model.printers.items
  const tablets = useMemo(() => tabletColumns({ t, locale, prefix: model.prefix, structure }), [t, locale, model.prefix, structure])
  const printerCols = useMemo(() => sitePrinterColumns({ t }), [t])
  const manage = model.can.manageDevices && site.status === 'ACTIVE'
  return (
    <div className="fw-adm-stack">
      <section className="fw-adm-section" aria-labelledby="site-tablets">
        <h2 id="site-tablets" className="fw-adm-section-title">
          {t('site.devices.tablets')}
        </h2>
        <ListFrame<Device>
          label={t('site.devices.tablets')}
          rows={devices}
          rowId={(device) => device.id}
          columns={tablets}
          count={devices ? t('site.devices.count', { count: devices.length }) : '—'}
          right={
            manage ? (
              <Button size="sm" variant="primary" asChild>
                <Link href={`${href('/devices')}?enrol=${site.id}`}>{t('devices.enrol')}</Link>
              </Button>
            ) : undefined
          }
          onOpen={(device) => actions?.onOpen?.(href(`/devices/${device.id}`))}
          onHelp={() => setHelp(true)}
          state={model.devices.problem ? <FrameState problem={model.devices.problem} onRetry={actions?.onRetry} /> : devices && devices.length === 0 ? <FrameState empty={{ title: t('site.devices.empty') }} /> : undefined}
        />
      </section>
      {model.can.viewPrinters && (
        <section className="fw-adm-section" aria-labelledby="site-printers">
          <h2 id="site-printers" className="fw-adm-section-title">
            {t('site.devices.printers')}
          </h2>
          <ListFrame<Printer>
            label={t('site.devices.printers')}
            rows={printers}
            rowId={(printer) => printer.id}
            columns={printerCols}
            count={printers ? t('site.printers.count', { count: printers.length }) : '—'}
            right={
              manage ? (
                <Button size="sm" asChild>
                  <Link href={`${href('/devices')}?mode=printers&new=printer&site=${site.id}`}>{t('printers.add')}</Link>
                </Button>
              ) : undefined
            }
            onHelp={() => setHelp(true)}
            state={
              model.printers.problem ? (
                <FrameState problem={model.printers.problem} onRetry={actions?.onRetry} />
              ) : printers && printers.length === 0 ? (
                <FrameState empty={{ title: t('printers.empty.title'), body: t('printers.empty.body') }} />
              ) : undefined
            }
          />
        </section>
      )}
      <ListKeysHelp open={help} onClose={() => setHelp(false)} keys={[]} selection={false} />
    </div>
  )
}

const BLANK: PartDraft = { code: '', name: '', kind: 'SEWING', workCentreId: '', lineId: '' }

function PartDialog({ structure, dialog, busy, problem, onClose, actions }: { structure: SiteStructure; dialog: SiteDialog | null; busy: boolean; problem: string | null; onClose: () => void; actions?: SiteRecordActions }) {
  const t = useT('admin')
  const [draft, setDraft] = useState<PartDraft>(BLANK)
  const [tried, setTried] = useState(false)
  const activeCentres = structure.workCentres.filter((centre) => centre.status === 'ACTIVE')
  const activeLines = structure.lines.filter((line) => line.status === 'ACTIVE')
  useEffect(() => {
    setTried(false)
    if (!dialog) return
    if (dialog.kind === 'station') setDraft({ ...BLANK, lineId: dialog.lineId ?? '', workCentreId: activeCentres[0]?.id ?? '' })
    else if (dialog.kind === 'rename') {
      const rows: ReadonlyArray<{ id: string; name: string }> = dialog.target === 'line' ? structure.lines : dialog.target === 'centre' ? structure.workCentres : structure.stations
      setDraft({ ...BLANK, name: rows.find((row) => row.id === dialog.id)?.name ?? '' })
    } else if (dialog.kind === 'move') setDraft({ ...BLANK, lineId: structure.stations.find((station) => station.id === dialog.stationId)?.lineId ?? '' })
    else setDraft(BLANK)
  }, [dialog])
  if (!dialog || dialog.kind === 'address') return null

  const footer = (label: string, run: () => Promise<boolean> | undefined, held: string | null = null, tone: 'primary' | 'danger' = 'primary') => (
    <>
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      <Button
        variant={tone}
        heldReason={held ?? (busy ? t('common.saving') : null)}
        onClick={() => {
          setTried(true)
          void run()
        }}
      >
        {label}
      </Button>
    </>
  )

  if (dialog.kind === 'line' || dialog.kind === 'station' || dialog.kind === 'centre') {
    const kind = dialog.kind
    const problems = partProblems(kind, draft, takenCodes(structure, kind))
    const ready = Object.keys(problems).length === 0
    const shown = (field: string) => (tried && problems[field] ? t(problems[field]!) : undefined)
    const run = () => (ready ? actions?.onCreate?.(kind, { ...draft, code: draft.code.trim().toUpperCase() }) : undefined)
    return (
      <Modal open onClose={onClose} title={t(`site.dialog.${kind}.title`)} subtitle={t(`site.dialog.${kind}.hint`, { site: structure.site.name })} size="sm" busy={busy} footer={footer(t(`site.dialog.${kind}.create`), run, tried && !ready ? t('form.fixFirst', { count: Object.keys(problems).length }) : null)}>
        <form
          className="fw-adm-modal-body"
          onSubmit={(event) => {
            event.preventDefault()
            setTried(true)
            void run()
          }}
        >
          {problem && <Banner tone="danger" title={t(problem)} />}
          <Field label={t('org.field.code')} hint={t('site.field.codeHint')} required error={shown('code')}>
            <Input autoFocus className="fw-adm-code" value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value.toUpperCase() })} />
          </Field>
          <Field label={t('org.col.name')} required error={shown('name')}>
            <Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </Field>
          {kind === 'centre' && (
            <Field label={t('org.col.kind')}>
              <Select value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as WorkCentreKind })}>
                {WORK_CENTRE_KINDS.map((item) => (
                  <option key={item} value={item}>
                    {t(`site.centreKind.${item}`)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {kind === 'station' && (
            <>
              <Field label={t('site.col.centre')} required error={shown('workCentreId')} hint={t('site.field.centreHint')}>
                <Select value={draft.workCentreId} onChange={(event) => setDraft({ ...draft, workCentreId: event.target.value })}>
                  {activeCentres.map((centre) => (
                    <option key={centre.id} value={centre.id}>
                      {centre.code} · {centre.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('site.field.line')}>
                <Select value={draft.lineId} onChange={(event) => setDraft({ ...draft, lineId: event.target.value })}>
                  <option value="">{t('site.alone')}</option>
                  {activeLines.map((line) => (
                    <option key={line.id} value={line.id}>
                      {line.code} · {line.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
        </form>
      </Modal>
    )
  }

  if (dialog.kind === 'rename') {
    const ready = draft.name.trim() !== ''
    const run = () => (ready ? actions?.onRename?.(dialog.target, dialog.id, draft.name.trim()) : undefined)
    return (
      <Modal open onClose={onClose} title={t('site.dialog.rename.title')} size="sm" busy={busy} footer={footer(t('common.save'), run, tried && !ready ? t('form.required') : null)}>
        <form
          className="fw-adm-modal-body"
          onSubmit={(event) => {
            event.preventDefault()
            setTried(true)
            void run()
          }}
        >
          {problem && <Banner tone="danger" title={t(problem)} />}
          <Field label={t('org.col.name')} required error={tried && !ready ? t('form.required') : undefined}>
            <Input autoFocus value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </Field>
        </form>
      </Modal>
    )
  }

  if (dialog.kind === 'move') {
    const station = structure.stations.find((item) => item.id === dialog.stationId)
    return (
      <Modal open onClose={onClose} title={t('site.dialog.move.title', { name: station?.name ?? '' })} size="sm" busy={busy} footer={footer(t('site.dialog.move.go'), () => actions?.onMove?.(dialog.stationId, draft.lineId || null))}>
        <div className="fw-adm-modal-body">
          {problem && <Banner tone="danger" title={t(problem)} />}
          <Field label={t('site.field.line')}>
            <Select autoFocus value={draft.lineId} onChange={(event) => setDraft({ ...draft, lineId: event.target.value })}>
              <option value="">{t('site.alone')}</option>
              {activeLines.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.code} · {line.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Modal>
    )
  }

  // archive
  const uses = archiveUses(structure, dialog.target, dialog.id)
  const usedBy = Object.entries(uses)
  const name =
    dialog.target === 'site'
      ? structure.site.name
      : ((dialog.target === 'line' ? structure.lines : dialog.target === 'centre' ? structure.workCentres : structure.stations) as ReadonlyArray<{ id: string; name: string }>).find((row) => row.id === dialog.id)?.name ?? ''
  return (
    <Modal
      open
      onClose={onClose}
      title={t('site.dialog.archive.title', { name })}
      size="sm"
      busy={busy}
      footer={footer(t('site.dialog.archive.go'), () => (usedBy.length === 0 ? actions?.onArchive?.(dialog.target, dialog.id) : undefined), usedBy.length > 0 ? t('site.dialog.archive.held') : null, 'danger')}
    >
      <div className="fw-adm-modal-body">
        {problem && <Banner tone="danger" title={t(problem)} />}
        <p className="fw-adm-intro">{t('site.dialog.archive.body')}</p>
        {usedBy.length > 0 && (
          <Banner tone="warning" title={t('site.dialog.archive.uses')}>
            <ul className="fw-adm-guards">
              {usedBy.map(([kind, count]) => (
                <li key={kind}>{t(`problem.inUseBy.${kind}`, { count })}</li>
              ))}
            </ul>
          </Banner>
        )}
      </div>
    </Modal>
  )
}

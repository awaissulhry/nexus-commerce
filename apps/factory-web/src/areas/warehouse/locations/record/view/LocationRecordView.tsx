'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, Archive, Boxes, Lock, MapPin, Printer, Unlock } from 'lucide-react'
import { Banner, Card, EmptyState, EntityPath, Field, KeyValue, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Pill, Select, Skeleton, Toggle } from '@nexus/ui/primitives'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import { recordAddress } from '../../../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../../../shell/nav/office-nav'
import type { LiveState } from '../../../../_shared/buying/hooks'
import type { LocationKind, LocationView, SiteLocations, StockOverview, StockRow, Uom } from '../../../../_shared/stock/api'
import { money, movesHref, QUALITY_TONE, quantity, sumPerUnit, unitTotals } from '../../../../_shared/stock/model'
import { NoAccess, ReadFailed, StockMessages } from '../../../../_shared/stock/parts'
import { currencyOf, editChanges, editOf, editProblem, LOCATIONS_NAMESPACES, placeRows, recordStockRows, type LocationsCan, type PlaceEdit, type RecordTab } from '../../model'
import { LocationDialogs, type DialogActions, type LocationDialog, type Refusal } from '../../view/LocationDialogs'
import { SaveBar } from '../../view/SaveBar'
import '../../locations.css'
// B-W2b-327: the block, the kinds' profiles, Default for, the Labels tab, Block / Unblock, Print labels.
import type { DefaultView, PlaceLabel, PlaceSite, PlaceView } from '../../depth/api'
import { blockHeldOf, countHref, defaultsOf, depthCan, kindFacts, kindFixed, labelRefusalOf, placeStatus, retypeKinds, STATUS_TONE, type Loaded, type PrintActions, type PrintDialogModel } from '../../depth/model'
import { DEPTH_WORDS, DepthDialogs, PrintDialog, type DepthDialog, type DepthDialogActions } from '../../depth/view/DepthDialogs'
import { LabelsTab, type LabelCodeActions } from '../../depth/view/LabelsTab'
import '../../../stock/depth/depth.css'
// ---- owr-b-6c (plan § 3 D12, pattern M): the place on the shared record frame (the design band in the shell's band row) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
import { pageDayOf } from '../../../../../lib/i18n/clock'
import { ActLine } from '../../../../../lib/undo/ActLine'

export interface LocationRecordModel {
  prefix: string
  can: LocationsCan
  locationId: string
  record: { status: 'loading' } | { status: 'ready'; site: SiteLocations | PlaceSite } | { status: 'error'; problem: string } | { status: 'not_found' }
  /** The site's stock (inventory.stock.view): this place's, and the places inside it. */
  stock: { value: StockOverview | null; problem: string | null }
  tab: RecordTab
  includeInside: boolean
  live: LiveState
  updates: number
  timeZone: string
  busy: boolean
  /** Saved by someone else meanwhile: the typing stays, Reload. */
  conflict: boolean
  savedAt: string | null
  notice?: { tone: 'success' | 'danger'; key: string; params?: Record<string, string | number> } | null
  /** Design cases: typing in the form, a dialog open. */
  draft?: PlaceEdit
  dialog?: LocationDialog | null
  /** B-W2b-327: the site's default locations, the bin label and its print history (the Labels tab), Print labels, Block /
   * Unblock open (design cases), today at the site, the permissions the W2b parts read. */
  defaults?: readonly DefaultView[] | null
  label?: Loaded<PlaceLabel> | null
  print?: PrintDialogModel | null
  depthDialog?: DepthDialog | null
  today?: string
  permissions?: readonly string[]
  /** Design cases: the label code typed. */
  labelCodeDraft?: string
}

export interface LocationRecordActions extends DialogActions, DepthDialogActions, LabelCodeActions {
  /** B-W2b-327: Print labels of this place; its label read again. */
  onPrint?: (place: PlaceView) => void
  onRetryLabel?: () => void
  onSave?: (edit: PlaceEdit) => Promise<Refusal | 'changed'>
  onIncludeInside?: (next: boolean) => void
  onReload?: () => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onDismissNotice?: () => void
}

/**
 * SCR-065 — a location's record (design warehouse.locations › Location): the band ("Bin N-MAG-A-01 · Ripiano A1", the
 * site and the places above, Active / Archived, ⋯ Move under…, Archive held while it holds stock or places), then link
 * tabs: Overview (code (never changes: printed bin labels show it), name and kind with a save bar, the place above and
 * the places inside, what lies here, whether it may be archived) and Stock (what lies here, with an "Include the places
 * inside" switch; rows open their lot or hide and the moves behind each figure). Archived: read only. Blocks and
 * labels are W2b. Fetches nothing.
 */
export function LocationRecordView({ model, actions, printActions }: { model: LocationRecordModel; actions?: LocationRecordActions; printActions?: PrintActions }) {
  return (
    <StockMessages extra={[...LOCATIONS_NAMESPACES, DEPTH_WORDS]}>
      <LocationRecord model={model} actions={actions} printActions={printActions} />
    </StockMessages>
  )
}

function LocationRecord({ model, actions, printActions }: { model: LocationRecordModel; actions?: LocationRecordActions; printActions?: PrintActions }) {
  const t = useT('warehouse-locations')
  const stock = useT('stock')
  const [dialog, setDialog] = useState<LocationDialog | null>(model.dialog ?? null)
  useEffect(() => setDialog(model.dialog ?? null), [model.dialog])
  const back = `${model.prefix}/warehouse/locations`

  // owr-b-6c (plan § 3 D12, pattern M; brief owr-b-6 § 5 row 34; R1): before the place is read (no right, reading, not found, a failed
  // read) the page draws the same design band as once it is read — ‹ Locations and the place's word (a Skeleton while it reads) — with
  // today's card under it; it drew no band at all before.
  const waiting = (title: ReactNode, body: ReactNode) => (
    <RecordFrame recordType="Location" personId={null} thread={null} threadLabel={t('lc.col.place')} band={{ back: <Link href={back}>{t('lc.record.back')}</Link>, title, moreLabel: stock('common.more'), design: true }}>
      {body}
    </RecordFrame>
  )
  if (!model.can.view) return waiting(t('lc.col.place'), <NoAccess permission="inventory.locations.view" />)
  if (model.record.status === 'loading')
    return waiting(
      <Skeleton width={260} height={22} />,
      <div className="fw-stock" aria-busy="true">
        <Skeleton height={36} />
        <Skeleton height={28} />
        <div className="fw-stock-cards">
          <Skeleton height={220} />
          <Skeleton height={220} />
        </div>
      </div>,
    )
  if (model.record.status !== 'ready') {
    const problem = model.record.status === 'error' ? model.record.problem : null
    return waiting(
      t('lc.col.place'),
      <div className="fw-stock">
        <Card padded>
          <EmptyState
            icon={<MapPin size={22} aria-hidden />}
            title={problem ? stock(problem) : t('lc.record.notFound')}
            description={problem ? undefined : t('lc.record.notFoundBody')}
            action={
              <span className="fw-stock-actions">
                {problem && actions?.onRetry && (
                  <Button size="sm" onClick={actions.onRetry}>
                    {stock('problem.retry')}
                  </Button>
                )}
                <Button size="sm" asChild>
                  <Link href={back}>{t('lc.record.back')}</Link>
                </Button>
              </span>
            }
          />
        </Card>
      </div>,
    )
  }

  const site = model.record.site
  const location = site.locations.find((entry) => entry.id === model.locationId)
  if (!location)
    return waiting(
      t('lc.col.place'),
      <div className="fw-stock">
        <Card padded>
          <EmptyState icon={<MapPin size={22} aria-hidden />} title={t('lc.record.notFound')} description={t('lc.record.notFoundBody')} action={<Button size="sm" asChild><Link href={back}>{t('lc.record.back')}</Link></Button>} />
        </Card>
      </div>,
    )
  return <LoadedRecord model={model} actions={actions} printActions={printActions} site={site} location={location} dialog={dialog} setDialog={setDialog} />
}

function LoadedRecord({ model, actions, printActions, site, location, dialog, setDialog }: { model: LocationRecordModel; actions?: LocationRecordActions; printActions?: PrintActions; site: SiteLocations; location: LocationView; dialog: LocationDialog | null; setDialog: (next: LocationDialog | null) => void }) {
  const t = useT('warehouse-locations')
  const stock = useT('stock')
  const w = useT(DEPTH_WORDS)
  const deep = depthCan(model.permissions ?? [])
  const [depthDialog, setDepthDialog] = useState<DepthDialog | null>(model.depthDialog ?? null)
  useEffect(() => setDepthDialog(model.depthDialog ?? null), [model.depthDialog])
  const place = location as PlaceView
  const status = placeStatus(place)
  const blockHeld = blockHeldOf(place, model.can)
  const labelHeld = labelRefusalOf(place)
  const own = defaultsOf(place.id, model.defaults)
  const day = (value: string) => formatDate(`${value}T12:00:00Z`, { locale, timeZone: 'UTC' })
  const locale = useLocale()
  const unit = (uom: Uom) => stock(`uom.${uom}`)
  const rows = useMemo(() => placeRows(site, model.stock.value, model.can), [site, model.stock.value, model.can])
  const row = rows.find((entry) => entry.location.id === location.id)!
  const byId = new Map(site.locations.map((entry) => [entry.id, entry]))
  const parent = location.parentId ? byId.get(location.parentId) ?? null : null
  const archived = location.status === 'ARCHIVED'
  const editable = model.can.manage && !archived
  const siteName = `${site.code} · ${site.name}`
  const listHref = `${model.prefix}/warehouse/locations${site.id ? `?site=${encodeURIComponent(site.id)}` : ''}`
  const href = (entry: Pick<LocationView, 'id'>) => `${model.prefix}/warehouse/locations/${encodeURIComponent(entry.id)}`
  const tabHref = (tab: string) => `${href(location)}?tab=${tab}${tab === 'stock' && model.includeInside ? '&inside=1' : ''}`
  const where = { locale, timeZone: model.timeZone }

  const heldArchive = row.archiveHeld ? t(row.archiveHeld, row.archiveParams) : null
  const tabs: TabItem[] = [
    { id: 'overview', label: t('lc.tab.overview'), href: tabHref('overview') },
    ...(model.can.stock ? [{ id: 'stock', label: t('lc.tab.stock'), count: model.stock.value ? recordStockRows(model.stock.value, location.id, site.locations, model.includeInside).length : null, href: tabHref('stock') }] : []),
    // B-W2b-327 (design rec:Location/labels): the bin label and its print history.
    { id: 'labels', label: w('wd.loc.tab.labels'), href: tabHref('labels') },
  ]
  const tab = model.tab === 'stock' && !model.can.stock ? 'overview' : model.tab

  // owr-b-6c (plan § 3 D12, pattern M; brief owr-b-6 § 5 row 34): the place moves onto the shared record frame — its band in the shell's
  // band row (the design band, prototype ui.js:164-168): ‹ Locations · "<kind> <code>" · its name in plain words (was "· name" in the
  // title) · ONE pill (its state) · the path as ONE chip (the same breadcrumb, its links) · no main (none today) · ⋯ today's lines (the
  // shell's Print INSIDE it, the Keyboard line). The "Updated hh:mm" word left the band (W12); the tabs lead the body.
  // owr-b-22b (B2/B3): ONE status and no other chip — the path (the same breadcrumb, its links) left the band for the Overview's place
  // card ("Where it is", added beside "Inside").
  const path = <EntityPath label={t('lc.record.where')} items={[{ id: site.id, name: site.code, href: listHref }, ...row.above.map((entry) => ({ id: entry.id, name: entry.code, href: href(entry) }))]} />
  const more: MenuItemDef[] = [
    ...(model.can.manage
      ? [
          { id: 'move', label: t('lc.menu.move'), icon: <ArrowLeftRight size={14} aria-hidden />, disabled: archived, description: archived ? t('lc.held.archived') : undefined, onSelect: () => setDialog({ kind: 'move', locationId: location.id }) },
          { id: 'archive', label: t('lc.menu.archive'), tone: 'danger' as const, icon: <Archive size={14} aria-hidden />, disabled: !!heldArchive, description: heldArchive ?? undefined, onSelect: () => setDialog({ kind: 'archive', locationId: location.id }) },
          { id: 'block', label: w(status === 'BLOCKED' ? 'wd.loc.menu.changeBlock' : 'wd.loc.menu.block'), icon: <Lock size={14} aria-hidden />, disabled: !!blockHeld, description: blockHeld ? w(blockHeld.key, blockHeld.params) : undefined, onSelect: () => setDepthDialog({ kind: 'block', locationId: location.id }) },
          ...(status === 'BLOCKED' ? [{ id: 'unblock', label: w('wd.loc.menu.unblock'), icon: <Unlock size={14} aria-hidden />, disabled: !!blockHeld, description: blockHeld ? w(blockHeld.key, blockHeld.params) : undefined, onSelect: () => setDepthDialog({ kind: 'unblock', locationId: location.id }) }] : []),
        ]
      : []),
    { id: 'label', label: w('wd.loc.menu.printLabel'), icon: <Printer size={14} aria-hidden />, disabled: !!labelHeld, description: labelHeld ? w(labelHeld) : undefined, onSelect: () => actions?.onPrint?.(place) },
    ...(model.can.stock ? [{ id: 'moves', label: t('lc.menu.moves'), icon: <Boxes size={14} aria-hidden />, href: movesHref(model.prefix, { siteId: site.id, locationId: location.id }) }] : []),
    { id: 'list', label: t('lc.record.allPlaces'), href: listHref },
  ]

  return (
    <RecordFrame
      recordType="Location"
      personId={null}
      thread={null /* a place has no conversation of its own */}
      threadLabel={t('lc.col.place')}
      band={{
        back: <Link href={listHref}>{t('lc.record.back')}</Link>,
        title: `${stock(`locationKind.${location.kind}`)} ${location.code}`,
        ref: location.name,
        status: (
          <Pill tone={STATUS_TONE[status]} className={chipClassOf(STATUS_TONE[status])}>
            {w(`wd.loc.status.${status}`)}
          </Pill>
        ),
        more,
        moreLabel: stock('common.more'),
        design: true,
      }}
    >
    <div className="fw-stock">
      {tabs.length > 1 && <Tabs ariaLabel={t('lc.record.tabs')} tabs={tabs} active={tab} size="sm" overflow="scroll" />}

      {archived && <Banner tone="info" title={t('lc.record.archivedTitle')}>{t('lc.record.archivedBody')}</Banner>}
      {/* B-W2b-327 (SCM-181; design page.conn "Counts (blocked during a count)"): a block that holds, in words. */}
      {status === 'BLOCKED' && place.block && (
        <Banner
          tone="warning"
          title={place.block.countNumber ? w('wd.loc.record.countBlocked', { number: place.block.countNumber }) : w('wd.loc.record.blocked', { reason: w(`wd.loc.reason.${place.block.reason}`) })}
          action={
            place.block.countNumber ? (
              <Button size="sm" asChild>
                <Link href={countHref(model.prefix, place.block.countNumber)}>{w('wd.loc.record.openCount')}</Link>
              </Button>
            ) : undefined
          }
        >
          {[place.block.note && !place.block.countNumber ? place.block.note : null, place.block.until ? w('wd.loc.record.until', { day: day(place.block.until) }) : w('wd.loc.record.untilUnblocked'), w('wd.loc.record.since', { day: formatDate(place.block.at, where) })].filter(Boolean).join(' · ')}
        </Banner>
      )}
      {model.conflict && (
        <Banner
          tone="warning"
          title={t('lc.conflict.title')}
          action={
            <Button size="sm" onClick={() => actions?.onReload?.()}>
              {t('lc.conflict.reload')}
            </Button>
          }
        >
          {t('lc.conflict.body')}
        </Banner>
      )}
      {model.notice && (
        <ActLine
          said={model.notice}
          tone={model.notice.tone}
          title={model.notice.key.startsWith('wd.') ? w(model.notice.key, model.notice.params) : t(model.notice.key, model.notice.params)}
          onSaid={actions?.onDismissNotice}
          action={
            actions?.onDismissNotice ? (
              <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                {t('lc.dismiss')}
              </Button>
            ) : undefined
          }
        />
      )}
      {model.can.stock && model.stock.problem && <ReadFailed problem={model.stock.problem} onRetry={actions?.onRetry} />}
      {model.can.stock && model.stock.value?.truncated && <Banner tone="warning" title={t('lc.stock.truncated')} /> /* gh-s4 (glitch hunt SK-6) */}

      {tab === 'overview' ? (
        <div className="fw-stock-cards">
          <PlaceCard key={location.id} model={model} actions={actions} location={location} parent={parent} editable={editable} parentHref={parent ? href(parent) : listHref} siteName={siteName} path={path} onMove={() => setDialog({ kind: 'move', locationId: location.id })} children={site.locations.filter((entry) => entry.parentId === location.id).length} />
          <Card padded>
            <div className="fw-lc-card">
              <h2 className="fw-lc-card-title">{t('lc.record.insideTitle')}</h2>
              {row.below === 0 ? (
                <p className="fw-stock-sub">{t('lc.record.nothingInside')}</p>
              ) : (
                <ul className="fw-lc-children">
                  {site.locations
                    .filter((entry) => entry.parentId === location.id)
                    .map((entry) => (
                      <li key={entry.id}>
                        <Link className={entry.status === 'ARCHIVED' ? 'fw-stock-link fw-stock-struck' : 'fw-stock-link'} href={href(entry)}>
                          {entry.code}
                        </Link>{' '}
                        <span className="fw-stock-sub">
                          {entry.name} · {stock(`locationKind.${entry.kind}`)}
                          {entry.status === 'ARCHIVED' ? ` · ${stock('locationStatus.ARCHIVED')}` : ''}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
              {model.can.manage && !archived && (
                <p className="fw-lc-note">{t('lc.record.newInsideHint')}</p>
              )}
              <h2 className="fw-lc-card-title">{t('lc.record.hereTitle')}</h2>
              {row.stock === null ? (
                <p className="fw-stock-sub">{model.can.stock ? '—' : t('lc.stock.noAccess')}</p>
              ) : row.stock.lines === 0 ? (
                <p className="fw-stock-sub">{t('lc.stock.nothingHere')}</p>
              ) : (
                <KeyValue
                  dense
                  labelCase="sentence"
                  items={[
                    { label: t('lc.record.quantity'), value: <Link className="fw-stock-link fw-stock-num" href={movesHref(model.prefix, { siteId: site.id, locationId: location.id })}>{unitTotals(row.stock.quantities, unit, locale)}</Link> },
                    { label: t('lc.record.lines'), value: <Link className="fw-stock-link" href={tabHref('stock')}>{t('lc.stock.lines', { count: row.stock.lines })}</Link> },
                    ...(row.stock.hides > 0 ? [{ label: t('lc.record.hides'), value: String(row.stock.hides) }] : []),
                  ]}
                />
              )}
              {/* B-W2b-327 (design lc-facts "W2b more types … default for"): what the kind holds, what the place is the default for. */}
              <h2 className="fw-lc-card-title">{w('wd.loc.record.kindTitle')}</h2>
              <p className="fw-lc-note">{kindFacts(location.kind).map((key) => w(key)).join(' · ')}</p>
              <h2 className="fw-lc-card-title">{w('wd.loc.record.defaultsTitle')}</h2>
              {own.length === 0 ? (
                <p className="fw-stock-sub">{w('wd.loc.record.noDefaults')}</p>
              ) : (
                <ul className="fw-lc-children">
                  {own.map((entry) => (
                    <li key={`${entry.purpose}-${entry.itemKind ?? 'all'}`}>{entry.itemKind ? w('wd.loc.purposeFor', { purpose: w(`wd.loc.purpose.${entry.purpose}`), kind: w(`wd.loc.itemKind.${entry.itemKind}`) }) : w('wd.loc.purposeAll', { purpose: w(`wd.loc.purpose.${entry.purpose}`) })}</li>
                  ))}
                </ul>
              )}
              <h2 className="fw-lc-card-title">{t('lc.record.archiveTitle')}</h2>
              <p className={heldArchive && !archived ? 'fw-lc-note fw-stock-warning' : 'fw-lc-note'}>
                {archived ? t('lc.record.isArchived') : heldArchive && model.can.manage ? t('lc.record.archiveHeld', { reason: heldArchive }) : model.can.manage ? t('lc.record.archiveFree') : t('lc.held.noManage')}
              </p>
            </div>
          </Card>
        </div>
      ) : tab === 'labels' ? (
        <LabelsTab
          place={place}
          siteCode={site.code}
          places={site.locations as PlaceView[]}
          label={model.label ?? null}
          canManage={model.can.manage}
          canPrint={deep.printLabels}
          timeZone={model.timeZone}
          codeDraft={model.labelCodeDraft}
          actions={actions}
          onPrint={() => actions?.onPrint?.(place)}
          onRetry={actions?.onRetryLabel}
        />
      ) : (
        <StockTab model={model} actions={actions} site={site} location={location} />
      )}

      <DepthDialogs
        dialog={depthDialog}
        places={site.locations as PlaceView[]}
        today={model.today ?? pageDayOf(new Date())}
        onClose={() => setDepthDialog(null)}
        actions={{
          onBlock: async (target, draft) => {
            const answer = (await actions?.onBlock?.(target, draft)) ?? null
            if (!answer) setDepthDialog(null)
            return answer
          },
          onUnblock: async (target) => {
            const answer = (await actions?.onUnblock?.(target)) ?? null
            if (!answer) setDepthDialog(null)
            return answer
          },
        }}
      />
      {model.print && <PrintDialog model={model.print} can={{ printLabels: deep.printLabels, manage: model.can.manage }} actions={printActions} />}

      <LocationDialogs
        dialog={dialog}
        locations={site.locations}
        siteName={siteName}
        onClose={() => setDialog(null)}
        actions={{
          onMove: async (target, parentId) => {
            const answer = (await actions?.onMove?.(target, parentId)) ?? null
            if (!answer) setDialog(null)
            return answer
          },
          onArchive: async (target) => {
            const answer = (await actions?.onArchive?.(target)) ?? null
            if (!answer) setDialog(null)
            return answer
          },
        }}
      />
    </div>
    </RecordFrame>
  )
}

function PlaceCard({ model, actions, location, parent, editable, parentHref, siteName, path, onMove, children }: { model: LocationRecordModel; actions?: LocationRecordActions; location: LocationView; parent: LocationView | null; editable: boolean; parentHref: string; siteName: string; path: ReactNode; onMove: () => void; children: number }) {
  const t = useT('warehouse-locations')
  const stock = useT('stock')
  const w = useT(DEPTH_WORDS)
  const locale = useLocale()
  const saved = editOf(location)
  const [refusal, setRefusal] = useState<Refusal>(null)
  const [busy, setBusy] = useState(false)
  const form = useTypedForm<PlaceEdit>({
    read: saved,
    seed: model.draft,
    of: location.id,
    named: (field, says) => (field === 'name' ? [t('lc.field.name'), says.name] : [t('lc.field.kind'), stock(`locationKind.${says.kind}`)]),
    onSave: async (typed) => {
      if (!actions?.onSave) return false
      setBusy(true)
      const answer = await actions.onSave({ name: typed.name.trim(), kind: typed.kind })
      setBusy(false)
      setRefusal(answer === 'changed' ? null : answer)
      return answer === null
    },
  })
  const { setDraft } = form
  const draft = form.draft ?? saved
  const changes = editChanges(saved, draft)
  const problem = editProblem(draft)

  const save = () => {
    if (!actions?.onSave || busy || problem || changes === 0) return
    form.save()
  }

  const fields: { label: string; value: ReactNode; hint?: ReactNode }[] = [
    { label: t('lc.field.code'), value: <span className="fw-lc-code">{location.code}</span>, hint: t('lc.record.codeFixed') },
    { label: t('lc.field.parent'), value: parent ? <Link className="fw-stock-link" href={parentHref}>{`${parent.code} · ${parent.name}`}</Link> : t('lc.new.top', { site: siteName }) },
    { label: t('lc.record.where'), value: path }, // owr-b-22b (B3): the path that left the band
  ]
  return (
    <Card padded>
      <div className="fw-lc-card">
        <h2 className="fw-lc-card-title">{t('lc.record.placeTitle')}</h2>
        <KeyValue dense labelCase="sentence" items={fields} />
        {editable && (
          <Button size="sm" onClick={onMove} className="fw-lc-inline-button">
            <ArrowLeftRight size={13} aria-hidden /> {t('lc.menu.move')}
          </Button>
        )}
        {editable ? (
          <form
            className="fw-lc-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              save()
            }}
          >
            {refusal && !refusal.field && <Banner tone="danger" title={t(refusal.key)} />}
            <div className="fw-lc-pair">
              <Field className="fw-lc-whole" label={t('lc.field.name')} required error={problem ? t(problem) : refusal?.field === 'name' ? t(refusal.key) : undefined}>
                <Input value={draft.name} maxLength={120} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} />
              </Field>
              <Field label={t('lc.field.kind')} hint={kindFixed(location.kind) ? w('wd.loc.record.kindFixed') : undefined}>
                <Select value={draft.kind} disabled={kindFixed(location.kind)} onChange={(event) => setDraft((current) => ({ ...current, kind: event.target.value as LocationKind }))}>
                  {/* B-W2b-327: an outside or transit place stays one, nothing turns into one, a pick face holds no places. */}
                  {retypeKinds(location.kind, children, location.parentId !== null).map((entry) => (
                    <option key={entry.kind} value={entry.kind} disabled={entry.held}>
                      {stock(`locationKind.${entry.kind}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {changes > 0 ? (
              <SaveBar
                count={changes}
                save={t('lc.save.save')}
                held={busy ? t('lc.busy') : problem ? t(problem) : null}
                busy={busy}
                onDiscard={() => {
                  form.discard()
                  setRefusal(null)
                }}
                onSave={save}
              />
            ) : (
              <p className="fw-stock-sub" role="status">
                {model.savedAt ? t('lc.save.saved', { time: formatTime(model.savedAt, { locale, timeZone: model.timeZone }) }) : t('lc.save.allSaved')}
              </p>
            )}
          </form>
        ) : (
          <KeyValue
            dense
            labelCase="sentence"
            items={[
              { label: t('lc.field.name'), value: location.name },
              { label: t('lc.field.kind'), value: stock(`locationKind.${location.kind}`) },
            ]}
          />
        )}
        {!model.can.manage && <p className="fw-lc-note">{t('lc.held.noManage')}</p>}
      </div>
    </Card>
  )
}

function StockTab({ model, actions, site, location }: { model: LocationRecordModel; actions?: LocationRecordActions; site: SiteLocations; location: LocationView }) {
  const t = useT('warehouse-locations')
  const stock = useT('stock')
  const locale = useLocale()
  const unit = (uom: Uom) => stock(`uom.${uom}`)
  const overview = model.stock.value
  const rows = useMemo(() => (overview ? recordStockRows(overview, location.id, site.locations, model.includeInside) : null), [overview, location.id, site.locations, model.includeInside])
  const rowId = (row: StockRow) => `${row.location.id}|${row.item.id}|${row.colour?.id ?? ''}|${row.lot?.id ?? ''}|${row.hide?.id ?? ''}`

  const columns = useMemo<ColDef<StockRow>[]>(() => {
    const MaterialCell = ({ data }: ICellRendererParams<StockRow>) =>
      data ? (
        <span className="fw-stock-cell">
          <span className="fw-stock-ellipsis">{`${data.item.code} · ${data.item.name}`}</span>
          <span className="fw-stock-sub">{data.colour ? `${data.colour.code} ${data.colour.name}` : '—'}</span>
        </span>
      ) : null
    const LotCell = ({ data }: ICellRendererParams<StockRow>) => {
      if (!data) return null
      if (!data.lot && !data.hide) return <span className="fw-stock-sub">{t('lc.stock.noLot')}</span>
      return (
        <span className="fw-stock-cell">
          {data.lot ? (
            <Link className="fw-stock-link" href={`${model.prefix}${recordAddress({ type: 'Lot', id: data.lot.id, label: data.lot.code }, OFFICE_PAGES)}`}>
              {data.lot.code}
            </Link>
          ) : null}
          {data.hide ? (
            <Link className="fw-stock-link fw-stock-sub" href={`${model.prefix}${recordAddress({ type: 'Hide', id: data.hide.id, label: data.hide.code }, OFFICE_PAGES)}`}>
              {data.hide.code}
            </Link>
          ) : null}
        </span>
      )
    }
    const PlaceCell = ({ data }: ICellRendererParams<StockRow>) =>
      data ? (
        <Link className="fw-stock-link" href={`${model.prefix}/warehouse/locations/${encodeURIComponent(data.location.id)}`}>
          {data.location.code}
        </Link>
      ) : null
    const QualityCell = ({ data }: ICellRendererParams<StockRow>) => (data?.lot ? <Pill tone={QUALITY_TONE[data.lot.qualityStatus]}>{stock(`quality.${data.lot.qualityStatus}`)}</Pill> : <span className="fw-stock-sub">—</span>)
    const OnHandCell = ({ data }: ICellRendererParams<StockRow>) =>
      data ? (
        <Link
          className="fw-stock-link fw-stock-num"
          title={t('lc.stock.toMoves')}
          href={movesHref(model.prefix, { siteId: data.siteId, itemId: data.item.id, itemColourId: data.colour?.id, lotId: data.lot?.id, hideId: data.hide?.id, locationId: data.location.id, why: true })}
        >
          {`${quantity(data.onHand, locale)} ${unit(data.item.baseUom)}`}
        </Link>
      ) : null
    const number = (pick: (row: StockRow) => string) => ({ data }: ICellRendererParams<StockRow>) => (data ? <span className="fw-stock-num">{`${quantity(pick(data), locale)} ${unit(data.item.baseUom)}`}</span> : null)
    const ValueCell = ({ data }: ICellRendererParams<StockRow>) => (data ? <span className="fw-stock-num">{money(data.value ?? null, currencyOf(overview, data.item.id), locale)}</span> : null)
    return [
      { colId: 'material', headerName: t('lc.stock.col.material'), minWidth: 220, flex: 1.8, cellRenderer: MaterialCell },
      { colId: 'lot', headerName: t('lc.stock.col.lot'), minWidth: 150, flex: 1, cellRenderer: LotCell },
      ...(model.includeInside ? [{ colId: 'place', headerName: t('lc.stock.col.place'), minWidth: 130, flex: 0.8, cellRenderer: PlaceCell } satisfies ColDef<StockRow>] : []),
      { colId: 'quality', headerName: t('lc.stock.col.quality'), minWidth: 120, flex: 0.7, cellRenderer: QualityCell },
      { colId: 'onHand', headerName: t('lc.stock.col.onHand'), minWidth: 120, flex: 0.8, type: 'rightAligned', cellRenderer: OnHandCell },
      { colId: 'held', headerName: t('lc.stock.col.held'), minWidth: 110, flex: 0.7, type: 'rightAligned', cellRenderer: number((row) => row.held) },
      { colId: 'available', headerName: t('lc.stock.col.available'), minWidth: 110, flex: 0.7, type: 'rightAligned', cellRenderer: number((row) => row.available) },
      ...(model.can.cost ? [{ colId: 'value', headerName: stock('money.value'), minWidth: 110, flex: 0.7, type: 'rightAligned', cellRenderer: ValueCell } satisfies ColDef<StockRow>] : []),
    ]
  }, [t, stock, locale, model.prefix, model.includeInside, model.can.cost, overview])

  const totals = rows ? unitTotals(sumPerUnit(rows, (row) => ({ uom: row.item.baseUom, quantity: row.onHand })), unit, locale) : '—'
  const inside = site.locations.some((entry) => entry.parentId === location.id)
  return (
    <ListFrame<StockRow>
      label={t('lc.stock.tableLabel', { code: location.code })}
      rows={model.stock.problem ? [] : rows}
      rowId={rowId}
      columns={columns}
      count={rows ? t('lc.stock.count', { count: rows.length, totals }) : '—'}
      tools={
        inside ? (
          <label className="fw-lc-switch">
            <Toggle size="sm" checked={model.includeInside} onChange={(next) => actions?.onIncludeInside?.(next)} aria-label={t('lc.stock.includeInside')} />
            <span>{t('lc.stock.includeInside')}</span>
          </label>
        ) : undefined
      }
      updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
      state={rows && rows.length === 0 && !model.stock.problem ? <EmptyState icon={<Boxes size={22} aria-hidden />} title={t('lc.stock.nothingHere')} description={inside && !model.includeInside ? t('lc.stock.tryInside') : undefined} /> : undefined}
    />
  )
}

'use client'

import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { ChartGantt, Download, Info, MoreHorizontal, ShieldOff } from 'lucide-react'
import { capacityTiles } from '@nexus/factory-domain/planning/capacity/load'
import { workshopTiles } from '@nexus/factory-domain/planning/subcontract-capacity/rules'
import { CAPACITY_FILTERS } from '@nexus/factory-domain/views/filters/lists/planning'
import { Banner, Card, DetailPopover, EmptyState, Menu, MetricStrip } from '@nexus/ui/components'
import { SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { LoadBar } from '@nexus/ui/patterns/planning-board/index'
import { Button, SegmentedControl, Select, Skeleton, Tag } from '@nexus/ui/primitives'
import { DateField, Modal } from '../../../../lib/i18n/ds-parts'
import { listFilter } from '../../../../list-frame/filters/model'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../list-frame/model'
import { formatDateTime } from '../../../../lib/i18n/format'
import { INTL_LOCALE } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { BOARD_KIT_NAMESPACE, useBoardWords } from '../../../_shared/planning-board/words'
import { CAPACITY_BUCKETS, type CapacityCell, type CapacityLane } from '../api'
import type { WorkshopCell, WorkshopLine } from '../depth/api'
import { DEPTH_NAMESPACE, laneChoices, parseWorkshopKey, proposedWords, rowsOf, todayWorkshopCell, underBar, workshopCellKey, workshopHowWords, workshopRowEnd, workshopRowWords, type CapacityRow, type Words as DepthWords } from '../depth/model'
import { pieceLoadWords } from '../../allocation/depth/model'
import { boardHref, bucketLabel, calendarHref, cellKeyOf, dayWords, howWords, laneEnd, laneNotes, minutesText, NAMESPACE, queryOf, TILE_IDS, todayCell, withFrom, type Words } from '../model'
import type { CapacityActions, CapacityModel } from '../view-model'
import { CellDetail } from './CellDetail'
import { HeatCellDetail, LoadHeatmap, WorkshopCellDetail } from './LoadHeatmap'
import { KeyText } from '../../../../lib/keys/keys'
import '../capacity.css'

export type { CapacityActions, CapacityModel } from '../view-model'

/**
 * SCR-123 — Planning › Capacity & load (design planning.capacity, a report): the band (site, the period with two dates,
 * Day / Week / Month, as of; Open planning board in a window of its own; ⋯ Export, Print, Capacity settings, keys), the
 * tiles Capacity at a glance (each filters the table: lanes over 100 % this week, free minutes in the next four weeks,
 * the most loaded lane), and Load against capacity on the shared list frame: one row per line and work centre, one
 * column per bucket with the DS LoadBar (booked of available minutes, the percent, over capacity said in words) — the
 * bar opens the bucket's orders (DetailModal, J / K across cells), the ⓘ beside it says how the capacity is made — then
 * the whole period and the row end (efficiency used, people, shift pattern). The lane's name opens the board on it.
 */
export function CapacityView({ model, actions }: { model: CapacityModel; actions?: CapacityActions }) {
  return (
    <WithMessages namespaces={[NAMESPACE, BOARD_KIT_NAMESPACE, 'lists', DEPTH_NAMESPACE]}>
      <CapacityScreen model={model} actions={actions} />
    </WithMessages>
  )
}

function CapacityScreen({ model, actions }: { model: CapacityModel; actions?: CapacityActions }) {
  const t = useT(NAMESPACE)
  const td = useT(DEPTH_NAMESPACE)
  const locale = useLocale()
  const words: Words = useMemo(() => ({ t, locale }), [t, locale])
  const depth: DepthWords = useMemo(() => ({ t: td, locale }), [td, locale])
  const kit = useBoardWords()
  const pieceWords = useMemo(() => ({ ...kit.load, ...pieceLoadWords(td) }), [kit.load, td])
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  useEffect(() => setSelected(model.selected ?? []), [model.selected])

  const data = model.capacity.status === 'ready' ? model.capacity.value : null
  const subs = model.subcontractors?.status === 'ready' ? model.subcontractors.value : null
  // N33: the bar over the lanes and the workshop lines; the tiles count what is under it, a tile then opens the rows it counted.
  const bar = listFilter(CAPACITY_FILTERS, { term: model.controls.f, onTerm: (f) => actions?.onFilter?.(f), words: {}, own: useMemo(() => laneChoices(data, subs), [data, subs]) })
  const under = useMemo(() => (data ? underBar(data, subs, model.controls.f) : null), [data, subs, model.controls.f])
  const own = useMemo(() => under && capacityTiles(under.own.lanes), [under])
  const subTiles = under?.workshops ? workshopTiles(under.workshops.lanes) : null
  const rows = useMemo(() => (under ? rowsOf(under.own, under.workshops, model.controls.tile) : null), [under, model.controls.tile])
  const lanes = useMemo(() => (rows ? rows.flatMap((row) => (row.kind === 'lane' ? [row.lane] : [])) : null), [rows])
  const workshopLines = useMemo(() => (rows ? rows.flatMap((row) => (row.kind === 'workshop' ? [row.line] : [])) : []), [rows])
  const rowsKey = rows?.map((row) => row.key).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((key) => rowsKey.includes(key))), [rowsKey])
  const picked = (rows ?? []).filter((row) => selected.includes(row.key)).map((row) => (row.kind === 'lane' ? { kind: row.lane.kind, id: row.lane.id } : { kind: 'WORKSHOP' as const, id: row.line.id }))

  if (!model.canView) {
    return (
      <div className="fw-pc">
        <Card padded>
          <EmptyState icon={<ShieldOff size={24} aria-hidden />} title={t('noAccess.title')} description={t('noAccess.body')} />
        </Card>
      </div>
    )
  }

  const sites = model.sites.status === 'ready' ? model.sites.value : []
  const site = sites.find((entry) => entry.id === model.siteId) ?? null
  const ownKeys: ListKey[] = [{ keys: ['Enter'], does: t('keys.cell') }]
  const shownFrom = model.controls.from ?? data?.from ?? ''
  const shownTo = model.controls.to ?? data?.to ?? ''
  const cellHref = (key: string) => `${model.prefix}/planning/capacity?${queryOf({ ...model.controls, cell: key })}`

  const WorkshopNameCell = (line: WorkshopLine) => (
    <span className="fw-pc-cell">
      <a className="fw-pc-link fw-pc-ellipsis" href={boardHref(model.prefix, model.siteId, [{ kind: 'WORKSHOP', id: line.id }], data?.from)} target="_blank" rel="noreferrer" title={t('lane.toBoard', { lane: line.name })}>
        {line.name}
      </a>
      <span className="fw-pc-cell-sub fw-pc-ellipsis">{workshopRowWords(line, depth)}</span>
    </span>
  )
  const LaneCell = ({ data: row }: ICellRendererParams<CapacityRow>) => {
    if (!row) return null
    if (row.kind === 'workshop') return WorkshopNameCell(row.line)
    const lane = row.lane
    const notes = laneNotes(lane, words)
    return (
      <span className="fw-pc-cell">
        <a className="fw-pc-link fw-pc-ellipsis" href={boardHref(model.prefix, model.siteId, [lane], data?.from)} target="_blank" rel="noreferrer" title={t('lane.toBoard', { lane: lane.name })}>
          {lane.name}
        </a>
        <span className="fw-pc-cell-sub fw-pc-ellipsis">
          {lane.code} · {t(`kind.${lane.kind}`)}
          {lane.kind === 'WORK_CENTRE' && lane.workCentreKind ? ` · ${lane.workCentreKind}` : ''}
        </span>
        {notes.length > 0 && (
          <span className="fw-pc-cell-sub fw-pc-ellipsis" title={notes.join(' · ')}>
            {notes.join(' · ')}
          </span>
        )}
      </span>
    )
  }
  const LoadCell = (lane: CapacityLane, cell: CapacityCell | undefined, bucketName: string) => {
    if (!cell) return <span className="fw-pc-cell-sub">—</span>
    const key = cellKeyOf(lane, cell.key)
    const label = t('cell.title', { lane: lane.name, bucket: bucketName })
    const open = (event: MouseEvent<HTMLAnchorElement>) => {
      if (!actions?.onCell || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
      event.preventDefault()
      actions.onCell(key)
    }
    return (
      <span className="fw-pc-load">
        <Link className="fw-pc-open" href={cellHref(key)} onClick={open} aria-label={t('cell.open', { what: label })}>
          <LoadBar size="sm" label={label} booked={Number(cell.bookedMinutes)} available={Number(cell.availableMinutes)} words={kit.load} locale={INTL_LOCALE[locale]} />
        </Link>
        <HowPopover lane={lane} cell={cell} label={label} words={words} prefix={model.prefix} siteId={model.siteId} />
      </span>
    )
  }
  const WorkshopLoadCell = (line: WorkshopLine, cell: WorkshopCell | undefined, bucketName: string) => {
    if (!cell) return <span className="fw-pc-cell-sub">—</span>
    const key = workshopCellKey(line, cell.key)
    const label = t('cell.title', { lane: line.name, bucket: bucketName })
    const proposed = proposedWords(line, cell, depth)
    const open = (event: MouseEvent<HTMLAnchorElement>) => {
      if (!actions?.onCell || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
      event.preventDefault()
      actions.onCell(key)
    }
    return (
      <span className="fw-pc-load">
        <span className="fw-pc-cell">
          <Link className="fw-pc-open" href={cellHref(key)} onClick={open} aria-label={t('cell.open', { what: label })}>
            <LoadBar size="sm" label={label} booked={Number(cell.booked)} available={cell.available === null ? undefined : Number(cell.available)} words={line.unit === 'PIECES' ? pieceWords : kit.load} locale={INTL_LOCALE[locale]} />
          </Link>
          {proposed ? <span className="fw-pc-cell-sub fw-pc-ellipsis">{proposed}</span> : null}
        </span>
        <WorkshopHowPopover line={line} cell={cell} label={label} words={depth} />
      </span>
    )
  }
  const OverallCell = ({ data: row }: ICellRendererParams<CapacityRow>) => {
    if (!row) return null
    if (row.kind === 'workshop') {
      const line = row.line
      return (
        <span className="fw-pc-load">
          <span className="fw-pc-open">
            <LoadBar size="sm" label={t('col.overallOf', { lane: line.name })} booked={Number(line.overall.booked)} available={line.overall.available === null ? undefined : Number(line.overall.available)} words={line.unit === 'PIECES' ? pieceWords : kit.load} locale={INTL_LOCALE[locale]} />
          </span>
        </span>
      )
    }
    const lane = row.lane
    return (
      <span className="fw-pc-load">
        <span className="fw-pc-open">
          <LoadBar size="sm" label={t('col.overallOf', { lane: lane.name })} booked={Number(lane.overall.bookedMinutes)} available={Number(lane.overall.availableMinutes)} words={kit.load} locale={INTL_LOCALE[locale]} />
        </span>
      </span>
    )
  }
  const EndCell = ({ data: row }: ICellRendererParams<CapacityRow>) => {
    if (!row) return null
    if (row.kind === 'workshop') {
      const end = workshopRowEnd(row.line, data?.today ?? '', depth)
      return (
        <span className="fw-pc-cell" title={end.full}>
          <span className="fw-pc-ellipsis">{end.main}</span>
          <span className="fw-pc-cell-sub fw-pc-ellipsis">{end.full}</span>
        </span>
      )
    }
    const lane = row.lane
    const end = laneEnd(lane, words)
    return (
      <span className="fw-pc-cell" title={end.full}>
        <span className="fw-pc-ellipsis">{end.efficiency}</span>
        <span className="fw-pc-cell-sub fw-pc-ellipsis">{end.people}</span>
        <span className="fw-pc-cell-sub fw-pc-ellipsis">{end.pattern}</span>
      </span>
    )
  }

  const columns: ColDef<CapacityRow>[] = [
    // owr-gh-s2-s4v-planning (visual review V09-P04): a week's head "Wk 53 · 28 Dec–3 Jan" whole with its ⋮ (180, was 150: "…3 J…"); the
    // room for four weeks comes from Lane (its "ASM · Work centre · ASSEMBLY" fits 204) and Whole period: 1,264 of the card's 1,267 px
    { colId: 'lane', headerName: t('col.lane'), minWidth: 204, flex: 1.4, pinned: 'left', cellRenderer: LaneCell },
    ...(data?.buckets ?? []).map((bucket) => {
      const name = bucketLabel(bucket, words)
      return {
        colId: `b:${bucket.key}`,
        headerName: name,
        headerTooltip: t('col.bucketTip', { bucket: name }),
        minWidth: bucket.kind === 'DAY' ? 128 : bucket.kind === 'WEEK' ? 180 : 150,
        flex: 1,
        sortable: false,
        cellRenderer: ({ data: row }: ICellRendererParams<CapacityRow>) =>
          !row ? null : row.kind === 'lane' ? LoadCell(row.lane, row.lane.cells.find((cell) => cell.key === bucket.key), name) : WorkshopLoadCell(row.line, row.line.cells.find((cell) => cell.key === bucket.key), name),
      } satisfies ColDef<CapacityRow>
    }),
    { colId: 'overall', headerName: t('col.overall'), minWidth: 140, flex: 1, sortable: false, cellRenderer: OverallCell },
    { colId: 'end', headerName: t('col.end'), minWidth: 200, flex: 1.1, sortable: false, cellRenderer: EndCell },
  ]

  let state: ReactNode = undefined
  if (model.capacity.status === 'error') {
    const period = model.capacity.problem.startsWith('period.')
    state = <EmptyState title={t(period ? 'error.periodTitle' : 'error.title')} description={t(model.capacity.problem)} action={period ? undefined : <Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  } else if (data && data.lanes.length === 0) {
    state = (
      <EmptyState
        title={t('empty.title')}
        description={t('empty.body')}
        action={
          <Button size="sm" asChild>
            <Link href={`${model.prefix}/planning/settings?tab=efficiency`}>{t('empty.settings')}</Link>
          </Button>
        }
      />
    )
  } else if (rows && rows.length === 0 && model.controls.tile) {
    state = <EmptyState title={t('empty.tileTitle')} description={bar.term ? t('empty.underFilters') : model.controls.tile === 'subs' ? td('cp.empty.subs') : t(`empty.tile.${model.controls.tile}`)} action={<Button size="sm" onClick={() => actions?.onClear?.()}>{t('common.clearFilters')}</Button>} />
  }

  const most = own?.mostLoadedThisWeek ?? null
  const mostLane = most && data ? data.lanes.find((lane) => lane.kind === most.kind && lane.id === most.id) : null
  const tiles = TILE_IDS.map((id) => {
    if (id === 'subs') {
      // Design tiles#1 (W2b): "Subcontractors over their capacity"; '—' until known, never 0.
      const value = subTiles ? String(subTiles.subcontractorsOverThisWeek) : '—'
      const hint = subTiles ? td('cp.tile.hint', { count: subTiles.workshopsWithoutCapacity }) : model.subcontractors?.status === 'error' ? td('cp.tile.error') : undefined
      return { label: td('cp.tile.label'), value, hint, onClick: () => actions?.onTile?.(model.controls.tile === id ? null : id), active: model.controls.tile === id }
    }
    const value = !own
      ? '—'
      : id === 'over'
        ? String(own.lanesOverThisWeek)
        : id === 'free'
          ? t('tile.minutes', { minutes: minutesText(own.freeMinutesNext4Weeks.lines, locale) })
          : most
            ? t('tile.mostValue', { lane: mostLane?.name ?? most.code, pct: minutesText(most.loadPct, locale) })
            : '—'
    const hint = id !== 'free' ? t(`tile.hint.${id}`) : own ? t('tile.hint.free', { minutes: minutesText(own.freeMinutesNext4Weeks.workCentres, locale) }) : undefined
    return { label: t(`tile.${id}`), value, hint, onClick: () => actions?.onTile?.(model.controls.tile === id ? null : id), active: model.controls.tile === id }
  })
  const cellOpen = model.controls.cell && data ? model.controls.cell : null
  const workshopOpen = cellOpen && parseWorkshopKey(cellOpen) ? cellOpen : null

  return (
    <div className="fw-pc">
      <div className="fw-pc-head">
        <span className="fw-pc-status" role="status">
          {model.capacity.status === 'loading' ? <Skeleton width={160} height={18} /> : data ? t('page.asOf', { time: formatDateTime(data.asOf, { locale, timeZone: data.site.timeZone }) }) : null}
          {' · '}
          {t(`live.${model.live}`)}
        </span>
        <span className="fw-pc-inline fw-pc-actions">
          {sites.length > 1 && (
            <Select size="sm" aria-label={t('page.site')} value={model.siteId ?? ''} onChange={(event) => actions?.onSite?.(event.target.value)}>
              {sites.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.code} · {entry.name}
                </option>
              ))}
            </Select>
          )}
          {sites.length === 1 && site && <span className="fw-pc-hint">{t('page.siteOne', { site: `${site.code} · ${site.name}` })}</span>}
          <span className="fw-pc-inline">
            <span className="fw-pc-date">
              <DateField whenLeft clearable={false} value={shownFrom} onChange={(value) => value && actions?.onPeriod?.(withFrom(model.controls, value, data ? { from: data.from, to: data.to } : null))} locale={INTL_LOCALE[locale]} ariaLabel={t('page.from')} />
            </span>
            <span className="fw-pc-hint">–</span>
            <span className="fw-pc-date">
              <DateField whenLeft clearable={false} value={shownTo} min={shownFrom || undefined} onChange={(value) => value && actions?.onPeriod?.({ from: shownFrom || null, to: value })} locale={INTL_LOCALE[locale]} ariaLabel={t('page.to')} />
            </span>
          </span>
          <SegmentedControl size="sm" ariaLabel={t('page.bucket')} value={model.controls.bucket} onChange={(value) => actions?.onBucket?.(value as (typeof CAPACITY_BUCKETS)[number])} options={CAPACITY_BUCKETS.map((bucket) => ({ value: bucket, label: t(`bucket.${bucket}`) }))} />
          <Button size="sm" asChild>
            <a href={boardHref(model.prefix, model.siteId, [], data?.from)} target="_blank" rel="noreferrer">
              <ChartGantt size={13} aria-hidden /> {t('page.board')}
            </a>
          </Button>
          <Menu
            label={<MoreHorizontal size={16} aria-hidden />}
            align="right"
            triggerProps={{ 'aria-label': t('page.more') }}
            items={[
              { id: 'export', label: t('page.export'), onSelect: () => actions?.onExport?.((rows ?? []).map((row) => row.key)), disabled: !rows || rows.length === 0 },
              { id: 'print', label: t('page.print'), onSelect: () => actions?.onPrint?.(), disabled: !data },
              { id: 'settings', label: t('page.settings'), href: `${model.prefix}/planning/settings?${model.siteId ? `site=${encodeURIComponent(model.siteId)}&` : ''}tab=efficiency` },
              { id: 'keys', label: t('page.keys'), onSelect: () => actions?.onKeys?.() },
            ]}
          />
        </span>
      </div>
      {data && (
        <p className="fw-pc-print">
          {t('page.printHead', { site: `${data.site.code} · ${data.site.name}`, from: dayWords(data.from, locale), to: dayWords(data.to, locale), bucket: t(`bucket.${model.controls.bucket}`) })}
        </p>
      )}

      {model.sites.status === 'ready' && sites.length === 0 && <Banner tone="info" title={t('page.noSites')} />}
      {data && data.workOrdersWithoutLine > 0 && <Banner tone="info" title={t('page.withoutLine', { count: data.workOrdersWithoutLine })} />}
      {data && model.subcontractors?.status === 'error' && (
        <Banner tone="warning" title={td('cp.subs.errorTitle')}>
          {td('cp.subs.errorBody')}{' '}
          <Button size="sm" variant="quiet" onClick={() => actions?.onRetrySubcontractors?.()}>
            {t('common.retry')}
          </Button>
        </Banner>
      )}

      <section aria-label={t('tile.title')}>
        <MetricStrip metrics={tiles} />
      </section>

      <ListFrame<CapacityRow>
        label={t('list.label')}
        rows={state ? [] : rows}
        rowId={(row) => row.key}
        columns={columns}
        count={rows ? (workshopLines.length > 0 ? td('cp.count', { lanes: String(lanes?.length ?? 0), workshops: String(workshopLines.length), count: rows.length }) : t('list.count', { count: rows.length })) : '—'}
        tools={model.controls.tile ? <Tag tone="info">{model.controls.tile === 'subs' ? td('cp.tile.label') : t(`tile.${model.controls.tile}`)}</Tag> : undefined}
        selection={{
          selected,
          onChange: setSelected,
          actions: (
            <>
              <Button size="sm" variant="primary" asChild>
                <a href={boardHref(model.prefix, model.siteId, picked, data?.from)} target="_blank" rel="noreferrer" aria-label={t('bulk.board', { count: picked.length })}>
                  <ChartGantt size={13} aria-hidden /> <SelectionLabel>{t('bulk.board', { count: picked.length })}</SelectionLabel>
                </a>
              </Button>
              <Button size="sm" aria-label={t('bulk.export', { count: picked.length })} onClick={() => actions?.onExport?.((rows ?? []).filter((row) => selected.includes(row.key)).map((row) => row.key))}>
                <Download size={13} aria-hidden /> <SelectionLabel>{t('bulk.export', { count: picked.length })}</SelectionLabel>
              </Button>
            </>
          ),
        }}
        rowKind="media"
        filter={bar}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        keys={ownKeys}
        onHelp={() => actions?.onKeys?.()}
        onOpen={(row) => {
          if (row.kind === 'workshop') {
            const cell = data ? (todayWorkshopCell(row.line, data.today) ?? row.line.cells[0]) : null
            if (cell) actions?.onCell?.(workshopCellKey(row.line, cell.key))
            return
          }
          const cell = data ? (todayCell(row.lane, data.today) ?? row.lane.cells[0]) : null
          if (cell) actions?.onCell?.(cellKeyOf(row.lane, cell.key))
        }}
        state={state}
        focusRow={model.focusRow}
        keysOpen={model.keysOpen}
      />
      <p className="fw-pc-hint">{t('list.note')}</p>
      {workshopLines.length > 0 ? <p className="fw-pc-hint">{td('cp.note')}</p> : null}

      <LoadHeatmap model={model} actions={actions} words={depth} capacityWords={words} />

      {cellOpen && data && !workshopOpen && <CellDetail model={model} actions={actions} data={data} lanes={lanes ?? []} words={words} />}
      {workshopOpen && data && <WorkshopCellDetail model={model} actions={actions} lines={workshopLines.length > 0 ? workshopLines : (subs?.lanes ?? [])} words={depth} capacityWords={words} />}
      {model.controls.heat && <HeatCellDetail model={model} actions={actions} words={depth} capacityWords={words} />}
      {model.dialog?.kind === 'keys' && (
        <Modal open onClose={() => actions?.onCloseDialog?.()} title={t('page.keys')} size="sm">
          <KeysList ownKeys={ownKeys} t={t} />
        </Modal>
      )}
    </div>
  )
}

function KeysList({ ownKeys, t }: { ownKeys: readonly ListKey[]; t: (key: string) => string }) {
  const lists = useT('lists')
  return (
    <ul className="fw-pc-list">
      {listKeys(ownKeys, true).map((entry) => (
        <li key={entry.does}>
          <b><KeyText>{entry.keys.join(' ')}</KeyText></b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
        </li>
      ))}
      <li>
        <b>J K</b> — {t('keys.walk')}
      </li>
    </ul>
  )
}

/** "How this capacity is made" (design pop:how), on the cell's ⓘ: the formula, closed days, the link to the calendar. */
function HowPopover({ lane, cell, label, words, prefix, siteId }: { lane: CapacityLane; cell: CapacityCell; label: string; words: Words; prefix: string; siteId: string | null }) {
  const { t } = words
  const lines = howWords(lane, cell, words)
  const calendar = lane.calendars[0] ?? null
  return (
    <DetailPopover trigger={<Info size={13} aria-hidden />} triggerLabel={t('how.trigger', { what: label, how: lines[0] ?? '' })} label={t('how.title', { what: label })} hoverDelay={0}>
      <div className="fw-pc-how">
        <b>{t('how.title', { what: label })}</b>
        <ul className="fw-pc-list">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {calendar ? (
          <Link className="fw-pc-link" href={calendarHref(prefix, siteId, calendar.id)}>{t('how.calendar', { name: calendar.name })}</Link>
        ) : (
          <span className="fw-pc-hint">{t('how.noCalendar')}</span>
        )}
      </div>
    </DetailPopover>
  )
}

/** "How this capacity is made" for a workshop cell: its weekly capacity, the open and closed weekdays, what is booked and proposed. */
function WorkshopHowPopover({ line, cell, label, words }: { line: WorkshopLine; cell: WorkshopCell; label: string; words: DepthWords }) {
  const { t } = words
  const lines = workshopHowWords(line, cell, words)
  return (
    <DetailPopover trigger={<Info size={13} aria-hidden />} triggerLabel={t('cp.how.trigger', { what: label, how: lines[0] ?? '' })} label={t('cp.how.title', { what: label })} hoverDelay={0}>
      <div className="fw-pc-how">
        <b>{t('cp.how.title', { what: label })}</b>
        <ul className="fw-pc-list">
          {lines.map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ul>
      </div>
    </DetailPopover>
  )
}

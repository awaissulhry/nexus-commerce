'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ClipboardCheck, MoreHorizontal, PackageCheck, RotateCcw } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, Tabs } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Tag } from '@nexus/ui/primitives'
import { faultOfNote } from '@nexus/factory-domain/quality/final/tiles'
import { formatDate, formatDateTime, formatTime } from '../../../../lib/i18n/format'
import type { Locale } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { StoreThumbnail } from '../../../../lib/store-address/StoreThumbnail'
import { dash, Freshness, NoticeBanner, PageHead, ReadState } from '../../_shared/parts'
import type { CheckRow, NotGoodRow, ReleasedRow, WaitingRow } from '../api'
import { allOf, CHECK_NS, customerName, customersOf, groupsOf, kindOf, pieceName, sinceOf, SHOW_ALL, TABS, type Group, type Show } from '../model'
import { CheckPane } from './CheckPane'
import { NotGoodDialog, SendBackDialog } from './dialogs'
import type { OnAction, QualityCheckModel } from './model'
import { OutcomeLines } from './Outcome'
import { PagePane, ReleasePane } from './ReleasePane'
import '../check.css'

/**
 * Quality › Quality check: one check for one suit, and the same press releases it. Waiting has the list at the left and the baskets chosen
 * at the right (on a phone one under the other); Not good and Released are lists. View only: the page loads, signs and sends.
 */
export function QualityCheckView({ model, onAction }: { readonly model: QualityCheckModel; readonly onAction: OnAction }) {
  const t = useT(CHECK_NS)
  const checks = model.checks.value
  const counts = { waiting: checks?.waiting.length ?? null, notGood: checks?.notGood.length ?? null, released: null }
  return (
    <div className="fw-q">
      <PageHead
        intro={t('intro')}
        status={<Freshness asOf={checks?.asOf ?? null} live={model.live} />}
        actions={
          <>
            <Button size="sm" asChild>
              <Link href={`${model.prefix}/quality/inspections`}>{t('allChecks')}</Link>
            </Button>
            {model.mayStock ? (
              <Button size="sm" asChild>
                <Link href={`${model.prefix}/warehouse/stock?show=hold`}>{t('onHold')}</Link>
              </Button>
            ) : null}
            <Button size="sm" asChild>
              <Link href={`${model.prefix}/quality/inspections?new=1&kind=delivery`}>
                <PackageCheck size={14} aria-hidden /> {t('delivery')}
              </Link>
            </Button>
          </>
        }
      />
      <NoticeBanner notice={model.notice} namespace={CHECK_NS} onDismiss={() => onAction({ type: 'dismiss' })} />
      {model.outcome ? <OutcomeLines outcome={model.outcome} prefix={model.prefix} labelAct={model.labelAct} paperAct={model.paperAct} may={model.mayLabel} onDismiss={() => onAction({ type: 'dismiss' })} /> : null}
      {model.labelsOwed ?? null}
      <Card>
        <div className="fw-qc-tabs">
          <Tabs ariaLabel={t('title')} tabs={TABS.map((id) => ({ id, label: t(`tab.${id}`), count: counts[id] }))} active={model.tab} onChange={(id) => onAction({ type: 'tab', tab: id as QualityCheckModel['tab'] })} overflow="scroll" />
        </div>
        {checks === null ? (
          <ReadState problem={model.checks.problem} loading onRetry={() => onAction({ type: 'retry' })} />
        ) : (
          <>
            {checks.more ? <Banner tone="info">{t('more')}</Banner> : null}
            {model.tab === 'waiting' ? <WaitingTab model={model} rows={checks.waiting} onAction={onAction} /> : null}
            {model.tab === 'notGood' ? <NotGoodTab model={model} rows={checks.notGood} /> : null}
            {model.tab === 'released' ? <ReleasedTab model={model} rows={checks.released} onAction={onAction} /> : null}
          </>
        )}
      </Card>
      <NotGoodDialog model={model} onAction={onAction} />
      <SendBackDialog model={model} onAction={onAction} />
    </div>
  )
}

// ---- Waiting ----------------------------------------------------------------------------------------------------------------------

function WaitingTab({ model, rows, onAction }: { readonly model: QualityCheckModel; readonly rows: readonly WaitingRow[]; readonly onAction: OnAction }) {
  const t = useT(CHECK_NS)
  if (rows.length === 0) return <EmptyState icon={<ClipboardCheck size={24} aria-hidden />} title={t('empty.waiting')} description={t('empty.waitingBody')} />
  const chosen = rows.filter((row) => model.chosen.includes(row.bundleId))
  const kind = chosen[0] ? kindOf(chosen[0]) : null
  return (
    <div className="fw-qc-split">
      <WaitingList model={model} rows={rows} onAction={onAction} />
      <section className="fw-qc-pane" aria-label={t('pane.label')}>
        {kind === 'CHECK' ? <CheckPane model={model} rows={chosen} onAction={onAction} /> : null}
        {kind === 'RELEASE' ? <ReleasePane model={model} rows={chosen} onAction={onAction} /> : null}
        {kind === 'PAGE' ? <PagePane model={model} row={chosen[0]!} /> : null}
        {kind === null ? <p className="fw-q-hint fw-qc-pick">{t('pane.pick')}</p> : null}
      </section>
    </div>
  )
}

const sameShow = (a: Show, b: Show): boolean => a.kind === b.kind && (a.kind !== 'customer' || (b.kind === 'customer' && a.code === b.code))

function WaitingList({ model, rows, onAction }: { readonly model: QualityCheckModel; readonly rows: readonly WaitingRow[]; readonly onAction: OnAction }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  const groups = groupsOf(rows, model.show)
  const shown = groups.flatMap((group) => group.rows)
  const all = allOf(shown)
  const whole = all.length > 0 && all.every((id) => model.chosen.includes(id))
  const chips: { readonly show: Show; readonly label: string }[] = [
    { show: SHOW_ALL, label: t('show.all') },
    { show: { kind: 'late' }, label: t('show.late') },
    ...customersOf(rows).map(({ code, name }) => ({ show: { kind: 'customer' as const, code }, label: name })),
  ]
  return (
    <div className="fw-qc-list">
      <div className="fw-qc-show" role="group" aria-label={t('show.label')}>
        <span className="fw-q-hint">{t('show.label')}</span>
        {chips.map((chip) => (
          <FilterChip key={chip.show.kind === 'customer' ? `c:${chip.show.code}` : chip.show.kind} size="md" pressed={sameShow(chip.show, model.show)} onClick={() => onAction({ type: 'show', show: chip.show })}>
            {chip.label}
          </FilterChip>
        ))}
      </div>
      <table className="fw-qc-table">
        <thead>
          <tr>
            <th scope="col" className="fw-qc-tick">
              <Checkbox aria-label={t('col.chooseAll')} checked={whole} disabled={all.length === 0} onChange={() => onAction({ type: 'chooseAll', on: !whole })} />
            </th>
            <th scope="col">{t('col.piece')}</th>
            <th scope="col">{t('col.madeBy')}</th>
            <th scope="col">{t('col.since')}</th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key}>
            <GroupRow group={group} columns={4} />
            {group.rows.map((row) => {
              const on = model.chosen.includes(row.bundleId)
              return (
                <tr key={row.bundleId} className="fw-qc-row" data-on={on ? 'true' : undefined} onClick={() => onAction({ type: 'choose', bundleId: row.bundleId })}>
                  <td className="fw-qc-tick" onClick={(event) => event.stopPropagation()}>
                    <Checkbox aria-label={t('col.choose', { piece: basketNameOf(row.code) })} checked={on} onChange={() => onAction({ type: 'toggle', row })} />
                  </td>
                  <td>
                    <Piece
                      row={row}
                      name={
                        <button type="button" className="fw-qc-name" aria-pressed={on} onClick={(event) => (event.stopPropagation(), onAction({ type: 'choose', bundleId: row.bundleId }))}>
                          {pieceName(row, t('toMeasure'))}
                        </button>
                      }
                    >
                      <RowTags row={row} />
                    </Piece>
                  </td>
                  <td>{row.madeBy.length > 0 ? row.madeBy.join(', ') : dash(row.team)}</td>
                  <td className="fw-q-num">{sinceWords(row.since, model.now, locale, t('yesterday'))}</td>
                </tr>
              )
            })}
          </tbody>
        ))}
      </table>
    </div>
  )
}

function sinceWords(at: string | null, now: Date, locale: Locale, yesterday: string): string {
  const since = sinceOf(at, now)
  if (since.kind === 'none' || !at) return '—'
  return since.kind === 'time' ? formatTime(at, { locale }) : since.kind === 'yesterday' ? yesterday : formatDate(at, { locale })
}

function RowTags({ row }: { readonly row: WaitingRow }) {
  const t = useT(CHECK_NS)
  const kind = kindOf(row)
  return (
    <>
      {row.onHold ? <Tag tone="danger">{t('tag.onHold')}</Tag> : null}
      {row.late ? <Tag tone="warning">{t('tag.late')}</Tag> : null}
      {row.state === 'SECOND_PERSON' ? <Tag tone="info">{t('tag.second')}</Tag> : row.state === 'RELEASE' ? <Tag tone="warning">{t('tag.release')}</Tag> : null}
      {kind === 'PAGE' ? <Tag tone={row.way.why === 'PART' ? undefined : 'warning'}>{t(row.way.why === 'PART' ? 'tag.part' : row.way.why === 'PASSED_CHECK' ? 'tag.release' : row.way.why === 'OLD_RELEASE' ? 'tag.page' : 'tag.final')}</Tag> : null}
    </>
  )
}

function Piece({ row, name, children }: { readonly row: CheckRow; readonly name: ReactNode; readonly children?: ReactNode }) {
  const t = useT(CHECK_NS)
  const sub = [basketNameOf(row.code), ...(row.garments > 1 ? [t('pieces', { count: row.garments })] : row.serials[0] ? [t('serial', { serial: row.serials[0] })] : [])]
  return (
    <span className="fw-qc-piece">
      <StoreThumbnail src={row.picture?.src ?? null} alt="" />
      <span className="fw-qc-text">
        {name}
        <span className="fw-q-hint">{sub.join(' · ')}</span>
        <span className="fw-qc-tags">{children}</span>
      </span>
    </span>
  )
}

function GroupRow({ group, columns }: { readonly group: Group<unknown>; readonly columns: number }) {
  return (
    <tr className="fw-qc-group">
      <th scope="colgroup" colSpan={columns}>
        {[group.customer, group.order].filter(Boolean).join(' · ')}
      </th>
    </tr>
  )
}

// ---- Not good, Released -----------------------------------------------------------------------------------------------------------

function NotGoodTab({ model, rows }: { readonly model: QualityCheckModel; readonly rows: readonly NotGoodRow[] }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  if (rows.length === 0) return <EmptyState title={t('empty.notGood')} description={t('empty.notGoodBody')} />
  return (
    <div className="fw-qc-scroll">
      <table role="table" className="fw-qc-table fw-qc-cards">
        <thead>
          <tr>
            <th scope="col">{t('col.piece')}</th>
            <th scope="col">{t('col.wrong')}</th>
            <th scope="col">{t('col.mending')}</th>
            <th scope="col">{t('col.sentBack')}</th>
          </tr>
        </thead>
        {groupsOf(rows, SHOW_ALL).map((group) => (
          <tbody key={group.key} role="rowgroup">
            <GroupRow group={group} columns={4} />
            {group.rows.map((row) => (
              <tr key={row.bundleId} role="row">
                <td role="cell">
                  <Piece row={row} name={<PieceLink prefix={model.can.bundles ? model.prefix : null} bundleId={row.bundleId} name={pieceName(row, t('toMeasure'))} />} />
                </td>
                <td role="cell">
                  <span className="fw-qc-label">{t('col.wrong')}</span>
                  {dash(row.note ? faultOfNote(row.note, locale) : null)}
                </td>
                <td role="cell">
                  <span className="fw-qc-label">{t('col.mending')}</span>
                  {dash(row.department)}
                </td>
                <td role="cell" className="fw-q-num">
                  <span className="fw-qc-label">{t('col.sentBack')}</span>
                  {sinceWords(row.sentAt, model.now, locale, t('yesterday'))}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  )
}

const PieceLink = ({ prefix, bundleId, name }: { readonly prefix: string | null; readonly bundleId: string; readonly name: string }) =>
  prefix === null ? (
    <span className="fw-qc-strong">{name}</span>
  ) : (
    <Link className="fw-q-name" href={`${prefix}/production/bundles/${encodeURIComponent(bundleId)}`}>
      {name}
    </Link>
  )

function ReleasedTab({ model, rows, onAction }: { readonly model: QualityCheckModel; readonly rows: readonly ReleasedRow[]; readonly onAction: OnAction }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  if (rows.length === 0) return <EmptyState title={t('empty.released')} description={t('empty.releasedBody')} />
  return (
    <div className="fw-qc-scroll">
      <table role="table" className="fw-qc-table fw-qc-cards">
        <thead>
          <tr>
            <th scope="col">{t('col.piece')}</th>
            <th scope="col">{t('col.customer')}</th>
            <th scope="col">{t('col.releasedBy')}</th>
            <th scope="col">{t('col.released')}</th>
            <th scope="col">
              <span className="sr-only">{t('col.acts')}</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => {
            const name = row.code ? basketNameOf(row.code) : row.workOrderNumber
            const detail = `${model.prefix}/quality/inspections?open=${encodeURIComponent(row.releaseId)}`
            return (
              <tr key={row.releaseId} role="row">
                <td role="cell">
                  <span className="fw-qc-text">
                    <span className="fw-qc-strong">{name}</span>
                    <span className="fw-q-hint">{[t('size', { size: row.size }), t('pieces', { count: row.garments }), ...(row.number ? [row.number] : [])].join(' · ')}</span>
                  </span>
                </td>
                <td role="cell">
                  <span className="fw-qc-label">{t('col.customer')}</span>
                  {dash(customerName(row.customer))}
                </td>
                <td role="cell">
                  <span className="fw-qc-label">{t('col.releasedBy')}</span>
                  {dash(row.by)}
                </td>
                <td role="cell" className="fw-q-num">
                  <span className="fw-qc-label">{t('col.released')}</span>
                  {formatDateTime(row.releasedAt, { locale })}
                </td>
                <td role="cell">
                  <span className="fw-q-actions fw-qc-end">
                    {row.undo ? (
                      <Button size="sm" aria-label={t('undoFor', { piece: name })} heldReason={model.busy ? t('held.busy') : null} onClick={() => onAction({ type: 'undo', row })}>
                        <RotateCcw size={14} aria-hidden /> {t('undo')}
                      </Button>
                    ) : null}
                    <Menu
                      align="right"
                      label={<MoreHorizontal size={16} aria-hidden />}
                      triggerProps={{ 'aria-label': t('menuFor', { piece: name }) }}
                      items={[
                        { id: 'open', label: t('openRelease'), href: detail },
                        // Later, with a reason, until it is on a shipment: the release's own window.
                        model.can.reverse ? { id: 'back', label: t('takeBack'), href: detail } : { id: 'back', label: t('takeBack'), disabled: true, description: t('held.noReverse') },
                      ]}
                    />
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

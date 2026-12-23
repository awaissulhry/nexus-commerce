'use client'

import { CalendarClock, Check, HandHelping, Hourglass, Image as ImageIcon, Lock, MoreHorizontal, Plus, Wrench } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { labelOf } from '../../_shared/model'
import { MachineTabs } from '../../_tabs/MachineTabs'
import type { Repair, Repairs } from '../api'
import { isDone, machineName, mayOrder, menuActs, NS, STATE_TONE, whenOf } from '../model'
import { RepairDialogs } from './dialogs'
import type { OnRepairs, RepairsModel } from './model'
import '../repairs.css'

/**
 * Machines & safety › Repairs: one row for one broken machine, from "broken" to "works again", with the next press on the row and the rest
 * behind its dots. A call for help about a machine stands here too until somebody goes. View only.
 */
export function RepairsView({ model, onAction }: { readonly model: RepairsModel; readonly onAction: OnRepairs }) {
  const t = useT(NS)
  const { all, prefix } = model
  const open = all?.repairs.filter((repair) => !isDone(repair)).length ?? null
  const more: MenuItemDef[] = [
    { id: 'queue', label: t('more.queue'), href: `${prefix}/plant/requests?view=all` },
    { id: 'jobs', label: t('more.jobs'), href: `${prefix}/plant/jobs` },
    ...(model.rules ? [{ id: 'rules', label: t('more.rules'), href: `${prefix}/plant/settings` }] : []),
  ]
  return (
    <div className="fw-repair">
      <div className="fw-repair-top">
        <MachineTabs on="repairs" prefix={prefix} tabs={model.tabs} counts={{ repairs: open, checks: all?.tiles.checksDue || null, machines: all?.tiles.machines ?? null }} />
        <div className="fw-repair-acts">
          {all?.may.report ? (
            <Button variant="primary" onClick={() => onAction({ type: 'report' })}>
              <Plus size={14} aria-hidden /> {t('report.open')}
            </Button>
          ) : null}
          <Menu items={more} align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('more.label') }} />
        </div>
      </div>

      {model.problem ? <Banner tone="danger" title={t(model.problem)} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('retry')}</Button>} /> : null}
      {all ? <Tiles tiles={all.tiles} prefix={prefix} /> : null}
      {all?.more ? <Banner tone="info" title={t('many')} /> : null}

      <Card>
        {!all && !model.problem ? (
          <div className="fw-repair-wait" role="status" aria-label={t('loading')}>
            {[0, 1, 2].map((row) => (
              <Skeleton key={row} height={44} />
            ))}
          </div>
        ) : null}
        {all && all.repairs.length === 0 ? <EmptyState icon={<Check size={20} aria-hidden />} title={t('empty.title')} description={t('empty.sub')} /> : null}
        {all && all.repairs.length > 0 ? (
          <ul className="fw-repair-rows">
            <li className="fw-repair-heads" aria-hidden>
              <span>{t('head.machine')}</span>
              <span>{t('head.wrong')}</span>
              <span>{t('head.state')}</span>
              <span />
            </li>
            {all.repairs.map((repair) => (
              <Row key={repair.id} repair={repair} all={all} model={model} onAction={onAction} />
            ))}
          </ul>
        ) : null}
      </Card>
      <RepairDialogs model={model} onAction={onAction} />
    </div>
  )
}

function Tiles({ tiles, prefix }: { readonly tiles: Repairs['tiles']; readonly prefix: string }) {
  const t = useT(NS)
  const shown = [
    ...(tiles.locked > 0 ? [{ id: 'locked', tone: 'danger', icon: Lock, count: tiles.locked, words: t('tile.locked', { count: tiles.locked }), href: null }] : []),
    { id: 'nobodyGoes', tone: tiles.nobodyGoes > 0 ? 'warning' : 'neutral', icon: HandHelping, count: tiles.nobodyGoes, words: t('tile.nobodyGoes', { count: tiles.nobodyGoes }), href: null },
    { id: 'inWork', tone: 'info', icon: Wrench, count: tiles.inWork, words: t('tile.inWork', { count: tiles.inWork }), href: null },
    ...(tiles.checksDue > 0 ? [{ id: 'checksDue', tone: 'warning', icon: CalendarClock, count: tiles.checksDue, words: t('tile.checksDue', { count: tiles.checksDue }), href: `${prefix}/plant/preventive/due` }] : []),
    { id: 'machinesWork', tone: 'success', icon: Check, count: tiles.machinesWork, words: t('tile.machinesWork', { total: tiles.machines }), href: `${prefix}/plant/machines` },
  ]
  return (
    <ul className="fw-repair-tiles">
      {shown.map(({ id, tone, icon: Icon, count, words, href }) => {
        const inside = (
          <>
            <span className="fw-repair-tile-icon">
              <Icon size={18} aria-hidden />
            </span>
            <strong>{count}</strong>
            <span>{words}</span>
          </>
        )
        return (
          <li key={id} data-tone={tone}>
            {href ? (
              <a className="fw-repair-tile" href={href}>
                {inside}
              </a>
            ) : (
              <span className="fw-repair-tile">{inside}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Row({ repair, all, model, onAction }: { readonly repair: Repair; readonly all: Repairs; readonly model: RepairsModel; readonly onAction: OnRepairs }) {
  const t = useT(NS)
  const locale = useLocale()
  const { prefix } = model
  const busy = model.busyId === repair.id
  const first = repair.acts[0] ?? null
  const place = [repair.line?.name ?? repair.workCentre?.name, repair.station?.name].filter((part, index, parts) => part && parts.indexOf(part) === index)
  const wrong = repair.symptom ? labelOf(repair.symptom, locale) : (repair.words ?? t(repair.state === 'CALLED' ? 'row.calledWords' : 'row.noWords'))
  const by = [repair.reportedBy ?? (repair.workerHidden ? t('row.noName') : null), t(repair.state === 'CALLED' ? 'row.calledAt' : 'row.reportedAt', { at: whenOf(repair.reportedAt, all.asOf, locale) })].filter(Boolean).join(' · ')
  const menu: MenuItemDef[] = [
    ...menuActs(repair).map((act) => ({ id: act, label: t(`act.${act}`), onSelect: () => onAction({ type: 'act', repair, act }) })),
    ...(mayOrder(repair, all.may.askToBuy) ? [{ id: 'ORDER', label: t('act.ORDER'), onSelect: () => onAction({ type: 'act', repair, act: 'ORDER' }) }] : []),
    ...(repair.job ? [{ id: 'record', label: t('act.RECORD'), href: `${prefix}/plant/jobs/${repair.job.id}` }] : repair.requestId ? [{ id: 'record', label: t('act.RECORD'), href: `${prefix}/plant/requests?open=${repair.requestId}` }] : []),
    ...(repair.machine ? [{ id: 'machine', label: t('act.MACHINE'), href: `${prefix}/plant/machines/${repair.machine.id}` }] : []),
  ]
  return (
    <li className="fw-repair-row" data-done={isDone(repair)}>
      <span className="fw-repair-two">
        <strong>{machineName(repair)}</strong>
        <span className="fw-repair-hint">{[repair.machine ? labelOf(repair.machine.kind, locale) : t('row.whichBench'), ...place.filter((part) => part !== machineName(repair))].join(' · ')}</span>
      </span>
      <span className="fw-repair-two">
        <span>
          {wrong}
          {repair.symptom && repair.words ? <span className="fw-repair-hint"> · {repair.words}</span> : null}
        </span>
        <span className="fw-repair-hint">{by}</span>
        {repair.otherReports > 0 ? <span className="fw-repair-hint">{t('row.others', { count: repair.otherReports })}</span> : null}
        {repair.photos.length > 0 ? (
          <button type="button" className="fw-repair-link" onClick={() => onAction({ type: 'photos', repair })}>
            <ImageIcon size={13} aria-hidden /> {t('row.photos', { count: repair.photos.length })}
          </button>
        ) : null}
      </span>
      <StateWords repair={repair} asOf={all.asOf} />
      <span className="fw-repair-row-acts">
        {first ? (
          <Button size="sm" variant={isDone(repair) || first === 'PART_HERE' ? 'secondary' : 'primary'} disabled={busy} onClick={() => onAction({ type: 'act', repair, act: first })}>
            {t(`act.${first}`)}
          </Button>
        ) : isDone(repair) ? null : (
          <span className="fw-repair-hint">{t('waitsForMaintenance')}</span>
        )}
        {menu.length > 0 ? <Menu items={menu} align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': `${t('act.more')}: ${machineName(repair)}` }} /> : null}
      </span>
    </li>
  )
}

/** Where the repair stands, in one tag and one line: who is there, what it waits for, how it ended. */
function StateWords({ repair, asOf }: { readonly repair: Repair; readonly asOf: string }) {
  const t = useT(NS)
  const locale = useLocale()
  const when = (at: string) => whenOf(at, asOf, locale)
  const said =
    repair.state === 'GOING' ? (repair.mine ? t('state.GOING_mine') : repair.who ? t('state.GOING', { who: repair.who }) : t('state.GOING_nobody')) : t(`state.${repair.state}`)
  const { waitsFor, done } = repair
  const line = [
    repair.state === 'GOING' && repair.since ? t('row.since', { at: when(repair.since) }) : null,
    waitsFor?.part ? t('row.part', { part: waitsFor.part }) : null,
    waitsFor?.asked ? t(`row.asked.${waitsFor.asked.status}`) : null,
    waitsFor?.asked?.comesOn && waitsFor.asked.status === 'CONVERTED' ? t('row.comesOn', { day: formatDate(`${waitsFor.asked.comesOn}T12:00:00Z`, { locale }) }) : null,
    done ? repair.who : null,
    done?.minutes ? t('row.minutes', { count: done.minutes }) : null,
    done ? (done.nothingFound ? t('row.nothingFound') : done.words) : null,
    !done && repair.standsSince ? t('row.stands', { at: when(repair.standsSince) }) : null,
    repair.state === 'REPORTED' && repair.job?.dueAt ? t('row.due', { at: formatDate(repair.job.dueAt, { locale }) }) : null,
  ].filter(Boolean)
  return (
    <span className="fw-repair-two">
      <span className="fw-repair-tags">
        {repair.notSafe && !isDone(repair) ? (
          <Tag tone="danger">
            <Lock size={12} aria-hidden /> {t('state.locked')}
          </Tag>
        ) : null}
        {repair.notSafe && repair.state === 'REPORTED' ? null : (
          <Tag tone={STATE_TONE[repair.state]}>
            {repair.state === 'WAITS' ? <Hourglass size={12} aria-hidden /> : repair.state === 'WORKS' ? <Check size={12} aria-hidden /> : null} {said}
          </Tag>
        )}
      </span>
      {line.length > 0 ? <span className="fw-repair-hint">{line.join(' · ')}</span> : null}
    </span>
  )
}


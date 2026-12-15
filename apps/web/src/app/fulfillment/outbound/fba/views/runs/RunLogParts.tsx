'use client'

/**
 * FBA home › Run log v3 — the parts (FBA v3 FW-24, board F38 FbaRunLogV3): the 30 nights in € (DayBars, a bar picks its
 * night), the runs' toolbar, the parts of a send's row and the Why of a SKU (the stored waterfall as it was that night).
 * The rows themselves: `RunTable.tsx`. 390: 14 nights.
 */
import { Check, CircleHelp, Download, Info, Play, X } from 'lucide-react'

import { DayBars, type DayBarsDay } from '@/design-system/charts/day-bars'
import { RunwayChart } from '@/design-system/charts/runway'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Disclosure, Menu } from '@/design-system/components'
import { Button, Pill, Tag } from '@/design-system/primitives'

import { BOARD_COPY, NIGHT_KEYS, type Cell, type NightsSummary, type SendRowView } from './runBoard'
import { RUNS_COPY, bandView, dayWords, type RuleRef, type WhyView } from './runLogModel'
import s from './runLog.module.css'

/** A "—" the board draws for a number no read carries yet: the reason is its title and its name (RULING L6). */
export function Held({ cell }: { cell: Cell }) {
  return cell.held ? <span title={cell.held} aria-label={`${cell.words} (${cell.held})`}>{cell.words}</span> : <>{cell.words}</>
}

/* ── the 30 nights ───────────────────────────────────────────────────────────────────────────── */

export function NightsCard({ days, summary, span, active, onPick, note }: {
  days: DayBarsDay[]; summary: NightsSummary | null; span: number; active: string | null; onPick: (day: string | null) => void; note: string | null
}) {
  const title = span === 30 ? BOARD_COPY.nightsTitle : BOARD_COPY.nightsTitlePhone
  return (
    <section className={s.card} aria-label={title}>
      <div className={s.cardHead}>
        <h2 className={s.h2}>{title}</h2>
        <span className={s.muted}>
          {summary ? (
            <>
              {summary.ran} ran · {summary.skipped} skipped{summary.failed ? ` · ${summary.failed} failed` : ''} · <b>{summary.autoSends}</b> sends by Auto
              {' · '}<b>{summary.spent}</b> spent · {summary.voided} voided · {summary.stopped} stopped for you ({summary.decided} decided)
            </>
          ) : '—'}
        </span>
      </div>
      <DayBars
        label={BOARD_COPY.nightsLabel(span)}
        days={days}
        keys={NIGHT_KEYS}
        start={days[0] ? dayWords(days[0].id) : undefined}
        end={days.length ? dayWords(days[days.length - 1].id) : undefined}
        onPick={onPick}
        active={active}
      />
      {note && <p className={s.sub}>{note}</p>}
    </section>
  )
}

/* ── the runs ────────────────────────────────────────────────────────────────────────────────── */

export function RunsToolbar({ rules, runNowHeld, running, onRunNow, onExport, exportHeld, phone }: {
  rules: RuleRef[]; runNowHeld: string | null; running: boolean; onRunNow: (rule: RuleRef) => void
  onExport: () => void; exportHeld: string | null; phone: boolean
}) {
  const on = rules.filter((r) => r.level !== 'OFF')
  const label = <><Play size={13} aria-hidden /> {BOARD_COPY.runNow}</>
  return (
    <div className={s.toolbar}>
      <span className={s.count}>{BOARD_COPY.runsTitle}</span>
      <span className={s.grow} />
      <span data-run-now className={s.actions}>
        {runNowHeld || running
          ? <Button size="sm" touch={phone} heldReason={runNowHeld ?? 'A run is starting.'}>{label}</Button>
          : on.length === 1
            ? <Button size="sm" touch={phone} onClick={() => onRunNow(on[0])}>{label}</Button>
            : <Menu label={label} align="right" touch={phone} items={on.map((r) => ({ id: r.id, label: RUNS_COPY.runNowItem(r.name), onSelect: () => onRunNow(r) }))} />}
      </span>
      <Button size="sm" touch={phone} heldReason={exportHeld} onClick={onExport} title="Every row that matches the filters"><Download size={13} aria-hidden /> {RUNS_COPY.exportCsv}</Button>
    </div>
  )
}

/* ── the parts of a send's row ───────────────────────────────────────────────────────────────── */

export function Limits({ v }: { v: SendRowView }) {
  if (v.notChecked) return <span className={s.muted}>{v.notChecked}</span>
  return (
    <span className={s.chips} role="list" aria-label="Limits">
      {v.chips.map((c) => (
        <span role="listitem" key={c.code}>
          <Tag tone={c.state === 'fail' ? 'danger' : 'warning'}>
            {c.state === 'fail' ? <X size={12} aria-label="Stopped:" /> : <CircleHelp size={12} aria-label="Not known:" />}{c.label}
          </Tag>
        </span>
      ))}
      {v.heldWords && <span role="listitem"><Tag tone="success"><Check size={12} aria-hidden />{v.heldWords}</Tag></span>}
    </span>
  )
}

export function SendTitle({ v, onPlan }: { v: SendRowView; onPlan: (planId: string) => void }) {
  if (!v.planId) return <b className={s.sendTitle} title={v.title}>{v.title}</b>
  return <Button variant="link" inline className="nds-cell-title-link" title={v.title} aria-label={`${v.title} — open the plan`} onClick={() => onPlan(v.planId!)}>{v.title}</Button>
}

/** What became of the send's money, or "—" with why. */
export function VoidWords({ v }: { v: SendRowView }) {
  return v.void.kind === 'text' ? <span className={v.void.urgent ? s.urgent : undefined} title={v.void.held}><Held cell={{ words: v.void.words, held: v.void.held ?? null }} /></span> : null
}

/** A stopped send that waits for a person: its exception window. */
export function NeedsYou({ v, onException, phone }: { v: SendRowView; onException: (proposalId: string) => void; phone: boolean }) {
  const c = v.void
  if (c.kind !== 'needsYou') return null
  return <Button variant="secondary" size="sm" touch={phone} aria-label={`${BOARD_COPY.needsYou}: open the exception of ${v.title}`} onClick={() => onException(c.proposalId)}>{BOARD_COPY.needsYou}</Button>
}

/* ── Why ─────────────────────────────────────────────────────────────────────────────────────── */

export function WhyPanel({ view, ours, sku, day, onSkuWindow, cardId, onOpenCard, onClose, phone }: {
  view: WhyView; ours: number | null; sku: string; day: string; onSkuWindow: () => void
  cardId: string | null; onOpenCard: (id: string) => void; onClose: () => void; phone: boolean
}) {
  const band = view.band ? bandView(view.band) : null
  return (
    <section className={s.whyBand} aria-label={view.title}>
      <div className={s.cardHead}>
        <div className={s.col2}>
          <h3 className={s.h2}>{view.title}</h3>
          <p className={s.sub}>{view.sub}</p>
        </div>
        <div className={s.actions}>
          <Button size="sm" touch={phone} onClick={onClose}>{RUNS_COPY.closeWhy}</Button>
          <Button size="sm" touch={phone} onClick={onSkuWindow}>{RUNS_COPY.skuWindow}</Button>
          {cardId && <Button size="sm" variant="primary" touch={phone} onClick={() => onOpenCard(cardId)}>{RUNS_COPY.openCard}</Button>}
        </div>
      </div>
      <div className={s.split}>
        <section className={s.col} aria-label={RUNS_COPY.whyChart(ours, sku)}>
          <div className={s.bar}><h4 className={s.h3}>{RUNS_COPY.whyChart(ours, sku)}</h4><Tag tone="neutral">{RUNS_COPY.waterfall}</Tag></div>
          <Waterfall label={RUNS_COPY.whyChart(ours, sku)} steps={view.steps} format={(n) => String(Math.round(n))} good="none" />
          {view.maths.length > 0 && (
            <Disclosure summary={RUNS_COPY.showMaths} open>
              <ol className={s.steps}>{view.maths.map((m, i) => <li key={i}>{m}</li>)}</ol>
              <p className={s.sub}>{view.foot}</p>
            </Disclosure>
          )}
        </section>
        <section className={s.col} aria-label={RUNS_COPY.runwayOn(day)}>
          <div className={s.bar}><h4 className={s.h3}>{RUNS_COPY.runwayOn(day)}</h4>{band && <Pill tone={band.tone} dot>{band.words}</Pill>}</div>
          <RunwayChart
            label={view.runway.label}
            speed={view.runway.speed}
            onHand={view.runway.onHand}
            inbound={view.runway.inbound}
            send={view.runway.send}
            targetDays={view.runway.targetDays}
            bands={view.runway.bands}
            startDate={view.runway.startDate}
            emptyText={RUNS_COPY.noSales}
          />
        </section>
      </div>
    </section>
  )
}

/** The foot under the runs: the keys behind the (i), then what the page is. */
export function RunsFoot() {
  return (
    <p className={s.foot}>
      <span className={s.info} tabIndex={0} aria-label={BOARD_COPY.keys} title={BOARD_COPY.keys}><Info size={13} aria-hidden /></span>
      <span>{BOARD_COPY.foot}</span>
    </p>
  )
}

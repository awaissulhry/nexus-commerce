'use client'

/**
 * FBA home › Run log v3 — the parts (FBA v3 FW-24, board F38 FbaRunLogV3): the 30 nights in € (DayBars, a bar picks its
 * night), the runs (a row per run time; open = one line per send: decision, why, limits, €, void) and the Why panel (the
 * stored waterfall of a SKU as it was that night). 390: 14 nights, runs as cards, sends as stacked rows.
 */
import { Check, ChevronDown, ChevronRight, CircleHelp, Download, Info, Play, X } from 'lucide-react'
import type { ReactNode } from 'react'

import { DayBars, type DayBarsDay } from '@/design-system/charts/day-bars'
import { RunwayChart } from '@/design-system/charts/runway'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Disclosure, Menu, SummaryTable } from '@/design-system/components'
import { Button, Pill, Tag } from '@/design-system/primitives'

import { BOARD_COPY, NIGHT_KEYS, type Cell, type NightsSummary, type RunRowView, type SendRowView } from './runBoard'
import { RUNS_COPY, bandView, dayWords, type RuleRef, type SkuLine, type WhyView } from './runLogModel'
import s from './runLog.module.css'

/** A "—" the board draws for a number no read carries yet: the reason is its title and its name (RULING L6). */
function Held({ cell }: { cell: Cell }) {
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

export function RunsTable({ rows, openId, onToggle, detail }: {
  rows: RunRowView[]; openId: string | null; onToggle: (id: string) => void; detail: ReactNode
}) {
  return (
    <div className={s.tableScroll}>
      <div role="table" aria-label={BOARD_COPY.runsTitle} className={s.table}>
        <div role="row" className={`${s.tr} ${s.th}`}>
          <span role="columnheader"><span className={s.vh}>Open</span></span>
          {BOARD_COPY.columns.map((c, i) => <span key={c} role="columnheader" className={i >= 3 && i <= 6 ? s.num : undefined}>{c}</span>)}
        </div>
        {rows.map((v) => {
          const open = v.id === openId
          return (
            <div key={v.id} role="rowgroup" className={s.group}>
              <div role="row" className={s.tr} aria-selected={open || undefined}>
                <span role="cell">
                  <Button variant="quiet" size="sm" data-run-toggle={v.id} aria-expanded={open} aria-label={open ? RUNS_COPY.close(v.when) : RUNS_COPY.open(v.when)} onClick={() => onToggle(v.id)}>
                    {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                  </Button>
                </span>
                <span role="cell" className={s.when}>{v.when}</span>
                <span role="cell" className={s.ellipsis}>{v.kind}</span>
                <span role="cell"><Tag tone={v.tone}>{v.statusWords}</Tag></span>
                <span role="cell" className={s.num}>{v.looked}</span>
                <span role="cell" className={s.num}><Held cell={v.booked} /></span>
                <span role="cell" className={s.num}>{v.stopped}</span>
                <span role="cell" className={s.num}>{v.watched}</span>
                <span role="cell"><Held cell={v.voided} /></span>
              </div>
              {open && <div role="row" className={s.detailRow}><div role="cell" aria-colspan={9} className={s.detailCell}>{detail}</div></div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** 390: each run time a card; open = its sends under it. */
export function RunCards({ rows, openId, onToggle, detail }: {
  rows: RunRowView[]; openId: string | null; onToggle: (id: string) => void; detail: ReactNode
}) {
  return (
    <ul className={s.cards} aria-label={BOARD_COPY.runsTitle}>
      {rows.map((v) => {
        const open = v.id === openId
        return (
          <li key={v.id} className={s.runCard} data-open={open || undefined}>
            <Button variant="quiet" block touch data-run-toggle={v.id} aria-expanded={open} aria-label={open ? RUNS_COPY.close(v.when) : RUNS_COPY.open(v.when)} onClick={() => onToggle(v.id)} className={s.runCardHead}>
              <span className={s.runCardTop}>
                <span className={s.strong}>{v.when}</span>
                <Tag tone={v.tone}>{v.statusWords}</Tag>
                {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              </span>
              <span className={s.sub}>{v.kind} · {v.looked} SKUs looked</span>
              <span className={s.sub}>Booked {v.booked.words} · stopped for you {v.stopped} · watched {v.watched} · voided {v.voided.words}</span>
            </Button>
            {open && <div className={s.runCardBody}>{detail}</div>}
          </li>
        )
      })}
    </ul>
  )
}

/* ── an open run ─────────────────────────────────────────────────────────────────────────────── */

function Limits({ v }: { v: SendRowView }) {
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

function SendTitle({ v, onPlan }: { v: SendRowView; onPlan: (planId: string) => void }) {
  if (!v.planId) return <span className={s.strong}>{v.title}</span>
  return <Button variant="link" size="sm" className={s.strong} aria-label={`${v.title} — open the plan`} onClick={() => onPlan(v.planId!)}>{v.title}</Button>
}

function VoidCellView({ v, onException, phone }: { v: SendRowView; onException: (proposalId: string) => void; phone: boolean }) {
  const c = v.void
  if (c.kind === 'needsYou') return <Button variant="link" size="sm" touch={phone} aria-label={`${BOARD_COPY.needsYou}: open the exception of ${v.title}`} onClick={() => onException(c.proposalId)}>{BOARD_COPY.needsYou}</Button>
  return <span className={c.urgent ? s.urgent : undefined}><Held cell={{ words: c.words, held: c.held ?? null }} /></span>
}

export function RunDetailBody({ heading, sends, sendsError, outcomes, perSku, picks, picksLoading, whyId, onPick, onPlan, onException, phone }: {
  heading: string; sends: SendRowView[]; sendsError: string | null; outcomes: string[]; perSku: string
  picks: SkuLine[]; picksLoading: boolean; whyId: string | null; onPick: (line: SkuLine) => void
  onPlan: (planId: string) => void; onException: (proposalId: string) => void; phone: boolean
}) {
  return (
    <div className={s.detail}>
      <span className={s.h3}>{heading}</span>
      {outcomes.map((o) => <p key={o} className={s.sub}>{o}</p>)}
      {sendsError && <p className={s.warn} role="status">{sendsError}</p>}
      {sends.length > 0 && (
        <SummaryTable
          label={heading}
          stackOnPhone
          columns={BOARD_COPY.sendColumns}
          widths={['230px', '190px', undefined, '240px', '96px', '150px']}
          align={[undefined, undefined, undefined, undefined, 'right', 'left']}
          rows={sends.map((v) => ({
            id: v.id,
            cells: [
              <SendTitle key="send" v={v} onPlan={onPlan} />,
              <Pill key="dec" tone={v.tone} dot>{v.decision}</Pill>,
              <span key="why" className={s.why}>{v.why}</span>,
              <Limits key="lim" v={v} />,
              <span key="eur" className={s.num}><Held cell={{ words: v.money, held: v.moneyHeld }} /></span>,
              <VoidCellView key="void" v={v} onException={onException} phone={phone} />,
            ],
          }))}
        />
      )}
      <p className={s.sub}>
        {perSku}{' '}
        {picksLoading && <span role="status">{RUNS_COPY.linesLoading}</span>}
        {picks.length > 0 && (
          <>
            {BOARD_COPY.pick}{' '}
            {picks.map((line, i) => (
              <span key={line.id}>
                {i > 0 && ' · '}
                <Button variant="link" size="sm" touch={phone} aria-pressed={whyId === line.id} aria-label={RUNS_COPY.whyOf(line.sku)} onClick={() => onPick(line)}>{line.sku}</Button>
              </span>
            ))}
          </>
        )}
      </p>
    </div>
  )
}

/* ── Why ─────────────────────────────────────────────────────────────────────────────────────── */

export function WhyPanel({ view, ours, sku, day, onSkuWindow, cardId, onOpenCard, onClose, phone }: {
  view: WhyView; ours: number | null; sku: string; day: string; onSkuWindow: () => void
  cardId: string | null; onOpenCard: (id: string) => void; onClose: () => void; phone: boolean
}) {
  const band = view.band ? bandView(view.band) : null
  return (
    <section className={s.card} aria-label={view.title}>
      <div className={s.cardHead}>
        <div className={s.col2}>
          <h2 className={s.h2}>{view.title}</h2>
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
          <div className={s.bar}><h3 className={s.h3}>{RUNS_COPY.whyChart(ours, sku)}</h3><Tag tone="neutral">{RUNS_COPY.waterfall}</Tag></div>
          <Waterfall label={RUNS_COPY.whyChart(ours, sku)} steps={view.steps} format={(n) => String(Math.round(n))} good="none" />
          {view.maths.length > 0 && (
            <Disclosure summary={RUNS_COPY.showMaths} open>
              <ol className={s.steps}>{view.maths.map((m, i) => <li key={i}>{m}</li>)}</ol>
              <p className={s.sub}>{view.foot}</p>
            </Disclosure>
          )}
        </section>
        <section className={s.col} aria-label={RUNS_COPY.runwayOn(day)}>
          <div className={s.bar}><h3 className={s.h3}>{RUNS_COPY.runwayOn(day)}</h3>{band && <Pill tone={band.tone} dot>{band.words}</Pill>}</div>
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

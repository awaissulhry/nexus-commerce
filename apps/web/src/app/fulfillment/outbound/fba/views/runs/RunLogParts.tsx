'use client'

/**
 * FBA home › Run log — the parts (board F06FbaRunLog): the 30 day bars, the runs (a row per run time, open = its rules,
 * the data it used and its SKU lines), and the Why panel (the stored snapshot as it was that day). 390: 14 day bars,
 * runs as cards, SKU lines as two-line rows.
 */
import { ChevronDown, ChevronRight, Download, Info, Play } from 'lucide-react'
import type { ReactNode } from 'react'

import { DayBars, type DayBarsDay } from '@/design-system/charts/day-bars'
import { RunwayChart } from '@/design-system/charts/runway'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Disclosure, Menu, SummaryTable } from '@/design-system/components'
import { Button, Pill, Tag } from '@/design-system/primitives'

import {
  DAY_KEYS, RUNS_COPY, dataWords, dayWords, levelOf, ruleLineWords, skuLineView,
  type RuleRef, type RunBatch, type RunDetail, type RunRow, type RunRowView, type SkuLine, type WhyView,
} from './runLogModel'
import s from './runLog.module.css'

/* ── day bars ────────────────────────────────────────────────────────────────────────────────── */

export function DaysCard({ days, summary, span, active, onPick }: {
  days: DayBarsDay[]; summary: string; span: number; active: string | null; onPick: (day: string | null) => void
}) {
  return (
    <section className={s.card} aria-label={span === 30 ? RUNS_COPY.daysTitle : RUNS_COPY.daysTitlePhone}>
      <div className={s.cardHead}>
        <h2 className={s.h2}>{span === 30 ? RUNS_COPY.daysTitle : RUNS_COPY.daysTitlePhone}</h2>
        <span className={s.muted}>{summary}</span>
      </div>
      <DayBars
        label={RUNS_COPY.daysLabel(span)}
        days={days}
        keys={DAY_KEYS}
        start={days[0] ? dayWords(days[0].id) : undefined}
        end={days.length ? dayWords(days[days.length - 1].id) : undefined}
        onPick={onPick}
        active={active}
      />
    </section>
  )
}

/* ── the runs ────────────────────────────────────────────────────────────────────────────────── */

export function RunsToolbar({ rules, runNowHeld, running, onRunNow, onExport, exportHeld, phone }: {
  rules: RuleRef[]; runNowHeld: string | null; running: boolean; onRunNow: (rule: RuleRef) => void
  onExport: () => void; exportHeld: string | null; phone: boolean
}) {
  const on = rules.filter((r) => r.level !== 'OFF')
  return (
    <div className={s.toolbar}>
      <span className={s.count}>{RUNS_COPY.runsCount}</span>
      <span className={s.grow} />
      {runNowHeld || running
        ? <Button size="sm" touch={phone} heldReason={runNowHeld ?? 'A run is starting.'}><Play size={13} aria-hidden /> {RUNS_COPY.runNow}</Button>
        : (
          <Menu
            label={<><Play size={13} aria-hidden /> {RUNS_COPY.runNow}</>}
            align="right"
            touch={phone}
            items={on.map((r) => ({ id: r.id, label: RUNS_COPY.runNowItem(r.name), onSelect: () => onRunNow(r) }))}
          />
        )}
      <Button size="sm" touch={phone} heldReason={exportHeld} onClick={onExport}><Download size={13} aria-hidden /> {RUNS_COPY.exportCsv}</Button>
    </div>
  )
}

function Counts({ v }: { v: RunRowView }) {
  const c = v.counts
  const cells = c ? [c.looked, c.due, c.proposed, c.skipped, c.capped, c.inDraft] : [0, 0, 0, 0, 0, 0]
  return <>{cells.map((n, i) => <span key={i} role="cell" className={s.num}>{n}</span>)}</>
}

export function RunsTable({ rows, openId, onToggle, detail }: {
  rows: RunRowView[]; openId: string | null; onToggle: (id: string) => void; detail: ReactNode
}) {
  return (
    <div className={s.tableScroll}>
      <div role="table" aria-label={RUNS_COPY.runsCount} className={s.table}>
        <div role="row" className={`${s.tr} ${s.th}`}>
          <span role="columnheader"><span className={s.vh}>Open</span></span>
          {RUNS_COPY.columns.map((c, i) => <span key={c} role="columnheader" className={i >= 3 && i <= 8 ? s.num : undefined}>{c}</span>)}
        </div>
        {rows.map((v) => {
          const open = v.id === openId
          return (
            <div key={v.id} role="rowgroup" className={s.group}>
              <div role="row" className={s.tr} aria-selected={open || undefined}>
                <span role="cell">
                  <Button variant="quiet" size="sm" aria-expanded={open} aria-label={open ? RUNS_COPY.close(v.when) : RUNS_COPY.open(v.when)} onClick={() => onToggle(v.id)}>
                    {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                  </Button>
                </span>
                <span role="cell" className={s.when}>{v.when}</span>
                <span role="cell">{v.kind}</span>
                <span role="cell"><Tag tone={v.tone}>{v.statusWords}</Tag></span>
                <Counts v={v} />
                <span role="cell" className={s.result}>{v.result}</span>
              </div>
              {open && <div role="row" className={s.detailRow}><div role="cell" aria-colspan={11} className={s.detailCell}>{detail}</div></div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** 390: each run time a card; open = its detail under it. */
export function RunCards({ rows, openId, onToggle, detail }: {
  rows: RunRowView[]; openId: string | null; onToggle: (id: string) => void; detail: ReactNode
}) {
  return (
    <ul className={s.cards} aria-label={RUNS_COPY.runsCount}>
      {rows.map((v) => {
        const open = v.id === openId
        const c = v.counts
        return (
          <li key={v.id} className={s.runCard} data-open={open || undefined}>
            <Button variant="quiet" block touch aria-expanded={open} aria-label={open ? RUNS_COPY.close(v.when) : RUNS_COPY.open(v.when)} onClick={() => onToggle(v.id)} className={s.runCardHead}>
              <span className={s.runCardTop}>
                <span className={s.strong}>{v.when}</span>
                <Tag tone={v.tone}>{v.statusWords}</Tag>
                {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              </span>
              <span className={s.sub}>{v.kind}{c ? ` · looked ${c.looked} · due ${c.due} · proposed ${c.proposed}` : ''}</span>
              <span className={s.sub}>{v.result}</span>
            </Button>
            {open && <div className={s.runCardBody}>{detail}</div>}
          </li>
        )
      })}
    </ul>
  )
}

/* ── an open run ─────────────────────────────────────────────────────────────────────────────── */

function RuleLine({ run, onOpenCard }: { run: RunRow; onOpenCard: (proposalId: string) => void }) {
  const level = levelOf(run.level)
  return (
    <div className={s.ruleLine}>
      <Pill tone={level.tone} dot>{level.words}</Pill>
      <span className={s.ruleName}>{run.ruleName}</span>
      <span className={s.muted}>{ruleLineWords(run)}</span>
      {run.proposals.map((p) => (
        <Button key={p.id} variant="link" size="sm" onClick={() => onOpenCard(p.id)}>{RUNS_COPY.openCard}</Button>
      ))}
    </div>
  )
}

export function RunDetailBody({ batch, details, error, loadingMore, onMore, onOpenCard, whyId, onWhy, phone }: {
  batch: RunBatch; details: RunDetail[] | null; error: string | null; loadingMore: boolean; onMore: (runId: string) => void
  onOpenCard: (proposalId: string) => void; whyId: string | null; onWhy: (line: SkuLine) => void; phone: boolean
}) {
  const multi = batch.runs.length > 1
  return (
    <div className={s.detail}>
      {batch.runs.map((run) => (
        <div key={run.id} className={s.ruleBlock}>
          <RuleLine run={run} onOpenCard={onOpenCard} />
          {dataWords(run) && <p className={s.sub}>{dataWords(run)}</p>}
        </div>
      ))}
      {error && <p className={s.warn} role="status">{error}</p>}
      {details == null && !error && <p className={s.sub} role="status">{RUNS_COPY.linesLoading}</p>}
      {details && (
        <>
          <p className={s.sub}>{RUNS_COPY.skuIntro}</p>
          {details.map((d) => (
            <div key={d.run.id} className={s.lines}>
              {multi && <h3 className={s.h3}>{d.run.ruleName}</h3>}
              {d.skus.length === 0
                ? <p className={s.sub}>{RUNS_COPY.noLines}</p>
                : phone
                  ? <SkuRows lines={d.skus} whyId={whyId} onWhy={onWhy} />
                  : <SkuTable lines={d.skus} whyId={whyId} onWhy={onWhy} label={`SKU lines · ${d.run.ruleName}`} />}
              {d.next && <Button size="sm" touch={phone} heldReason={loadingMore ? 'Reading…' : null} onClick={() => onMore(d.run.id)}>{RUNS_COPY.moreLines}</Button>}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

function WhyButton({ line, open, onWhy, phone }: { line: SkuLine; open: boolean; onWhy: (line: SkuLine) => void; phone?: boolean }) {
  return (
    <Button variant="link" size="sm" touch={phone} aria-pressed={open} aria-label={RUNS_COPY.whyOf(line.sku)} onClick={() => onWhy(line)}>
      {RUNS_COPY.whyButton} <ChevronRight size={12} aria-hidden />
    </Button>
  )
}

function SkuTable({ lines, whyId, onWhy, label }: { lines: SkuLine[]; whyId: string | null; onWhy: (line: SkuLine) => void; label: string }) {
  return (
    <SummaryTable
      label={label}
      density="roomy"
      columns={[...RUNS_COPY.skuColumns, '']}
      widths={['170px', '96px', '64px', '56px', '130px', undefined, '72px']}
      align={[undefined, undefined, 'right', 'right', undefined, 'left', 'right']}
      rows={lines.map((line) => {
        const v = skuLineView(line)
        return {
          id: v.id,
          cells: [
            <span key="sku" className={s.mono}>{v.sku}</span>,
            v.bandTone ? <Pill key="band" tone={v.bandTone} dot>{v.band}</Pill> : v.band,
            v.cover,
            <span key="ours" className={s.strong}>{v.ours}</span>,
            <Tag key="dec" tone={v.decidedTone}>{v.decided}</Tag>,
            <span key="why" className={s.why} title={v.why}>{v.why}</span>,
            <WhyButton key="btn" line={line} open={whyId === line.id} onWhy={onWhy} />,
          ],
        }
      })}
    />
  )
}

/** 390: two lines per SKU — SKU · band · Why ▸ / cover · Ours · decided · why. */
function SkuRows({ lines, whyId, onWhy }: { lines: SkuLine[]; whyId: string | null; onWhy: (line: SkuLine) => void }) {
  return (
    <ul className={s.skuRows}>
      {lines.map((line) => {
        const v = skuLineView(line)
        return (
          <li key={v.id} className={s.skuRow}>
            <span className={s.skuTop}>
              <span className={`${s.mono} ${s.strong}`}>{v.sku}</span>
              {v.bandTone && <Pill tone={v.bandTone} dot>{v.band}</Pill>}
              <span className={s.grow} />
              <WhyButton line={line} open={whyId === line.id} onWhy={onWhy} phone />
            </span>
            <span className={s.sub}>Cover {v.cover} · Ours {v.ours} · {v.decided} · {v.why}</span>
          </li>
        )
      })}
    </ul>
  )
}

/* ── Why ─────────────────────────────────────────────────────────────────────────────────────── */

export function WhyPanel({ view, ours, sku, day, onSkuWindow, cardId, onOpenCard, onClose, phone }: {
  view: WhyView; ours: number | null; sku: string; day: string; onSkuWindow: () => void
  cardId: string | null; onOpenCard: (id: string) => void; onClose: () => void; phone: boolean
}) {
  const band = view.band ? levelBand(view.band) : null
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

const levelBand = (band: NonNullable<WhyView['band']>) => ({ CRITICAL: { words: 'Critical', tone: 'danger' as const }, HIGH: { words: 'High', tone: 'warning' as const }, REORDER: { words: 'Reorder', tone: 'info' as const }, OK: { words: 'OK', tone: 'success' as const } })[band]

export function RunsFoot() {
  return <p className={s.foot}><Info size={13} aria-hidden /> {RUNS_COPY.foot}</p>
}
